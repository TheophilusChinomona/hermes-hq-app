import AppIntents
import Foundation

/// Run the actual intents against an isolated inbox. The test process on the
/// other end of the pipe uses the desktop broker and a fictional window.
@main @MainActor struct MacShortcutTest {
  static func exchange() async throws {
    while true {
      let packet = await MacService.handle(["action": "shortcutNext"])
      if packet["closed"] as? Bool == true { return }
      let line = try JSONSerialization.data(withJSONObject: packet) + Data([10])
      try FileHandle.standardOutput.write(contentsOf: line)
      guard let reply = readLine(),
        let answer = try JSONSerialization.jsonObject(with: Data(reply.utf8)) as? MacFields,
        answer["action"] as? String == "shortcutResult"
      else { preconditionFailure("Missing fixture reply") }
      let accepted = await MacService.handle(answer)
      precondition(accepted["accepted"] as? Bool == true)
    }
  }

  static func refused(_ run: () async throws -> Void) async throws {
    do {
      try await run()
      preconditionFailure("A stale or ambiguous selection was accepted")
    } catch is ShortcutFailure {}
  }

  // A synthetic description of the two saved actions, independent of Apple's
  // workflow storage. Only the test knows the choices made in the editor.
  static func replaceSavedActions(_ file: URL) async throws {
    struct Fixture: Decodable {
      struct Action: Decodable {
        struct Bot: Decodable { let typeName, id, name: String }
        let identifier: String
        let parameters: [String: Bot]
      }
      let savedActions: [Action]
    }
    let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: file))
    let bots = ShortcutBotQuery()
    func select(_ detail: String) async throws -> ShortcutBot {
      let matches = try await bots.entities(matching: detail)
      precondition(matches.count == 1 && matches[0].option.detail == detail)
      // Re-resolve the saved v2 entity, as on a subsequent run.
      let saved = try await bots.entities(for: [matches[0].id])
      precondition(saved.count == 1 && saved[0].id == matches[0].id)
      return saved[0]
    }
    for action in fixture.savedActions {
      let bot = action.parameters["bot"]!
      precondition(bot.typeName == "DispatchBotEntity")
      try await refused { _ = try await bots.entities(for: [bot.id]) }
      let old = ShortcutBot(option: ShortcutOption(["id": bot.id, "name": bot.name])!)
      switch action.identifier {
      case "DispatchOpenBotIntent":
        let open = OpenBotChatIntent()
        open.bot = old
        try await refused { _ = try await open.perform() }
        open.bot = try await select("Studio · @atlas")
        _ = try await open.perform()
      case "DispatchMemoIntent":
        let memo = RecordVoiceNoteIntent()
        memo.bot = old
        try await refused { _ = try await memo.perform() }
        memo.bot = try await select("Studio · @tulip")
        _ = try await memo.perform()
      default: preconditionFailure("Unexpected saved action")
      }
    }
  }

  static func exercise() async throws {
    let bots = ShortcutBotQuery()
    let matches = try await bots.entities(matching: "Jasper")
    precondition(matches.count == 2 && matches[0].id != matches[1].id)
    let picked = matches.first { $0.option.detail == "Studio · @press" }!
    let saved = try await bots.entities(for: [picked.id])
    precondition(saved.count == 1 && saved[0].id == picked.id)
    let bot = saved[0]

    // The original DispatchBotEntity.id carries a v1 sign-in epoch. Neither
    // it nor a display name may be used as a v2 ID, even with a default.
    let old = "EPOCH-A:bot:ios-direct::press"
    for invalid in [old, "Jasper", "press", "", picked.id + " "] {
      try await refused { _ = try await bots.entities(for: [invalid]) }
    }
    try await refused { _ = try await bots.entities(for: [picked.id, old]) }
    let duplicate: MacFields = ["id": picked.id, "name": "Jasper"]
    try await refused {
      _ = try ShortcutAnswer(["choices": [duplicate, duplicate]]).resolve(picked.id)
    }
    let accented: MacFields = ["id": "caf\u{e9}", "name": "Jasper"]
    try await refused { _ = try ShortcutAnswer(["choices": [accented]]).resolve("cafe\u{301}") }
    let obsolete = ShortcutBot(option: ShortcutOption(["id": old, "name": "Jasper"])!)

    // DispatchOpenBotIntent → Open Bot Chat, DispatchMemoIntent → Record Voice Memo.
    // Bypassing the picker with the original value must also fail at the broker.
    let open = OpenBotChatIntent()
    open.bot = obsolete
    try await refused { _ = try await open.perform() }
    open.bot = bot
    _ = try await open.perform()
    let memo = RecordVoiceNoteIntent()
    memo.bot = obsolete
    try await refused { _ = try await memo.perform() }
    memo.bot = bot
    _ = try await memo.perform()
    // An intentionally omitted Bot uses the preference for either action.
    _ = try await OpenBotChatIntent().perform()
    _ = try await RecordVoiceNoteIntent().perform()

    let projects = ShortcutProjectQuery()
    try await refused { _ = try await projects.entities(for: ["archived"]) }
    let chat = NewChatIntent()
    chat.bot = bot
    chat.project = try await projects.suggestedEntities().first
    chat.message = "Review the layout"
    chat.sendMessage = false
    _ = try await chat.perform()
    let talk = TalkToBotIntent()
    talk.bot = bot
    _ = try await talk.perform()
    _ = try await OpenQuickActionsIntent().perform()

    let ask = AskBotIntent()
    ask.bot = bot
    ask.message = "Paper size"
    ask.files = [IntentFile(data: Data("A4".utf8), filename: "Paper.txt", type: .plainText)]
    ask.waitForReply = true
    let reply = try await ask.perform()
    precondition(reply.value == "Fixture result")

    let add = AddTaskIntent()
    add.taskTitle = "Check paper"
    add.who = .together
    add.bot = bot
    add.priority = .high
    add.tags = ["stock"]
    let added = try await add.perform()
    precondition(added.value == add.taskTitle)
    // The date picker passes absolute instants. Preserve the Mac calendar
    // and the chosen occurrence of a repeated hour for a timed repeat.
    add.frequency = .daily
    add.timed = true
    for stamp in ["2027-03-13T15:15:00Z", "2027-11-07T07:30:00Z"] {
      add.due = ISO8601DateFormatter().date(from: stamp)
      _ = try await add.perform()
    }
    add.timed = false
    _ = try await add.perform()
    let get = GetTasksIntent()
    get.view = .all
    get.query = "paper"
    let listed = try await get.perform()
    precondition(listed.value == [add.taskTitle])
    let complete = CompleteTaskIntent()
    complete.taskName = add.taskTitle
    let done = try await complete.perform()
    precondition(done.value == add.taskTitle)

    let jobs = ShortcutJobQuery()
    try await refused { _ = try await jobs.entities(for: ["removed-job"]) }
    let job = RunJobIntent()
    job.job = try await jobs.suggestedEntities().first!
    job.waitForResult = true
    let report = try await job.perform()
    precondition(report.value == "Fixture report")
  }

  static func main() async throws {
    let inbox = ShortcutInbox {}
    try await ShortcutInbox.$current.withValue(inbox) {
      let transport = Task { try await exchange() }
      if let file = CommandLine.arguments.dropFirst().first {
        try await replaceSavedActions(URL(fileURLWithPath: file))
      } else {
        try await exercise()
      }
      inbox.close()
      try await transport.value
    }
  }
}
