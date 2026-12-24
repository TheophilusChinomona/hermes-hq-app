import Foundation
import Testing
@testable import HermesHQNative

private nonisolated final class FakeGateway: GatewayClient, @unchecked Sendable {
    typealias Answer = @Sendable (_ method: String, _ params: JSONValue) async throws -> JSONValue
    typealias Page = @Sendable (_ path: String, _ query: [URLQueryItem]) throws -> Data
    let account = GatewayAccount(id: "composer-110-\(UUID().uuidString)", baseURL: URL(string: "https://example.com")!, kind: .password,
                                 username: "demo", label: "Demo")
    private let ready: JSONValue
    private let lock = NSLock()
    private let hub = Broadcast<GatewayEvent>()
    private var answer: Answer
    private var page: Page = { _, _ in Data(#"{"messages":[]}"#.utf8) }
    private var log: [(method: String, params: JSONValue)] = []
    private var pages: [[URLQueryItem]] = []

    init(authority: Bool = true, _ answer: @escaping Answer = { _, _ in [:] }) {
        ready = ["session_authority": .bool(authority)]
        self.answer = answer
    }

    func answering(_ answer: @escaping Answer) { lock.withLock { self.answer = answer } }
    func paging(_ page: @escaping Page) { lock.withLock { self.page = page } }
    func calls(_ method: String) -> [JSONValue] { lock.withLock { log.filter { $0.method == method }.map(\.params) } }
    var queries: [[URLQueryItem]] { lock.withLock { pages } }

    func rest(_ method: String, _ path: String, query: [URLQueryItem], body: Data?) async throws -> Data {
        let page = lock.withLock { pages.append(query); return self.page }
        return try page(path, query)
    }
    func call(_ method: String, _ params: JSONValue, timeout: Duration) async throws -> JSONValue {
        let answer = lock.withLock { log.append((method, params)); return self.answer }
        if method == "session.resume" || method == "session.activate" {
            return ["session_id": "rt-demo", "stored_session_id": "chat-demo", "messages": [], "info": ["version": "1.1.0"]]
        }
        return try await answer(method, params)
    }
    func events() -> AsyncStream<GatewayEvent> { hub.subscribe() }
    func connectionStates() -> AsyncStream<ConnectionState> { AsyncStream { $0.yield(.ready) } }
    var latestReady: JSONValue? { ready }
    func appDidBecomeActive() {}
    func appDidEnterBackground() {}
    func shutdown() { hub.finish() }
}

@MainActor private func comesTrue(_ condition: () -> Bool) async -> Bool {
    let end = ContinuousClock.now + .seconds(3)
    while !condition() {
        if ContinuousClock.now > end { return false }
        try? await Task.sleep(for: .milliseconds(5))
    }
    return true
}

/// Holds an answer back until the test lets it go.
private actor HeldAnswer {
    private var open = false
    private var waiting: [CheckedContinuation<Void, Never>] = []
    func wait() async { if !open { await withCheckedContinuation { waiting.append($0) } } }
    func release() { open = true; waiting.forEach { $0.resume() }; waiting = [] }
}

@MainActor private final class Chat {
    let client: FakeGateway
    let session: LiveChatSession
    var drafts: [(text: String, notice: String)] = []
    var notices: [String] = []

    init(_ client: FakeGateway) {
        self.client = client
        let folder = FileManager.default.temporaryDirectory.appending(path: "hq-composer-110-\(UUID().uuidString)", directoryHint: .isDirectory)
        session = LiveChatSession(client: client, account: client.account, profile: "otto", storedSessionId: "chat-demo", title: "Demo", head: nil,
                                  cache: TranscriptCache(root: folder, limits: .init()), resolveSessionId: { "chat-demo" }, frameMode: .manual)
        session.onDraftReturned = { [weak self] text, notice in self?.drafts.append((text, notice)) }
        session.onNotice = { [weak self] in self?.notices.append($0) }
    }

    func open() async -> Bool {
        session.start()
        return await eventually { session.runtimeSessionId != nil && session.connection == .ready && session.openFinished }
    }
    func close() { session.stopObserving(); session.stopListening() }
    func event(_ type: String, _ payload: JSONValue = .null) {
        session.receive(GatewayEvent(type: type, sessionId: session.runtimeSessionId ?? "", seq: nil, payload: payload))
    }
    func user(_ text: String) -> ChatMessage? { session.messages.last { $0.role == .user && $0.plainText == text } }
}

@Suite(.serialized) @MainActor struct Hermes110SendsTests {
    // MARK: Don't Send

    @Test func aMessageHermesNeverRanComesBackAndIsNotSentAgain() async throws {
        let gate = HeldAnswer()
        let chat = Chat(FakeGateway { method, _ in
            switch method {
            case "prompt.submit": await gate.wait(); throw RPCError(code: 4001, message: "admission_cancelled", data: ["reason": "admission_cancelled"])
            case "prompt.cancel": return ["admission_id": "a1", "status": "terminal", "outcome": "cancelled"]
            default: return [:]
            }
        })
        defer { chat.close() }
        try #require(await chat.open())
        chat.session.send("Book the garden", display: nil)
        try #require(await eventually { chat.client.calls("prompt.submit").count == 1 })
        let id = try #require(chat.user("Book the garden")?.id)
        #expect(chat.session.canWithdraw(id))
        chat.session.withdraw(id)
        try #require(await eventually { !chat.drafts.isEmpty })
        await gate.release()
        try await Task.sleep(for: .milliseconds(100))
        #expect(chat.drafts.map(\.text) == ["Book the garden"])
        #expect(chat.drafts.first?.notice == LiveChatSession.withdrawnNotice)
        #expect(chat.user("Book the garden") == nil)
        #expect(chat.client.calls("prompt.submit").count == 1)
        let cancel = try #require(chat.client.calls("prompt.cancel").first)
        #expect(cancel["input_id"]?.string == AuthorityWire.submissionId(for: id).string)
        #expect(cancel["admission_id"] == nil)
        #expect(!chat.session.isRunning)
    }

    @Test func aMessageAlreadyRunningStaysAndRestoresNothing() async throws {
        let gate = HeldAnswer()
        let chat = Chat(FakeGateway { method, _ in
            switch method {
            case "prompt.submit": await gate.wait(); return ["status": "streaming", "user_row_id": 12]
            case "prompt.cancel": return ["admission_id": "a1", "status": "started"]
            default: return [:]
            }
        })
        defer { chat.close() }
        try #require(await chat.open())
        chat.session.send("Book the garden", display: nil)
        try #require(await eventually { chat.client.calls("prompt.submit").count == 1 })
        chat.session.withdraw(try #require(chat.user("Book the garden")?.id))
        try #require(await eventually { !chat.notices.isEmpty })
        #expect(chat.notices == ["This message had already reached the Bot."])
        #expect(chat.drafts.isEmpty)
        #expect(chat.user("Book the garden") != nil)
        await gate.release()
        #expect(await eventually { chat.session.acceptedSends == 1 })
    }

    @Test func aGatewayWithoutItSaysSoOnceAndHidesTheRow() async throws {
        let gate = HeldAnswer()
        let chat = Chat(FakeGateway { method, _ in
            switch method {
            case "prompt.submit": await gate.wait(); return ["status": "streaming", "user_row_id": 12]
            case "prompt.cancel": throw RPCError(code: 4001, message: "invalid_params", data: ["reason": "invalid_params"])
            default: return [:]
            }
        })
        defer { chat.close() }
        try #require(await chat.open())
        chat.session.send("Book the garden", display: nil)
        try #require(await eventually { chat.client.calls("prompt.submit").count == 1 })
        let id = try #require(chat.user("Book the garden")?.id)
        chat.session.withdraw(id)
        try #require(await eventually { !chat.notices.isEmpty })
        #expect(chat.notices == ["This gateway can’t take back a message."])
        #expect(!chat.session.canWithdraw(id))
        #expect(chat.drafts.isEmpty && chat.user("Book the garden") != nil)
        await gate.release()
        #expect(await eventually { chat.session.acceptedSends == 1 })
    }

    @Test func classicGatewayNeverOffersIt() async throws {
        let gate = HeldAnswer()
        let chat = Chat(FakeGateway(authority: false) { method, _ in
            if method == "prompt.submit" { await gate.wait(); return ["status": "streaming", "user_row_id": 12] }
            return [:]
        })
        defer { chat.close() }
        try #require(await chat.open())
        chat.session.send("Book the garden", display: nil)
        try #require(await eventually { chat.client.calls("prompt.submit").count == 1 })
        #expect(!chat.session.canWithdraw(try #require(chat.user("Book the garden")?.id)))
        await gate.release()
    }

    @Test func onlyAMessageCancelledBeforeItsRunCounts() {
        #expect(LiveChatSession.neverRan(["status": "terminal", "outcome": "cancelled"]))
        #expect(!LiveChatSession.neverRan(["status": "terminal", "outcome": "cancelled", "execution_generation": 3]))
        #expect(!LiveChatSession.neverRan(["status": "terminal", "outcome": "completed"]))
        #expect(!LiveChatSession.neverRan(["status": "started"]))
        #expect(!LiveChatSession.neverRan(.null))
    }

    // MARK: What became of a correction

    @Test func receiptReading() {
        func read(_ outcome: String, _ evidence: JSONValue? = nil) -> SteerEvidence.Reading {
            var receipt: [String: JSONValue] = ["status": "terminal", "outcome": .string(outcome)]
            receipt["steer_evidence"] = evidence
            return SteerEvidence.read(.object(receipt))
        }
        #expect(read("interrupted", "consumed") == .evidence(.consumed))
        #expect(read("interrupted", "needs_confirmation") == .evidence(.needsConfirmation))
        #expect(read("interrupted", "unknown") == .evidence(.unknown))
        #expect(read("interrupted", "something_new") == .evidence(.unknown))
        #expect(read("interrupted") == .silent)
        #expect(read("cancelled") == .silent)
        #expect(read("steered") == .delivered)
        #expect(SteerEvidence.read(["status": "started"]) == .wait)
        #expect(SteerEvidence.read(["status": "unknown"]) == .evidence(.unknown))
        let named = RPCError(code: 4001, message: "admission_started", data: ["reason": "admission_started", "detail": "steer_evidence=consumed: a reply came back"])
        #expect(SteerEvidence.named(in: named) == .consumed)
        #expect(SteerEvidence.isOpen(named))
        #expect(!SteerEvidence.isOpen(RPCError(code: 4001, message: "admission_not_found", data: nil)))
    }

    /// A chat with a reply running and one message waiting whose steer is about to go missing.
    private func waiting(_ answer: @escaping FakeGateway.Answer) async throws -> Chat {
        let chat = Chat(FakeGateway(answer))
        try #require(await chat.open())
        chat.session.steerReceiptWaits = [.zero, .milliseconds(5), .milliseconds(5)]
        chat.event("message.start", ["admission_id": "running"])
        chat.session.applyServerQueue(from: ["running": true, "pending": [
            ["admission_id": "a1", "input_id": "hq-local-user-queued-1", "status": "queued", "text": "Use blue ink", "controls": ["steer"]]]])
        try #require(chat.session.canSteer("a1"))
        return chat
    }

    @Test(arguments: [("consumed", "The Bot received this correction"), ("needs_confirmation", "The Bot may not have seen this. Check its reply"),
                      ("unknown", "Could not confirm")])
    func aLostSteerShowsWhatItsReceiptSays(evidence: String, sentence: String) async throws {
        let chat = try await waiting { method, _ in
            switch method {
            case "prompt.steer_queued": throw RPCError(code: 4001, message: "admission_started", data: ["reason": "admission_started"])
            case "prompt.receipt": return ["admission_id": "a1", "status": "terminal", "outcome": "interrupted", "steer_evidence": .string(evidence)]
            default: return [:]
            }
        }
        defer { chat.close() }
        #expect(!(await chat.session.steerQueued("a1")))
        try #require(await eventually { chat.session.steerCaption("a1") == sentence })
        #expect(!chat.session.canSteer("a1"))
        #expect(chat.notices.isEmpty)
        // The row outlives Hermes's own list, once, until it is dismissed.
        chat.session.applyServerQueue(from: ["running": false, "pending": []])
        #expect(chat.session.serverQueuedMessages.map(\.id) == ["a1"])
        #expect(chat.client.calls("prompt.submit").isEmpty && chat.client.calls("prompt.steer_queued").count == 1)
        chat.session.discardQueued("a1")
        #expect(chat.session.serverQueuedMessages.isEmpty && chat.client.calls("prompt.cancel").isEmpty)
    }

    @Test func aReceiptThatNeverSettlesReadsAFewTimesThenSaysSo() async throws {
        let chat = try await waiting { method, _ in
            switch method {
            case "prompt.steer_queued": throw RPCError(code: 4001, message: "admission_started", data: ["reason": "admission_started"])
            case "prompt.receipt": return ["admission_id": "a1", "status": "started"]
            default: return [:]
            }
        }
        defer { chat.close() }
        _ = await chat.session.steerQueued("a1")
        #expect(chat.session.steerCaption("a1") == "Checking…")
        try #require(await eventually { chat.session.steerCaption("a1") == "Could not confirm" })
        #expect(chat.client.calls("prompt.receipt").count == 3)
        #expect(LiveChatSession.steerReceiptWaits.count == 8)
    }

    @Test(arguments: [true, false]) func anOlderGatewayKeepsTodaysNotice(hasReceipts: Bool) async throws {
        let chat = try await waiting { method, _ in
            switch method {
            case "prompt.steer_queued": throw RPCError(code: 4001, message: "admission_started", data: ["reason": "admission_started"])
            case "prompt.receipt":
                guard hasReceipts else { throw RPCError(code: -32601, message: "Method not found", data: nil) }
                return ["admission_id": "a1", "status": "terminal", "outcome": "interrupted"]
            default: return [:]
            }
        }
        defer { chat.close() }
        _ = await chat.session.steerQueued("a1")
        try #require(await eventually { !chat.notices.isEmpty })
        #expect(chat.notices == ["Couldn’t confirm the change to this reply. Check the queue."])
        #expect(chat.session.steerCaption("a1") == nil)
    }

    @Test func aPlainRefusalReadsNoReceipt() async throws {
        let chat = try await waiting { method, _ in
            if method == "prompt.steer_queued" { throw RPCError(code: 4001, message: "admission_not_found", data: ["reason": "admission_not_found"]) }
            return [:]
        }
        defer { chat.close() }
        _ = await chat.session.steerQueued("a1")
        #expect(chat.notices.count == 1)
        #expect(chat.client.calls("prompt.receipt").isEmpty)
    }
}
