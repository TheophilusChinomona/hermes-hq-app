import WidgetKit
import Foundation
import Contacts
import CoreLocation
import EventKit
import Photos
import AppKit

typealias MacFields = [String: Any]
enum MacFailure: String, Error { case input, missing, busy, large, denied }
enum MacService {
    static let kinds = ["calendar", "reminders", "contacts", "location", "photos", "music", "drafts"]

    @MainActor private static var pending: [UUID: Task<MacFields, Error>] = [:]

    static func eventPermission(_ status: EKAuthorizationStatus, calendar: Bool) -> String {
        if status == .notDetermined { return "unknown" }
        if #available(macOS 14, *) {
            if calendar && status == .writeOnly { return "limited" }
            return status == .fullAccess ? "allowed" : "denied"
        }
        return status == .authorized ? "allowed" : "denied"
    }

    @MainActor static func permission(_ kind: String) -> String {
        switch kind {
        case "calendar", "reminders":
            let status = EKEventStore.authorizationStatus(for: kind == "calendar" ? .event : .reminder)
            return eventPermission(status, calendar: kind == "calendar")
        case "contacts":
            switch CNContactStore.authorizationStatus(for: .contacts) {
            case .authorized: return "allowed"
            case .limited: return "limited"
            case .notDetermined: return "unknown"
            default: return "denied"
            }
        case "photos":
            switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
            case .authorized: return "allowed"
            case .limited: return "limited"
            case .notDetermined: return "unknown"
            default: return "denied"
            }
        case "location":
            switch CLLocationManager().authorizationStatus {
            case .authorizedAlways: return "allowed"
            case .authorizedWhenInUse: return "limited"
            case .notDetermined: return "unknown"
            default: return "denied"
            }
        case "music": return MacMusic.permission()
        case "drafts": return "allowed"
        default: return "unavailable"
        }
    }

    // Requests never ask for permission. Only a change made in Settings,
    // or an explicit, one-time import in Tasks, enters this path.
    @MainActor static func authorize(_ kind: String, scopes: [String]) async -> String {
        let current = permission(kind)
        let upgrade = kind == "calendar" && current == "limited" && scopes.contains("read")
        guard current == "unknown" || upgrade else { return current }
        switch kind {
        case "calendar", "reminders":
            let store = EKEventStore()
            if #available(macOS 14, *) {
                if kind == "calendar" { _ = try? await store.requestFullAccessToEvents() }
                else { _ = try? await store.requestFullAccessToReminders() }
            } else {
                _ = try? await store.requestAccess(to: kind == "calendar" ? .event : .reminder)
            }
        case "contacts": _ = try? await CNContactStore().requestAccess(for: .contacts)
        case "photos": _ = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        case "location": await MacLocation().ask()
        case "music": return await MacMusic.requestPermission()
        default: break
        }
        return permission(kind)
    }

    @MainActor static func handle(_ request: MacFields) async -> MacFields {
        do {
            switch request["action"] as? String {
            case "status":
                if let kind = request["kind"] as? String { return [kind: permission(kind)] }
                return Dictionary(uniqueKeysWithValues: kinds.map { ($0, permission($0) as Any) })
            case "authorize":
                let kind = try request.required("kind")
                return ["permission": await authorize(kind, scopes: request["scopes"] as? [String] ?? [])]
            case "cancel":
                guard let token = UUID(uuidString: try request.required("token")) else { throw MacFailure.input }
                pending[token]?.cancel()
                return done([:])
            case "compose":
                guard let draft = request["draft"] as? MacFields else { throw MacFailure.input }
                try compose(draft)
                return done([:])
            case "alarms":
                try await AlarmBackups.sync(request)
                return done([:])
            case "protectedPrompt": return try await ProtectedPrompt.show(request)
            case "shortcutNext": return await ShortcutInbox.shared.next()
            case "shortcutResult": return ["accepted": ShortcutInbox.shared.settle(request)]
            case "shortcutClose":
                ShortcutInbox.shared.close()
                return done([:])
            case "reloadWidgets":
                // Only what the widget reads changed. macOS asks it for its timeline again.
                WidgetCenter.shared.reloadTimelines(ofKind: request["kind"] as? String == "tasks" ? "hq.tasks" : "hq.tile")
                return done([:])
            case "placedWidgets":
                let placed: [WidgetInfo] = try await withCheckedThrowingContinuation { next in
                    WidgetCenter.shared.getCurrentConfigurations { next.resume(with: $0) }
                }
                var names: [WidgetFamily: String] = [.systemSmall: "small", .systemMedium: "medium", .systemLarge: "large"]
                if #available(macOS 14, *) { names[.systemExtraLarge] = "extraLarge" }
                return done(["families": placed.filter { $0.kind == "hq.tile" }.compactMap { names[$0.family] },
                             "tasks": placed.contains { $0.kind == "hq.tasks" }])
            case "observeChats":
                ChatDonation.observe(NSApp?.delegate)
                return done([:])
            case "donate":
                try await ChatDonation.donate(request)
                return done([:])
            case "forgetChats":
                try await ChatDonation.forget(request)
                return done([:])
            case "sharePicker":
                try SharePicker.respond(request)
                return done([:])
            case "shareReceipt":
                guard let id = UUID(uuidString: try request.required("ticket")) else { throw MacFailure.input }
                let result: String
                if let step = request["step"] as? String {
                    guard ["sending", "sent", "busy", "failed", "expired", "uncertain"].contains(step) else { throw MacFailure.input }
                    result = step
                } else {
                    guard let received = request["received"] as? Bool else { throw MacFailure.input }
                    result = received ? "received" : "failed"
                }
                let notice = Notification.Name("com.hqbot.share." + result + "." + id.uuidString)
                DistributedNotificationCenter.default().postNotificationName(notice, object: nil, userInfo: nil, deliverImmediately: true)
                return done([:])
            case "import":
                guard permission("reminders") == "allowed" else { throw MacFailure.denied }
                let result = try await MacEvents.importPage(offset: request["offset"] as? Int ?? 0)
                return done(result)
            case "perform":
                let op = try request.required("op")
                let kind = String(op.prefix(while: { $0 != "." }))
                guard let choices = request["scopes"] as? [String], !choices.isEmpty,
                      let args = request["args"] as? MacFields else { throw MacFailure.denied }
                let device = try request.required("device")
                guard let token = UUID(uuidString: try request.required("token")), pending[token] == nil else {
                    throw MacFailure.input
                }
                let expires = try deadline(request["expires"])
                let access = permission(kind)
                let scopes = try allowedScopes(op, args, Set(choices), permission: access)
                // Contacts, EventKit and PhotoKit have synchronous calls. Keep
                // the main actor available to receive a revocation meanwhile.
                let task = Task.detached(priority: .userInitiated) {
                    try await perform(op, args, scopes, device, expires)
                }
                pending[token] = task
                defer { pending[token] = nil }
                let reply = try await task.value
                guard !task.isCancelled, permission(kind) == access else { throw MacFailure.denied }
                return reply
            default: throw MacFailure.input
            }
        } catch MacFailure.denied { return ["status": "unavailable"] }
        catch let issue as MacFailure { return ["status": "failed", "error": issue.rawValue] }
        catch { return ["status": "failed"] }
    }

    static func allowedScopes(_ op: String, _ args: MacFields, _ scopes: Set<String>,
                              permission: String) throws -> Set<String> {
        guard permission == "allowed" || permission == "limited" else { throw MacFailure.denied }
        let full = permission == "allowed"
        switch op {
        case "contacts.search":
            guard !scopes.isDisjoint(with: ["phone", "email", "address", "birthday"]) else { throw MacFailure.denied }
        case "location.get":
            guard scopes.contains("city"), full || !scopes.contains("locked") else { throw MacFailure.denied }
        case "calendar.list", "reminders.list":
            guard full, scopes.contains("read") else { throw MacFailure.denied }
        case "calendar.create":
            guard scopes.contains("write"), full || args["calendar"] == nil else { throw MacFailure.denied }
            if !full { return ["write"] }
        case "reminders.create", "reminders.update":
            guard full, scopes.contains("write") else { throw MacFailure.denied }
        case "music.now":
            guard scopes.contains("nowPlaying") else { throw MacFailure.denied }
        case "music.control":
            guard scopes.contains("control") else { throw MacFailure.denied }
        case "photos.search":
            guard scopes.contains("find") else { throw MacFailure.denied }
        case "photos.get":
            guard scopes.isSuperset(of: ["send", "find"]) else { throw MacFailure.denied }
        default: throw MacFailure.denied
        }
        return scopes
    }

    // JS passes the gateway deadline in milliseconds. A queued native call
    // can outlive its request, even before the cancellation message arrives.
    static func deadline(_ value: Any?, now: Date = Date()) throws -> Date {
        guard let stamp = value as? Double, stamp.isFinite else { throw MacFailure.input }
        let expires = Date(timeIntervalSince1970: stamp / 1000)
        try checkActive(expires, now: now)
        return expires
    }
    static func checkActive(_ expires: Date, now: Date = Date()) throws {
        try Task.checkCancellation()
        guard now < expires else { throw MacFailure.busy }
    }

    private static func perform(_ op: String, _ args: MacFields, _ scopes: Set<String>, _ device: String,
                                _ expires: Date) async throws -> MacFields {
        try checkActive(expires)
        switch op {
        case "music.now", "music.control":
            return done(try await MacMusic.perform(op, args, scopes, expires))
        case "contacts.search": return done(try MacContacts.search(args, scopes))
        case "location.get": return done(try await MacLocation().place(args, scopes))
        case "reminders.list", "calendar.list":
            return done(try await MacEvents.list(op, args, device: device))
        case "reminders.create", "reminders.update", "calendar.create":
            return done(try MacEvents.change(op, args, read: scopes.contains("read"), device: device, expires: expires))
        case "photos.search":
            return done(try MacPhotos.search(args, device: device))
        case "photos.get":
            return try await MacPhotos.image(args, device: device)
        default: throw MacFailure.denied
        }
    }
    static func done(_ result: MacFields) -> MacFields { ["status": "done", "result": result] }
    static func list(_ key: String, _ values: [MacFields], limit: Int, extra: MacFields = [:]) -> MacFields {
        var result = extra
        var sent: [MacFields] = []
        var remaining = 57000 - ((try? JSONSerialization.data(withJSONObject: extra).count) ?? 0)
        for entry in values.prefix(limit) {
            guard let size = try? JSONSerialization.data(withJSONObject: entry).count, size + 1 < remaining else { break }
            remaining -= size + 1
            sent.append(entry)
        }
        result[key] = sent
        result["count"] = sent.count
        if sent.count < values.count { result["more"] = true }
        return result
    }

    // Only a local click on Review in Mail opens this URL. Escape every
    // header independently, including + and & in recipients and message text.
    static func mailURL(_ draft: MacFields) throws -> URL {
        let keys: Set<String> = ["id", "at", "profile", "to", "cc", "subject", "body"]
        guard keys.isSuperset(of: draft.keys),
              let to = draft["to"] as? [String], !to.isEmpty, to.count <= 20,
              let cc = draft["cc"] as? [String], cc.count <= 20,
              (to + cc).allSatisfy({ $0.utf8.count <= 254 &&
                  $0.range(of: #"\A[-+a-zA-Z0-9._%]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\z"#, options: .regularExpression) != nil }),
              let subject = draft["subject"] as? String, subject.utf16.count <= 500,
              subject.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil,
              let body = draft["body"] as? String, body.utf16.count <= 12000,
              !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !body.contains("\0")
        else { throw MacFailure.input }
        func escape(_ text: String) -> String {
            text.addingPercentEncoding(withAllowedCharacters: CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~@"))) ?? ""
        }
        let base = "mailto:" + to.map(escape).joined(separator: ",")
        let carbon = cc.isEmpty ? "" : "&cc=" + cc.map(escape).joined(separator: ",")
        guard let url = URL(string: base + "?subject=" + escape(subject) + carbon + "&body=" + escape(body)) else { throw MacFailure.input }
        return url
    }
}
extension Dictionary where Key == String, Value == Any {
    func value(_ key: String, max: Int = 500) -> String? {
        guard let text = self[key] as? String else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : String(trimmed.prefix(max))
    }
    func required(_ key: String, max: Int = 500) throws -> String {
        guard let found = value(key, max: max), let original = self[key] as? String,
              original.trimmingCharacters(in: .whitespacesAndNewlines).count <= max else { throw MacFailure.input }
        return found
    }
    func optional(_ key: String, max: Int = 500) throws -> String? {
        if self[key] == nil { return nil }
        return try required(key, max: max)
    }
    func flag(_ key: String) throws -> Bool? {
        guard let raw = self[key] else { return nil }
        guard let value = raw as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID() else { throw MacFailure.input }
        return value.boolValue
    }
    func limit(_ standard: Int, _ maximum: Int) -> Int {
        Swift.max(1, Swift.min(self["limit"] as? Int ?? standard, maximum))
    }
}

@_cdecl("HQMacRequest")
public func receiveMacRequest(_ input: UnsafePointer<CChar>, _ token: UnsafeMutableRawPointer,
                              _ finish: @escaping @convention(c) (UnsafeMutableRawPointer, UnsafePointer<CChar>) -> Void) {
    // Copy before returning to Node. Never serialize a framework error or
    // log a request, search result, photo, location, address or draft.
    let bytes = Data(String(cString: input).utf8)
    Task { @MainActor in
        let args = (try? JSONSerialization.jsonObject(with: bytes)) as? MacFields ?? [:]
        let reply = await MacService.handle(args)
        let data = try? JSONSerialization.data(withJSONObject: reply)
        (data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}").withCString { finish(token, $0) }
    }
}
