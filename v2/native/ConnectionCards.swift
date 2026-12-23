import Foundation

// A Bot asks for an app in a chat (`connection.request`), and Hermes reports each step (`connection.update`).
// This is an event, not a request to answer: the Bot waits on its own operation until its deadline, so a card this
// device never shows holds that Bot. The desktop app keeps the same rules in electron/connectionCards.ts.

nonisolated struct ConnectionAsk: Sendable, Equatable, Identifiable {
    /// A value the app needs before it can be set up.
    struct Field: Sendable, Equatable, Identifiable {
        var name: String
        var prompt: String
        var required: Bool
        var secret: Bool
        var value: String
        var id: String { name }
    }

    struct Target: Sendable, Equatable, Identifiable {
        var name: String
        var kind: String
        var action: ConnectionTargetAction
        var state: ConnectionTargetState
        var title: String?
        var about: String?
        var detail: String?
        var instructions: String?
        var link: URL?
        var launch: String?
        var warning: String?
        var fields: [Field] = []
        var id: String { name }

        /// Signing in to an account, rather than adding a skill or a plugin.
        var signsIn: Bool { kind == "connector" || kind == "mcp" }
        var finished: Bool { state == .connected || state == .skipped }
        var failed: Bool { state == .failed || state == .expired }
    }

    enum Answer: Sendable, Equatable {
        case approve(String, env: [String: String])
        case skip(String)
        case retry(String)
        /// Carry on without what is left.
        case proceed
        /// The browser came back: read the account now.
        case wake
    }

    var id: String
    var seq: Int
    var deadline: Date?
    var targets: [Target]
    var suggested: [String] = []

    var open: [Target] { targets.filter { !$0.finished } }

    init?(_ value: JSONValue) {
        guard let id = ManagedWire.text(value["op_id"]), let rows = value["targets"]?.array else { return nil }
        self.id = id
        seq = value["seq"]?.int ?? 0
        deadline = value["deadline_at"]?.double.flatMap { $0 > 0 ? Date(timeIntervalSince1970: $0) : nil }
        suggested = (value["display"]?["suggested"]?.array ?? []).compactMap { ManagedWire.text($0) }
        targets = rows.compactMap { row in
            guard let name = ManagedWire.text(row["name"]) else { return nil }
            let scan = row["scan"]
            return Target(name: name, kind: ManagedWire.text(row["kind"]) ?? "connector",
                          action: ManagedWire.text(row["action"]).flatMap(ConnectionTargetAction.init(rawValue:)) ?? .connect,
                          state: ManagedWire.text(row["state"]).flatMap(ConnectionTargetState.init(rawValue:)) ?? .pending,
                          title: ManagedWire.text(row["display"]), about: ManagedWire.text(row["description"]),
                          detail: ManagedWire.text(row["detail"]), instructions: ManagedWire.text(row["instructions"]),
                          link: ManagedWire.text(row["connect_url"]).flatMap { ManagedSignInLink.url($0) },
                          launch: ManagedWire.text(row["launch"]?["target"]),
                          warning: ManagedWire.text(scan?["status"]) == "passed" ? nil : ManagedWire.text(scan?["summary"]),
                          fields: (row["required_env"]?.array ?? []).compactMap { field in
                              ManagedWire.text(field["name"]).map {
                                  Field(name: $0, prompt: ManagedWire.text(field["prompt"]) ?? $0, required: field["required"]?.bool ?? true,
                                        secret: field["secret"]?.bool ?? true, value: field["default"]?.string ?? "")
                              }
                          })
        }
    }

    /// The call an answer makes. Only values the app asked for are sent. Nil when the card no longer has that app.
    func call(_ answer: Answer, session: String, profile: String?) -> (method: String, params: JSONValue)? {
        let owner: JSONValue = ["type": "session", "session_id": .string(session)]
        var params: [String: JSONValue] = ["owner": owner]
        if let profile { params["profile"] = .string(profile) }
        func respond(_ result: JSONValue) -> (String, JSONValue) {
            params["op_id"] = .string(id)
            params["result"] = result
            return ("connection.respond", .object(params))
        }
        switch answer {
        case .proceed: return respond(["settled_by": "continue"])
        case .wake:
            params["op_id"] = .string(id)
            return ("connectors.operation.wake", .object(params))
        case .retry(let name):
            guard targets.contains(where: { $0.name == name }) else { return nil }
            params["connectors"] = [.string(name)]
            params["reconnect"] = true
            return ("connectors.connect", .object(params))
        case .skip(let name):
            guard targets.contains(where: { $0.name == name }) else { return nil }
            return respond(["targets": [["name": .string(name), "status": "skipped"]]])
        case .approve(let name, let env):
            guard let target = targets.first(where: { $0.name == name }) else { return nil }
            var row: [String: JSONValue] = ["name": .string(name), "status": "approved"]
            let asked = Set(target.fields.map(\.name)), values = env.filter { asked.contains($0.key) && !$0.value.isEmpty }
            if !values.isEmpty { row["env"] = .object(values.mapValues { .string($0) }) }
            return respond(["targets": [.object(row)]])
        }
    }
}

/// A sign-in page a gateway may ask this device to open: https only (loopback http in DEBUG, for the stand-in gateway).
nonisolated enum ManagedSignInLink {
    static func url(_ link: String) -> URL? {
        guard let url = URL(string: link), let scheme = url.scheme?.lowercased(), let host = url.host else { return nil }
        if scheme == "https" { return url }
        #if DEBUG
        if scheme == "http", host == "127.0.0.1" || host == "localhost" { return url }
        #endif
        return nil
    }
}

/// The open cards of one account, by the chat's runtime id.
@MainActor final class ConnectionCards {
    static let events: Set<String> = ["connection.request", "connection.update"]
    private var asks: [String: [ConnectionAsk]] = [:]

    var sessions: Set<String> { Set(asks.keys) }

    func ask(for sessions: [String], now: Date = Date()) -> ConnectionAsk? {
        for session in sessions {
            if let ask = asks[session]?.last(where: { $0.deadline.map { $0 > now } ?? true }) { return ask }
        }
        return nil
    }

    /// The names an operation connected, once it is over. Nil: nothing to say.
    func receive(_ type: String, session: String, payload: JSONValue) -> [String]? {
        guard !session.isEmpty, var next = ConnectionAsk(payload) else { return nil }
        let old = asks[session]?.first { $0.id == next.id }
        // A replayed request can arrive after a newer update.
        if let old, old.seq > next.seq { return nil }
        guard type == "connection.update" else {
            put(next, session)
            return nil
        }
        guard let old else { return nil }   // another device's page, or a card this chat never had
        if payload["settled"]?.bool == true {
            drop(next.id, session)
            return next.targets.filter { $0.state == .connected && $0.action != .disable && $0.action != .remove }
                .map { $0.title ?? ManagedWire.title($0.name) }
        }
        next.suggested = old.suggested
        put(next, session)
        return nil
    }

    /// A resume names the one open operation, or none.
    func restore(session: String, pending: JSONValue) {
        let ask = ConnectionAsk(pending)
        asks[session] = asks[session]?.filter { $0.id == ask?.id }
        if asks[session]?.isEmpty == true { asks[session] = nil }
        if let ask, asks[session]?.contains(where: { $0.seq > ask.seq }) != true { put(ask, session) }
    }

    func forget(_ session: String) { asks[session] = nil }
    func removeAll() { asks = [:] }

    private func put(_ ask: ConnectionAsk, _ session: String) {
        var rows = asks[session] ?? []
        if let at = rows.firstIndex(where: { $0.id == ask.id }) { rows[at] = ask } else { rows.append(ask) }
        asks[session] = rows
    }

    private func drop(_ id: String, _ session: String) {
        asks[session]?.removeAll { $0.id == id }
        if asks[session]?.isEmpty == true { asks[session] = nil }
    }
}
