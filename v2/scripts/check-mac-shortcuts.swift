import AppIntents
import Darwin
import Foundation

// Resolve the exact Swift references emitted by Apple's processor. Loading
// this module does not register shortcuts or access any personal data.
func stop(_ reason: String) -> Never {
  FileHandle.standardError.write(Data(("Mac Shortcuts verification failed. " + reason + "\n").utf8))
  exit(1)
}
guard CommandLine.arguments.count == 2 else { stop("Provide the app resources folder.") }
let resources = URL(fileURLWithPath: CommandLine.arguments[1])
guard
  dlopen(resources.appendingPathComponent("HQMacAccess.node").path, RTLD_LAZY | RTLD_LOCAL) != nil
else {
  stop("The Mac app's native services could not be loaded.")
}
guard
  let data = try? Data(
    contentsOf: resources.appendingPathComponent("Metadata.appintents/extract.actionsdata")),
  let metadata = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
  let actions = metadata["actions"] as? [String: [String: Any]],
  let entries = metadata["autoShortcuts"] as? [[String: Any]]
else { stop("Missing shortcut metadata.") }
let names = Set(entries.compactMap { $0["actionIdentifier"] as? String })
let expected: Set<String> = [
  "AskBotIntent", "NewChatIntent", "OpenBotChatIntent", "RecordVoiceNoteIntent", "TalkToBotIntent",
  "OpenQuickActionsIntent", "AddTaskIntent", "GetTasksIntent", "CompleteTaskIntent", "RunJobIntent",
]
// Siri finds this one by its schema, so it has no phrase of its own.
let schema = "CreateHQReminderIntent"
guard names == expected, Set(actions.keys) == expected.union([schema]), entries.count == expected.count else {
  stop("Each of the ten actions must have a matching App Shortcut.")
}
guard let reminder = actions[schema],
  let definitions = reminder["assistantDefinedSchemas"] as? [[String: Any]],
  // Every Xcode 27 writes the domain and name. Only 27.2 and later add the public identifier.
  definitions.contains(where: {
    $0["domain"] as? String == "reminders" && $0["name"] as? String == "CreateReminderIntent"
  }),
  reminder["isDiscoverable"] as? Bool == true, reminder["openAppWhenRun"] as? Bool == false,
  reminder["authenticationPolicy"] as? Int == actions["AddTaskIntent"]?["authenticationPolicy"] as? Int
else { stop("The reminders intent must follow Apple's schema.") }
// Its type only exists where the schema does, from macOS 27.
for (name, row) in actions where name != schema {
  guard let type = row["mangledTypeName"] as? String,
    let intent = _typeByName(type) as? any AppIntent.Type,
    String(reflecting: intent) == "HQMacAccess." + name,
    intent.isDiscoverable,
    row["isDiscoverable"] as? Bool == true,
    intent.authenticationPolicy == .requiresLocalDeviceAuthentication
  else {
    stop("Missing or incorrectly configured App Intent \(name).")
  }
}
// Each v1 title must lead to one existing, foreground v2 action. Saved v2
// choices must round-trip through the current account's entity query.
guard let entities = metadata["entities"] as? [String: [String: Any]],
  let botEntity = entities["ShortcutBot"],
  botEntity["transient"] as? Bool == false,
  let defaultQuery = botEntity["defaultQueryIdentifier"] as? String,
  defaultQuery == "HQMacAccess.ShortcutBotQuery",
  let queries = metadata["queries"] as? [String: [String: Any]],
  let query = queries["ShortcutBotQuery"],
  query["defaultQueryForEntity"] as? Bool == true,
  query["entityType"] as? String == "ShortcutBot",
  query["fullyQualifiedIdentifier"] as? String == defaultQuery
else { stop("Missing the saved Bot picker or its default query.") }
for (oldTitle, name, title) in [
  ("Open Bot", "OpenBotChatIntent", "Open Bot Chat"),
  ("Send a Memo to Bot", "RecordVoiceNoteIntent", "Record Voice Memo"),
] {
  let matches = actions.filter { _, row in
    let description = row["descriptionMetadata"] as? [String: Any]
    let keywords = description?["searchKeywords"] as? [[String: Any]] ?? []
    return keywords.contains { $0["key"] as? String == oldTitle }
  }
  guard matches.count == 1, let row = matches[name],
    row["identifier"] as? String == name,
    row["openAppWhenRun"] as? Bool == true,
    (row["title"] as? [String: Any])?["key"] as? String == title,
    let entry = entries.first(where: { $0["actionIdentifier"] as? String == name }),
    (entry["shortTitle"] as? [String: Any])?["key"] as? String == title,
    let parameters = row["parameters"] as? [[String: Any]], parameters.count == 1,
    let bot = parameters.first, bot["name"] as? String == "bot", bot["isOptional"] as? Bool == true,
    (bot["title"] as? [String: Any])?["key"] as? String == "Bot",
    let type = bot["valueType"] as? [String: Any],
    let entity = type["entity"] as? [String: Any],
    let wrapper = entity["wrapper"] as? [String: Any],
    wrapper["typeName"] as? String == "ShortcutBot"
  else { stop("Check the replacement for \(oldTitle) and its Bot parameter.") }
}
guard let provider = metadata["autoShortcutProviderMangledName"] as? String,
  let shortcuts = _typeByName(provider) as? any AppShortcutsProvider.Type,
  String(reflecting: shortcuts) == "HQMacAccess.HQMacShortcuts"
else { stop("Missing App Shortcuts provider.") }
print("Verified \(actions.count) Mac App Intents and their shortcut provider")
