#!/usr/bin/env bash
# Exercise the same roster format and routing used by the iOS share extension.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
work="$(mktemp -d /tmp/hqb-share.XXXXXXXX)"
trap 'rm -rf "$work"' EXIT
python3 -B - "$work/source.tar" <<'PY'
import sys
sys.path.insert(0, "scripts")
from workspace import SOURCE, REV, run
run("git", "-C", SOURCE, "archive", "--format=tar", "-o", sys.argv[1], REV,
    "ShareKit/ShareModels.swift", "ShareKit/ShareRules.swift")
PY
cd "$work"
tar -xf source.tar
git apply --include=ShareKit/ShareModels.swift "$root/native/phone-share-chats.patch"
git apply --include=ShareKit/ShareModels.swift --include=ShareKit/ShareRules.swift "$root/native/phone-access-regressions.patch"
cat > main.swift <<'SWIFT'
import Foundation

let ivy = ShareBot(key: "ios-direct::ivy", name: "Ivy", profile: "ivy", session: "main", lastActive: 10)
let oak = ShareBot(key: "ios-direct::oak", name: "Oak", profile: "oak", session: "other", lastActive: 20)
let fresh = ShareBot(key: "ios-direct::new", name: "New", profile: "new", session: "")
let original = ShareRoster(account: "fictional", url: "https://example.invalid", username: "test",
                           limitBytes: 1024, bots: [ivy, oak, fresh], savedAt: 1)
func roundTrip(_ roster: ShareRoster) throws -> ShareRoster {
    try JSONDecoder().decode(ShareRoster.self, from: JSONEncoder().encode(roster))
}
var roster = try roundTrip(original)
let legacy = ShareDestination.directory(roster)
precondition(legacy.map(\.bot) == [oak, ivy, fresh] && legacy.allSatisfy(\.main))
precondition(!legacy.last!.bot.canReceive)
roster.pinnedProfiles = ["ivy"]
roster.chats = [
    "ivy": [ShareChat(id: "design", title: "Design review", pinned: true, lastActive: 30),
            ShareChat(id: "budget", title: "Planning", lastActive: 40),
            ShareChat(id: "team", title: "Planning", lastActive: 50),
            ShareChat(id: "design", title: "Duplicate ID"),
            ShareChat(id: "main", title: "Duplicate main"),
            ShareChat(id: "invalid/id", title: "Invalid")],
    "oak": [ShareChat(id: "design", title: "Design review", lastActive: 60)],
    "hidden": [ShareChat(id: "no", title: "Hidden")]
]
let sheet = try roundTrip(roster)
let rows = ShareDestination.directory(sheet)
precondition(rows.filter(\.pinned).map(\.id) == ["ivy:design", "ivy:main"])
precondition(rows.dropFirst(2).map(\.id) == ["oak:design", "ivy:team", "ivy:budget", "oak:other", "new:"])
precondition(rows[3].label != rows[4].label)
precondition(ShareDestination.matching(rows, query: "  \n ").count == rows.count)
precondition(ShareDestination.matching(rows, query: "DESIGN review").map(\.label) ==
             ["Ivy · Design review", "Oak · Design review"])
let hit = ShareDestination.matching(rows, query: "review @oak")
precondition(hit.count == 1 && hit[0].bot.session == "design" && hit[0].bot.profile == "oak" && hit[0].bot.key == oak.key)
precondition(ShareDestination.matching(rows, query: "bot chat ivy").first?.bot == ivy)
precondition(ShareDestination.matching(rows, query: "missing").isEmpty)
let agent = ShareBot(key: ivy.key, name: "Ivy", profile: "ivy", session: "agent:ivy:main")
let mismatched = ShareBot(key: oak.key, name: "Oak", profile: "oak", session: "agent:ivy:main")
let wrongKey = ShareBot(key: ivy.key, name: "Oak", profile: "oak", session: "agent:oak:main")
var mixed = ShareRoster(account: "fictional", url: original.url, username: "test",
                        limitBytes: 1024, bots: [agent, mismatched, wrongKey, oak], savedAt: 2)
mixed.pinnedProfiles = ["ivy"]
mixed.chats = roster.chats
let restored = try roundTrip(mixed)
let agents = ShareDestination.directory(restored, openClaw: true)
precondition(agents.count == 1 && agents[0].bot == agent && agents[0].main && agents[0].pinned && agent.canReceive)
precondition(ShareDestination.directory(restored).allSatisfy { $0.bot.profile == "oak" && ShareRules.validSession($0.bot.session) })
print("Share destinations passed (legacy, pins, recency, duplicate names and IDs, invalid routes, search, exact Bot and session, OpenClaw isolation)")
SWIFT
swiftc ShareKit/*.swift "$root/native/ShareDestinations.swift" main.swift -o check
./check
