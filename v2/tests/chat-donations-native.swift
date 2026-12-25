import AppKit
import Intents

private final class Host: NSObject, NSApplicationDelegate {
  var others = 0
  func application(
    _ application: NSApplication, continue userActivity: NSUserActivity,
    restorationHandler: @escaping ([NSUserActivityRestoring]) -> Void
  ) -> Bool {
    others += 1
    return false
  }
}
/// Stands in for the activity macOS hands over. Nothing is donated to this Mac.
private final class Suggested: NSUserActivity {
  var chosen: INInteraction?
  override var interaction: INInteraction? { chosen }
}

@main @MainActor struct DonationTest {
  static func main() async throws {
    try await ShortcutInbox.$current.withValue(ShortcutInbox {}) { try await exercise() }
  }
  static func exercise() async throws {
    let face = Data([1, 2, 3]).base64EncodedString()
    var request: MacFields = [
      "sender": "Otto", "handle": "otto", "chat": "Paper proof", "group": "g", "conversation": "abc.def", "face": face,
    ]
    let intent = try ChatDonation.intent(request)
    precondition(intent.content == nil && intent.sender?.displayName == "Otto" && intent.sender?.customIdentifier == "otto")
    precondition(intent.speakableGroupName?.spokenPhrase == "Paper proof" && intent.recipients?.count == 2)
    precondition(intent.conversationIdentifier == "abc.def" && intent.sender?.image != nil)
    request["chat"] = ""
    let direct = try ChatDonation.intent(request)
    precondition(direct.recipients?.count == 1)
    request["sender"] = " "
    do {
      _ = try ChatDonation.intent(request)
      preconditionFailure("Donated a chat without a name")
    } catch is MacFailure {}

    let host = Host()
    ChatDonation.observe(host)
    ChatDonation.observe(host)
    let app = NSApplication.shared
    func open(_ activity: NSUserActivity) -> Bool {
      (host as NSApplicationDelegate).application!(app, continue: activity, restorationHandler: { _ in })
    }
    precondition(!open(NSUserActivity(activityType: "com.example.page")) && host.others == 1)
    let chosen = Suggested(activityType: "INSendMessageIntent")
    chosen.chosen = INInteraction(intent: intent, response: nil)
    precondition(open(chosen) && host.others == 1)
    let next = await ShortcutInbox.shared.next()
    precondition(next["conversation"] as? String == "abc.def" && next.count == 1)
    print("Verified chat donations")
  }
}
