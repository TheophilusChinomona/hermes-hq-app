import Contacts
import CoreGraphics
import CoreLocation
import EventKit
import Foundation
import ImageIO
import Photos

// Pure plans, predicates, permission values, synthetic contacts and bitmaps.
// Do not create a manager or store, request authorization or open a Mail URL.
@main struct DeviceAccessParity {
  @MainActor static func main() throws {
    try consent()
    try contacts()
    try locations()
    try calendars()
    try reminders()
    try photos()
    try mail()
    print("Synthetic Device Access checks passed")
  }

  static func rejects<T>(_ operation: @autoclosure () throws -> T, line: UInt = #line) {
    do {
      _ = try operation()
      preconditionFailure("Unexpectedly accepted request at line \(line)")
    } catch {
      precondition(error is MacFailure)
    }
  }

  static func consent() throws {
    let now = Date(timeIntervalSince1970: 1_850_000_000)
    let packet =
      try JSONSerialization.jsonObject(with: Data(#"{"expires":1850000001000}"#.utf8)) as! MacFields
    let end = try MacService.deadline(packet["expires"], now: now)
    precondition(end.timeIntervalSince(now) == 1)
    rejects(try MacService.deadline(nil, now: now))
    rejects(try MacService.deadline("future", now: now))
    rejects(try MacService.deadline(packet["expires"], now: end))
    rejects(try MacService.checkActive(end, now: end.addingTimeInterval(1)))
    if #available(macOS 14, *) {
      precondition(MacService.eventPermission(.writeOnly, calendar: true) == "limited")
      precondition(MacService.eventPermission(.writeOnly, calendar: false) == "denied")
      precondition(MacService.eventPermission(.fullAccess, calendar: true) == "allowed")
    }
    precondition(MacService.eventPermission(.denied, calendar: true) == "denied")
    precondition(MacService.eventPermission(.notDetermined, calendar: true) == "unknown")
    let write = try MacService.allowedScopes(
      "calendar.create", [:], ["read", "write"], permission: "limited")
    precondition(write == ["write"])
    rejects(
      try MacService.allowedScopes(
        "calendar.create", ["calendar": "Named"], ["write"], permission: "limited"))
    rejects(try MacService.allowedScopes("calendar.list", [:], ["read"], permission: "limited"))
    rejects(try MacService.allowedScopes("reminders.update", [:], ["write"], permission: "denied"))
    rejects(
      try MacService.allowedScopes("location.get", [:], ["city", "locked"], permission: "limited"))
    rejects(try MacService.allowedScopes("contacts.search", [:], ["phone"], permission: "unknown"))
    for (op, wrong) in [
      ("photos.get", "find"), ("photos.search", "send"), ("calendar.list", "write"),
      ("calendar.create", "read"), ("reminders.update", "read"), ("reminders.list", "write"),
      ("location.get", "locked"), ("contacts.search", "read"), ("calendar.remove", "write"),
    ] {
      rejects(try MacService.allowedScopes(op, [:], [wrong], permission: "allowed"))
    }
    let photos = try MacService.allowedScopes("photos.search", [:], ["find"], permission: "limited")
    precondition(photos == ["find"])
  }

  static func contacts() throws {
    let (_, fields) = try MacContacts.plan(
      ["query": "Dana", "fields": ["email", "address"]], ["phone", "email"])
    precondition(fields == ["email"])
    rejects(try MacContacts.plan(["query": "Dana", "fields": ["birthday"]], ["phone"]))
    rejects(try MacContacts.plan(["query": "Dana", "fields": "phone"], ["phone"]))
    rejects(try MacContacts.plan(["query": " "], ["phone"]))
    let people = ["paper", "ink"].map { label -> MacFields in
      let person = CNMutableContact()
      person.givenName = "Dana"
      person.familyName = "Example"
      person.organizationName = label
      person.emailAddresses = [
        CNLabeledValue(label: nil, value: "\(label)@example.test" as NSString)
      ]
      person.phoneNumbers = [
        CNLabeledValue(label: nil, value: CNPhoneNumber(stringValue: "555-0123"))
      ]
      person.birthday = DateComponents(year: 1992, month: 12, day: 10)
      return MacContacts.person(person, fields)
    }
    precondition(people[0]["name"] as? String == people[1]["name"] as? String)
    precondition(people.compactMap { $0["organization"] as? String } == ["paper", "ink"])
    precondition(
      people.allSatisfy { $0["phones"] == nil && $0["birthday"] == nil && $0["addresses"] == nil })
    let emails = people.compactMap { ($0["emails"] as? [[String: String]])?.first?["value"] }
    precondition(emails == ["paper@example.test", "ink@example.test"])
    let reply = MacService.list("contacts", Array(repeating: people[0], count: 11), limit: 10)
    precondition(reply["count"] as? Int == 10 && reply["more"] as? Bool == true)
  }

  @MainActor static func locations() throws {
    let fix = CLLocation(
      coordinate: CLLocationCoordinate2D(latitude: 5, longitude: 7), altitude: 0,
      horizontalAccuracy: 2500, verticalAccuracy: -1, timestamp: Date(timeIntervalSince1970: 10))
    func reply(_ precision: String, rough: Bool = false) throws -> MacFields {
      try MacLocation.response(
        fix, precision: precision, approximate: rough, city: "Town", region: "Region",
        country: "Country", address: "Street\nTown")
    }
    let city = try reply("city", rough: true)
    precondition(city["precision"] as? String == "city" && city["coordinates"] == nil)
    precondition((city["place"] as? MacFields)?["address"] == nil)
    let street = try reply("address")
    precondition(
      (street["place"] as? MacFields)?["address"] as? String == "Street, Town"
        && street["coordinates"] == nil)
    let exact = try reply("exact")
    precondition((exact["coordinates"] as? MacFields)?["latitude"] as? Double == 5)
    for level in ["exact", "address"] {
      let rough = try reply(level, rough: true)
      precondition(rough["precision"] as? String == "approximate" && rough["coordinates"] == nil)
      precondition((rough["place"] as? MacFields)?["address"] == nil)
    }
    rejects(try MacLocation.precision("nowhere", scopes: ["city"]))
    rejects(try MacLocation.precision(nil, scopes: ["locked"]))
  }

  static func calendars() throws {
    let calendar = Calendar(identifier: .gregorian)
    let list = try MacEvents.range(["start": "2028-03-12", "end": "2030-05-02"])
    precondition(
      calendar.dateComponents([.day], from: list.lowerBound, to: list.upperBound).day == 62)
    let week = try MacEvents.range(["start": "2028-11-05"])
    precondition(
      calendar.dateComponents([.day], from: week.lowerBound, to: week.upperBound).day == 7)
    rejects(try MacEvents.range(["start": "2028-03-15", "end": "2028-03-14"]))
    for (day, chicagoHours) in [("2028-03-12", 23), ("2028-11-05", 25)] {
      let plan = try MacEvents.EventPlan(["title": "Studio", "start": day])
      precondition(plan.allDay && calendar.component(.hour, from: plan.end) == 0)
      precondition(calendar.dateComponents([.day], from: plan.start, to: plan.end).day == 1)
      let hours = ProcessInfo.processInfo.environment["TZ"] == "America/Chicago" ? chicagoHours : 24
      precondition(plan.end.timeIntervalSince(plan.start) == Double(hours) * 3600)
    }
    let event = try MacEvents.EventPlan([
      "title": "Example", "calendar": "Paper", "start": "2028-03-12T00:30+0530",
    ])
    precondition(
      !event.allDay && event.end.timeIntervalSince(event.start) == 3600 && event.calendar == "Paper"
    )
    precondition(MacDate(date: event.start, timed: true).string == "2028-03-11T19:00:00Z")
    let allDay = try MacEvents.EventPlan([
      "title": "Example", "all_day": true, "start": "2028-03-12T00:30+14:00",
    ])
    precondition(MacDate(date: allDay.start, timed: false).string == "2028-03-12")
    rejects(try MacEvents.EventPlan(["title": "Example", "start": "2028-03-12", "calendar": "  "]))
    rejects(try MacEvents.EventPlan(["title": "Example", "start": "2028-03-12", "all_day": 1]))
    rejects(
      try MacEvents.EventPlan([
        "title": "Example", "start": "2028-03-12T12:00", "end": "2028-03-12T11:00",
      ]))
    let found = try MacEvents.targets(["Paper", "Ink"], name: "paper") { $0 }
    precondition(found == ["Paper"])
    rejects(try MacEvents.targets(["Paper", "paper"], name: "Paper") { $0 })
    rejects(try MacEvents.targets(["Paper"], name: "Deleted") { $0 })
    for bad in ["2028-03-12T00:10:12+00:72", "2028-01-02\n", "2028-02-30", "2028-03-12T25:55"] {
      rejects(try MacDate.read(bad))
    }
  }

  static func reminders() throws {
    let filter = try MacEvents.ReminderFilter([
      "due_after": "2028-06-01", "due_before": "2028-06-05",
    ])
    precondition(filter.includes(completed: false, due: filter.after))
    precondition(!filter.includes(completed: false, due: filter.before))
    precondition(!filter.includes(completed: true, due: filter.after))
    precondition(!filter.includes(completed: false, due: nil))
    let all = try MacEvents.ReminderFilter(["include_completed": true])
    precondition(all.includes(completed: true, due: nil))
    rejects(try MacEvents.ReminderFilter(["due_after": "2028-06-07", "due_before": "2028-06-05"]))
    rejects(try MacEvents.ReminderFilter(["include_completed": 1]))
    let timed = try MacEvents.ReminderPlan(
      [
        "title": "Ink", "list": "Press", "due": "2028-11-05T01:30:00-06:00",
        "priority": "high",
      ], updating: false)
    precondition(timed.due?.timeZone?.secondsFromGMT() == -21600 && timed.due?.hour == 1)
    precondition(timed.list == "Press" && timed.priority == 1)
    let cleared = try MacEvents.ReminderPlan(["id": "one", "due": NSNull()], updating: true)
    let kept = try MacEvents.ReminderPlan(["id": "one", "completed": true], updating: true)
    precondition(cleared.setDue && cleared.due == nil && !kept.setDue && kept.completed == true)
    rejects(try MacEvents.ReminderPlan(["id": "one", "completed": 1], updating: true))
    rejects(try MacEvents.ReminderPlan(["id": "one", "due": "2028-13-05"], updating: true))
    rejects(try MacEvents.ReminderPlan(["id": "one"], updating: true))
    rejects(
      try MacEvents.ReminderPlan(
        ["id": "one", "list": "Another", "title": "Moved"], updating: true))
    let now = Date(timeIntervalSince1970: 1000)
    let selections = ReminderSelections()
    let target = ReminderSelection(id: "one", calendar: "paper", modified: now, completed: false)
    let moved = ReminderSelection(id: "one", calendar: "ink", modified: now, completed: false)
    let changed = ReminderSelection(
      id: "one", calendar: "paper", modified: now.addingTimeInterval(3), completed: false)
    let complete = ReminderSelection(id: "one", calendar: "paper", modified: now, completed: true)
    selections.remember(target, owner: "oneBot", now: now)
    precondition(selections.find("one", owner: "anotherBot", now: now) == nil)
    precondition(selections.find("one", owner: "oneBot", now: now) == target)
    precondition(selections.find("one", owner: "oneBot", now: now.addingTimeInterval(3600)) == nil)
    for row in [nil, moved, changed, complete] {
      precondition(!target.accepts(row, writable: true, completing: true))
    }
    precondition(!target.accepts(target, writable: false, completing: true))
    precondition(target.accepts(target, writable: true, completing: true))
    precondition(!complete.accepts(complete, writable: true, completing: true))
    precondition(complete.accepts(complete, writable: true, completing: false))
  }

  static func photos() throws {
    let now = Date(timeIntervalSince1970: 1000)
    let tickets = PhotoTickets()
    let ticket = tickets.issue("assetA", owner: "jasper", modified: now, now: now)
    precondition(tickets.find(ticket, owner: "atlas", now: now) == nil)
    precondition(tickets.find(ticket, owner: "jasper", now: now.addingTimeInterval(3600)) == nil)
    precondition(tickets.find("assetA", owner: "jasper", now: now) == nil)
    precondition(
      !tickets.permits(ticket, owner: "jasper", id: "assetA", modified: now, hidden: true, now: now)
    )
    precondition(
      !tickets.permits(
        ticket, owner: "jasper", id: "assetB", modified: now, hidden: false, now: now))
    precondition(
      !tickets.permits(
        ticket, owner: "jasper", id: "assetA", modified: nil, hidden: false, now: now))
    precondition(
      tickets.permits(ticket, owner: "jasper", id: "assetA", modified: now, hidden: false, now: now)
    )
    let photos = try MacPhotos.predicate(["media": "photo", "favorites": true])
    let screenshots = try MacPhotos.predicate(["media": "screenshot"])
    var image: MacFields = [
      "mediaType": PHAssetMediaType.image.rawValue, "mediaSubtype": 0, "favorite": true,
    ]
    precondition(photos.evaluate(with: image))
    image["mediaSubtype"] = PHAssetMediaSubtype.photoScreenshot.rawValue
    precondition(!photos.evaluate(with: image) && screenshots.evaluate(with: image))
    image["mediaSubtype"] = PHAssetMediaSubtype.photoLive.rawValue
    precondition(!photos.evaluate(with: image) && !screenshots.evaluate(with: image))
    rejects(try MacPhotos.predicate(["start": "2028-03-12", "end": "2028-01-01"]))
    rejects(try MacPhotos.predicate(["favorites": 0]))
    let bitmap = CGContext(
      data: nil, width: 24, height: 60, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    bitmap.setFillColor(red: 0.1, green: 0.2, blue: 0.9, alpha: 1)
    bitmap.fill(CGRect(x: 0, y: 0, width: 24, height: 60))
    let original = NSMutableData()
    let destination = CGImageDestinationCreateWithData(original, "public.jpeg" as CFString, 1, nil)!
    let metadata: [CFString: Any] = [
      kCGImagePropertyGPSDictionary: [
        kCGImagePropertyGPSLatitude: 5.0, kCGImagePropertyGPSLatitudeRef: "N",
        kCGImagePropertyGPSLongitude: 7.0, kCGImagePropertyGPSLongitudeRef: "E",
      ],
      kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFModel: "Synthetic Camera"],
      kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2028:06:05 01:23:45"],
    ]
    CGImageDestinationAddImage(destination, bitmap.makeImage()!, metadata as CFDictionary)
    precondition(CGImageDestinationFinalize(destination))
    let tagged = CGImageSourceCreateWithData(original, nil)!
    let before = CGImageSourceCopyPropertiesAtIndex(tagged, 0, nil) as! [CFString: Any]
    precondition(before[kCGImagePropertyGPSDictionary] != nil)
    precondition(
      (before[kCGImagePropertyTIFFDictionary] as? [CFString: Any])?[kCGImagePropertyTIFFModel]
        != nil)
    precondition(
      (before[kCGImagePropertyExifDictionary] as? [CFString: Any])?[
        kCGImagePropertyExifDateTimeOriginal] != nil)
    let selected = CGImageSourceCreateImageAtIndex(tagged, 0, nil)!
    for (cap, width, height) in [(30, 12, 30), (100, 24, 60)] {
      let copy = try MacPhotos.jpeg(selected, cap: cap)
      precondition(copy.starts(with: [0xff, 0xd8, 0xff]) && copy.suffix(2) == Data([0xff, 0xd9]))
      let source = CGImageSourceCreateWithData(copy as CFData, nil)!
      let decoded = CGImageSourceCreateImageAtIndex(source, 0, nil)!
      precondition(decoded.width == width && decoded.height == height)
      let tags = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
      precondition(tags?[kCGImagePropertyGPSDictionary] == nil)
      precondition(
        (tags?[kCGImagePropertyTIFFDictionary] as? [CFString: Any])?[kCGImagePropertyTIFFModel]
          == nil)
      // ImageIO supplies pixel dimensions in EXIF even for a new bitmap.
      let exif = tags?[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
      precondition(
        Set(exif.keys).isSubset(of: [
          kCGImagePropertyExifPixelXDimension, kCGImagePropertyExifPixelYDimension,
        ]))
    }
  }

  static func mail() throws {
    let draft: MacFields = [
      "to": ["dana+ink@example.test", "paper@example.test"], "cc": ["press+team@example.test"],
      "subject": "Proof & color? #3", "body": "First line\nNext &bcc=literal? % + 📝",
    ]
    let url = try MacService.mailURL(draft)
    let parsed = URLComponents(url: url, resolvingAgainstBaseURL: false)!
    precondition(
      parsed.scheme == "mailto" && parsed.path == "dana+ink@example.test,paper@example.test")
    let query = parsed.queryItems!
    precondition(query.map(\.name) == ["subject", "cc", "body"])
    precondition(
      query[0].value == draft["subject"] as? String && query[1].value == "press+team@example.test")
    precondition(query[2].value == draft["body"] as? String && parsed.fragment == nil)
    for patch: MacFields in [
      ["attachments": ["test.jpg"]], ["bcc": ["hidden@example.test"]],
      ["subject": "Hi\r\nBcc: other"], ["cc": ["x@example.test\n"]],
      ["to": ["x@example.test?body=bad"]], ["body": ""],
    ] {
      rejects(try MacService.mailURL(draft.merging(patch) { _, new in new }))
    }
  }
}
