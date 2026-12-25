import AppKit
import Contacts
import CoreGraphics
import EventKit
import Foundation
import ImageIO

// These checks require no Contacts, Location, EventKit or Photos store.
@main struct MacAccessTests {
  @MainActor static func main() async throws {
    let day = try MacDate.read("2028-02-29")!
    precondition(!day.timed && day.string == "2028-02-29" && day.components.hour == nil)
    let leap = try MacDate.read("2028-02-29T23:12:30-06:00")!
    precondition(leap.string == "2028-03-01T05:12:30Z")
    let local = try MacDate.read("2028-05-05 16:12")!
    precondition(local.timed && local.components.hour == 16 && local.components.minute == 12)
    for invalid in [
      "2027-02-29", "2027-05-32", "2027-05-05 12:87", "tomorrow", "2027-05-05 10:20 trailing",
    ] {
      precondition((try? MacDate.read(invalid)) == nil)
    }
    let requestCity = try MacLocation.precision("exact", scopes: ["city"])
    let requestStreet = try MacLocation.precision("address", scopes: ["city", "address", "exact"])
    precondition(requestCity == "city" && requestStreet == "address")
    let contact = CNMutableContact()
    contact.givenName = "Dana"
    contact.familyName = "Example"
    contact.emailAddresses = [CNLabeledValue(label: CNLabelWork, value: "dana@example.test")]
    contact.phoneNumbers = [
      CNLabeledValue(label: CNLabelWork, value: CNPhoneNumber(stringValue: "555-1212"))
    ]
    contact.birthday = DateComponents(month: 5, day: 12)
    let filtered = MacContacts.person(contact, ["birthday", "email"])
    precondition(
      filtered["phones"] == nil && filtered["emails"] != nil
        && filtered["birthday"] as? String == "--05-12")

    let draft: MacFields = [
      "to": ["dana+work@example.test"], "cc": ["studio@example.test"],
      "subject": "A&B", "body": "Test?subject=a&bcc=none\nDone.",
    ]
    let url = try MacService.mailURL(draft)
    let fields = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    precondition(
      url.scheme == "mailto" && fields.count == 3 && fields.last?.value == draft["body"] as? String)
    var injected = draft
    injected["subject"] = "Demo\nBcc: another@example.test"
    precondition((try? MacService.mailURL(injected)) == nil)
    let text = try MacService.textDraft([
      "id": "a", "at": 1, "profile": "otto", "kind": "text", "to": ["555-0100", "ivy@example.com"], "cc": [String](),
      "subject": "", "body": "Running late.",
    ])
    precondition(text == MacService.TextDraft(to: ["555-0100", "ivy@example.com"], body: "Running late."))
    for broken in [["to": [String]()], ["to": ["555-0100\nother"]], ["body": " "], ["kind": "email"], ["file": "x"]] as [MacFields] {
      let fields: MacFields = ["kind": "text", "to": ["555-0100"], "body": "Hi"]
      precondition((try? MacService.textDraft(fields.merging(broken) { _, new in new })) == nil)
    }
    let clock = Date(timeIntervalSince1970: 1_000)
    let copies = try AlarmBackups.entries(
      [["key": "past", "title": "Tea", "at": 999_000.0], ["key": "next", "title": "Tea", "at": 1_005_000.0]], now: clock)
    precondition(copies == [AlarmBackups.Entry(key: "hq.alarm.next", title: "Tea", at: Date(timeIntervalSince1970: 1_005))])
    precondition((try? AlarmBackups.entries([["key": "x", "at": 9e15]])) == nil)
    precondition((try? AlarmBackups.entries("x")) == nil)
    let token = PhotoTickets.shared.issue("fixture-id", owner: "one")
    precondition(PhotoTickets.shared.find(token, owner: "two") == nil)
    precondition(PhotoTickets.shared.find(token, owner: "one") == "fixture-id")
    let bitmap = CGContext(
      data: nil, width: 800, height: 400, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    bitmap.fill(CGRect(x: 0, y: 0, width: 800, height: 400))
    let bytes = try MacPhotos.jpeg(bitmap.makeImage()!, cap: 200)
    let object = CGImageSourceCreateWithData(bytes as CFData, nil)!
    let jpeg = CGImageSourceCreateImageAtIndex(object, 0, nil)!
    precondition(jpeg.width == 200 && jpeg.height == 100)
    let summary = CGImageSourceCopyPropertiesAtIndex(object, 0, nil) as? [CFString: Any]
    precondition(summary?[kCGImagePropertyGPSDictionary] == nil)
    let weekly = EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, end: nil)
    precondition(MacEvents.repeatRule([weekly]) == "weekly")
    precondition(MacEvents.priority(5) == "medium")
    let answer = MacService.list(
      "items", Array(repeating: ["title": String(repeating: "a", count: 5000)], count: 40),
      limit: 30)
    precondition(answer["more"] as? Bool == true && (answer["count"] as? Int ?? 100) < 12)
    let unknown = await MacService.handle([
      "action": "perform", "op": "unknown", "args": [:], "scopes": [],
    ])
    precondition(unknown["status"] as? String == "unavailable")
    var registrations = 0
    let inbox = ShortcutInbox { registrations += 1 }
    let call = Task { @MainActor in try await inbox.call("bots") }
    let first = await inbox.next()
    guard let ticket = first["ticket"] as? String else { preconditionFailure("Missing ticket") }
    precondition(first["command"] as? String == "bots")
    precondition(!inbox.settle(["ticket": "other"]))
    let choices = [["id": "example", "name": "Atlas", "detail": "Studio"]]
    let value: MacFields = ["ticket": ticket, "result": ["choices": choices]]
    precondition(inbox.settle(value))
    precondition(!inbox.settle(value))
    let result = try await call.value
    precondition(result.choices.first?.name == "Atlas")
    let cancelled = Task { @MainActor in try await inbox.call("ask", ["message": "Sample"]) }
    let ask = await inbox.next()
    cancelled.cancel()
    let stop = await inbox.next()
    precondition(stop["cancel"] as? String == ask["ticket"] as? String)
    guard case .failure = await cancelled.result else {
      preconditionFailure("Delivered a cancelled request")
    }
    let expired = Task { @MainActor in try await inbox.call("jobs", seconds: 0) }
    let list = await inbox.next()
    let timeout = await inbox.next()
    precondition(timeout["cancel"] as? String == list["ticket"] as? String)
    guard case .failure = await expired.result else {
      preconditionFailure("Delivered a stale request")
    }
    let closing = Task { @MainActor in await inbox.next() }
    await Task.yield()
    inbox.close()
    let closed = await closing.value
    precondition(registrations == 1 && closed["closed"] as? Bool == true)
    print("Verified synthetic Mac service replies")
  }
}
