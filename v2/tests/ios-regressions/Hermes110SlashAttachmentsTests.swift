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

@Suite(.serialized) @MainActor struct Hermes110SlashAttachmentsTests {
    @Test func whereACommandsFilesGo() {
        let catalog = CommandsCatalog()
        #expect(SlashAttachments.route("/goal paint the shed", catalog: catalog) == .message)
        #expect(SlashAttachments.route("/goal pause", catalog: catalog) == .refused)
        #expect(SlashAttachments.route("/btw what is this", catalog: catalog) == .side)
        #expect(SlashAttachments.route("/btw", catalog: catalog) == .refused)
        #expect(SlashAttachments.route("/review the plan", catalog: catalog) == .fork)
        #expect(SlashAttachments.route("/model", catalog: catalog) == .refused)
    }

    @Test func failuresInPlainWords() {
        let old = RPCError(code: 4001, message: "invalid_params", data: ["reason": "invalid_params"])
        #expect(SlashAttachments.failure(old, name: "review") == "Update this gateway to use attachments with /review.")
        let command = RPCError(code: 4000, message: "/model does not take attachments", data: nil)
        #expect(SlashAttachments.failure(command, name: "model") == "/model does not take attachments.")
    }

    private struct Setup { let chat: Chat; let center: AttachmentCenter; let photo: DraftAttachment }

    /// A classic gateway: its photo is attached by the path already uploaded.
    private func setup(_ answer: @escaping FakeGateway.Answer) async throws -> Setup {
        let chat = Chat(FakeGateway(authority: false) { method, params in
            switch method {
            case "media.attach": ["attached": true, "path": params["path"] ?? .null, "kind": "audio"]
            case "image.attach": ["attached": true, "path": params["path"] ?? .null, "count": 1]
            case "image.detach": ["detached": true, "count": 0]
            default: try await answer(method, params)
            }
        })
        let center = AttachmentCenter(account: chat.client.account, client: chat.client)
        AttachmentCenter.debugRegister(center)
        try #require(await chat.open())
        let photo = DraftAttachment(id: UUID().uuidString, kind: .image, name: "shed.png", localFile: "demo/shed.png", byteSize: 3, pixelWidth: 3,
                                    pixelHeight: 3, typeIdentifier: "public.png", upload: .uploaded(path: "/up/shed.png", folder: "/up"))
        center.add(photo, scope: chat.session.draftScope, profile: "otto")
        _ = center.takeForSend(chat.session.draftScope)
        return Setup(chat: chat, center: center, photo: photo)
    }

    private func tray(_ s: Setup) -> [String] { s.center.draft(s.chat.session.draftScope).attachments.map(\.id) }

    @Test func reviewTakesThemInsideTheCommand() async throws {
        let s = try await setup { method, _ in
            method == "slash.exec" ? ["output": "Reviewing", "attachments_used": true] : [:]
        }
        defer { s.chat.close() }
        await s.chat.session.performSlash("/review the shed", attachments: [s.photo])
        let sent = try #require(s.chat.client.calls("slash.exec").first { $0["attachments"] != nil })
        #expect(sent["attachments"]?.array?.first?["path"]?.string == "/up/shed.png")
        #expect(tray(s).isEmpty && s.chat.drafts.isEmpty)
    }

    @Test func aReviewThatDidNotUseThemGivesTheFilesBackButNotTheWords() async throws {
        let s = try await setup { method, _ in method == "slash.exec" ? ["output": "Reviewing", "attachments_used": false] : [:] }
        defer { s.chat.close() }
        await s.chat.session.performSlash("/review the shed", attachments: [s.photo])
        #expect(tray(s) == [s.photo.id])
        #expect(s.chat.drafts.map(\.text) == [""] && s.chat.drafts.first?.notice == SlashAttachments.kept)
    }

    @Test func anOlderGatewayKeepsTheFilesAndIsNotAskedWithoutThem() async throws {
        let s = try await setup { method, params in
            if method == "slash.exec" || method == "prompt.btw" {
                if params["attachments"] != nil { throw RPCError(code: 4000, message: "invalid params for \(method): attachments: Extra inputs are not permitted", data: nil) }
            }
            return [:]
        }
        defer { s.chat.close() }
        await s.chat.session.performSlash("/review the shed", attachments: [s.photo])
        #expect(tray(s) == [s.photo.id])
        #expect(s.chat.drafts.map(\.text) == ["/review the shed"])
        #expect(s.chat.client.calls("slash.exec").allSatisfy { $0["attachments"] != nil })
        #expect(s.chat.client.calls("prompt.submit").isEmpty)
    }

    @Test func aSideQuestionNamesThem() async throws {
        let s = try await setup { method, _ in method == "prompt.btw" ? ["task_id": "b1", "status": "started"] : [:] }
        defer { s.chat.close() }
        await s.chat.session.performSlash("/btw what is this", attachments: [s.photo])
        let sent = try #require(s.chat.client.calls("prompt.btw").first)
        #expect(sent["text"]?.string == "what is this")
        #expect(sent["attachments"]?.array?.count == 1)
        #expect(tray(s).isEmpty)
    }

    @Test(arguments: [false, true]) func aSideQuestionNamesAClipToo(withPhoto: Bool) async throws {
        let s = try await setup { method, _ in method == "prompt.btw" ? ["task_id": "b1", "status": "started"] : [:] }
        defer { s.chat.close() }
        let clip = DraftAttachment(id: UUID().uuidString, kind: .file, name: "memo.m4a", localFile: "demo/memo.m4a", byteSize: 3,
                                   typeIdentifier: "public.mpeg-4-audio", upload: .uploaded(path: "/up/memo.m4a", folder: "/up"))
        s.center.add(clip, scope: s.chat.session.draftScope, profile: "otto")
        _ = s.center.takeForSend(s.chat.session.draftScope)
        await s.chat.session.performSlash("/btw what is said here", attachments: (withPhoto ? [s.photo] : []) + [clip])
        let sent = try #require(s.chat.client.calls("prompt.btw").first)
        let named: [JSONValue] = (withPhoto ? [["path": "/up/shed.png", "mime": "image/png"]] : []) + [["path": "/up/memo.m4a", "mime": "audio/mp4"]]
        #expect(sent["attachments"]?.array == named)
        #expect(sent["text"]?.string == "what is said here")
        #expect(tray(s).isEmpty)
    }

    @Test func aCommandThatTakesNoneIsNotRun() async throws {
        let s = try await setup { _, _ in [:] }
        defer { s.chat.close() }
        await s.chat.session.performSlash("/status", attachments: [s.photo])
        #expect(s.chat.client.calls("slash.exec").isEmpty)
        #expect(tray(s) == [s.photo.id])
        #expect(s.chat.drafts.map(\.text) == ["/status"])
    }
}
