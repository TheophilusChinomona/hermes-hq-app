import Foundation
import Testing
@testable import HermesHQNative

private nonisolated final class RenameTestBox<Value: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: Value
    init(_ value: Value) { stored = value }
    var value: Value {
        get { lock.withLock { stored } }
        set { lock.withLock { stored = newValue } }
    }
    func update<Result>(_ body: (inout Value) -> Result) -> Result {
        lock.withLock { body(&stored) }
    }
}

private nonisolated final class TitleRenameStubClient: GatewayClient, @unchecked Sendable {
    typealias RPC = @Sendable (String, JSONValue) throws -> JSONValue
    typealias REST = @Sendable (String, String, [URLQueryItem], Data?) throws -> Data

    let account: GatewayAccount
    let capabilities: GatewayCapabilities = [.sessions, .chat]

    private let lock = NSLock()
    private var ready: JSONValue?
    private var rpcHandler: RPC?
    private var restHandler: REST?
    private var rpcCalls: [(method: String, params: JSONValue)] = []

    init(name: String, authority: Bool = true) {
        account = GatewayAccount(
            id: "https://example.com|title-\(name)-\(UUID().uuidString)",
            baseURL: URL(string: "https://example.com")!,
            kind: .password,
            username: "wren",
            label: "example.com"
        )
        if authority {
            ready = ["heartbeat": true, "replay_epoch": "e1", "session_authority": true]
        }
    }

    var latestReady: JSONValue? { lock.withLock { ready } }
    var connectionState: ConnectionState { .ready }
    private var ended = false
    var isShutDown: Bool { lock.withLock { ended } }
    func events() -> AsyncStream<GatewayEvent> { AsyncStream { $0.finish() } }
    func connectionStates() -> AsyncStream<ConnectionState> { AsyncStream { $0.yield(.ready); $0.finish() } }
    func appDidBecomeActive() {}
    func appDidEnterBackground() {}
    func shutdown() { lock.withLock { ended = true } }
    func setRPC(_ handler: @escaping RPC) { lock.withLock { rpcHandler = handler } }
    func setREST(_ handler: @escaping REST) { lock.withLock { restHandler = handler } }
    func calls(_ method: String) -> [JSONValue] { lock.withLock { rpcCalls.filter { $0.method == method }.map(\.params) } }

    func call(_ method: String, _ params: JSONValue, timeout: Duration) async throws -> JSONValue {
        let handler = lock.withLock { () -> RPC? in
            rpcCalls.append((method, params))
            return rpcHandler
        }
        guard let handler else { throw RPCError(code: -32601, message: "method not found", data: nil) }
        return try handler(method, params)
    }

    func rest(_ method: String, _ path: String, query: [URLQueryItem], body: Data?) async throws -> Data {
        guard let handler = lock.withLock({ restHandler }) else {
            throw HTTPError(status: 404, body: #"{"detail":"not_found"}"#)
        }
        return try handler(method, path, query, body)
    }
}

@MainActor
struct ChatTitleRenameTests {
    private func makeSession(_ client: TitleRenameStubClient) -> LiveChatSession {
        let cache = TranscriptCache(root: FileManager.default.temporaryDirectory
            .appending(path: "hq-title-test-\(UUID().uuidString)"))
        return LiveChatSession(
            client: client,
            account: client.account,
            profile: "ivy",
            storedSessionId: "draft-1",
            title: "New Chat",
            head: nil,
            cache: cache,
            resolveSessionId: nil,
            startsNew: false,
            frameMode: .manual
        )
    }

    @Test func authorityRenameInternalErrorDetectsDuplicateViaTitleLookup() async {
        let client = TitleRenameStubClient(name: "dup-exact")
        client.setRPC { method, params in
            switch method {
            case "session.resume":
                return ["session_id": "owner-1", "stored_session_id": "draft-1", "revision": 4, "execution_generation": 1]
            case "session.mutate":
                throw RPCError(code: -32603, message: "internal error", data: nil)
            case "session.list" where params["title"]?.string == "Studio notes":
                return ["sessions": [["session_id": "other-1", "id": "other-1", "title": "Studio notes"]]]
            default:
                return ["sessions": []]
            }
        }
        let session = makeSession(client)
        do {
            try await session.rename(to: "Studio notes")
            Issue.record("Expected duplicate title error")
        } catch {
            #expect(MenusError.text(error) == TitleMutation.duplicateReason)
        }
        #expect(session.title == "New Chat")
    }

    @Test func authorityRenameInternalErrorDetectsShadowedDuplicateViaStoredQuery() async {
        let client = TitleRenameStubClient(name: "dup-shadowed")
        client.setRPC { method, params in
            switch method {
            case "session.resume":
                return ["session_id": "owner-1", "stored_session_id": "draft-1", "revision": 4, "execution_generation": 1]
            case "session.mutate":
                throw RPCError(code: -32603, message: "internal error", data: nil)
            case "session.list" where params["title"]?.string == "Studio notes":
                return ["sessions": [["session_id": "other-2", "id": "other-2", "title": "Studio notes #2"]]]
            case "session.list" where params["scope"]?.string == "stored" && params["query"]?.string == "Studio notes":
                return ["sessions": [["session_id": "other-1", "id": "other-1", "title": "Studio notes"]]]
            default:
                return ["sessions": []]
            }
        }
        let session = makeSession(client)
        do {
            try await session.rename(to: "Studio notes")
            Issue.record("Expected shadowed duplicate title error")
        } catch {
            #expect(MenusError.text(error) == TitleMutation.duplicateReason)
        }
    }

    @Test func authorityRenameInternalErrorDetectsArchivedDuplicateViaSearch() async {
        let client = TitleRenameStubClient(name: "dup-archived")
        client.setRPC { method, _ in
            switch method {
            case "session.resume":
                return ["session_id": "owner-1", "stored_session_id": "draft-1", "revision": 4, "execution_generation": 1]
            case "session.mutate":
                throw RPCError(code: -32603, message: "internal error", data: nil)
            default:
                return ["sessions": []]
            }
        }
        client.setREST { method, path, query, _ in
            if method == "GET", path == "/api/sessions/search",
               query.contains(where: { $0.name == "q" && $0.value == "Studio notes" }) {
                return Data(#"{"results":[{"id":"archived-1","session_id":"archived-1","title":"Studio notes","archived":true}]}"#.utf8)
            }
            throw HTTPError(status: 404, body: #"{"detail":"not_found"}"#)
        }
        let session = makeSession(client)
        do {
            try await session.rename(to: "Studio notes")
            Issue.record("Expected archived duplicate title error")
        } catch {
            #expect(MenusError.text(error) == TitleMutation.duplicateReason)
        }
    }

    @Test func authorityRenameInternalErrorWithoutConflictUsesPlainFallback() async {
        let client = TitleRenameStubClient(name: "no-conflict")
        client.setRPC { method, params in
            switch method {
            case "session.resume":
                return ["session_id": "owner-1", "stored_session_id": "draft-1", "revision": 4, "execution_generation": 1]
            case "session.mutate":
                throw RPCError(code: -32603, message: "internal error", data: nil)
            case "session.list" where params["title"]?.string == "Studio notes":
                return ["sessions": [["session_id": "owner-1", "id": "draft-1", "title": "Studio notes"]]]
            default:
                return ["sessions": []]
            }
        }
        let session = makeSession(client)
        do {
            try await session.rename(to: "Studio notes")
            Issue.record("Expected plain fallback error")
        } catch {
            #expect(MenusError.text(error) == TitleMutation.genericFailureReason)
            #expect(!MenusError.text(error).localizedCaseInsensitiveContains("internal error"))
        }
    }

    @Test func validationRejectsBotChatAndOver100CharsBeforeRPC() async {
        let client = TitleRenameStubClient(name: "validate")
        let session = makeSession(client)
        for invalid in ["bot chat", " BOT CHAT ", String(repeating: "a", count: 101)] {
            do {
                try await session.rename(to: invalid)
                Issue.record("Expected validation refusal for \(invalid.count) chars")
            } catch {
                let text = MenusError.text(error)
                #expect(TitleMutation.isChoiceRefusal(text))
            }
        }
        #expect(client.calls("session.create").isEmpty)
        #expect(client.calls("session.resume").isEmpty)
        #expect(client.calls("session.mutate").isEmpty)
    }

    @Test func authorityRenameRetriesOnceOnRevisionConflict() async throws {
        let client = TitleRenameStubClient(name: "retry-fence")
        let attempts = RenameTestBox(0)
        client.setRPC { method, params in
            switch method {
            case "session.resume":
                return ["session_id": "owner-1", "stored_session_id": "draft-1", "revision": 4, "execution_generation": 1]
            case "session.mutate":
                let current = attempts.update { $0 += 1; return $0 }
                if current == 1 {
                    throw RPCError(code: 4001, message: "revision_conflict", data: ["revision": 9])
                }
                #expect(params["expected_revision"]?.int == 9)
                return ["session_id": "owner-1", "operation": "rename", "revision": 10, "title": "Studio review"]
            default:
                return ["sessions": []]
            }
        }
        let session = makeSession(client)
        let saved = try await session.rename(to: "Studio review")
        #expect(saved == "Studio review")
        #expect(client.calls("session.mutate").count == 2)
    }

    @Test func sessionStoreRenameCleansForwardedInternalErrorAndSessionIdLeak() async {
        let client = TitleRenameStubClient(name: "store-clean", authority: false)
        let mode = RenameTestBox("internal")
        client.setRPC { method, params in
            if method == "session.list", params["title"]?.string == "Studio notes" {
                return ["sessions": [["session_id": "other-9", "id": "other-9", "title": "Studio notes"]]]
            }
            return ["sessions": []]
        }
        client.setREST { method, path, _, _ in
            if path.hasSuffix("/mutation-snapshot") {
                return Data(#"{"session_id":"chat-1","exists":true,"runtime_revision":2,"runtime_generation":1}"#.utf8)
            }
            let current = mode.value
            if current == "internal" {
                throw HTTPError(status: 409, body: #"{"detail":"internal error"}"#)
            }
            if current == "leak" {
                throw HTTPError(status: 400, body: #"{"detail":"Title 'Studio notes' is already in use by session local-secret-id"}"#)
            }
            throw HTTPError(status: 500, body: nil)
        }
        let store = SessionStore(
            client: client,
            account: client.account,
            cacheDirectory: FileManager.default.temporaryDirectory.appending(path: "hq-store-title-\(UUID().uuidString)"),
            autoStart: false
        )
        defer { store.stop() }
        let row = SessionSummary(
            id: "chat-1", profile: "ivy", title: "Draft notes",
            preview: nil, lastActive: nil, source: nil, unread: false, isRunning: false
        )

        do {
            try await store.rename(row, to: "Studio notes")
            Issue.record("Expected duplicate error on 409 internal error")
        } catch {
            #expect(MenusError.text(error) == TitleMutation.duplicateReason)
        }

        mode.value = "leak"
        do {
            try await store.rename(row, to: "Studio notes")
            Issue.record("Expected sanitized duplicate error")
        } catch {
            let text = MenusError.text(error)
            #expect(text == TitleMutation.duplicateReason)
            #expect(!text.contains("local-secret-id"))
        }

        mode.value = "http500"
        await #expect(throws: HTTPError.self) {
            try await store.rename(row, to: "Other notes")
        }
    }

    @Test func choiceRefusalClassification() {
        #expect(TitleMutation.isChoiceRefusal(TitleMutation.duplicateReason))
        #expect(TitleMutation.isChoiceRefusal(TitleMutation.tooLongReason))
        #expect(TitleMutation.isChoiceRefusal(TitleMutation.reservedBotChatReason))
        #expect(TitleMutation.isChoiceRefusal(TitleMutation.canonicalBotChatReason))
        #expect(TitleMutation.isChoiceRefusal("Title 'Studio notes' is already in use"))
        #expect(!TitleMutation.isChoiceRefusal(TitleMutation.genericFailureReason))
        #expect(!TitleMutation.isChoiceRefusal("The connection dropped."))
    }
}
