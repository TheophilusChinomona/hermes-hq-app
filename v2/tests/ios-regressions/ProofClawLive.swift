// Proof tests for confirmed OpenClaw bugs on iPhone and iPad: r2-53, r2-55, r2-56, r2-57, r2-58, openclaw-x3.
// Each `bug_…` test asserts the correct behaviour, so it FAILS today because of the bug. Each `control_…` test PASSES
// today with the same stubs, so a failure beside it comes from the app and not from the setup.
// The gateway is a stub. The only sockets are to servers this file starts on 127.0.0.1.

import CryptoKit
import Foundation
import Network
import Synchronization
import Testing
import UIKit
import WebKit
@testable import HermesHQNative

@Suite(.serialized) @MainActor
struct ProofClawLiveTests {

    // MARK: r2-53: Edit board cannot be saved while the accent color is blank

    @Test func bug_r2_53_savingABoardWithABlankColor() async throws {
        let gateway = BoardGateway(["id": "plans", "name": "Otto plans"])
        let model = try await gateway.openModel()
        let board = try #require(model.boards.first)
        #expect(board.color == nil)
        model.editingBoard = board

        await model.updateBoard(board, name: "Ivy plans", description: "", color: "")

        // Today: clearAppearance is `true`, the gateway refuses the whole save and the name stays "Otto plans".
        #expect(gateway.board["name"]?.string == "Ivy plans")
        // Today: "clearAppearance must be an array containing only icon or color."
        #expect(model.errorMessage == nil)
        // Today: still set, so the sheet stays open.
        #expect(model.editingBoard == nil)
        // Today: .bool(true). A list, or nothing at all, is what the gateway accepts.
        let sent = try #require(gateway.client.calls("workboard.boards.upsert").last)
        #expect(sent["clearAppearance"] == nil || sent["clearAppearance"]?.array != nil)
    }

    @Test func bug_r2_53_removingTheColorOfABoard() async throws {
        let gateway = BoardGateway(["id": "plans", "name": "Otto plans", "color": "#ff9f0a"])
        let model = try await gateway.openModel()
        let board = try #require(model.boards.first)
        #expect(board.color == "#ff9f0a")

        await model.updateBoard(board, name: "Otto plans", description: "", color: "")

        // Today: still "#ff9f0a", because the gateway refused `clearAppearance: true`.
        #expect(gateway.board["color"] == nil)
        #expect(model.errorMessage == nil)
    }

    @Test func control_r2_53_savingABoardWithAColorWorks() async throws {
        let gateway = BoardGateway(["id": "plans", "name": "Otto plans"])
        let model = try await gateway.openModel()
        let board = try #require(model.boards.first)
        model.editingBoard = board

        await model.updateBoard(board, name: "Ivy plans", description: "", color: "#ff9f0a")

        #expect(gateway.board["name"]?.string == "Ivy plans")
        #expect(gateway.board["color"]?.string == "#ff9f0a")
        #expect(model.errorMessage == nil)
        #expect(model.editingBoard == nil)
        #expect(model.boards.first?.name == "Ivy plans")
    }

    // MARK: r2-58: clearing a board's description reports success but the old text stays

    @Test func bug_r2_58_clearingADescriptionIsNotReportedAsSaved() async throws {
        let gateway = BoardGateway(["id": "plans", "name": "Otto plans", "description": "Old words", "color": "#ff9f0a"])
        let model = try await gateway.openModel()
        let board = try #require(model.boards.first)
        #expect(board.description == "Old words")

        await model.updateBoard(board, name: "Otto plans", description: "", color: "#ff9f0a")

        // Today: the gateway kept "Old words" and the banner still says `Updated board "Otto plans".`
        // Either the text is gone, or the app must not claim a plain success.
        let cleared = gateway.board["description"] == nil
        #expect(cleared || model.banner != "Updated board \"Otto plans\".")
        // Saying nothing at all would not do either.
        #expect(cleared || model.errorMessage != nil || model.banner != nil)
    }

    @Test func control_r2_58_changingADescriptionIsSaved() async throws {
        let gateway = BoardGateway(["id": "plans", "name": "Otto plans", "description": "Old words", "color": "#ff9f0a"])
        let model = try await gateway.openModel()
        let board = try #require(model.boards.first)

        await model.updateBoard(board, name: "Otto plans", description: "New words", color: "#ff9f0a")

        #expect(gateway.board["description"]?.string == "New words")
        #expect(model.boards.first?.description == "New words")
        #expect(model.banner == "Updated board \"Otto plans\".")
        #expect(model.errorMessage == nil)
    }

    // MARK: r2-55: the browser screenshot fallback never shows a picture

    @Test func bug_r2_55_screenshotFallbackShowsTheSavedPicture() async throws {
        let picture = Self.png()
        // The gateway saves the picture and answers its path. The file is served on the gateway's own media route
        // (and by the client's `rest`, whichever one the app reads it with).
        let media = try ProofLoopbackHTTP { request in
            guard request.path == "/__openclaw__/assistant-media", request.query["source"] == Self.shotPath else { return .notFound }
            if request.query["meta"] == "1" { return .json(#"{"available":true}"#) }
            return .init(status: 200, type: "image/png", body: picture)
        }
        defer { media.stop() }
        let client = ProofClient(baseURL: media.url)
        client.onREST { _, path, query in
            guard path.contains("assistant-media"), query.contains(where: { $0.value == Self.shotPath }) || path.contains("shot.png") else {
                throw HTTPError(status: 404, body: nil)
            }
            return picture
        }
        Self.answerBrowser(client, screenshot: [
            "ok": true, "path": .string(Self.shotPath), "targetId": "tab-1", "url": "https://example.com/",
        ])
        let model = OpenClawBrowserControllerModel(client: client, account: client.account)
        let stage = BrowserStageView(frame: CGRect(x: 0, y: 0, width: 320, height: 200))
        model.bindStage(stage)
        defer { model.stop() }

        await model.start()

        #expect(client.browserCalls("/screencast").count == 1)
        #expect(client.browserCalls("/screenshot").count >= 1)
        let shown = await until { stage.hasFrame }
        // Today: false. The app reads only `base64` or `data` and never the path.
        #expect(shown)
        // Today: "Couldn’t load the browser view."
        #expect(model.statusNote != "Couldn’t load the browser view.")
    }

    @Test func bug_r2_55_droppedStreamFallsBackToAScreenshot() async throws {
        // A stream that starts and then drops, while the gateway connection itself stays up.
        let stream = try ProofLoopbackHTTP { _ in .dropAfterUpgrade }
        defer { stream.stop() }
        let client = ProofClient(baseURL: stream.url)
        Self.answerBrowser(client, screencast: ["wsPath": "/browser/screencast?token=once"], screenshot: [
            "ok": true, "base64": .string(Self.png().base64EncodedString()),
        ])
        let model = OpenClawBrowserControllerModel(client: client, account: client.account)
        let stage = BrowserStageView(frame: CGRect(x: 0, y: 0, width: 320, height: 200))
        model.bindStage(stage)
        defer { model.stop() }

        await model.start()
        let dropped = await until { !stream.requests.isEmpty && !model.streaming }
        try #require(dropped, "the stub stream was reached and then dropped")

        let shown = await until { stage.hasFrame }
        // Today: false, with no POST /screenshot at all and the note "Live view disconnected."
        #expect(shown)
        #expect(!client.browserCalls("/screenshot").isEmpty)
    }

    @Test func control_r2_55_screenshotSentInTheReplyIsShown() async throws {
        let client = ProofClient()
        Self.answerBrowser(client, screenshot: ["ok": true, "base64": .string(Self.png().base64EncodedString())])
        let model = OpenClawBrowserControllerModel(client: client, account: client.account)
        let stage = BrowserStageView(frame: CGRect(x: 0, y: 0, width: 320, height: 200))
        model.bindStage(stage)
        defer { model.stop() }

        await model.start()

        #expect(client.browserCalls("/screenshot").count == 1)
        #expect(stage.hasFrame)
        #expect(model.statusNote == "Live view unavailable. Showing a screenshot.")
    }

    // MARK: r2-56: portal previews never load

    @Test func bug_r2_56_portalOnItsOwnPortLoadsInThePreview() async throws {
        let gateway = try ProofLoopbackHTTP { _ in .notFound }
        defer { gateway.stop() }
        // As the gateway does it: every portal has its own port and answers only with its token (or its cookie).
        let portal = try ProofLoopbackHTTP { request in
            request.query["openclaw_portal"] == "demo" ? .html("<p>Wren's app</p>") : .init(status: 401, type: "text/html", body: Data("Private portal".utf8))
        }
        defer { portal.stop() }
        let client = ProofClient(baseURL: gateway.url)
        client.on("portal.list") { _ in Self.portalList(on: portal) }

        let shown = try Self.openPortals(client)
        defer { shown.close() }
        let listed = await until { !client.calls("portal.list").isEmpty }
        #expect(listed)

        let loaded = await until(.seconds(8)) { portal.requests.contains { $0.query["openclaw_portal"] == "demo" } }
        // Today: false. The page says "Preview unavailable", because the address is not on the gateway's own port.
        #expect(loaded)
        // Today: no web view is ever made.
        #expect(Self.webView(in: shown.window) != nil)
    }

    /// The same page, list and server answer, with the portal on the gateway's own address: the preview loads.
    @Test func control_r2_56_portalOnTheGatewaysOwnAddressLoads() async throws {
        let gateway = try ProofLoopbackHTTP { request in
            request.query["openclaw_portal"] == "demo" ? .html("<p>Wren's app</p>") : .notFound
        }
        defer { gateway.stop() }
        let client = ProofClient(baseURL: gateway.url)
        client.on("portal.list") { _ in Self.portalList(on: gateway) }

        let shown = try Self.openPortals(client)
        defer { shown.close() }

        let loaded = await until(.seconds(8)) { gateway.requests.contains { $0.query["openclaw_portal"] == "demo" } }
        #expect(loaded)
        #expect(Self.webView(in: shown.window) != nil)
    }

    // MARK: r2-57: opening Meetings & Logbook, or changing the day, writes a paid standup without asking

    @Test func bug_r2_57_openingThePageWritesNoStandup() async {
        let logbook = LogbookGateway()
        let model = OpenClawMeetingsLogbookModel(client: logbook.client, account: logbook.client.account)
        #expect(model.tab == .meetings)

        await model.load()

        #expect(model.selectedDay == "2026-12-18")
        // Today: 1. The gateway has no saved standup for the day, so `refresh: false` makes the model write one.
        #expect(logbook.modelRuns == 0)
        // Today: "Written by the model", without anyone asking for it.
        #expect(model.standupText.isEmpty)
    }

    @Test func bug_r2_57_changingTheDayWritesNoStandup() async {
        let logbook = LogbookGateway(saved: ["2026-12-18": "Saved earlier"])
        let model = OpenClawMeetingsLogbookModel(client: logbook.client, account: logbook.client.account)
        await model.load()
        #expect(logbook.modelRuns == 0, "a day with a saved standup costs nothing")

        // What the page does when another day is chosen.
        model.selectedDay = "2026-12-17"
        await model.loadLogbookDay()

        #expect(logbook.client.calls("logbook.timeline").last?["day"]?.string == "2026-12-17")
        // Today: 1
        #expect(logbook.modelRuns == 0)
    }

    @Test func control_r2_57_askingForAStandupWritesOne() async {
        let logbook = LogbookGateway()
        let model = OpenClawMeetingsLogbookModel(client: logbook.client, account: logbook.client.account)
        model.selectedDay = "2026-12-18"
        #expect(logbook.modelRuns == 0)

        await model.regenerateStandup()

        #expect(logbook.modelRuns == 1)
        #expect(model.standupText == "Written by the model")
    }

    // MARK: openclaw-x3: an open live terminal stops working after the connection drops and returns

    @Test func bug_openclaw_x3_terminalAttachesAgainAfterAReconnect() async throws {
        let shell = ShellGateway()
        let model = OpenClawTerminalSessionModel(client: shell.client, sessionId: "shell-1", title: "Otto shell")
        defer { model.stop() }
        await model.startAndAttach()
        try #require(model.attached && shell.owned)
        try await Task.sleep(for: .milliseconds(100))   // any subscriptions are in place

        shell.dropAndReturn()

        let attachedAgain = await until { shell.owned }
        // Today: false. Only the first terminal.attach is ever sent, so the gateway has no owner for the shell.
        #expect(attachedAgain)
        // Today: 1
        #expect(shell.client.calls("terminal.attach").count >= 2)

        model.sendInput("ls\r")
        let typed = await until { shell.client.calls("terminal.input").count == 1 }
        #expect(typed)
        _ = await until(.milliseconds(500)) { model.errorMessage != nil }
        // Today: "Terminal write rejected (session may be detached or closed)."
        #expect(model.errorMessage == nil)
        // Today: []
        #expect(shell.written == ["ls\r"])
    }

    /// The same drop, then an attach by hand: typing works again, so the stub does give the shell back.
    @Test func control_openclaw_x3_attachingByHandAfterAReconnectWorks() async throws {
        let shell = ShellGateway()
        let model = OpenClawTerminalSessionModel(client: shell.client, sessionId: "shell-1", title: "Otto shell")
        defer { model.stop() }
        await model.startAndAttach()
        model.sendInput("pwd\r")
        let before = await until { shell.written == ["pwd\r"] }
        #expect(before)

        shell.dropAndReturn()
        await model.attachAndReplay()
        model.sendInput("ls\r")

        let after = await until { shell.written == ["pwd\r", "ls\r"] }
        #expect(after)
        #expect(model.errorMessage == nil)
    }

    /// A shell that has ended stays ended: a reconnect must not attach to it again.
    @Test func control_openclaw_x3_anEndedShellIsLeftAlone() async throws {
        let shell = ShellGateway()
        let model = OpenClawTerminalSessionModel(client: shell.client, sessionId: "shell-1", title: "Otto shell")
        defer { model.stop() }
        await model.startAndAttach()
        // The model listens from a task of its own, so the event is sent until it has been heard.
        let ended = await until {
            if !model.exited { shell.client.emit("terminal.exit", ["sessionId": "shell-1", "exitCode": 0]) }
            return model.exited
        }
        try #require(ended)

        shell.dropAndReturn()
        try await Task.sleep(for: .milliseconds(500))

        #expect(shell.client.calls("terminal.attach").count == 1)
        #expect(model.exited)
    }
}

// MARK: - Fixtures

private extension ProofClawLiveTests {
    nonisolated static let shotPath = "/Users/me/media/browser/shot.png"

    static func png() -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: 64, height: 40), format: format).pngData { context in
            UIColor.orange.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 64, height: 40))
        }
    }

    /// A running browser with one page. With no `screencast` the gateway refuses the live view (its 501).
    static func answerBrowser(_ client: ProofClient, screencast: JSONValue? = nil, screenshot: JSONValue) {
        client.on("browser.request") { params in
            switch params["path"]?.string {
            case "/": return ["running": true]
            case "/profiles": return ["profiles": [["name": "demo"]]]
            case "/tabs": return ["tabs": [["targetId": "tab-1", "title": "Example", "url": "https://example.com/"]]]
            case "/screenshot": return screenshot
            case "/screencast":
                if let screencast { return screencast }
                throw RPCError(code: 501, message: "Browser screencast is not available for existing-session profiles.", data: nil,
                               openClaw: OpenClawErrorMeta(code: "SCREENCAST_UNSUPPORTED"))
            default: return ["ok": true]
            }
        }
    }

    /// One row of `portal.list`, with the fields the gateway sends.
    nonisolated static func portalList(on server: ProofLoopbackHTTP) -> JSONValue {
        let address = server.url.absoluteString + "/"
        return ["portals": [[
            "id": "portal-1", "title": "Wren's app", "port": 3000, "listenPort": .number(Double(server.port)),
            "tokenQuery": "openclaw_portal=demo", "url": .string(address + "?openclaw_portal=demo"), "publicUrl": .string(address),
        ]]]
    }

    struct ShownPage {
        var window: UIWindow
        func close() {
            window.isHidden = true
            window.rootViewController = nil
        }
    }

    /// The Portals page as More opens it, in a window on the app's screen.
    static func openPortals(_ client: ProofClient) throws -> ShownPage {
        let page = OpenClawSystemsWorktreesScreen.make(client: client, account: client.account, initialTab: .portals)
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UINavigationController(rootViewController: page)
        window.isHidden = false
        window.layoutIfNeeded()
        return ShownPage(window: window)
    }

    static func webView(in view: UIView) -> WKWebView? {
        if let web = view as? WKWebView { return web }
        for child in view.subviews {
            if let web = webView(in: child) { return web }
        }
        return nil
    }
}

/// Waits for `condition`, a few seconds at most.
@MainActor private func until(_ limit: Duration = .seconds(3), _ condition: () -> Bool) async -> Bool {
    let end = ContinuousClock.now + limit
    while !condition(), ContinuousClock.now < end { try? await Task.sleep(for: .milliseconds(20)) }
    return condition()
}

/// One board kept by the gateway's own rules for `workboard.boards.upsert`: `clearAppearance` must be a list of "icon"
/// or "color", and an empty text means "no change".
private nonisolated final class BoardGateway: Sendable {
    let client = ProofClient()
    private let stored: Locked<[String: JSONValue]>
    var board: [String: JSONValue] { stored.value }

    init(_ board: [String: JSONValue]) {
        stored = Locked(board)
        let stored = stored
        client.on("workboard.cards.list") { _ in ["cards": [], "boards": [.object(stored.value)]] }
        client.on("workboard.boards.upsert") { params in
            var cleared: [String] = []
            if let value = params["clearAppearance"] {
                guard let fields = value.array?.compactMap(\.string), fields.count == value.array?.count,
                      fields.allSatisfy({ $0 == "icon" || $0 == "color" }) else {
                    throw RPCError(code: -32000, message: "clearAppearance must be an array containing only icon or color.", data: nil)
                }
                cleared = fields
            }
            return stored.mutate { board in
                for field in cleared { board[field] = nil }
                for field in ["name", "description", "icon", "color"] where !cleared.contains(field) {
                    if let text = params[field]?.string?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                        board[field] = .string(text)
                    }
                }
                return .object(board)
            }
        }
    }

    @MainActor func openModel() async throws -> OpenClawWorkboardModel {
        let model = OpenClawWorkboardModel(client: client, account: client.account, bots: [])
        await model.load()
        try #require(model.boardReadError == nil && model.boards.count == 1)
        return model
    }
}

/// The Logbook plugin: a standup that is not saved yet is written by the model, whatever `refresh` says.
private nonisolated final class LogbookGateway: Sendable {
    let client = ProofClient()
    private let runs = Locked(0)
    var modelRuns: Int { runs.value }

    init(saved: [String: String] = [:]) {
        let runs = runs
        let standups = Locked(saved)
        client.on("logbook.status") { _ in ["today": "2026-12-18", "captureEnabled": true, "nodeId": "node-1", "nodeName": "Demo"] }
        client.on("logbook.days") { _ in ["days": [["day": "2026-12-18"], ["day": "2026-12-17"]]] }
        client.on("logbook.timeline") { _ in ["cards": []] }
        client.on("transcripts.list") { _ in ["sessions": []] }
        client.on("logbook.standup") { params in
            let day = params["day"]?.string ?? "2026-12-18"
            if params["refresh"]?.bool != true, let text = standups.value[day] { return ["day": .string(day), "text": .string(text)] }
            runs.mutate { $0 += 1 }
            standups.mutate { $0[day] = "Written by the model" }
            return ["day": .string(day), "text": "Written by the model"]
        }
    }
}

/// One shell. The connection that attached owns it, and a dropped connection loses it until the next `terminal.attach`.
private nonisolated final class ShellGateway: Sendable {
    let client = ProofClient()
    private let owner = Locked(false)
    private let input = Locked<[String]>([])
    var owned: Bool { owner.value }
    var written: [String] { input.value }

    init() {
        let owner = owner
        let input = input
        client.on("terminal.attach") { _ in
            owner.set(true)
            return ["title": "Otto shell", "shell": "/bin/zsh", "cwd": "/Users/me", "buffer": "% ", "seq": 2]
        }
        client.on("terminal.resize") { _ in ["ok": .bool(owner.value)] }
        client.on("terminal.input") { params in
            guard owner.value else { return ["ok": false] }
            input.mutate { $0.append(params["data"]?.string ?? "") }
            return ["ok": true]
        }
    }

    func dropAndReturn() {
        owner.set(false)
        client.reconnect()
    }
}

// MARK: - The stub gateway client

private nonisolated final class ProofClient: OpenClawNativeRPC, Sendable {
    typealias Handler = @Sendable (JSONValue) throws -> JSONValue
    typealias RESTHandler = @Sendable (String, String, [URLQueryItem]) throws -> Data

    private struct State {
        var calls: [(method: String, params: JSONValue)] = []
        var handlers: [String: Handler] = [:]
        var rest: RESTHandler?
        var connection = 1
    }

    let account: GatewayAccount
    let capabilities: GatewayCapabilities = .openClawStock
    private let state = Mutex(State())
    private let eventHub = Broadcast<GatewayEvent>()
    private let serverEventHub = Broadcast<OpenClawServerEvent>()
    private let handshakeHub = Broadcast<OpenClawHandshakeInfo>()
    private let terminalHub = OpenClawTerminalDataHub()
    private let stateHub = StateHub(.ready)

    init(baseURL: URL = URL(string: "https://gateway.example.com")!) {
        account = GatewayAccount(id: "proof|openclaw", baseURL: baseURL, kind: .openclaw, username: nil,
                                 label: "Demo OpenClaw", engine: .openclaw)
    }

    func on(_ method: String, _ handler: @escaping Handler) { state.withLock { $0.handlers[method] = handler } }
    func onREST(_ handler: @escaping RESTHandler) { state.withLock { $0.rest = handler } }
    func calls(_ method: String) -> [JSONValue] { state.withLock { s in s.calls.filter { $0.method == method }.map(\.params) } }
    func browserCalls(_ path: String) -> [JSONValue] { calls("browser.request").filter { $0["path"]?.string == path } }

    func emit(_ name: String, _ payload: JSONValue) {
        serverEventHub.yield(OpenClawServerEvent(name: name, payload: payload, seq: nil, receivedAt: Date()))
    }

    /// What the live client publishes when its socket drops and comes back.
    func reconnect() {
        stateHub.set(.reconnecting(attempt: 1))
        state.withLock { $0.connection += 1 }
        stateHub.set(.ready)
        handshakeHub.yield(openClawHandshake)
    }

    private func answer(_ method: String, _ params: JSONValue) throws -> JSONValue {
        let handler = state.withLock { s -> Handler? in
            s.calls.append((method, params))
            return s.handlers[method]
        }
        return try handler?(params) ?? ["ok": true]
    }

    // OpenClawNativeRPC
    var openClawHandshake: OpenClawHandshakeInfo {
        OpenClawHandshakeInfo(serverVersion: "2026.10.2-demo", connId: "conn-\(state.withLock { $0.connection })", authMethod: "token",
                              authRole: "operator", grantedScopes: ["operator.read", "operator.write", "operator.admin"], isPopulated: true)
    }
    func openClawRequest(_ method: String, params: JSONValue, timeout: Duration, requestId: String?) async throws -> JSONValue {
        try answer(method, params)
    }
    func handshakeUpdates() -> AsyncStream<OpenClawHandshakeInfo> { handshakeHub.subscribe(first: openClawHandshake) }
    func openClawEvents(matching names: Set<String>) -> AsyncStream<OpenClawServerEvent> {
        names.isEmpty ? serverEventHub.subscribe() : serverEventHub.subscribe(where: { names.contains($0.name) })
    }
    func terminalDataStream() -> AsyncStream<OpenClawTerminalDataChunk> { terminalHub.subscribe() }
    func openClawRecentEvents() -> [JSONValue] { [] }
    func liveSocket(_ request: URLRequest) throws -> URLSessionWebSocketTask {
        guard let url = request.url, url.host == "127.0.0.1" else { throw GatewayFailure.invalidURL }
        return OpenClawWebSurfacePolicy.noRedirectSession.webSocketTask(with: request)
    }

    // GatewayClient
    var connectionState: ConnectionState { stateHub.value }
    var latestReady: JSONValue? { ["engine": "openclaw"] }
    func rest(_ method: String, _ path: String, query: [URLQueryItem], body: Data?) async throws -> Data {
        guard let handler = state.withLock({ $0.rest }) else { throw HTTPError(status: 404, body: nil) }
        return try handler(method, path, query)
    }
    func call(_ method: String, _ params: JSONValue, timeout: Duration) async throws -> JSONValue { try answer(method, params) }
    func events() -> AsyncStream<GatewayEvent> { eventHub.subscribe() }
    func events(where predicate: @escaping @Sendable (GatewayEvent) -> Bool) -> AsyncStream<GatewayEvent> { eventHub.subscribe(where: predicate) }
    func connectionStates() -> AsyncStream<ConnectionState> { stateHub.subscribe() }
    func appDidBecomeActive() {}
    func appDidEnterBackground() {}
    func shutdown() {}
}

// MARK: - A small HTTP server on 127.0.0.1

private nonisolated final class ProofLoopbackHTTP: @unchecked Sendable {
    struct Request: Sendable {
        var path: String
        var query: [String: String]
    }

    struct Reply: Sendable {
        var status: Int
        var type: String
        var body: Data
        var upgrade = false

        static let notFound = Reply(status: 404, type: "text/plain", body: Data("Not found".utf8))
        /// Accepts the WebSocket, then closes the connection.
        static let dropAfterUpgrade = Reply(status: 101, type: "", body: Data(), upgrade: true)
        static func json(_ text: String) -> Reply { Reply(status: 200, type: "application/json", body: Data(text.utf8)) }
        static func html(_ text: String) -> Reply { Reply(status: 200, type: "text/html", body: Data(text.utf8)) }
    }

    let port: UInt16
    private let listener: NWListener
    private let queue = DispatchQueue(label: "proof.claw.loopback")
    private let answer: @Sendable (Request) -> Reply
    private let seen = Locked<[Request]>([])
    private var connections: [NWConnection] = []   // on `queue`

    var url: URL { URL(string: "http://127.0.0.1:\(port)")! }
    var requests: [Request] { seen.value }

    init(_ answer: @escaping @Sendable (Request) -> Reply) throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
        let listener = try NWListener(using: parameters)
        let ready = DispatchSemaphore(value: 0)
        let bound = Locked<UInt16>(0)
        listener.stateUpdateHandler = { [weak listener] state in
            if case .ready = state {
                bound.set(listener?.port?.rawValue ?? 0)
                ready.signal()
            }
        }
        let accept = Locked<(@Sendable (NWConnection) -> Void)?>(nil)
        listener.newConnectionHandler = { connection in
            if let take = accept.value { take(connection) } else { connection.cancel() }
        }
        listener.start(queue: queue)
        _ = ready.wait(timeout: .now() + 3)
        guard bound.value != 0 else {
            listener.cancel()
            throw GatewayFailure.offline
        }
        self.listener = listener
        self.answer = answer
        port = bound.value
        accept.set { [weak self] connection in self?.take(connection) }
    }

    func stop() {
        listener.cancel()
        queue.sync {
            connections.forEach { $0.cancel() }
            connections.removeAll()
        }
    }

    private func take(_ connection: NWConnection) {
        connections.append(connection)
        connection.start(queue: queue)
        read(connection, Data())
    }

    private func read(_ connection: NWConnection, _ buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, done, error in
            guard let self, let data, error == nil else { connection.cancel(); return }
            let all = buffer + data
            guard let end = all.range(of: Data("\r\n\r\n".utf8)) else {
                if done { connection.cancel() } else { self.read(connection, all) }
                return
            }
            self.respond(connection, head: String(decoding: all[..<end.lowerBound], as: UTF8.self))
        }
    }

    private func respond(_ connection: NWConnection, head: String) {
        let lines = head.components(separatedBy: "\r\n")
        let target = lines[0].split(separator: " ").dropFirst().first.map(String.init) ?? "/"
        let parts = URLComponents(string: target)
        let request = Request(path: parts?.path ?? target,
                              query: Dictionary((parts?.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { $1 }))
        seen.mutate { $0.append(request) }
        let reply = answer(request)
        if reply.upgrade {
            let key = lines.first { $0.lowercased().hasPrefix("sec-websocket-key:") }?
                .split(separator: ":", maxSplits: 1).last.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
            let accept = Data(Insecure.SHA1.hash(data: Data((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8))).base64EncodedString()
            let text = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: \(accept)\r\n\r\n"
            connection.send(content: Data(text.utf8), completion: .contentProcessed { [queue] _ in
                queue.asyncAfter(deadline: .now() + .milliseconds(150)) { connection.cancel() }
            })
            return
        }
        let text = "HTTP/1.1 \(reply.status) Demo\r\nContent-Type: \(reply.type)\r\nContent-Length: \(reply.body.count)\r\nConnection: close\r\n\r\n"
        connection.send(content: Data(text.utf8) + reply.body, completion: .contentProcessed { _ in connection.cancel() })
    }
}
