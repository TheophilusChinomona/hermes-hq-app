import AppIntents
import Foundation
import UniformTypeIdentifiers

#if canImport(GeoToolbox)
  import GeoToolbox
#endif

// HQ as a reminders app to Siri, as on iPhone. A plain request with a date, a list, a place or a photo becomes a task
// of your own in Tasks. macOS 27 offers these schemas; older versions keep the Add Task phrases.

/// What a reminder's fields become. The desktop checks them again before anything is saved.
enum ReminderTaskFields {
  static func make(
    title: String, note: String?, flagged: Bool?, tags: [String], urls: [URL], due: DateComponents?,
    repeats: String?, place: String? = nil, arriving: Bool = true, section: String? = nil,
    calendar: Calendar = .current, now: Date = Date()
  ) -> MacFields {
    var notes = (note ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let links = urls.map(\.absoluteString).filter { !$0.isEmpty && !notes.contains($0) }
    // Tasks has no place alerts: a reminder's place stays in words.
    let spot = place?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let extra = links + (spot.isEmpty ? [] : [(arriving ? "When arriving at " : "When leaving ") + spot])
    if !extra.isEmpty { notes = ([notes].filter { !$0.isEmpty } + extra).joined(separator: "\n") }
    var fields: MacFields = [
      "title": title.trimmingCharacters(in: .whitespacesAndNewlines), "who": "me",
    ]
    if !notes.isEmpty { fields["notes"] = notes }
    if let day = self.due(due, calendar: calendar, now: now) {
      fields["due"] = day
      if let repeats {
        fields["repeat"] = repeats
        if day.count > 10 { fields["timezone"] = zone(due, calendar).identifier }
      }
    }
    if flagged == true { fields["priority"] = 1 }  // flagged: high
    let kept = tags.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    if !kept.isEmpty { fields["tags"] = kept.prefix(10).map { String($0.prefix(30)) } }
    if let section, !section.isEmpty { fields["list"] = section }
    return fields
  }

  private static func zone(_ components: DateComponents?, _ calendar: Calendar) -> TimeZone {
    components?.timeZone ?? components?.calendar?.timeZone ?? calendar.timeZone
  }

  /// A day ("2026-11-25") without an hour, a moment with one. Nil when it names no day.
  static func due(_ components: DateComponents?, calendar: Calendar = .current, now: Date = Date())
    -> String?
  {
    guard let components, components.day != nil || components.weekday != nil || components.hour != nil
    else { return nil }
    var calendar = components.calendar ?? calendar
    calendar.timeZone = zone(components, calendar)
    var day = components
    day.calendar = nil
    day.timeZone = nil
    let date: Date?
    if day.year == nil || day.month == nil || day.day == nil {
      // "Wednesday", "at 5": the next such moment from now.
      date = calendar.nextDate(after: now, matching: day, matchingPolicy: .nextTime)
    } else {
      date = calendar.date(from: day)
    }
    return date.map { wire($0, timed: components.hour != nil, calendar: calendar) }
  }

  static func wire(_ date: Date, timed: Bool, calendar: Calendar) -> String {
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.calendar = Calendar(identifier: .gregorian)
    format.timeZone = calendar.timeZone
    format.dateFormat = timed ? "yyyy-MM-dd'T'HH:mm:00xxx" : "yyyy-MM-dd"
    return format.string(from: date)
  }

  static func components(_ due: String?, calendar: Calendar = .current) -> DateComponents? {
    guard let due, let parsed = try? MacDate.read(due) else { return nil }
    let units: Set<Calendar.Component> =
      parsed.timed ? [.year, .month, .day, .hour, .minute] : [.year, .month, .day]
    return calendar.dateComponents(units, from: parsed.date)
  }

  /// A repeat the Tasks list can keep. Nil for any other.
  static func repeats(_ frequency: String, interval: Int, weekdays: Set<Int>) -> String? {
    guard interval == 1 else { return nil }
    switch frequency {
    case "daily", "monthly", "yearly": return frequency
    case "weekly": return weekdays == [2, 3, 4, 5, 6] ? "weekdays" : "weekly"
    default: return nil
    }
  }

  /// Attached images, copied without their location and small enough for a task. One that can't be used is left out
  /// and counted: the reminder matters more than its picture.
  static func archive(_ images: [IntentFile], title: String, folder: URL) async -> (path: String?, left: Int) {
    var copies: [SharePayload] = []
    for (index, image) in images.enumerated() where copies.count < 10 {
      let type = image.type ?? .jpeg
      let name = image.filename.isEmpty ? "image-\(index + 1).jpg" : image.filename
      guard let staged = try? SharePayload.stage(image.data, to: folder, proposed: name, type: type),
        let copy = try? await staged.prepared(as: type), copy.bytes <= 10 * 1024 * 1024
      else { continue }
      copies.append(copy)
    }
    guard !copies.isEmpty,
      let path = try? SharePayload.write(message: title, files: copies, folder: folder, ticket: UUID()).path
    else { return (nil, images.count) }
    return (path, images.count - copies.count)
  }
}

/// Siri cannot ask which gateway. The window used last answers, when it has Tasks.
@MainActor enum ReminderTasks {
  static func call(_ command: String, _ args: MacFields = [:], seconds: Int = 35) async throws
    -> ShortcutAnswer
  {
    let gateways = try await ShortcutInbox.shared.call("gateways")
    var fields = args
    fields["gateway"] = gateways.preferred
    return try await ShortcutInbox.shared.call(command, fields, seconds: seconds)
  }
}

#if canImport(GeoToolbox)

  // MARK: The one list and your own sections in it

  @available(macOS 27.0, *)
  @AppEnum(schema: .reminders.listType)
  enum HQReminderListType: String {
    case standard
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [.standard: "Standard"]
  }

  @available(macOS 27.0, *)
  @AppEntity(schema: .reminders.list)
  struct HQReminderList {
    static let defaultQuery = HQReminderListQuery()
    static let tasks = HQReminderList(id: "tasks", name: "Tasks", type: .standard)

    let id: String
    var name: String
    var type: HQReminderListType
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }

    init(id: String, name: String, type: HQReminderListType) {
      self.id = id
      self.name = name
      self.type = type
    }
  }

  @available(macOS 27.0, *)
  struct HQReminderListQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [HQReminderList] {
      identifiers.contains(HQReminderList.tasks.id) ? [.tasks] : []
    }
    func suggestedEntities() async throws -> [HQReminderList] { [.tasks] }
    func entities(matching string: String) async throws -> [HQReminderList] { [.tasks] }
  }

  @available(macOS 27.0, *)
  @AppEntity(schema: .reminders.section)
  struct HQReminderSection {
    static let defaultQuery = HQReminderSectionQuery()

    let id: String
    var name: String
    var list: HQReminderList
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }

    init(id: String, name: String) {
      self.id = id
      self.name = name
      self.list = .tasks
    }
  }

  @available(macOS 27.0, *)
  struct HQReminderSectionQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [HQReminderSection] {
      let all = try await Self.all()
      return identifiers.compactMap { id in all.first { $0.id == id } }
    }
    func suggestedEntities() async throws -> [HQReminderSection] { try await Self.all() }
    func entities(matching string: String) async throws -> [HQReminderSection] {
      try await Self.all().filter { $0.name.localizedCaseInsensitiveContains(string) }
    }
    static func all() async throws -> [HQReminderSection] {
      try await ReminderTasks.call("taskLists").choices.map { HQReminderSection(id: $0.id, name: $0.name) }
    }
  }

  // MARK: Place, kept in words

  @available(macOS 27.0, *)
  @AppEnum(schema: .reminders.locationTriggerEvent)
  enum HQReminderPlaceEvent: String {
    case arrive, depart
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
      .arrive: "Arrive", .depart: "Depart",
    ]
  }

  @available(macOS 27.0, *)
  @AppEntity(schema: .reminders.locationTrigger)
  struct HQReminderPlace {
    static let defaultQuery = HQReminderPlaceQuery()

    let id: String
    var place: PlaceDescriptor
    var event: HQReminderPlaceEvent
    var displayRepresentation: DisplayRepresentation {
      DisplayRepresentation(title: "\(place.commonName ?? "Place")")
    }

    init(id: String, place: PlaceDescriptor, event: HQReminderPlaceEvent) {
      self.id = id
      self.place = place
      self.event = event
    }
  }

  @available(macOS 27.0, *)
  struct HQReminderPlaceQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [HQReminderPlace] { [] }
    func entities(matching string: String) async throws -> [HQReminderPlace] { [] }
  }

  // MARK: The reminder, a task

  @available(macOS 27.0, *)
  @AppEntity(schema: .reminders.reminder)
  struct HQReminder {
    static let defaultQuery = HQReminderQuery()

    let id: String
    var title: String
    var note: AttributedString?
    var tags: Set<String>
    var urls: [URL]
    var dueDate: DateComponents?
    var recurrence: Calendar.RecurrenceRule?
    var isCompleted: Bool
    var isFlagged: Bool?
    var creationDate: Date?
    var completionDate: Date?
    var list: HQReminderList
    var locationTrigger: HQReminderPlace?
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)") }

    init(_ task: ShortcutTask) {
      id = task.id
      title = task.title
      note = task.notes.isEmpty ? nil : AttributedString(task.notes)
      tags = Set(task.tags)
      urls = []
      dueDate = ReminderTaskFields.components(task.due)
      recurrence = nil
      isCompleted = task.done
      isFlagged = task.flagged
      creationDate = (try? MacDate.read(task.created))?.date
      completionDate = (try? MacDate.read(task.finished))?.date
      list = .tasks
      locationTrigger = nil
    }
  }

  @available(macOS 27.0, *)
  struct HQReminderQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [HQReminder] {
      guard !identifiers.isEmpty else { return [] }
      return try await ReminderTasks.call("taskDetails", ["ids": Array(identifiers.prefix(100))]).tasks
        .map(HQReminder.init)
    }
  }

  @available(macOS 27.0, *)
  @AppIntent(schema: .reminders.createReminder)
  struct CreateHQReminderIntent {
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    var title: String
    var list: HQReminderList?
    var note: AttributedString?
    var isFlagged: Bool?
    var images: [IntentFile]
    var tags: Set<String>
    var urls: [URL]
    var dueDate: DateComponents?
    var recurrence: Calendar.RecurrenceRule?
    var locationTrigger: HQReminderPlace?
    var section: HQReminderSection?

    @MainActor func perform() async throws -> some ReturnsValue<HQReminder> {
      let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !name.isEmpty else { throw ShortcutFailure("Give the reminder a title.") }
      var fields = ReminderTaskFields.make(
        title: name, note: note.map { String($0.characters) }, flagged: isFlagged, tags: tags.sorted(),
        urls: urls, due: dueDate, repeats: Self.repeats(recurrence),
        place: locationTrigger?.place.commonName, arriving: locationTrigger?.event != .depart,
        section: section?.id)
      let folder = images.isEmpty ? nil : try? SharePayload.newFolder()
      defer { if let folder { try? FileManager.default.removeItem(at: folder) } }
      if !images.isEmpty {
        var left = images.count
        if let folder {
          let photos = await ReminderTaskFields.archive(images, title: name, folder: folder)
          fields["archive"] = photos.path
          left = photos.left
        }
        fields["message"] = name
        if left > 0 { fields["left"] = left }
      }
      let answer = try await ReminderTasks.call("addTask", fields, seconds: images.isEmpty ? 35 : 120)
      guard let made = answer.tasks.first else { throw ShortcutFailure("Open Tasks to check the result.") }
      return .result(value: HQReminder(made))
    }

    static func repeats(_ rule: Calendar.RecurrenceRule?) -> String? {
      guard let rule, rule.end.occurrences == nil, rule.end.date == nil else { return nil }
      let frequency: String
      switch rule.frequency {
      case .daily: frequency = "daily"
      case .weekly: frequency = "weekly"
      case .monthly: frequency = "monthly"
      case .yearly: frequency = "yearly"
      default: return nil
      }
      let numbers: [Locale.Weekday: Int] = [
        .sunday: 1, .monday: 2, .tuesday: 3, .wednesday: 4, .thursday: 5, .friday: 6, .saturday: 7,
      ]
      let days = Set(
        rule.weekdays.compactMap { weekday -> Int? in
          if case .every(let day) = weekday { return numbers[day] }
          return nil
        })
      return ReminderTaskFields.repeats(frequency, interval: rule.interval, weekdays: days)
    }
  }

#endif
