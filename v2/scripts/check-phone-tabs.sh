#!/usr/bin/env bash
# Exercise the app's patched Swift order and storage on a disposable defaults suite.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
work="$(mktemp -d /tmp/hqb-phone-tabs.XXXXXXXX)"
trap 'rm -rf "$work"' EXIT
python3 -B - "$work/source.tar" <<'PY'
import sys
sys.path.insert(0, "scripts")
from workspace import SOURCE, REV, run
run("git", "-C", SOURCE, "archive", "--format=tar", "-o", sys.argv[1], REV,
    "HermesKit/Settings/TabOrder.swift", "App/Settings/TabOrderPage.swift", "Shared/DeviceWord.swift")
PY
cd "$work"
tar -xf source.tar
git apply "$root/native/phone-tabs.patch"
git apply --include=HermesKit/Settings/TabOrder.swift "$root/native/mobile-parity.patch"
git apply --include=HermesKit/Settings/TabOrder.swift "$root/native/phone-marketplace.patch"
git apply --include=HermesKit/Settings/TabOrder.swift "$root/native/phone-openclaw.patch"
# The settings editor needs all available main tabs, independent of the reset value.
grep -Fq 'let movable = TabOrder.displayed(HQTab.movable.map(TabChoice.main)' App/Settings/TabOrderPage.swift
grep -Fq 'save(TabOrder.defaultTabs)' App/Settings/TabOrderPage.swift
cat > main.swift <<'SWIFT'
import Foundation

// The order file references one plugin identifier. No plugin or gateway is needed.
nonisolated enum PluginCatalogEntry {
    static let gbrainRowID = "plugin-page.hermes-hq-gbrain"
}

let suite = "hqbot.phone-tabs." + UUID().uuidString
let defaults = UserDefaults(suiteName: suite)!
defer { defaults.removePersistentDomain(forName: suite) }
let phone: [TabChoice] = [.main(.bots), .main(.sessions), .main(.jobs)]
let tablet = phone + [.main(.workspace)]
let more = HQTab.more.rawValue
let files = TabChoice.page("files")
let connections = TabChoice.page("connect-apps")
precondition(connections.key == "page.connect-apps")
precondition(TabOrder.set([.main(.bots), connections], for: "Connect", in: defaults))
precondition(TabOrder.tabs(for: "Connect", in: defaults) == [.main(.bots), connections])
let tasks = TabChoice.page("tasks")
let tiles = TabChoice.page("pinned")
let custom: [TabChoice] = [tiles, .main(.sessions), .main(.workspace), files]
@MainActor func rendered(_ account: String, openClaw: Bool = false) -> [Int] {
    let saved = TabOrder.tabs(for: account, in: defaults)
    let shown = TabOrder.displayed(saved, openClaw: openClaw)
    let available = [more, tiles.tag, tasks.tag, files.tag] + tablet.map(\.tag)
    return TabOrder.arranged(available, tabs: shown) { $0 }
}

DeviceWord.name = "iPhone"
precondition(TabOrder.defaultTabs == phone)
precondition(rendered("A") == [0, 1, 2, more])
precondition(rendered("A", openClaw: true) == [0, 1, 2, more])
precondition(TabOrder.barLimit == 4)

// An explicit layout (including the legacy global fallback) always wins.
// An existing implicit Workspace pin survives once. Reset remains sticky.
defaults.set(custom.map(\.key), forKey: TabOrder.key(for: "Saved"))
TabOrder.preservePreviousLayout(for: ["Saved", "Old", ""], returningUser: true, in: defaults)
precondition(TabOrder.tabs(for: "Saved", in: defaults) == custom)
precondition(rendered("Old") == [0, 1, 2, 3, more])
precondition(rendered("New") == [0, 1, 2, more])
precondition(TabOrder.set(phone, for: "Old", in: defaults))
TabOrder.preservePreviousLayout(for: ["Old", "New"], returningUser: true, in: defaults)
precondition(rendered("Old") == [0, 1, 2, more])
precondition(rendered("New") == [0, 1, 2, more])
defaults.removePersistentDomain(forName: suite)
defaults.set(custom.map(\.key), forKey: TabOrder.key)
TabOrder.preservePreviousLayout(for: ["Old"], returningUser: true, in: defaults)
precondition(TabOrder.tabs(for: "Old", in: defaults) == custom)
precondition(defaults.object(forKey: TabOrder.key(for: "Old")) == nil)
defaults.removePersistentDomain(forName: suite)
TabOrder.preservePreviousLayout(for: [], returningUser: false, in: defaults)
TabOrder.preservePreviousLayout(for: ["A"], returningUser: true, in: defaults)
precondition(rendered("A") == [0, 1, 2, more])
defaults.removePersistentDomain(forName: suite)
precondition(HQTab.movable.map(TabChoice.main) == tablet)
precondition(TabOrder.set(tablet, for: "A", in: defaults))
precondition(rendered("A") == [0, 1, 2, 3, more])
precondition(TabOrder.set(custom, for: "A", in: defaults))
precondition(rendered("A") == custom.map(\.tag) + [more])
precondition(rendered("A", openClaw: true) == [tiles.tag, 1, files.tag, more])
precondition(TabOrder.tabs(for: "A", in: defaults) == custom)
precondition(!TabOrder.canHide(.main(.sessions), from: custom))
precondition(TabOrder.replacing(.main(.sessions), with: tasks, in: custom) == nil)
precondition(TabOrder.replacing(files, with: tasks, in: custom) == [tiles, .main(.sessions), .main(.workspace), tasks])
// The dock edits the slots behind the icons and leaves hidden destinations alone.
let shown = TabOrder.displayed(custom, openClaw: true)
precondition(TabOrder.editingPin(files, movingTo: .main(.sessions), visible: shown, saved: custom, openClaw: true)
             == [tiles, files, .main(.workspace), .main(.sessions)])
precondition(TabOrder.editingPin(tiles, movingTo: files, visible: shown, saved: custom, openClaw: true)
             == [.main(.sessions), files, .main(.workspace), tiles])
precondition(TabOrder.editingPin(tiles, visible: shown, saved: custom, openClaw: true) == Array(custom.dropFirst()))
precondition(TabOrder.editingPin(.main(.sessions), visible: shown, saved: custom, openClaw: true) == nil)
precondition(TabOrder.editingPin(.main(.workspace), visible: shown, saved: custom, openClaw: true) == nil)
let onlyBots: [TabChoice] = [.main(.bots), files]
precondition(TabOrder.editingPin(.main(.bots), movingTo: files, visible: TabOrder.displayed(onlyBots, openClaw: true),
                                 saved: onlyBots, openClaw: true) == Array(onlyBots.reversed()))
precondition(TabOrder.editingPin(.main(.bots), visible: phone, saved: phone, openClaw: false) == Array(phone.dropFirst()))
precondition(TabOrder.editingPin(.main(.more), visible: phone, saved: phone, openClaw: false) == nil)
precondition(rendered("B") == [0, 1, 2, more])
precondition(TabOrder.set(TabOrder.defaultTabs, for: "A", in: defaults))
precondition(defaults.object(forKey: TabOrder.key(for: "A")) == nil)
precondition(rendered("A") == [0, 1, 2, more])

// Preserve a pre-existing order, including the previous full layout and custom More pages.
defaults.set(["workspace", "bots", "page.tasks", "jobs"], forKey: TabOrder.key)
precondition(rendered("A") == [3, 0, tasks.tag, 2, more])
precondition(TabOrder.set(TabOrder.defaultTabs, for: "A", in: defaults))
precondition(rendered("A") == [0, 1, 2, more])
precondition(rendered("B") == [3, 0, tasks.tag, 2, more])
TabOrder.resetAll(in: defaults)
DeviceWord.name = "iPad"
precondition(TabOrder.defaultTabs == tablet)
precondition(rendered("A", openClaw: true) == [0, 1, 2, more])
precondition(TabOrder.displayed(onlyBots, openClaw: true) == onlyBots)
precondition(!TabOrder.canHide(.main(.bots), from: onlyBots))
precondition(rendered("A") == [0, 1, 2, 3, more])
DeviceWord.name = "iPhone"
precondition(rendered("A") == [0, 1, 2, more])
print("Phone tab order passed (defaults, workspace, custom pins, account isolation, reset, legacy order, OpenClaw, iPad)")
SWIFT
swiftc -swift-version 6 Shared/DeviceWord.swift HermesKit/Settings/TabOrder.swift main.swift -o checks
./checks
