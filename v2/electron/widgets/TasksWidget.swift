import AppIntents
import AppKit
import SwiftUI
import WidgetKit

// Your Tasks on the desktop or in Notification Center, in the order and words of the iPhone's widget. HQ writes every
// row while it is open, with a frame for each time the words change in the next two days. This extension only draws
// them. A ticked circle leaves a note that HQ finishes. A row opens its task, and + opens New Task in HQ.

struct TasksChoice: AppEntity {
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "View")
    static let defaultQuery = TasksChoiceQuery()
    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct TasksChoiceQuery: EntityQuery {
    private func accounts() -> [TasksIndex.Account] { WidgetStore.shared?.tasks?.accounts.filter { $0.state == .live } ?? [] }
    func entities(for identifiers: [String]) async throws -> [TasksChoice] {
        let all = accounts().flatMap(\.views)
        return identifiers.compactMap { id in all.first { $0.id == id }.map { TasksChoice(id: $0.id, name: $0.name) } }
    }
    /// By gateway when there are several.
    func suggestedEntities() async throws -> IntentItemCollection<TasksChoice> {
        let rows = accounts().map { ($0.name, $0.views.map { TasksChoice(id: $0.id, name: $0.name) }) }
        if rows.count <= 1 { return IntentItemCollection(items: rows.first?.1 ?? []) }
        return IntentItemCollection(sections: rows.map { IntentItemSection(LocalizedStringResource("\($0.0)"), items: $0.1) })
    }
    // No default: a widget left unchosen follows Today.
}

struct TasksWidgetIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Tasks"
    static let description = IntentDescription("Choose what this widget shows. With nothing chosen it shows Today.")
    @Parameter(title: "Show") var view: TasksChoice?
}

struct TaskCheckOffIntent: AppIntent {
    static let title: LocalizedStringResource = "Mark Task Done"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
    @Parameter(title: "Task") var task: String
    @Parameter(title: "Account") var account: String
    @Parameter(title: "Revision") var revision: Int
    @Parameter(title: "Due") var due: String?
    init() {}
    init(task: String, account: String, revision: Int, due: String?) {
        self.task = task
        self.account = account
        self.revision = revision
        self.due = due
    }
    func perform() async throws -> some IntentResult {
        WidgetStore.shared?.tick(task, account: account, rev: revision, due: due)
        // The tapped widget draws itself again. This is for another one that shows the same task.
        WidgetCenter.shared.reloadTimelines(ofKind: TasksWidget.kind)
        return .result()
    }
}

struct TasksEntry: TimelineEntry {
    let date: Date
    var state: TasksIndex.State
    var account = ""
    var view = ""
    var frame: TasksFrame?
    var fixed = false
    /// The gallery's made-up list.
    var sample = false
}

struct TasksProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> TasksEntry { TasksSample.entry() }

    func snapshot(for configuration: TasksWidgetIntent, in context: Context) async -> TasksEntry {
        let entry = Self.entries(configuration.view?.id, note: !context.isPreview)[0]
        // The gallery shows the real list when there is one, and never an empty state.
        return context.isPreview && entry.state != .live ? TasksSample.entry() : entry
    }

    func timeline(for configuration: TasksWidgetIntent, in context: Context) async -> Timeline<TasksEntry> {
        // HQ reloads the widget when the list changes. Coming back now and then says that it is still placed.
        Timeline(entries: Self.entries(configuration.view?.id, note: true), policy: .after(.now + 6 * 3600))
    }

    /// One entry for each frame of the chosen view, the first from now.
    static func entries(_ chosen: String?, note: Bool, now: Date = Date(), store: WidgetStore? = .shared) -> [TasksEntry] {
        guard let store, let (account, choice) = store.tasks?.find(chosen) else {
            if note { store?.wantTasks(missing: true) }
            return [TasksEntry(date: now, state: .signedOut)]
        }
        let view = choice.flatMap { store.tasksView($0.id) }
        if note { store.wantTasks(missing: view == nil) }
        guard account.state == .live else { return [TasksEntry(date: now, state: account.state, account: account.key)] }
        guard let choice, let view, let first = view.frame(at: now) else { return [TasksEntry(date: now, state: .noList, account: account.key)] }
        return ([first] + view.frames.filter { $0.at > max(now.timeIntervalSince1970, first.at) }).map {
            TasksEntry(date: max(now, Date(timeIntervalSince1970: $0.at)), state: .live, account: account.key,
                       view: choice.name, frame: $0, fixed: account.fixed == true)
        }
    }
}

struct TasksWidget: Widget {
    nonisolated static let kind = "hq.tasks"
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: Self.kind, intent: TasksWidgetIntent.self, provider: TasksProvider()) { TasksWidgetView(entry: $0) }
            .configurationDisplayName("Tasks")
            .description("Your Tasks from HQ: what’s due, and what your bots have ready for you.")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge])
    }
}

struct TasksWidgetView: View {
    let entry: TasksEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        GeometryReader { inside in
            TasksWidgetContent(entry: entry, family: TileWidgetProvider.name(family), height: inside.size.height)
                .frame(width: inside.size.width, height: inside.size.height)
        }
            .widgetURL(entry.state == .live ? WidgetStore.link(page: "tasks", account: entry.account) : URL(string: "hermes://widget/open"))
            .containerBackground(for: .widget) { Color(nsColor: .windowBackgroundColor) }
    }
}

struct TasksWidgetContent: View {
    let entry: TasksEntry
    let family: String
    var height: Double?

    var body: some View {
        switch entry.state {
        case .live:
            if let frame = entry.frame {
                if family == "small" { TasksSmallView(entry: entry, frame: frame, height: height) }
                else { TasksListView(entry: entry, frame: frame, family: family, height: height) }
            }
        case .off: TileQuietView(symbol: "checklist", title: String(localized: "Tasks Is Off"), line: String(localized: "Turn it on in HQ’s Settings"))
        case .needsAddOn:
            TileQuietView(symbol: "puzzlepiece.extension", title: String(localized: "Update the Add-on"),
                          line: String(localized: "Tasks needs a newer add-on on your computer"))
        case .noList: TileQuietView(symbol: "checklist", title: String(localized: "Tasks"), line: String(localized: "Open HQ to see your list"))
        case .signedOut: TileQuietView(symbol: "app.badge", title: String(localized: "Open HQ"), line: nil)
        }
    }
}

enum TasksInk {
    private static func shade(_ light: NSColor, _ dark: NSColor) -> Color {
        Color(nsColor: NSColor(name: nil) { $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light })
    }
    /// Words in orange, red and green are deeper in light, where the system's own are too faint to read.
    static let orange = shade(NSColor(srgbRed: 0.72, green: 0.33, blue: 0, alpha: 1), .systemOrange)
    static let red = shade(NSColor(srgbRed: 0.84, green: 0, blue: 0.08, alpha: 1), .systemRed)
    static let green = shade(NSColor(srgbRed: 0.11, green: 0.50, blue: 0.22, alpha: 1), NSColor(srgbRed: 0.19, green: 0.82, blue: 0.35, alpha: 1))
    static let amber = shade(NSColor(srgbRed: 0.93, green: 0.58, blue: 0, alpha: 1), NSColor(srgbRed: 1, green: 0.70, blue: 0.20, alpha: 1))

    static func tone(_ name: String?) -> Color { name == "ready" ? green : name == "needsYou" ? orange : .secondary }
    static func circle(_ row: TasksRow) -> Color {
        if row.done == true { return .accentColor }
        switch row.priority {
        case 1: return red
        case 2: return amber
        case 3: return .accentColor
        default: return Color(nsColor: .tertiaryLabelColor)
        }
    }
    static func goal(_ name: String?) -> Color? {
        ["blue": .blue, "green": .green, "orange": .orange, "red": .red, "purple": .purple, "pink": .pink, "teal": .teal,
         "yellow": .yellow, "gray": .gray][name ?? ""]
    }
}

/// Small: the count that matters, then the top three tasks. A click opens Tasks.
struct TasksSmallView: View {
    let entry: TasksEntry
    let frame: TasksFrame
    var height: Double?

    var body: some View {
        let picked = TasksLayout.pick(frame, lines: TasksLayout.room("small", height: height), headings: false, notes: false, cost: .small)
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text(verbatim: "\(frame.waiting > 0 ? frame.waiting : frame.count)")
                    .font(.system(.title, design: .rounded).weight(.bold))
                    .foregroundStyle(frame.waiting > 0 ? TasksInk.orange : Color.accentColor).widgetAccentable()
                Group {
                    if frame.waiting > 0 { Text("Waiting on You") } else if frame.count == 0 { Text("All Done") } else { Text(entry.view) }
                }.font(.subheadline.weight(.semibold)).lineLimit(2).minimumScaleFactor(0.8)
            }
            if picked.sections.isEmpty {
                Spacer(minLength: 0)
                Text(frame.empty).font(.caption).foregroundStyle(.secondary).lineLimit(3)
            } else {
                ForEach(picked.sections.flatMap(\.rows)) { row in
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Image(systemName: row.done == true ? "checkmark.circle.fill" : "circle")
                            .font(.caption2).foregroundStyle(TasksInk.circle(row)).accessibilityHidden(true)
                        Text(row.title).font(.callout).strikethrough(row.done == true)
                            .foregroundStyle(row.done == true ? .secondary : .primary).lineLimit(1).privacySensitive()
                    }
                }
                if picked.hidden > 0 { Text("+\(picked.hidden) more").font(.caption2).foregroundStyle(.secondary) }
            }
            Spacer(minLength: 0)
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// Medium and larger: the view's name and count with +, then as many rows as fit, each with its circle.
/// Words inside a link need a colour of their own, or macOS draws them in the accent colour.
struct TasksListView: View {
    let entry: TasksEntry
    let frame: TasksFrame
    let family: String
    var height: Double?

    var body: some View {
        let picked = TasksLayout.pick(frame, lines: TasksLayout.room(family, height: height), headings: TasksLayout.headings(family),
                                      notes: TasksLayout.notes(family), cost: .list)
        VStack(alignment: .leading, spacing: 4) {
            top
            if picked.sections.isEmpty {
                VStack(spacing: 4) {
                    Image(systemName: "checkmark.circle").font(.title2).foregroundStyle(.tint).widgetAccentable().accessibilityHidden(true)
                    Text("All Done").font(.headline)
                    Text(frame.empty).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center).lineLimit(2)
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ForEach(picked.sections.indices, id: \.self) { at in
                    let section = picked.sections[at]
                    if let title = section.title {
                        HStack(spacing: 4) {
                            Text(title).fontWeight(.semibold).foregroundStyle(section.red == true ? TasksInk.red : Color.secondary)
                            if let detail = section.detail { Text(detail).foregroundStyle(.secondary) }
                            // The group's own count, whether or not every row fits.
                            Text(verbatim: "\(section.rows.count + section.more)").foregroundStyle(.secondary)
                        }.font(.subheadline).padding(.top, 2)
                    }
                    ForEach(section.rows) { TasksRowView(row: $0, entry: entry) }
                }
                if picked.hidden > 0 { Text("+\(picked.hidden) more").font(.subheadline).foregroundStyle(.secondary).padding(.leading, 26) }
                Spacer(minLength: 0)
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var top: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            TasksLink(to: entry.sample ? nil : WidgetStore.link(page: "tasks", account: entry.account)) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(entry.view).font(.headline).foregroundStyle(Color.primary).lineLimit(1)
                    Text(verbatim: "\(frame.count)").font(.headline).foregroundStyle(Color.secondary)
                    if frame.waiting > 0 {
                        Text("· \(frame.waiting) Waiting on You").font(.subheadline.weight(.medium)).foregroundStyle(TasksInk.orange).lineLimit(1)
                    }
                }
            }
            Spacer(minLength: 0)
            if !entry.fixed {
                TasksLink(to: entry.sample ? nil : WidgetStore.link(page: "new-task", account: entry.account)) {
                    Image(systemName: "plus.circle.fill").font(.title3).foregroundStyle(.tint).widgetAccentable().accessibilityLabel("New Task")
                }
            }
        }
    }
}

private struct TasksLink<Label: View>: View {
    let to: URL?
    @ViewBuilder let label: Label
    var body: some View {
        if let to { Link(destination: to) { label } } else { label }
    }
}

/// One task: the circle that ticks it, its name with its marks, the Bot's line in its colour, and the date at the end.
struct TasksRowView: View {
    @Environment(\.redactionReasons) private var redaction
    let row: TasksRow
    let entry: TasksEntry

    var body: some View {
        let done = row.done == true
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Button(intent: TaskCheckOffIntent(task: row.id, account: entry.account, revision: row.rev, due: row.due)) {
                Image(systemName: done ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 16, weight: (row.priority ?? 0) > 0 && !done ? .regular : .light))
                    .foregroundStyle(TasksInk.circle(row)).frame(width: 18, height: 18).contentShape(Rectangle())
                    .contentTransition(.symbolEffect(.replace))
            }
            .buttonStyle(.plain)
            .disabled(done || entry.sample || entry.fixed || row.fixed == true)
            .accessibilityLabel(checkLabel(done))
            .privacySensitive()
            TasksLink(to: entry.sample ? nil : WidgetStore.link(task: row.id, account: entry.account)) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    VStack(alignment: .leading, spacing: 1) {
                        title(done).lineLimit(1).privacySensitive()
                        if let note = row.note { Text(note).font(.subheadline).foregroundStyle(TasksInk.tone(row.tone)).lineLimit(1).privacySensitive() }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                    if let goal = TasksInk.goal(row.goal) {
                        Image(systemName: "target").font(.system(size: 10, weight: .semibold)).foregroundStyle(done ? Color.gray : goal).accessibilityHidden(true)
                    }
                    if let when = row.when {
                        Text(when).font(.subheadline).monospacedDigit().foregroundStyle(row.late == true && !done ? TasksInk.red : Color.secondary)
                            .lineLimit(1).fixedSize()
                    }
                }.contentShape(Rectangle())
            }
        }.frame(minHeight: 20)
    }

    /// The name, then small and grey: steps done of all, and the repeat mark.
    private func title(_ done: Bool) -> Text {
        var line = Text(row.title).font(.body).foregroundStyle(done ? Color.secondary : Color.primary).strikethrough(done)
        if let steps = row.steps {
            line = line + Text(verbatim: "\u{00A0}\u{00A0}") + Text(Image(systemName: "checklist")).font(.caption).foregroundStyle(Color.secondary)
                + Text(verbatim: "\u{00A0}" + steps).font(.caption).monospacedDigit().foregroundStyle(Color.secondary)
        }
        if row.repeats == true { line = line + Text(verbatim: "\u{00A0}\u{00A0}") + Text(Image(systemName: "repeat")).font(.caption).foregroundStyle(Color(nsColor: .tertiaryLabelColor)) }
        return line
    }

    /// A hidden widget never says a task's name or its priority.
    private func checkLabel(_ done: Bool) -> Text {
        let action = done ? String(localized: "Done") : String(localized: "Mark Done")
        guard redaction.isEmpty else { return Text(action) }
        var parts = [action, row.title]
        switch row.priority {
        case 1: parts.append(String(localized: "High priority"))
        case 2: parts.append(String(localized: "Medium priority"))
        case 3: parts.append(String(localized: "Low priority"))
        default: break
        }
        return Text(parts.joined(separator: ", "))
    }
}

/// The gallery before HQ has written a list: made-up tasks.
enum TasksSample {
    static func entry() -> TasksEntry {
        let late = TasksRow(id: "s1", rev: 0, title: String(localized: "Renew the parking permit"), when: String(localized: "Yesterday"), late: true, priority: 1)
        let clothes = TasksRow(id: "s2", rev: 0, title: String(localized: "Pick up the dry cleaning"),
                               when: Calendar.current.date(bySettingHour: 17, minute: 0, second: 0, of: .now)?.formatted(date: .omitted, time: .shortened))
        let offsite = TasksRow(id: "s3", rev: 0, title: String(localized: "Plan the team offsite"), steps: "1/3",
                               note: String(localized: "Otto finished its part"), tone: "ready")
        let plants = TasksRow(id: "s4", rev: 0, title: String(localized: "Water the plants"), repeats: true)
        let frame = TasksFrame(at: 0, count: 4, waiting: 1, sections: [
            TasksSection(title: String(localized: "Overdue"), red: true, rows: [late], more: 0),
            TasksSection(title: String(localized: "Today"), rows: [clothes, plants], more: 0),
            TasksSection(title: String(localized: "Waiting on You"), rows: [offsite], more: 0),
        ], empty: "")
        return TasksEntry(date: .now, state: .live, view: String(localized: "Today"), frame: frame, sample: true)
    }
}
