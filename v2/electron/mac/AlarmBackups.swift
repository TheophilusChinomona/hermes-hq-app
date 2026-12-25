import Foundation
import UserNotifications

// HQ rings its own alarms while it is open. macOS keeps a copy of the next ones, and plays the notification
// sound if HQ was closed or stopped. HQ takes each copy back the moment it rings by itself.
enum AlarmBackups {
    static let prefix = "hq.alarm."
    struct Entry: Equatable { let key: String; let title: String; let at: Date }

    static func entries(_ raw: Any?, now: Date = Date()) throws -> [Entry] {
        guard let rows = raw as? [MacFields], rows.count <= 48 else { throw MacFailure.input }
        return try rows.compactMap { row in
            guard let stamp = row["at"] as? Double, stamp.isFinite else { throw MacFailure.input }
            let at = Date(timeIntervalSince1970: stamp / 1000)
            guard at > now else { return nil }
            return Entry(key: prefix + (try row.required("key", max: 120)), title: try row.required("title", max: 60), at: at)
        }
    }

    static func sync(_ request: MacFields) async throws {
        let wanted = try entries(request["schedule"])
        let body = try request.required("body", max: 200)
        let center = UNUserNotificationCenter.current()
        let keys = Set(wanted.map(\.key))
        let waiting = Set(await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(prefix) })
        center.removePendingNotificationRequests(withIdentifiers: Array(waiting.subtracting(keys)))
        guard await center.notificationSettings().authorizationStatus == .authorized else { return }
        for entry in wanted where !waiting.contains(entry.key) {
            let content = UNMutableNotificationContent()
            content.title = entry.title
            content.body = body
            content.sound = .default
            // A few seconds later than HQ's own ring, so an open HQ withdraws it first.
            let delay = max(1, entry.at.timeIntervalSinceNow + 3)
            try? await center.add(UNNotificationRequest(identifier: entry.key, content: content,
                                                        trigger: UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false)))
        }
    }
}
