import Foundation
import EventKit

struct MacDate {
    let date: Date
    let timed: Bool
    var zone: TimeZone?

    static func read(_ value: Any?) throws -> MacDate? {
        guard let value, !(value is NSNull) else { return nil }
        guard let text = value as? String, text.count <= 40,
              text.range(of: #"\A[0-9]{4}-[0-9]{2}-[0-9]{2}(?:[ T][0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,6})?)?(?:Z|[+-][0-9]{2}:?[0-9]{2})?)?\z"#,
                         options: .regularExpression) != nil else { throw MacFailure.input }
        let timed = text.count > 10
        var normalized = text.replacingOccurrences(of: " ", with: "T")
        var format = "yyyy-MM-dd"
        var zone: TimeZone?
        if timed {
            format += "'T'HH:mm"
            if text.dropFirst(16).first == ":" { format += ":ss" }
            if text.contains(".") { format += ".SSSSSS" }
            if normalized.hasSuffix("Z") {
                zone = TimeZone(secondsFromGMT: 0)
                normalized.removeLast()
            } else if let sign = normalized.dropFirst(16).firstIndex(where: { $0 == "+" || $0 == "-" }) {
                let offset = normalized[sign...].dropFirst().filter { $0 != ":" }
                guard let hours = Int(offset.prefix(2)), let minutes = Int(offset.suffix(2)), minutes < 60,
                      let offsetZone = TimeZone(secondsFromGMT: (hours * 3600 + minutes * 60) * (normalized[sign] == "-" ? -1 : 1))
                else { throw MacFailure.input }
                zone = offsetZone
                normalized.removeSubrange(sign...)
            }
        }
        let parser = formatter(format)
        if let zone { parser.timeZone = zone }
        guard let date = parser.date(from: normalized) else { throw MacFailure.input }
        return MacDate(date: date, timed: timed, zone: zone)
    }
    static func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = .current
        formatter.dateFormat = format
        formatter.isLenient = false
        return formatter
    }
    var string: String {
        if !timed { return Self.formatter("yyyy-MM-dd").string(from: date) }
        return ISO8601DateFormatter().string(from: date)
    }
    var components: DateComponents {
        var calendar = Calendar(identifier: .gregorian)
        if let zone { calendar.timeZone = zone }
        var parts = calendar.dateComponents(timed ? [.year,.month,.day,.hour,.minute,.second] : [.year,.month,.day], from: date)
        // Explicit offsets denote an instant. Date-only and local times float.
        if timed { parts.timeZone = zone }
        return parts
    }
    var localDay: Date {
        let parts = components
        let day = DateComponents(year: parts.year, month: parts.month, day: parts.day)
        return Calendar(identifier: .gregorian).date(from: day) ?? date
    }
}

// Allow an edit only for a reminder this Bot has just seen or created on this
// account. No titles, notes, or other reminder contents are kept here.
struct ReminderSelection: Equatable {
    let id: String
    let calendar: String
    let modified: Date?
    let completed: Bool

    static func snapshot(_ row: EKReminder) -> Self {
        Self(id: row.calendarItemIdentifier, calendar: row.calendar.calendarIdentifier,
             modified: row.lastModifiedDate, completed: row.isCompleted)
    }

    func accepts(_ current: Self?, writable: Bool, completing: Bool?) -> Bool {
        writable && self == current && (!completed || completing == false)
    }
}

final class ReminderSelections: @unchecked Sendable {
    static let shared = ReminderSelections()
    private let lock = NSLock()
    private var entries: [(owner: String, selection: ReminderSelection, issued: Date)] = []

    func remember(_ selection: ReminderSelection, owner: String, now: Date = Date()) {
        lock.lock(); defer { lock.unlock() }
        entries.removeAll { ($0.owner == owner && $0.selection.id == selection.id) || now.timeIntervalSince($0.issued) >= 3600 }
        if entries.count >= 1000 { entries.removeFirst(100) }
        entries.append((owner, selection, now))
    }
    func find(_ id: String, owner: String, now: Date = Date()) -> ReminderSelection? {
        lock.lock(); defer { lock.unlock() }
        return entries.last {
            $0.selection.id == id && $0.owner == owner && (0..<3600).contains(now.timeIntervalSince($0.issued))
        }?.selection
    }
}

enum MacEvents {
    private static let priorities = ["high": 1, "medium": 5, "low": 9, "none": 0]
    static func priority(_ n: Int) -> String {
        switch n {
        case 1...4: return "high"
        case 5: return "medium"
        case 6...9: return "low"
        default: return "none"
        }
    }
    static func repeatRule(_ rules: [EKRecurrenceRule]?) -> String? {
        guard let rules, rules.count == 1, let rule = rules.first, rule.interval == 1 else { return nil }
        let days = Set((rule.daysOfTheWeek ?? []).map(\.dayOfTheWeek.rawValue))
        if rule.frequency == .weekly {
            if days.count < 2 { return "weekly" }
            return days == Set(2...6) ? "weekdays" : nil
        }
        guard days.isEmpty else { return nil }
        switch rule.frequency {
        case .daily: return "daily"
        case .monthly: return "monthly"
        case .yearly: return "yearly"
        default: return nil
        }
    }
    private static func due(_ row: EKReminder) -> MacDate? {
        guard let c = row.dueDateComponents, let date = (c.calendar ?? Calendar.current).date(from: c) else { return nil }
        return MacDate(date: date, timed: c.hour != nil || c.minute != nil)
    }
    static func reminder(_ r: EKReminder, importing: Bool = false) -> MacFields {
        var entry: MacFields = ["id": r.calendarItemIdentifier, "title": String((r.title ?? "").prefix(500)),
                                "list": r.calendar?.title ?? "", "completed": r.isCompleted, "priority": priority(r.priority)]
        entry["due"] = due(r)?.string
        if let notes = r.notes, !notes.isEmpty { entry["notes"] = String(notes.prefix(importing ? 12000 : 1000)) }
        if let time = r.completionDate { entry["completed_at"] = MacDate(date: time, timed: true).string }
        if importing { entry["repeat"] = repeatRule(r.recurrenceRules) }
        return entry
    }
    static func event(_ r: EKEvent) -> MacFields {
        var entry: MacFields = ["id": r.eventIdentifier ?? r.calendarItemIdentifier,
                                 "title": String((r.title ?? "").prefix(500)),
                                 "start": MacDate(date: r.startDate, timed: !r.isAllDay).string,
                                 "end": MacDate(date: r.endDate, timed: !r.isAllDay).string,
                                 "all_day": r.isAllDay, "calendar": r.calendar?.title ?? ""]
        entry["notes"] = r.notes.map { String($0.prefix(500)) }
        entry["location"] = r.location.map { String($0.prefix(500)) }
        return entry
    }
    private static func fetch(_ store: EKEventStore, calendars: [EKCalendar]?, includeCompleted: Bool) async throws -> [EKReminder] {
        let predicate = includeCompleted ? store.predicateForReminders(in: calendars) :
            store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: calendars)
        return try await withCheckedThrowingContinuation { next in
            store.fetchReminders(matching: predicate) { found in
                if let found { next.resume(returning: found) }
                else { next.resume(throwing: MacFailure.missing) }
            }
        }
    }
    static func importPage(offset: Int) async throws -> MacFields {
        guard offset >= 0 else { throw MacFailure.input }
        let store = EKEventStore()
        let rows = try await fetch(store, calendars: nil, includeCompleted: false)
            .filter { !$0.isCompleted && !($0.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .sorted { $0.calendarItemIdentifier < $1.calendarItemIdentifier }
        let values = rows.dropFirst(offset).prefix(50).map { reminder($0, importing: true) }
        return ["items": values, "total": rows.count]
    }
    static func targets<T>(_ all: [T], name: String?, title: (T) -> String) throws -> [T] {
        guard let name else { return all }
        let matches = all.filter { title($0).localizedCaseInsensitiveCompare(name) == .orderedSame }
        guard matches.count == 1 else { throw MacFailure.missing }
        return matches
    }
    private static func target(_ store: EKEventStore, _ kind: EKEntityType, _ name: String?) throws -> [EKCalendar] {
        try targets(store.calendars(for: kind), name: name) { $0.title }
    }

    static func range(_ args: MacFields, now: Date = Date()) throws -> Range<Date> {
        let start = try MacDate.read(args["start"])?.date ?? now
        let calendar = Calendar(identifier: .gregorian)
        guard let week = calendar.date(byAdding: .day, value: 7, to: start),
              let cap = calendar.date(byAdding: .day, value: 62, to: start) else { throw MacFailure.input }
        let end = min(try MacDate.read(args["end"])?.date ?? week, cap)
        guard start < end else { throw MacFailure.input }
        return start..<end
    }

    struct ReminderFilter {
        let after: Date?
        let before: Date?
        let includeCompleted: Bool

        init(_ args: MacFields) throws {
            after = try MacDate.read(args["due_after"])?.date
            before = try MacDate.read(args["due_before"])?.date
            includeCompleted = try args.flag("include_completed") ?? false
            if let after, let before, after >= before { throw MacFailure.input }
        }
        func includes(completed: Bool, due: Date?) -> Bool {
            guard includeCompleted || !completed else { return false }
            if after == nil && before == nil { return true }
            guard let due else { return false }
            return due >= (after ?? .distantPast) && due < (before ?? .distantFuture)
        }
    }

    static func list(_ op: String, _ args: MacFields, device: String) async throws -> MacFields {
        let search = try args.optional("search") ?? ""
        let limit = args.limit(50, 100)
        func matches(_ words: String?...) -> Bool {
            search.isEmpty || words.contains { $0?.localizedCaseInsensitiveContains(search) == true }
        }
        if op == "calendar.list" {
            let window = try range(args)
            let name = try args.optional("calendar")
            let store = EKEventStore()
            let calendars = try target(store, .event, name)
            let ids = Set(calendars.map(\.calendarIdentifier))
            guard !ids.isEmpty else { return MacService.list("events", [], limit: limit, extra: ["calendars": []]) }
            let predicate = store.predicateForEvents(withStart: window.lowerBound, end: window.upperBound, calendars: calendars)
            let events = store.events(matching: predicate).filter {
                guard let calendar = $0.calendar, ids.contains(calendar.calendarIdentifier) else { return false }
                return $0.startDate < window.upperBound && $0.endDate > window.lowerBound && matches($0.title, $0.location, $0.notes)
            }.sorted { $0.startDate < $1.startDate }
            return MacService.list("events", events.prefix(limit+1).map(event), limit: limit,
                                   extra: ["calendars": calendars.prefix(200).map(\.title)])
        }
        let filter = try ReminderFilter(args)
        let name = try args.optional("list")
        let store = EKEventStore()
        let calendars = try target(store, .reminder, name)
        let ids = Set(calendars.map(\.calendarIdentifier))
        guard !ids.isEmpty else { return MacService.list("reminders", [], limit: limit, extra: ["lists": []]) }
        let reminders = try await fetch(store, calendars: calendars, includeCompleted: filter.includeCompleted)
        try Task.checkCancellation()
        let selected = reminders.filter { row in
            guard let calendar = row.calendar, ids.contains(calendar.calendarIdentifier),
                  matches(row.title, row.notes) else { return false }
            return filter.includes(completed: row.isCompleted, due: due(row)?.date)
        }.sorted { (due($0)?.date ?? .distantFuture) < (due($1)?.date ?? .distantFuture) }
        let result = MacService.list("reminders", selected.prefix(limit+1).map { reminder($0) }, limit: limit,
                                     extra: ["lists": calendars.prefix(200).map(\.title)])
        for row in selected.prefix(result["count"] as? Int ?? 0) {
            ReminderSelections.shared.remember(.snapshot(row), owner: device)
        }
        return result
    }

    struct EventPlan {
        let start: Date
        let end: Date
        let allDay: Bool
        let zone: TimeZone?
        let calendar: String?
        let title: String

        init(_ args: MacFields) throws {
            title = try args.required("title", max: 200)
            calendar = try args.optional("calendar")
            guard let begin = try MacDate.read(args["start"]) else { throw MacFailure.input }
            let finish = try MacDate.read(args["end"])
            allDay = try args.flag("all_day") ?? !begin.timed
            if allDay {
                start = begin.localDay
                let last = finish?.localDay ?? start
                // EventKit uses an exclusive all-day end. Calendar arithmetic
                // keeps midnight on both sides of a daylight-saving change.
                guard last >= start,
                      let next = Calendar(identifier: .gregorian).date(byAdding: .day, value: 1, to: start)
                else { throw MacFailure.input }
                end = last == start ? next : last
                zone = nil
            } else {
                start = begin.date
                end = finish?.date ?? start.addingTimeInterval(3600)
                zone = begin.zone
            }
            guard end > start else { throw MacFailure.input }
        }
    }

    struct ReminderPlan {
        let id: String?
        let list: String?
        let title: String?
        let notes: String?
        let due: DateComponents?
        let setDue: Bool
        let priority: Int?
        let completed: Bool?

        init(_ args: MacFields, updating: Bool) throws {
            id = updating ? try args.required("id") : nil
            list = try args.optional("list")
            title = try args.optional("title", max: 200)
            if let value = args["notes"] {
                guard let text = value as? String, text.count <= 2000 else { throw MacFailure.input }
                notes = text
            } else { notes = nil }
            setDue = args["due"] != nil
            due = try MacDate.read(args["due"])?.components
            completed = try args.flag("completed")
            if let key = try args.optional("priority") {
                guard let value = priorities[key] else { throw MacFailure.input }
                priority = value
            } else { priority = nil }
            if updating {
                guard list == nil, title != nil || notes != nil || setDue || priority != nil || completed != nil
                else { throw MacFailure.input }
            } else if title == nil || completed != nil || (setDue && due == nil) { throw MacFailure.input }
        }
    }

    static func change(_ op: String, _ args: MacFields, read: Bool, device: String, expires: Date) throws -> MacFields {
        if op == "calendar.create" {
            let plan = try EventPlan(args)
            let store = EKEventStore()
            let item = EKEvent(eventStore: store)
            item.title = plan.title
            item.isAllDay = plan.allDay
            item.timeZone = plan.zone
            item.startDate = plan.start
            item.endDate = plan.end
            item.notes = args.value("notes", max: 2000)
            item.location = args.value("location")
            if let name = plan.calendar { item.calendar = try target(store, .event, name).first }
            else { item.calendar = store.defaultCalendarForNewEvents }
            guard item.calendar?.allowsContentModifications == true else { throw MacFailure.missing }
            let access = MacService.eventPermission(EKEventStore.authorizationStatus(for: .event), calendar: true)
            guard access == "allowed" || (access == "limited" && !read && plan.calendar == nil) else { throw MacFailure.denied }
            try MacService.checkActive(expires)
            try store.save(item, span: .thisEvent, commit: true)
            let output: MacFields = read ? event(item) : ["id": item.eventIdentifier ?? item.calendarItemIdentifier]
            return ["event": output]
        }
        let plan = try ReminderPlan(args, updating: op == "reminders.update")
        let store = EKEventStore()
        let item: EKReminder
        if let id = plan.id {
            guard let previous = ReminderSelections.shared.find(id, owner: device),
                  let row = store.calendarItem(withIdentifier: id) as? EKReminder,
                  let calendar = row.calendar,
                  store.calendars(for: .reminder).contains(where: { $0.calendarIdentifier == calendar.calendarIdentifier }),
                  previous.accepts(.snapshot(row), writable: calendar.allowsContentModifications, completing: plan.completed)
            else { throw MacFailure.missing }
            item = row
        } else {
            item = EKReminder(eventStore: store)
            if let name = plan.list { item.calendar = try target(store, .reminder, name).first }
            else { item.calendar = store.defaultCalendarForNewReminders() }
        }
        guard item.calendar?.allowsContentModifications == true else { throw MacFailure.missing }
        if let title = plan.title { item.title = title }
        if let notes = plan.notes { item.notes = notes }
        if plan.setDue {
            item.dueDateComponents = plan.due
            if item.startDateComponents == nil { item.startDateComponents = plan.due }
        }
        if let priority = plan.priority { item.priority = priority }
        if let completed = plan.completed { item.isCompleted = completed }
        guard MacService.eventPermission(EKEventStore.authorizationStatus(for: .reminder), calendar: false) == "allowed"
        else { throw MacFailure.denied }
        try MacService.checkActive(expires)
        try store.save(item, commit: true)
        ReminderSelections.shared.remember(.snapshot(item), owner: device)
        let output: MacFields = read ? reminder(item) : ["id": item.calendarItemIdentifier]
        return ["reminder": output]
    }
}
