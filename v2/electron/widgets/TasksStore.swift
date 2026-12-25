import Foundation

/// The gateways and the views a Tasks widget can show. Written by the app (electron/tasksWidget.ts), read here.
struct TasksIndex: Codable, Equatable {
    enum State: String, Codable { case live, off, needsAddOn, noList, signedOut }
    struct Choice: Codable, Equatable {
        /// "<gateway>.<view>", both hashes.
        var id: String
        var name: String
    }
    struct Account: Codable, Equatable {
        var key: String
        var name: String
        var state: State
        /// Today first, as the page opens.
        var views: [Choice]
        /// View-only: no circle to tick and no New Task.
        var fixed: Bool?
    }
    var version: Int
    /// The gateway a widget shows with nothing chosen.
    var standard: String?
    var accounts: [Account]

    /// A chosen list that was deleted goes back to that gateway's Today, as the page does.
    func find(_ chosen: String?) -> (account: Account, view: Choice?)? {
        let owner = chosen.flatMap { id in accounts.first { id.hasPrefix($0.key + ".") } }
        guard let account = owner ?? accounts.first(where: { $0.key == standard }) ?? accounts.first else { return nil }
        return (account, account.views.first { $0.id == chosen } ?? account.views.first)
    }
}

/// One task, worded by the app.
struct TasksRow: Codable, Equatable, Identifiable {
    var id: String
    var rev: Int
    var title: String
    /// A repeating task's day, for the tick.
    var due: String?
    var when: String?
    var late: Bool?
    var steps: String?
    var repeats: Bool?
    /// 1 high, 2 medium, 3 low.
    var priority: Int?
    var note: String?
    var tone: String?
    var goal: String?
    var fixed: Bool?
    /// Ticked here, its save on the way: drawn ticked and struck where it stands.
    var done: Bool?
}
struct TasksSection: Codable, Equatable {
    var title: String?
    var detail: String?
    var red: Bool?
    var rows: [TasksRow]
    /// Tasks of this group that are not listed here. They count in "+3 more".
    var more: Int
}
/// The view as it stands from `at`, in seconds since 1970.
struct TasksFrame: Codable, Equatable {
    var at: Double
    var count: Int
    var waiting: Int
    var sections: [TasksSection]
    var empty: String
    var total: Int { sections.reduce(0) { $0 + $1.rows.count + $1.more } }
}
struct TasksViewFile: Codable, Equatable {
    var version: Int
    var name: String
    var frames: [TasksFrame]
    func frame(at date: Date) -> TasksFrame? { frames.last { $0.at <= date.timeIntervalSince1970 } ?? frames.first }
}

/// What fits each size, chosen as on the iPhone. A Mac's heading and note are lower than its row, so each counts its own
/// points, and the rows go on until the widget is full.
enum TasksLayout {
    struct Cost {
        var row = 1, heading = 1, note = 1, more = 1
        static let small = Cost(row: 19, more: 17), list = Cost(row: 24, heading: 20, note: 13, more: 18)
    }
    /// The points under the top line. `height` is the widget's inside its margins.
    static func room(_ family: String, height: Double? = nil) -> Int {
        let inside = height ?? (family == "large" || family == "extraLarge" ? 350 : 138)
        return max(0, Int(inside) - (family == "small" ? 30 : 21))
    }
    static func headings(_ family: String) -> Bool { family == "large" || family == "extraLarge" }
    static func notes(_ family: String) -> Bool { family != "small" }

    /// The sections to draw and how many tasks are left for the "+3 more" line, which keeps a line of its own.
    /// A heading is drawn only over a row that fits.
    static func pick(_ frame: TasksFrame, lines: Int, headings: Bool, notes: Bool, cost: Cost = Cost()) -> (sections: [TasksSection], hidden: Int) {
        func fit(_ budget: Int) -> [TasksSection] {
            var left = budget
            var out: [TasksSection] = []
            for section in frame.sections {
                let head = headings && section.title != nil ? cost.heading : 0
                var rows: [TasksRow] = []
                for row in section.rows {
                    let need = cost.row + (notes && row.note != nil ? cost.note : 0) + (rows.isEmpty ? head : 0)
                    guard need <= left else { break }
                    left -= need
                    rows.append(row)
                }
                if rows.isEmpty { break }
                var kept = section
                kept.rows = rows
                kept.more = section.rows.count + section.more - rows.count
                if !headings { kept.title = nil; kept.detail = nil }
                out.append(kept)
                if rows.count < section.rows.count { break }
            }
            return out
        }
        let all = fit(lines)
        if all.reduce(0, { $0 + $1.rows.count }) == frame.total { return (all, 0) }
        let fewer = fit(max(0, lines - cost.more))
        return (fewer, frame.total - fewer.reduce(0) { $0 + $1.rows.count })
    }
}

extension WidgetStore {
    static func validTask(_ id: String) -> Bool {
        id.range(of: #"\A[A-Za-z0-9_.-]{1,128}\z"#, options: .regularExpression) != nil && id.contains { $0 != "." }
    }

    var tasks: TasksIndex? {
        guard let data = read("tasks.json", limit: 1_000_000), let index = try? JSONDecoder().decode(TasksIndex.self, from: data),
              index.version == 1 else { return nil }
        return index
    }
    /// A view with this widget's own ticks on it, so a circle fills at once and stays filled until HQ has saved it.
    func tasksView(_ id: String) -> TasksViewFile? {
        guard Self.valid(id), let data = read("tasks/" + id + ".json", limit: 2_000_000),
              var view = try? JSONDecoder().decode(TasksViewFile.self, from: data), view.version == 1 else { return nil }
        let ticks = ticked(String(id.prefix(16)))
        guard !ticks.isEmpty else { return view }
        for at in view.frames.indices { for part in view.frames[at].sections.indices { for spot in view.frames[at].sections[part].rows.indices {
            let row = view.frames[at].sections[part].rows[spot]
            // A repeating task's next day is a new one to tick.
            guard let revs = ticks[row.id], row.repeats != true || revs.contains(row.rev) else { continue }
            view.frames[at].sections[part].rows[spot].done = true
        } } }
        return view
    }
    /// The tasks ticked here that HQ hasn't finished, with the revisions they were ticked on.
    private func ticked(_ account: String) -> [String: Set<Int>] {
        var found: [String: Set<Int>] = [:]
        for file in (try? FileManager.default.contentsOfDirectory(atPath: folder.appendingPathComponent("ticks").path)) ?? [] {
            guard file.hasPrefix(account + "."), file.hasSuffix(".json") else { continue }
            let name = file.dropFirst(account.count + 1).dropLast(5)
            guard let dot = name.lastIndex(of: "."), let rev = Int(name[name.index(after: dot)...]) else { continue }
            found[String(name[..<dot]), default: []].insert(rev)
        }
        return found
    }
    private struct Tick: Codable { var at: Double; var due: String? }
    /// Leaves a note for HQ to finish this task. A second tap adds nothing, and never replaces a note HQ is working on.
    @discardableResult
    func tick(_ task: String, account: String, rev: Int, due: String? = nil, at: Date = Date()) -> Bool {
        guard Self.validTask(task), rev >= 0, tasks?.accounts.contains(where: { $0.key == account && $0.state == .live && $0.fixed != true }) == true,
              let data = try? JSONEncoder().encode(Tick(at: at.timeIntervalSince1970, due: due)) else { return false }
        let file = folder.appendingPathComponent("ticks/\(account).\(task).\(rev).json")
        return (try? data.write(to: file, options: .withoutOverwriting)) != nil
    }

    /// A Tasks widget is on the desktop. HQ writes the lists only then.
    func wantTasks(missing: Bool) {
        struct Wanted: Codable { var at: Double }
        let now = Date().timeIntervalSince1970
        if !missing, let data = read("tasks/wanted.json", limit: 4096), let kept = try? JSONDecoder().decode(Wanted.self, from: data),
           abs(now - kept.at) < 3600 { return }
        guard let data = try? JSONEncoder().encode(Wanted(at: now)) else { return }
        try? data.write(to: folder.appendingPathComponent("tasks/wanted.json"), options: .atomic)
    }

    static func link(task id: String, account: String) -> URL? {
        validTask(id) ? URL(string: "hermes://widget/task?id=\(id)&account=\(account)") : nil
    }
    static func link(page: String, account: String) -> URL? { URL(string: "hermes://widget/\(page)?account=\(account)") }
}
