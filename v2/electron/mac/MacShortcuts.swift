import AppIntents
import Foundation
import UniformTypeIdentifiers

struct ShortcutGateway: AppEntity {
  static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Open gateway")
  static let defaultQuery = ShortcutGatewayQuery()
  let option: ShortcutOption
  var id: String { option.id }
  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(option.name)", subtitle: "\(option.detail)")
  }
}

struct ShortcutGatewayQuery: EntityQuery {
  func suggestedEntities() async throws -> [ShortcutGateway] {
    try await ShortcutInbox.shared.call("gateways").choices.map(ShortcutGateway.init)
  }
  func entities(for identifiers: [String]) async throws -> [ShortcutGateway] {
    guard !identifiers.isEmpty else { return [] }
    let answer = try await ShortcutInbox.shared.call("gateways")
    return try identifiers.map { ShortcutGateway(option: try answer.resolve($0)) }
  }
}

struct ShortcutBot: AppEntity {
  static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Bot")
  static let defaultQuery = ShortcutBotQuery()
  let option: ShortcutOption
  var id: String { option.id }
  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(option.name)", subtitle: "\(option.detail)")
  }
}

extension ShortcutBot {
  static func preferred() async throws -> ShortcutBot? {
    let answer = try await ShortcutInbox.shared.call("bots")
    guard let id = answer.preferred else { return nil }
    return ShortcutBot(option: try answer.resolve(id))
  }
}

struct ShortcutBotQuery: EntityStringQuery {
  func suggestedEntities() async throws -> [ShortcutBot] {
    try await ShortcutInbox.shared.call("bots").choices.map(ShortcutBot.init)
  }
  func entities(for identifiers: [String]) async throws -> [ShortcutBot] {
    guard !identifiers.isEmpty else { return [] }
    let answer = try await ShortcutInbox.shared.call("bots")
    return try identifiers.map { ShortcutBot(option: try answer.resolve($0)) }
  }
  func entities(matching text: String) async throws -> [ShortcutBot] {
    try await suggestedEntities().filter {
      text.isEmpty || $0.option.name.localizedCaseInsensitiveContains(text)
        || $0.option.detail.localizedCaseInsensitiveContains(text)
    }
  }
}

struct ShortcutProject: AppEntity {
  static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Project")
  static let defaultQuery = ShortcutProjectQuery()
  let option: ShortcutOption
  var id: String { option.id }
  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(option.name)", subtitle: "\(option.detail)")
  }
}

struct ShortcutProjectQuery: EntityStringQuery {
  func suggestedEntities() async throws -> [ShortcutProject] {
    try await ShortcutInbox.shared.call("projects").choices.map(ShortcutProject.init)
  }
  func entities(for identifiers: [String]) async throws -> [ShortcutProject] {
    guard !identifiers.isEmpty else { return [] }
    let answer = try await ShortcutInbox.shared.call("projects")
    return try identifiers.map { ShortcutProject(option: try answer.resolve($0)) }
  }
  func entities(matching text: String) async throws -> [ShortcutProject] {
    try await suggestedEntities().filter {
      text.isEmpty || $0.option.name.localizedCaseInsensitiveContains(text)
        || $0.option.detail.localizedCaseInsensitiveContains(text)
    }
  }
}

struct ShortcutJob: AppEntity {
  static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Scheduled job")
  static let defaultQuery = ShortcutJobQuery()
  let option: ShortcutOption
  var id: String { option.id }
  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(option.name)", subtitle: "\(option.detail)")
  }
}

struct ShortcutJobQuery: EntityStringQuery {
  func suggestedEntities() async throws -> [ShortcutJob] {
    try await ShortcutInbox.shared.call("jobs").choices.map(ShortcutJob.init)
  }
  func entities(for identifiers: [String]) async throws -> [ShortcutJob] {
    guard !identifiers.isEmpty else { return [] }
    let answer = try await ShortcutInbox.shared.call("jobs")
    return try identifiers.map { ShortcutJob(option: try answer.resolve($0)) }
  }
  func entities(matching text: String) async throws -> [ShortcutJob] {
    try await suggestedEntities().filter {
      text.isEmpty || $0.option.name.localizedCaseInsensitiveContains(text)
        || $0.option.detail.localizedCaseInsensitiveContains(text)
    }
  }
}

struct AskBotIntent: AppIntent {
  static let title: LocalizedStringResource = "Ask Bot"
  static let description = IntentDescription(
    "Send a message and optional files to a Bot Chat. Return the reply to the next action.")
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
  @Parameter(title: "Bot") var bot: ShortcutBot
  @Parameter(title: "Message", inputOptions: String.IntentInputOptions(multiline: true))
  var message: String
  @Parameter(title: "Files") var files: [IntentFile]?
  @Parameter(title: "Wait for Reply", default: true) var waitForReply: Bool

  static var parameterSummary: some ParameterSummary {
    Summary("Ask \(\.$bot) \(\.$message)") {
      \.$files
      \.$waitForReply
    }
  }

  @MainActor func perform() async throws -> some IntentResult & ReturnsValue<String>
    & ProvidesDialog
  {
    let attachments = files ?? []
    guard attachments.count <= 10 else { throw ShareProblem.limit }
    let folder = try SharePayload.newFolder()
    defer { try? FileManager.default.removeItem(at: folder) }
    var args: MacFields = ["bot": bot.id, "message": message, "wait": waitForReply]
    if !attachments.isEmpty {
      var copies: [SharePayload] = []
      for attachment in attachments {
        let type =
          attachment.type ?? UTType(
            filenameExtension: (attachment.filename as NSString).pathExtension) ?? .data
        let file = try SharePayload.stage(
          attachment.data, to: folder, proposed: attachment.filename, type: type)
        copies.append(try await file.prepared(as: type))
      }
      args["archive"] = try SharePayload.write(
        message: message, files: copies, folder: folder, ticket: UUID()
      ).path
    }
    let result = try await ShortcutInbox.shared.call("ask", args, seconds: 150)
    return .result(
      value: result.text,
      dialog: IntentDialog(stringLiteral: result.text.isEmpty ? "Message sent." : result.text))
  }
}

struct NewChatIntent: AppIntent {
  static let title: LocalizedStringResource = "New Chat"
  static let description = IntentDescription(
    "Start a chat with a Bot in an optional project. Choose whether to send the message.")
  static let openAppWhenRun = true
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
  @Parameter(title: "Bot") var bot: ShortcutBot?
  @Parameter(title: "Project") var project: ShortcutProject?
  @Parameter(title: "Message", inputOptions: String.IntentInputOptions(multiline: true))
  var message: String?
  @Parameter(title: "Send Message", default: true) var sendMessage: Bool
  @MainActor func perform() async throws -> some IntentResult {
    let target: ShortcutBot
    if let bot {
      target = bot
    } else if let preferred = try await ShortcutBot.preferred() {
      target = preferred
    } else {
      target = try await $bot.requestValue("Which Bot?")
    }
    var args: MacFields = ["bot": target.id, "send": sendMessage]
    args["project"] = project?.id
    args["message"] = message
    _ = try await ShortcutInbox.shared.call("newChat", args)
    return .result()
  }
}

struct OpenBotChatIntent: AppIntent {
  static let title: LocalizedStringResource = "Open Bot Chat"
  static let description = IntentDescription(
    "Open a Bot’s chat. Choose the Bot by gateway and handle.",
    searchKeywords: ["Open Bot"])
  static let openAppWhenRun = true
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
  @Parameter(title: "Bot") var bot: ShortcutBot?
  static var parameterSummary: some ParameterSummary { Summary("Open the chat with \(\.$bot)") }

  @MainActor func perform() async throws -> some IntentResult {
    let target: ShortcutBot
    if let bot {
      target = bot
    } else if let preferred = try await ShortcutBot.preferred() {
      target = preferred
    } else {
      target = try await $bot.requestValue("Which Bot?")
    }
    _ = try await ShortcutInbox.shared.call("open", ["bot": target.id])
    return .result()
  }
}

struct RecordVoiceNoteIntent: AppIntent {
  static let title: LocalizedStringResource = "Record Voice Memo"
  static let description = IntentDescription(
    "Start recording in the selected Bot’s chat. Review or discard the memo before sending.",
    searchKeywords: ["Send a Memo to Bot", "Record Voice Note"])
  static let openAppWhenRun = true
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
  @Parameter(title: "Bot") var bot: ShortcutBot?
  static var parameterSummary: some ParameterSummary { Summary("Record a voice memo for \(\.$bot)") }

  @MainActor func perform() async throws -> some IntentResult {
    let target: ShortcutBot
    if let bot {
      target = bot
    } else if let preferred = try await ShortcutBot.preferred() {
      target = preferred
    } else {
      target = try await $bot.requestValue("Which Bot?")
    }
    _ = try await ShortcutInbox.shared.call("memo", ["bot": target.id])
    return .result()
  }
}

struct TalkToBotIntent: AppIntent {
  static let title: LocalizedStringResource = "Talk to Bot"
  static let openAppWhenRun = true
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
  @Parameter(title: "Bot") var bot: ShortcutBot?
  @MainActor func perform() async throws -> some IntentResult {
    let target: ShortcutBot
    if let bot {
      target = bot
    } else if let preferred = try await ShortcutBot.preferred() {
      target = preferred
    } else {
      target = try await $bot.requestValue("Which Bot?")
    }
    _ = try await ShortcutInbox.shared.call("talk", ["bot": target.id])
    return .result()
  }
}

struct OpenQuickActionsIntent: AppIntent {
  static let title: LocalizedStringResource = "Open Favorites"
  static let openAppWhenRun = true
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

  @Parameter(title: "Gateway") var gateway: ShortcutGateway?
  @MainActor func perform() async throws -> some IntentResult {
    var fields: MacFields = [:]
    fields["gateway"] = gateway?.id
    _ = try await ShortcutInbox.shared.call("favorites", fields)
    return .result()
  }
}

enum TaskWork: String, AppEnum {
  case me, bot, together
  static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Who")
  static let caseDisplayRepresentations: [TaskWork: DisplayRepresentation] = [
    .me: "Me", .bot: "The Bot", .together: "Me and the Bot",
  ]
}

enum TaskUrgency: String, AppEnum {
  case high, medium, low
  static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Priority")
  static let caseDisplayRepresentations: [TaskUrgency: DisplayRepresentation] = [
    .high: "High", .medium: "Medium", .low: "Low",
  ]
}

enum TaskFrequency: String, AppEnum {
  case daily, weekdays, weekly, monthly, yearly
  static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Repeat")
  static let caseDisplayRepresentations: [TaskFrequency: DisplayRepresentation] = [
    .daily: "Daily", .weekdays: "Weekdays", .weekly: "Weekly", .monthly: "Monthly",
    .yearly: "Yearly",
  ]
}

enum TaskListKind: String, AppEnum {
  case today, upcoming, inbox, all
  static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Task View")
  static let caseDisplayRepresentations: [TaskListKind: DisplayRepresentation] = [
    .today: "Today", .upcoming: "Upcoming", .inbox: "Inbox", .all: "All Open",
  ]
}

struct AddTaskIntent: AppIntent {
  static let title: LocalizedStringResource = "Add Task"
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
  @Parameter(title: "Title") var taskTitle: String
  @Parameter(title: "Bot") var bot: ShortcutBot?
  @Parameter(title: "Who Does It", default: .together) var who: TaskWork
  @Parameter(title: "Due") var due: Date?
  @Parameter(title: "Due Time Matters", default: false) var timed: Bool
  @Parameter(title: "Start Date") var starts: Date?
  @Parameter(title: "Priority") var priority: TaskUrgency?
  @Parameter(title: "List") var list: String?
  @Parameter(title: "Tags") var tags: [String]?
  @Parameter(title: "Repeat") var frequency: TaskFrequency?
  @Parameter(title: "Notes", inputOptions: String.IntentInputOptions(multiline: true)) var notes:
    String?

  @Parameter(title: "Gateway") var gateway: ShortcutGateway?
  @MainActor func perform() async throws -> some IntentResult & ReturnsValue<String>
    & ProvidesDialog
  {
    var fields: MacFields = ["title": taskTitle, "who": who.rawValue]
    fields["bot"] = bot?.id
    fields["gateway"] = gateway?.id
    if let due, timed, frequency != nil {
      // A repeating Shortcut uses the clock of the Mac running it. Keep
      // the offset of the chosen occurrence even during a repeated hour.
      let calendarZone = TimeZone.current
      let formatter = ISO8601DateFormatter()
      formatter.timeZone = calendarZone
      fields["due"] = formatter.string(from: due)
      fields["timezone"] = calendarZone.identifier
    } else {
      fields["due"] = due.map { MacDate(date: $0, timed: timed).string }
    }
    fields["starts"] = starts.map { MacDate(date: $0, timed: false).string }
    fields["priority"] = priority.map { $0 == .high ? 1 : $0 == .medium ? 2 : 3 }
    fields["list"] = list
    fields["tags"] = tags
    fields["repeat"] = frequency?.rawValue
    fields["notes"] = notes
    let answer = try await ShortcutInbox.shared.call("addTask", fields)
    return .result(value: answer.text, dialog: IntentDialog(stringLiteral: "Added " + answer.text))
  }
}

struct GetTasksIntent: AppIntent {
  static let title: LocalizedStringResource = "Get Tasks"
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
  @Parameter(title: "View", default: .today) var view: TaskListKind
  @Parameter(title: "Search") var query: String?
  @Parameter(title: "Gateway") var gateway: ShortcutGateway?
  @MainActor func perform() async throws -> some IntentResult & ReturnsValue<[String]>
    & ProvidesDialog
  {
    var fields: MacFields = ["view": view.rawValue, "query": query ?? ""]
    fields["gateway"] = gateway?.id
    let answer = try await ShortcutInbox.shared.call("getTasks", fields)
    let summary =
      answer.values.isEmpty ? "No matching tasks." : answer.values.prefix(5).joined(separator: ", ")
    return .result(value: answer.values, dialog: IntentDialog(stringLiteral: summary))
  }
}

struct CompleteTaskIntent: AppIntent {
  static let title: LocalizedStringResource = "Complete Task"
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
  @Parameter(title: "Task") var taskName: String
  @Parameter(title: "Gateway") var gateway: ShortcutGateway?
  @MainActor func perform() async throws -> some IntentResult & ReturnsValue<String>
    & ProvidesDialog
  {
    var fields: MacFields = ["name": taskName]
    fields["gateway"] = gateway?.id
    let answer = try await ShortcutInbox.shared.call("completeTask", fields)
    return .result(
      value: answer.text, dialog: IntentDialog(stringLiteral: "Completed " + answer.text))
  }
}

struct RunJobIntent: AppIntent {
  static let title: LocalizedStringResource = "Run Job"
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
  @Parameter(title: "Job") var job: ShortcutJob
  @Parameter(title: "Wait for Result", default: true) var waitForResult: Bool
  @MainActor func perform() async throws -> some IntentResult & ReturnsValue<String>
    & ProvidesDialog
  {
    let answer = try await ShortcutInbox.shared.call(
      "runJob", ["job": job.id, "wait": waitForResult], seconds: 140)
    return .result(
      value: answer.text,
      dialog: IntentDialog(
        stringLiteral: answer.text.isEmpty ? "Run queued. Check Jobs for the result." : answer.text)
    )
  }
}

struct HQMacShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: AskBotIntent(),
      phrases: [
        "Ask a Bot in \(.applicationName)",
        "Ask \(\.$bot) in \(.applicationName)",
      ], shortTitle: "Ask Bot", systemImageName: "bubble.left.and.bubble.right")
    AppShortcut(
      intent: NewChatIntent(),
      phrases: [
        "Start a new chat in \(.applicationName)",
        "Start a new chat with \(\.$bot) in \(.applicationName)",
        "Chat with \(\.$bot) in \(.applicationName)",
      ], shortTitle: "New Chat", systemImageName: "square.and.pencil")
    AppShortcut(
      intent: OpenBotChatIntent(),
      phrases: [
        "Open a Bot Chat in \(.applicationName)",
        "Open \(\.$bot) in \(.applicationName)",
      ], shortTitle: "Open Bot Chat", systemImageName: "bubble.left")
    AppShortcut(
      intent: RecordVoiceNoteIntent(),
      phrases: [
        "Record a voice memo in \(.applicationName)",
        "Record a voice memo for \(\.$bot) in \(.applicationName)",
        "Record a voice note in \(.applicationName)",
        "Record a voice note for \(\.$bot) in \(.applicationName)",
      ], shortTitle: "Record Voice Memo", systemImageName: "mic")
    AppShortcut(
      intent: TalkToBotIntent(),
      phrases: [
        "Talk to a Bot in \(.applicationName)",
        "Talk to \(\.$bot) in \(.applicationName)",
      ], shortTitle: "Talk to Bot", systemImageName: "waveform")
    AppShortcut(
      intent: OpenQuickActionsIntent(),
      phrases: [
        "Open favorites in \(.applicationName)",
        "Show favorites in \(.applicationName)",
        "Open quick actions in \(.applicationName)",
        "Show quick actions in \(.applicationName)",
      ], shortTitle: "Favorites", systemImageName: "star")
    AppShortcut(
      intent: AddTaskIntent(),
      phrases: [
        "Add a task in \(.applicationName)",
        "Add a task for \(\.$bot) in \(.applicationName)",
      ], shortTitle: "Add Task", systemImageName: "plus.circle")
    AppShortcut(
      intent: GetTasksIntent(),
      phrases: [
        "Show my tasks in \(.applicationName)",
        "Get \(\.$view) tasks in \(.applicationName)",
      ], shortTitle: "Get Tasks", systemImageName: "list.bullet")
    AppShortcut(
      intent: CompleteTaskIntent(),
      phrases: [
        "Complete a task in \(.applicationName)",
        "Mark a task done in \(.applicationName)",
      ], shortTitle: "Complete Task", systemImageName: "checkmark.circle")
    AppShortcut(
      intent: RunJobIntent(),
      phrases: [
        "Run a scheduled job in \(.applicationName)",
        "Run a job in \(.applicationName)",
        "Run \(\.$job) in \(.applicationName)",
      ], shortTitle: "Run Job", systemImageName: "clock")
  }
}
