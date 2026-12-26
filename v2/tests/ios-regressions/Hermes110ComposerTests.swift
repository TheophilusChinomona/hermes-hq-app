import Foundation
import Testing
import UIKit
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

@Suite(.serialized) @MainActor struct Hermes110ComposerTests {
    // MARK: Waiting for the network

    @Test func networkWaitHidesTheHostAndEndsByItself() {
        let line = "🌐 Waiting for network (api.example.com:443)…"
        #expect(ProviderWait.networkStatus(kind: "lifecycle", text: line) == true)
        #expect(ProviderWait.networkStatus(kind: "lifecycle", text: "🌐 Network back, continuing") == false)
        #expect(ProviderWait.networkStatus(kind: "lifecycle", text: "🌐 Network wait limit reached") == false)
        #expect(ProviderWait.networkStatus(kind: "lifecycle", text: "Compacting") == nil)
        #expect(ProviderWait.networkStatus(kind: "ready", text: line) == nil)
        #expect(!ProviderWait.networkWait.contains("example.com"))
    }

    @Test func networkWaitShowsOnTheRunningReply() async throws {
        let chat = Chat(FakeGateway())
        defer { chat.close() }
        try #require(await chat.open())
        chat.event("message.start", ["turn_id": "t1"])
        chat.event("status.update", ["kind": "lifecycle", "text": "🌐 Waiting for network (api.example.com:443)…"])
        #expect(chat.session.turn.providerWait == ProviderWait.networkWait)
        #expect(chat.session.isRunning)
        chat.event("status.update", ["kind": "lifecycle", "text": "🌐 Network back"])
        #expect(chat.session.turn.providerWait == nil)
    }

    // MARK: Replies

    private var target: ReplyTarget? {
        ReplyTarget(author: .assistant, text: "Use the\n blue  kite.", messageId: "m-4", rowId: 4, markdown: "> Use the blue kite.")
    }

    @Test func replyGoesOutAsItsOwnField() async throws {
        let chat = Chat(FakeGateway { method, _ in method == "prompt.submit" ? ["status": "streaming", "user_row_id": 12] : [:] })
        defer { chat.close() }
        try #require(await chat.open())
        chat.session.send("Which one?", mode: .queue, reply: try #require(target))
        try #require(await eventually { chat.session.acceptedSends == 1 })
        let sent = try #require(chat.client.calls("prompt.submit").first)
        #expect(sent["text"]?.string == "Which one?")
        #expect(sent["reply_to"] == ["author": "assistant", "excerpt": "Use the blue kite.", "message_id": "m-4", "row_id": 4])
        #expect(chat.user("Which one?")?.quoted == target)
        #expect(!chat.session.replyFieldUnsupported)
    }

    @Test func olderGatewayGetsTheQuoteAsMarkdownOnce() async throws {
        let chat = Chat(FakeGateway(authority: false) { method, params in
            guard method == "prompt.submit" else { return [:] }
            if params["reply_to"] != nil {
                throw RPCError(code: 4000, message: "invalid params for prompt.submit: reply_to: Extra inputs are not permitted", data: nil)
            }
            return ["status": "streaming", "user_row_id": 12]
        })
        defer { chat.close() }
        try #require(await chat.open())
        chat.session.send("Which one?", mode: .queue, reply: try #require(target))
        try #require(await eventually { chat.session.acceptedSends == 1 })
        let sends = chat.client.calls("prompt.submit")
        #expect(sends.count == 2)
        #expect(sends.last?["reply_to"] == nil)
        #expect(sends.last?["text"]?.string == "> Use the blue kite.\n\nWhich one?")
        #expect(chat.session.replyFieldUnsupported)
    }

    @Test func storedReplyKeepsItsQuoteAndMalformedOnesAreIgnored() throws {
        let rows: [JSONValue] = [["id": 4, "role": "assistant", "content": "Use the blue kite."],
                                 ["id": 5, "role": "user", "content": "Which one?",
                                  "display_metadata": ["reply_to": ["author": "assistant", "excerpt": "Use the blue kite.", "row_id": 4]]]]
        let messages = Hydration.fold(rows).messages
        let reply = try #require(messages.last)
        #expect(reply.plainText == "Which one?")
        #expect(reply.quoted?.excerpt == "Use the blue kite.")
        #expect(reply.quoted?.index(in: messages) == 0)
        #expect(ReplyTarget(["author": "robot", "excerpt": "x", "row_id": 1]) == nil)
        #expect(ReplyTarget(["author": "user", "excerpt": "  ", "row_id": 1]) == nil)
        #expect(ReplyTarget(["author": "user", "excerpt": "x"]) == nil)
    }

    // MARK: Suggested next message

    private func finish(_ chat: Chat, turn: String, suggesting text: String) {
        chat.session.trackSuggestion(GatewayEvent(type: "message.start", sessionId: "rt-demo", seq: nil, payload: ["turn_id": .string(turn)]))
        chat.session.trackSuggestion(GatewayEvent(type: "message.complete", sessionId: "rt-demo", seq: nil, payload: [:]))
        chat.session.trackSuggestion(GatewayEvent(type: "prompt.suggestion", sessionId: "rt-demo", seq: nil,
                                                  payload: ["turn_id": .string(turn), "text": .string(text)]))
    }

    @Test func suggestionBelongsToTheTurnThatJustFinished() {
        var s = PromptSuggestion()
        s.track("message.start", ["turn_id": "t1"])
        s.track("prompt.suggestion", ["turn_id": "t1", "text": "Too early"])
        #expect(s.offered == nil)
        s.track("message.complete", [:])
        s.track("prompt.suggestion", ["turn_id": "t0", "text": "Another turn"])
        s.track("prompt.suggestion", ["turn_id": "t1", "text": "  "])
        #expect(s.offered == nil)
        s.track("prompt.suggestion", ["turn_id": "t1", "text": " Book it "])
        #expect(s.offered == "Book it")
        s.dismiss()
        #expect(s.offered == nil)
        s.track("message.start", ["turn_id": "t2"])
        s.track("message.complete", [:])
        #expect(s.offered == nil)
        s.track("prompt.suggestion", ["turn_id": "t2", "text": "Now this"])
        #expect(s.offered == "Now this")
    }

    @Test func suggestionHidesWhileAnythingWaitsOrTheChatMovedOn() async throws {
        let chat = Chat(FakeGateway())
        defer { chat.close() }
        try #require(await chat.open())
        func said(_ id: String, _ role: ChatMessage.Role, _ text: String, row: Int?) -> ChatMessage {
            ChatMessage(id: id, role: role, parts: [.text(text)], rowId: row)
        }
        let asked = said("stored-row-7-user", .user, "Is it open?", row: 7)
        chat.session.messages = [asked, said("local-reply", .assistant, "Yes, until six.", row: 8)]
        finish(chat, turn: "t1", suggesting: "Book it")
        #expect(chat.session.suggestedPrompt == "Book it")
        chat.session.queuedMessages = [QueuedMessage(id: "q", text: "Wait")]
        #expect(chat.session.suggestedPrompt == nil)
        chat.session.queuedMessages = []
        #expect(chat.session.suggestedPrompt == "Book it")
        // A reload gives the same reply another id.
        let stored = [asked, said("stored-row-8-assistant", .assistant, "Yes, until six.", row: 8)]
        chat.session.messages = stored
        #expect(chat.session.suggestedPrompt == "Book it")
        // The same words, asked and answered again on another device.
        chat.session.messages = stored + [said("stored-row-9-user", .user, "Is it open?", row: 9),
                                          said("stored-row-10-assistant", .assistant, "Yes, until six.", row: 10)]
        #expect(chat.session.suggestedPrompt == nil)
        chat.session.messages = [asked]   // the reply was undone
        #expect(chat.session.suggestedPrompt == nil)
        #expect(chat.client.calls("prompt.submit").isEmpty)
    }

    @Test func suggestionsAreOffUntilTurnedOnAndFollowThePerson() {
        let defaults = UserDefaults.standard
        let before = defaults.object(forKey: SuggestMessagePreference.key)
        defer { defaults.set(before, forKey: SuggestMessagePreference.key) }
        defaults.removeObject(forKey: SuggestMessagePreference.key)
        #expect(!SuggestMessagePreference.isEnabled)
        #expect(SyncedSettingKeys.synced(SuggestMessagePreference.key, accountId: "demo", library: false) == SuggestMessagePreference.key)
        #expect(SettingsSearch.appRows.contains { $0.target == .root(ChatSettingsRows.suggestMessage) })
    }

    @Test func theArrowFillsOnlyAnEmptyBox() {
        let composer = ComposerView(frame: CGRect(x: 0, y: 0, width: 402, height: 60))
        var offer: String? = "Run it again"
        composer.suggestion.current = { offer }
        composer.placeholder = "Message Otto"
        composer.layoutIfNeeded()
        #expect(composer.suggestion.offered == "Run it again")
        composer.text = "x"
        composer.layoutIfNeeded()
        #expect(composer.suggestion.offered == nil)
        #expect(!composer.suggestion.accept())
        composer.text = "xy"
        #expect(!composer.layer.needsLayout())   // a keystroke costs no layout
        composer.text = ""
        composer.layoutIfNeeded()
        #expect(composer.suggestion.accept())
        #expect(composer.text == "Run it again")
        composer.text = ""
        offer = nil
        composer.layoutIfNeeded()
        #expect(composer.suggestion.offered == nil)
        #expect(!composer.suggestion.accept())
    }

    @Test func aLongSuggestionMakesANarrowBoxTallerUntilTypingStarts() throws {
        let composer = ComposerView(frame: CGRect(x: 0, y: 0, width: 402, height: 60))
        var offer: String?
        composer.suggestion.current = { offer }
        composer.micAvailable = true
        composer.layoutIfNeeded()
        let idle = composer.intrinsicContentSize.height
        offer = "Compare the opening times of the reading room and the garden room for next weekend"
        composer.setNeedsLayout()
        composer.layoutIfNeeded()
        let line = composer.textView.font?.lineHeight ?? 20
        #expect(composer.intrinsicContentSize.height > idle + line * 0.5)
        #expect(composer.intrinsicContentSize.height < idle + line * CGFloat(ComposerSuggestion.maxLines))
        func label(in view: UIView) -> UILabel? {
            if let found = view as? UILabel, found.text == offer { return found }
            return view.subviews.lazy.compactMap { label(in: $0) }.first
        }
        let words = try #require(label(in: composer))
        #expect(words.textRect(forBounds: words.bounds, limitedToNumberOfLines: ComposerSuggestion.maxLines).height > line * 2.5)
        composer.text = "x"
        composer.layoutIfNeeded()
        #expect(abs(composer.intrinsicContentSize.height - idle) < 1)
        composer.text = ""
        composer.layoutIfNeeded()
        #expect(composer.intrinsicContentSize.height > idle + line * 0.5)
        offer = nil
        composer.setNeedsLayout()
        composer.layoutIfNeeded()
        #expect(abs(composer.intrinsicContentSize.height - idle) < 1)
    }

    // MARK: No completion from past messages

    @Test func pastMessagesFromAnEarlierBuildAreDeleted() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "hq-past-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("{}".utf8).write(to: folder.appending(path: "a.json"))
        ForgottenFiles.delete(folder)
        #expect(!FileManager.default.fileExists(atPath: folder.path))
        #expect(!SettingsSearch.appRows.contains { $0.id == "app:past-messages" })
    }

    // MARK: Whole report pages

    @Test func onlyReportPagesAskForTheWholeFile() async throws {
        let client = FakeGateway()
        client.paging { _, _ in Data(#"{"text":"<p>Hi</p>","size":9}"#.utf8) }
        let files = ChatWorkspace(client: client, profile: "otto")
        _ = try await files.readText("/Users/me/report.HTML")
        _ = try await files.readText("/Users/me/report.htm")
        _ = try await files.readText("/Users/me/notes.md")
        #expect(client.queries.map { $0.contains { $0.name == "full_html" && $0.value == "true" } } == [true, true, false])
    }

    @Test func aPageTooLongForThePhoneReadsItsStart() async throws {
        let client = FakeGateway()
        client.paging { _, query in
            if query.contains(where: { $0.name == "full_html" }) { throw GatewayFailure.responseTooLarge }
            return Data(#"{"text":"<p>Start</p>","truncated":true}"#.utf8)
        }
        let file = try await ChatWorkspace(client: client, profile: "otto").readText("/Users/me/report.html")
        #expect(file.text == "<p>Start</p>")
        #expect(client.queries.count == 2)
    }

    @Test func aPageOverTheGatewaysLimitIsRefusedNotReadAgain() async {
        let client = FakeGateway()
        client.paging { _, _ in throw HTTPError(status: 413, body: "too large") }
        await #expect(throws: HTTPError.self) { try await ChatWorkspace(client: client, profile: "otto").readText("/Users/me/report.html") }
        #expect(client.queries.count == 1)
    }
}
