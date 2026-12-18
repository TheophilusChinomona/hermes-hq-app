#!/usr/bin/env bash
# Test menu, recovery and page input models without launching a simulator.
set -euo pipefail
cd "$(dirname "$0")/.."
work="$(mktemp -d /tmp/hqb-mobile-models.XXXXXXXX)"
trap 'rm -rf "$work"' EXIT
python3 -B - "$work" <<'PYTHON'
from pathlib import Path
import sys
sys.path.insert(0, "scripts")
from workspace import BASE, SOURCE, REV, run
folder = Path(sys.argv[1])
menu = 'HermesKit/Chat/ChatActionsModel.swift'
lost = 'HermesKit/Chat/LostSends.swift'
schedule = 'HermesKit/Pages/JobSchedule.swift'
guidance = 'windows/src/Hermes.Core/Chat/ConversationGuidance.txt'
wire = 'HermesKit/Net/AuthorityWire.swift'
contracts = 'HermesKit/Contracts.swift'
board = 'HermesKit/Pages/KanbanModel.swift'
dates = 'HermesKit/Pages/Tasks/TodoQuickParse.swift'
run('git', '-C', SOURCE, 'archive', '-o', folder/'files.tar', REV, menu, lost, schedule, board, dates,
    'HermesKit/Pages/PagesRegex.swift', wire, contracts, guidance)
run('tar', '-xf', 'files.tar', cwd=folder)
run('git', 'apply', '--include='+menu, '--include='+lost, BASE/'native/mobile-workspace.patch', cwd=folder)
run('git', 'apply', '--include='+schedule, '--include='+board, BASE/'native/phone-quick-actions.patch', cwd=folder)
run('git', 'apply', '--include='+wire, '--include='+guidance, BASE/'native/question-context.patch', cwd=folder)
(folder/'JSONValue.swift').write_text((folder/contracts).read_text().split('// MARK: - Accounts and connection')[0])
(folder/'cards.swift').write_text((folder/board).read_text().split('nonisolated enum KanbanModel')[0])
code = (folder/menu).read_text().split("// MARK: - A message's hold menu")[0]
code += '\n' + (folder/lost).read_text().split('extension LiveChatSession')[0]
(folder/'main.swift').write_text(code)
PYTHON
cat >> "$work/main.swift" <<'SWIFT'
// The storage layer's two app dependencies, replaced only in this disposable test.
enum AttachmentStaging { static func accountKey(_ key: String) -> String { key } }
enum AppLog { static func swallowed(_ category: String, _ context: String, _ error: Error) { fatalError(context) } }

let ordinary = ChatMenuModel.compact(ChatMenuState())
precondition(ordinary.tiles.map(\.id) == [.share, .find, .info])
precondition(ordinary.chat.map(\.id) == [.pin, .unread, .archive])
precondition(ordinary.delete?.destructive == true)
for bits in 0..<32 {
    var state = ChatMenuState()
    state.offline = bits & 1 != 0
    state.empty = bits & 2 != 0
    state.taskChat = bits & 4 != 0
    state.botChat = bits & 8 != 0
    state.openClaw = bits & 16 != 0
    let menu = ChatMenuModel.compact(state)
    let rows = menu.tiles + menu.chat + menu.workspace + [menu.rename, menu.delete].compactMap { $0 }
    let ids = Set(rows.map(\.id))
    precondition(ids.count == rows.count)
    if state.empty { precondition(ids.isDisjoint(with: [.share, .find, .branch, .export])) }
    if state.taskChat || state.botChat { precondition(ids.isDisjoint(with: [.rename, .archive, .delete])) }
    if state.openClaw { precondition(ids.isDisjoint(with: [.pin, .archive, .files, .changes, .branch])) }
    if state.offline { precondition(rows.filter { [.pin, .archive, .delete, .rename].contains($0.id) }.allSatisfy(\.disabled)) }
}
let folder = URL(fileURLWithPath: CommandLine.arguments[1])
let old = LostSends(base: folder)
let text = "  " + String(repeating: "Sample Ω 🌱\n", count: 1300) + "last line  "
for i in 0...20 {
    old.note(accountId: "alpha", profile: "ivy", chatId: "one", entry: .init(id: String(i), text: i == 20 ? text : "draft", at: Date()))
}
old.flush()
let next = LostSends(base: folder)
let rows = next.entries(accountId: "alpha", profile: "ivy", chatId: "one")
precondition(rows.count == 20 && rows.first?.id == "1" && rows.last?.text == text)
precondition(next.entries(accountId: "beta", profile: "ivy", chatId: "one").isEmpty)
precondition(next.entries(accountId: "alpha", profile: "ivy", chatId: "two").isEmpty)
print("Passed 32 menu combinations, full-text restore, retention and account/chat separation")
SWIFT
swiftc -swift-version 6 "$work/main.swift" -o "$work/test"
"$work/test" "$work"
swiftc -swift-version 6 -parse-as-library "$work/HermesKit/Pages/PagesRegex.swift" \
  "$work/HermesKit/Pages/JobSchedule.swift" tests/ios-models/JobInput.swift -o "$work/jobs"
"$work/jobs"
cat tests/ios-models/KanbanInput.swift tests/ios-models/TaskInput.swift > "$work/main.swift"
swiftc -swift-version 6 "$work/cards.swift" "$work/HermesKit/Pages/Tasks/TodoQuickParse.swift" \
  "$work/main.swift" -o "$work/tasks"
"$work/tasks"
swiftc -swift-version 6 -parse-as-library "$work/JSONValue.swift" "$work/HermesKit/Net/AuthorityWire.swift" \
  tests/ios-models/QueuedPrompt.swift -o "$work/queued"
"$work/queued" "$work/windows/src/Hermes.Core/Chat/ConversationGuidance.txt"
swiftc -swift-version 6 -parse-as-library native/PageQuickAction.swift tests/ios-models/PageQuickActions.swift -o "$work/quick-actions"
"$work/quick-actions"
