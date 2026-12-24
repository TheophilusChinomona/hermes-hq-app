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

@Suite(.serialized) @MainActor struct Hermes110GoalTests {
    private func goal(_ status: GoalStatus = .active, updated: Double? = 1000, created: Double? = 500, paused: String? = nil) -> GoalSnapshot {
        GoalSnapshot(title: "Paint the shed", status: status, turnsUsed: 20, maxTurns: 20, contract: GoalContract(), subgoals: [], gates: [],
                     createdAt: created, updatedAt: updated, pausedReason: paused, lastVerdict: nil, lastReason: nil, waitBarrier: nil)
    }

    @Test func moreTurnsAreOneToAThousand() {
        #expect(GoalRules.turns(" 40 ") == 40)
        #expect(GoalRules.turns("1000") == 1000)
        for text in ["", "0", "-3", "1001", "ten", "4.5"] { #expect(GoalRules.turns(text) == nil) }
        #expect(GoalRules.continueCommand(40) == "/goal continue 40")
    }

    @Test func editAndContinueNeedAVersionThatHasThem() {
        #expect(!GoalRules.supportsActions(nil))
        #expect(!GoalRules.supportsActions("1.0.0"))
        #expect(GoalRules.supportsActions("1.0.8"))
        #expect(GoalRules.supportsActions("1.1.0"))
    }

    @Test func budgetAndStaleGoals() {
        #expect(GoalRules.budgetSpent(goal(.paused, paused: "turn budget exhausted (20/20)")))
        #expect(!GoalRules.budgetSpent(goal(.paused, paused: "paused by user")))
        #expect(!GoalRules.budgetSpent(goal(.active, paused: "turn budget exhausted (20/20)")))
        let later = Date(timeIntervalSince1970: 1000 + GoalRules.staleAfter)
        #expect(GoalRules.isStale(goal(), busy: false, now: later))
        #expect(!GoalRules.isStale(goal(), busy: true, now: later))
        #expect(!GoalRules.isStale(goal(), busy: false, now: later.addingTimeInterval(-1)))
        #expect(!GoalRules.isStale(goal(updated: nil, created: nil), busy: false, now: later))
    }

    private func store(_ answer: @escaping FakeGateway.Answer) -> (ActivityStore, FakeGateway) {
        let client = FakeGateway(answer)
        let store = ActivityStore(client: client, frameMode: .manual)
        store.bind(runtimeId: "rt-demo", profile: "otto", storedId: "chat-demo")
        return (store, client)
    }

    private func edits(_ client: FakeGateway) -> [JSONValue] {
        client.calls("session.control").filter { $0["action"]?.string == "goal.edit" }.compactMap { $0["args"] }
    }

    @Test func editNamesTheGoalItOpened() async throws {
        let (store, client) = store { _, _ in [:] }
        try await store.editGoal(runtimeId: "rt-demo", goal: goal(), text: "Paint the shed\nand the gate")
        #expect(edits(client) == [["text": "Paint the shed\nand the gate", "expected_title": "Paint the shed", "expected_created_at": 500]])
    }

    @Test func aGatewayThatKnowsNoRoundGetsTheEditWithoutIt() async throws {
        let (store, client) = store { method, params in
            if method == "session.control", params["args"]?["expected_created_at"] != nil {
                throw RPCError(code: 4001, message: "invalid_params", data: ["reason": "invalid_params", "fields": ["args.expected_created_at"]])
            }
            return [:]
        }
        try await store.editGoal(runtimeId: "rt-demo", goal: goal(), text: "Paint the gate")
        #expect(edits(client).count == 2)
        #expect(edits(client).last == ["text": "Paint the gate", "expected_title": "Paint the shed"])
    }

    @Test func aGoalThatChangedIsRefusedOnceAndNotOverwritten() async {
        let (store, client) = store { method, params in
            if method == "session.control", params["action"]?.string == "goal.edit" {
                throw RPCError(code: 4001, message: "invalid_params", data: ["reason": "invalid_params", "detail": "the goal changed"])
            }
            return [:]
        }
        await #expect(throws: RPCError.self) { try await store.editGoal(runtimeId: "rt-demo", goal: goal(), text: "Paint the gate") }
        #expect(edits(client).count == 1)
    }
}
