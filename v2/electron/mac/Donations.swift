import AppKit
import Intents

/// A chat that alerted, told to macOS as an incoming message with no text. Siri and suggestions learn the Bot and
/// the chat from it. Choosing the suggestion opens that chat.
@MainActor enum ChatDonation {
  static func intent(_ request: MacFields) throws -> INSendMessageIntent {
    let sender = try request.required("sender"), handle = try request.required("handle", max: 512)
    let conversation = try request.required("conversation", max: 2048)
    let face = request["face"] as? String
    guard (face?.utf8.count ?? 0) <= 400_000 else { throw MacFailure.large }
    let bot = INPerson(
      personHandle: INPersonHandle(value: handle, type: .unknown), nameComponents: nil, displayName: sender,
      image: face.flatMap { Data(base64Encoded: $0) }.map { INImage(imageData: $0) },
      contactIdentifier: nil, customIdentifier: handle)
    let me = INPerson(
      personHandle: INPersonHandle(value: "hq-owner", type: .unknown), nameComponents: nil, displayName: nil,
      image: nil, contactIdentifier: nil, customIdentifier: nil, isMe: true, suggestionType: .none)
    let room = request.value("chat").map { INSpeakableString(spokenPhrase: $0) }
    return INSendMessageIntent(
      recipients: room == nil ? [me] : [me, bot], outgoingMessageType: .outgoingMessageText, content: nil,
      speakableGroupName: room, conversationIdentifier: conversation, serviceName: nil, sender: bot, attachments: nil)
  }

  static func donate(_ request: MacFields) async throws {
    let interaction = INInteraction(intent: try intent(request), response: nil)
    interaction.direction = .incoming
    interaction.groupIdentifier = try request.required("group")
    try await interaction.donate()
  }

  static func forget(_ request: MacFields) async throws {
    try await INInteraction.delete(with: try request.required("group"))
  }

  // MARK: A suggestion the person chose

  /// Only the chat's id is read. An activity never carries text into a draft.
  static func conversation(_ activity: NSUserActivity) -> String? {
    guard let intent = activity.interaction?.intent as? INSendMessageIntent,
      let id = intent.conversationIdentifier, !id.isEmpty, id.utf8.count <= 2048
    else { return nil }
    return id
  }

  private static var watching = false
  /// Electron reports an activity without its interaction, so read it on the way in.
  static func observe(_ delegate: NSApplicationDelegate?) {
    guard !watching, let delegate, let type = object_getClass(delegate) else { return }
    watching = true
    let selector = #selector(NSApplicationDelegate.application(_:continue:restorationHandler:))
    typealias Handler = @convention(block) ([NSUserActivityRestoring]) -> Void
    typealias Continue = @convention(c) (AnyObject, Selector, NSApplication, NSUserActivity, @escaping Handler) -> Bool
    let method = class_getInstanceMethod(type, selector)
    let original = method.map { unsafeBitCast(method_getImplementation($0), to: Continue.self) }
    let replacement: @convention(block) (AnyObject, NSApplication, NSUserActivity, @escaping Handler) -> Bool = {
      this, app, activity, restore in
      let id = MainActor.assumeIsolated { conversation(activity) }
      if let id {
        MainActor.assumeIsolated { ShortcutInbox.shared.opened(id) }
        return true
      }
      return original?(this, selector, app, activity, restore) ?? false
    }
    let types = method.flatMap(method_getTypeEncoding)
      ?? UnsafePointer(protocol_getMethodDescription(NSApplicationDelegate.self, selector, false, true).types)
    class_replaceMethod(type, selector, imp_implementationWithBlock(replacement), types)
  }
}
