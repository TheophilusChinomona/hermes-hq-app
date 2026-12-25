import AppIntents
import AppKit
import SwiftUI

@main struct TasksWidgetTest {
  @MainActor static func main() {
    let args = CommandLine.arguments
    let store = WidgetStore(folder: URL(fileURLWithPath: args[1], isDirectory: true))
    let account = args[2], inbox = args[3]
    let now = Date(timeIntervalSince1970: Double(args[4])!)
    func entries(_ view: String?, note: Bool = false, _ other: WidgetStore? = nil) -> [TasksEntry] {
      TasksProvider.entries(view, note: note, now: now, store: other ?? store)
    }
    // What HQ wrote, read back: Today with nothing chosen, and a deleted list goes back to it.
    let today = entries(nil)
    precondition(today[0].state == .live && today[0].view == "Today" && today[0].account == account && today[0].date == now)
    precondition(today.count > 1 && zip(today, today.dropFirst()).allSatisfy { $0.date < $1.date })
    precondition(entries(account + ".0000000000000000")[0].view == "Today" && entries(inbox)[0].view == "Inbox")
    precondition(entries(nil, WidgetStore(folder: store.folder.appendingPathComponent("none")))[0].state == .signedOut)

    // A tick shows at once in every view, once, and only for this gateway's open tasks.
    func row(_ id: String, _ view: String?) -> TasksRow? { entries(view)[0].frame?.sections.flatMap(\.rows).first { $0.id == id } }
    precondition(row("t_1", nil)?.done == nil && row("t_1", nil)?.late == true)
    precondition(store.tick("t_1", account: account, rev: 3) && !store.tick("t_1", account: account, rev: 3))
    precondition(row("t_1", nil)?.done == true && row("t_1", inbox)?.done == true)
    precondition(!store.tick("../x", account: account, rev: 1) && !store.tick("..", account: account, rev: 1) && !store.tick("t_1", account: "0000000000000000", rev: 1))
    // A repeating task's other day is not ticked with it.
    precondition(store.tick("t_2", account: account, rev: 1) && row("t_2", nil)?.done == nil)
    precondition(store.tick("t_2", account: account, rev: 7, due: "2026-11-04") && row("t_2", nil)?.done == true)
    _ = entries(nil, note: true)

    precondition(WidgetStore.link(task: "t_1", account: account)?.absoluteString == "hermes://widget/task?id=t_1&account=" + account)
    precondition(WidgetStore.link(page: "new-task", account: account)?.absoluteString == "hermes://widget/new-task?account=" + account)

    // What fits, as on the iPhone.
    func some(_ id: String, note: String? = nil) -> TasksRow { TasksRow(id: id, rev: 1, title: id, note: note) }
    let frame = TasksFrame(at: 0, count: 7, waiting: 1, sections: [
      TasksSection(title: "Overdue", red: true, rows: [some("a")], more: 0),
      TasksSection(title: "Today", rows: [some("b", note: "Otto finished its part"), some("c"), some("d")], more: 0),
      TasksSection(title: "Next in Home", rows: [some("e"), some("f")], more: 2),
    ], empty: "")
    func pick(_ lines: Int, headings: Bool, notes: Bool) -> (ids: String, titles: [String?], hidden: Int) {
      let made = TasksLayout.pick(frame, lines: lines, headings: headings, notes: notes)
      return (made.sections.flatMap(\.rows).map(\.id).joined(), made.sections.map(\.title), made.hidden)
    }
    precondition(pick(4, headings: false, notes: true) == ("ab", [nil, nil], 6))
    precondition(pick(11, headings: true, notes: true) == ("abcdef", ["Overdue", "Today", "Next in Home"], 2))
    precondition(pick(7, headings: true, notes: true) == ("abc", ["Overdue", "Today"], 5))
    precondition(pick(4, headings: false, notes: false) == ("abc", [nil, nil], 5))

    // Nothing is cut off at any size, and the top line and + stay on screen.
    let full = TasksFrame(at: 0, count: 20, waiting: 2, sections: [TasksSection(rows: (0..<16).map { some("Task \($0)") }, more: 4)], empty: "")
    let notes = TasksFrame(at: 0, count: 9, waiting: 9, sections: [TasksSection(title: "Waiting on You", rows: (0..<9).map { some("Task \($0)", note: "Otto needs you") }, more: 0)], empty: "")
    let mixed = TasksFrame(at: 0, count: 10, waiting: 2, sections: [
      TasksSection(title: "Overdue", red: true, rows: [some("a"), some("b")], more: 0), TasksSection(title: "Today", rows: [some("c"), some("d")], more: 0),
      TasksSection(title: "Waiting on You", rows: [some("e", note: "Otto asks: When?"), some("f", note: "Otto finished its part")], more: 0),
      TasksSection(title: "Next in Home", rows: [some("g"), some("h"), some("i")], more: 6),
    ], empty: "")
    for (family, width, height) in [("small", 170.0, 170.0), ("medium", 364, 170), ("large", 364, 382), ("extraLarge", 748, 382)] {
      for frame in [full, notes, mixed, TasksSample.entry().frame!] {
        let entry = TasksEntry(date: now, state: .live, account: account, view: "Today", frame: frame)
        let view = NSHostingView(rootView: TasksWidgetContent(entry: entry, family: family).padding(16).frame(width: width))
        precondition(view.fittingSize.height <= height, "\(family) needs \(view.fittingSize.height)")
        // With more to show, no widget is left with room for another task and its note.
        let hidden = TasksLayout.pick(frame, lines: TasksLayout.room(family), headings: TasksLayout.headings(family), notes: TasksLayout.notes(family),
                                      cost: family == "small" ? .small : .list).hidden
        precondition(hidden == 0 || height - view.fittingSize.height < 60, "\(family) leaves \(height - view.fittingSize.height)")
        // A widget macOS makes lower draws fewer rows and still cuts nothing.
        let low = NSHostingView(rootView: TasksWidgetContent(entry: entry, family: family, height: height - 52).padding(16).frame(width: width))
        precondition(low.fittingSize.height <= height - 20, "A low \(family) needs \(low.fittingSize.height)")
      }
    }
    print("Verified the Tasks widget")
  }
}
func == (a: (ids: String, titles: [String?], hidden: Int), b: (String, [String?], Int)) -> Bool { a.ids == b.0 && a.titles == b.1 && a.hidden == b.2 }
