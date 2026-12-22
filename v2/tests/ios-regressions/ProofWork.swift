// Proof tests for r1-5, r1-14, r2-29, r2-36, work-x1, work-x2 and work-x3.
//
// `bug_…` tests assert the correct behaviour, so they fail while the bug is there. `control_…` tests drive the same code
// through the same fakes and pass today, so a failing `bug_…` test is the bug and not the setup.
//
// The task page's date choices and the plugin page's notice exist only inside SwiftUI bodies. `Drawn` reads the real
// view's own body and presses the real button's own action, so nothing of the app's logic is repeated here.

import Foundation
import SwiftUI
import Synchronization
import Testing
import UIKit
import WebKit
@testable import HermesHQNative

// MARK: - Fakes

/// A gateway that answers from closures and never touches the network. Every client has an account of its own.
private nonisolated final class WorkGateway: GatewayFileTransfers, Sendable {
    struct Sent: Sendable { var method: String; var path: String; var body: JSONValue? }
    typealias REST = @Sendable (_ method: String, _ path: String, _ body: JSONValue?) async throws -> Data
    typealias RPC = @Sendable (_ method: String, _ params: JSONValue) async throws -> JSONValue
    typealias Files = @Sendable (_ query: [String: String]) async throws -> String

    let account: GatewayAccount
    private let rest: REST
    private let rpc: RPC
    private let files: Files
    private let state = Mutex<(sent: [Sent], downloads: Int)>(([], 0))

    init(rest: @escaping REST = { _, _, _ in Data("{}".utf8) }, rpc: @escaping RPC = { _, _ in .object([:]) },
         files: @escaping Files = { _ in throw HTTPError(status: 404, body: "not in this fake") }) {
        account = GatewayAccount(id: "http://127.0.0.1:9799|proof-work-\(UUID().uuidString)", baseURL: URL(string: "http://127.0.0.1:9799")!,
                                 kind: .password, username: "otto", label: "proof fixture")
        self.rest = rest
        self.rpc = rpc
        self.files = files
    }

    var sent: [Sent] { state.withLock { $0.sent } }
    var downloads: Int { state.withLock { $0.downloads } }

    func rest(_ method: String, _ path: String, query: [URLQueryItem], body: Data?) async throws -> Data {
        let json = body.flatMap { try? JSONValue.parse($0) }
        state.withLock { $0.sent.append(Sent(method: method, path: path, body: json)) }
        return try await rest(method, path, json)
    }

    func call(_ method: String, _ params: JSONValue, timeout: Duration) async throws -> JSONValue { try await rpc(method, params) }

    func upload(_ path: String, query: [URLQueryItem], contentType: String, bodyFile: URL, timeout: TimeInterval, priority: Float,
                progress: (@Sendable (Int64, Int64) -> Void)?) async throws -> Data { Data("{}".utf8) }

    func download(_ path: String, query: [URLQueryItem], to file: URL, ceiling: Int64, priority: Float,
                  progress: (@Sendable (Int64, Int64) -> Void)?) async throws -> HTTPURLResponse {
        state.withLock { $0.downloads += 1 }
        var fields: [String: String] = [:]
        for item in query { fields[item.name] = item.value ?? "" }
        let words = try await files(fields)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(words.utf8).write(to: file)
        return HTTPURLResponse(url: account.baseURL.appending(path: path), statusCode: 200, httpVersion: nil, headerFields: nil)!
    }

    func events() -> AsyncStream<GatewayEvent> { AsyncStream { $0.finish() } }
    func connectionStates() -> AsyncStream<ConnectionState> { AsyncStream { $0.yield(.ready); $0.finish() } }
    var latestReady: JSONValue? { nil }
    func appDidBecomeActive() {}
    func appDidEnterBackground() {}
    func shutdown() {}
}

/// Just enough of the app for a task page, a plugin page and the Artifacts page.
@MainActor private final class WorkServices: AppServices, SettingsServices, PagesServices {
    let client: WorkGateway
    let capabilities: (any CapabilitiesService)?
    init(_ client: WorkGateway) {
        self.client = client
        capabilities = CapabilitiesStore(client: client)
    }

    var account: GatewayAccount? { client.account }
    var gateway: (any GatewayClient)? { client }
    var readOnlyGateway: Bool { false }
    var bots: [Bot] { [] }
    var sessions: [SessionSummary] { [] }
    var connection: ConnectionState { .ready }
    var onBotsChange: (() -> Void)?
    var onSessionsChange: (() -> Void)?
    var onConnectionChange: (() -> Void)?
    var onSignOutPages: (() -> Void)?
    func refreshBots() {}
    func refreshSessions() {}
    func chat(for bot: Bot) -> ChatSessionModel { UnavailableChat(title: bot.name, profile: bot.id, head: nil) }
    func chat(for session: SessionSummary) -> ChatSessionModel { UnavailableChat(title: session.title, profile: session.profile, head: nil) }
    func markRead(_ bot: Bot) {}
    func signOut() {}

    var botEditing: (any BotEditing)? { nil }
    var gateways: any GatewayAccounts { fatalError("not used") }
    var botLayout: RosterLayout? { nil }
    var gatewayVersion: String? { nil }
    func refreshGatewayVersion(force: Bool) {}
    var rosterCount: Int { 0 }
    func adoptSignedInAccount(_ account: GatewayAccount) {}
    func makeSignInDriver() -> SignInServiceDriver { fatalError("not used") }
    func startIntro(in chat: any ChatSessionModel, result: NewBotResult) {}
    func markUnread(_ bot: Bot) {}
}

/// Holds an answer back until it is opened (5 s at most).
private nonisolated final class Hold: Sendable {
    private let opened = Mutex(false)
    func open() { opened.withLock { $0 = true } }
    func wait() async throws {
        let end = ContinuousClock.now + .seconds(5)
        while !opened.withLock({ $0 }), ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(5)) }
    }
}

/// The screen a file is opened from: it keeps what is presented over it instead of showing it.
@MainActor private final class PresentingScreen: UIViewController {
    private(set) var shown: [UIViewController] = []
    override func present(_ screen: UIViewController, animated: Bool, completion: (() -> Void)? = nil) {
        shown.append(screen)
        completion?()
    }
}

/// Stands in for the chat Show in Chat opens.
@MainActor private final class ChatScreen: UIViewController {
    private(set) var appeared = false
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        appeared = true
    }
}

@MainActor private func wait(_ limit: Duration = .seconds(3), until condition: () -> Bool) async -> Bool {
    let end = ContinuousClock.now + limit
    while !condition(), ContinuousClock.now < end { try? await Task.sleep(for: .milliseconds(10)) }
    return condition()
}

/// Everything a test's account left on the phone.
@MainActor private func forget(_ client: WorkGateway) {
    AttachmentCenter.signedOut(accountId: client.account.id)
    PagesCache.flush()
    PagesCache.purge(account: client.account)
    for key in UserDefaults.standard.dictionaryRepresentation().keys where key.contains(client.account.id) {
        UserDefaults.standard.removeObject(forKey: key)
    }
}

// MARK: - Reading a SwiftUI view

@MainActor private protocol ReaderOfProxy { func built(_ proxy: ScrollViewProxy) -> Any }
extension ScrollViewReader: ReaderOfProxy {
    fileprivate func built(_ proxy: ScrollViewProxy) -> Any { content(proxy) }
}

/// What one of the app's SwiftUI views draws right now: every value in its body, the app's own nested views opened too.
@MainActor private struct Drawn {
    private var nodes: [Any] = []

    /// A scroll proxy for views that build their content with one.
    static func proxy() throws -> ScrollViewProxy {
        final class Box { var proxy: ScrollViewProxy? }
        struct Probe: View {
            let box: Box
            var body: some View {
                ScrollViewReader { proxy in
                    let _ = (box.proxy = proxy)
                    Color.clear.frame(width: 4, height: 4)
                }
            }
        }
        let box = Box()
        _ = ImageRenderer(content: Probe(box: box)).uiImage
        return try #require(box.proxy, "test setup: SwiftUI gave no scroll proxy")
    }

    init(_ view: some View, proxy: ScrollViewProxy) {
        func body(of view: any View) -> Any? {
            func open<V: View>(_ view: V) -> Any? { V.Body.self == Never.self ? nil : view.body }   // a wrapped UIKit view has none
            return open(view)
        }
        var seen: Set<ObjectIdentifier> = []
        nodes = [view]
        var next = 0
        while next < nodes.count, nodes.count < 200_000 {
            let value = nodes[next]
            next += 1
            if let reader = value as? any ReaderOfProxy { nodes.append(reader.built(proxy)); continue }
            let type = String(reflecting: Swift.type(of: value))
            let mirror = Mirror(reflecting: value)
            // The app's models are not what is drawn: only SwiftUI's own boxes (a Text's words) are opened.
            if mirror.displayStyle == .class {
                guard type.hasPrefix("SwiftUI"), seen.insert(ObjectIdentifier(value as AnyObject)).inserted else { continue }
            }
            nodes.append(contentsOf: mirror.children.map(\.value))
            if type.hasPrefix("HermesHQNative."), let view = value as? any View, let body = body(of: view) { nodes.append(body) }
        }
    }

    /// Every string in what is drawn.
    var words: String { nodes.compactMap { $0 as? String }.joined(separator: "\n") }

    /// Presses the first button labelled `title`, with the trigger SwiftUI gives a button style for it.
    func press(_ title: String) throws {
        func has(_ value: Any, _ depth: Int = 0) -> Bool {
            if let text = value as? String { return text == title }
            return depth < 12 && Mirror(reflecting: value).children.contains { has($0.value, depth + 1) }
        }
        let found = nodes.first {
            String(reflecting: Swift.type(of: $0)).hasPrefix("SwiftUI.Button<") && Mirror(reflecting: $0).descendant("label").map { has($0) } == true
        }
        let button = try #require(found as? any View, "test setup: no button “\(title)” on the page")
        let finger = Finger()
        _ = ImageRenderer(content: AnyView(button).buttonStyle(Press(finger: finger)).frame(width: 80, height: 40)).uiImage
        let trigger = try #require(finger.trigger, "test setup: “\(title)” can't be pressed")
        trigger()
    }

    private final class Finger { var trigger: (() -> Void)? }
    private struct Press: PrimitiveButtonStyle {
        let finger: Finger
        func makeBody(configuration: Configuration) -> some View {
            let _ = (finger.trigger = configuration.trigger)
            Text("Pressed")   // not the label: the renderer leaves a style alone that only hands its label back
        }
    }
}

// MARK: - The task page

/// A task's own page over a fake gateway that keeps what is saved.
@MainActor private struct TaskPage {
    let client: WorkGateway
    let store: TasksStore
    let model: TodoSheetModel
    private let proxy: ScrollViewProxy

    init(due: String?) async throws {
        @Sendable nonisolated func row(due: JSONValue, rev: Double) -> JSONValue {
            .object(["id": "t_1", "rev": .number(rev), "title": "Call Ivy", "who": "me", "status": "open", "due": due, "alert": .number(30),
                     "priority": .number(0), "notes": "", "position": .number(1), "steps": .array([]),
                     "created_at": "2026-11-10T08:00:00Z", "updated_at": "2026-11-10T08:00:00Z"])
        }
        let first = due.map(JSONValue.string) ?? .null
        client = WorkGateway(rest: { method, _, body in
            switch method {
            case "GET": try JSONValue.object(["rev": .number(1), "fields": .bool(true), "goals": .array([]),
                                              "tasks": .array([row(due: first, rev: 1)])]).encoded()
            case "PATCH": try row(due: body?["due"] ?? first, rev: 2).encoded()
            default: Data("{}".utf8)
            }
        })
        store = TasksStore(api: TasksAPI(client: client), account: client.account, directory: nil)
        await store.refresh()
        let services = WorkServices(client)
        model = TodoSheetModel(taskID: "t_1", store: store,
                               context: MorePages.Context(services: services, pages: services, client: client, account: client.account,
                                                          makeChat: { _ in UIViewController() }))
        proxy = try Drawn.proxy()
        try #require(store.task("t_1") != nil, "test setup: the task did not load")
    }

    /// The page as it draws at this moment.
    func draw() throws -> Drawn { Drawn(TaskPlainView(model: model, task: try #require(model.task)), proxy: proxy) }

    /// The `due` each save sent.
    var saved: [JSONValue] { client.sent.filter { $0.method == "PATCH" }.compactMap { $0.body?["due"] } }

    /// Presses a choice of the Due menu and waits for its save.
    func choose(_ title: String, on page: Drawn) async throws -> JSONValue {
        let before = saved.count
        try page.press(title)
        try #require(await wait { saved.count > before }, "test setup: “\(title)” saved nothing")
        return saved[before]
    }
}

/// "2026-11-05" where the phone is.
private nonisolated func stamp(_ date: Date) -> String {
    let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
}

private nonisolated func stamp(daysFromNow days: Int) -> String {
    stamp(Calendar.current.date(byAdding: .day, value: days, to: Date())!)
}

/// Draws a task page 3 s before midnight, lets midnight pass, then chooses Today. Midnight is real: for these few
/// seconds the app is in a time zone whose day ends 3 s from now. `drawnAgain`: the page draws again after midnight.
@MainActor private func chooseTodayAfterMidnight(drawnAgain: Bool) async throws -> (saved: JSONValue, yesterday: String, today: String) {
    let page = try await TaskPage(due: nil)
    defer { forget(page.client) }
    let zone = NSTimeZone.default
    defer { NSTimeZone.default = zone }
    var offset = 86_400 - 3 - Int(Date().timeIntervalSince1970) % 86_400
    if offset > 43_200 { offset -= 86_400 }
    NSTimeZone.default = try #require(TimeZone(secondsFromGMT: offset))
    try #require(Calendar.current.timeZone.secondsFromGMT() == offset, "test setup: the app did not take the time zone")

    let yesterday = stamp(Date())
    var drawn = try page.draw()
    try #require(stamp(Date()) == yesterday, "test setup: midnight passed before the page was drawn")
    try #require(await wait(.seconds(6)) { stamp(Date()) != yesterday }, "test setup: midnight never came")
    if drawnAgain { drawn = try page.draw() }
    let today = stamp(Date())
    return (try await page.choose("Today", on: drawn), yesterday, today)
}

// MARK: - The marketplace

/// Installs "beacon" from its Marketplace listing, opened from More, and gives back the page the app goes to.
@MainActor private func installBeacon(restart: Bool, missing: [String])
    async throws -> (parent: CapabilitiesModel, page: PluginPageController, client: WorkGateway, navigation: UINavigationController) {
    let client = WorkGateway(rest: { _, path, _ in Data((path == "/api/dashboard/plugins" ? "[]" : "{}").utf8) }, rpc: { method, params in
        guard method == "plugins.manage" else { return .object([:]) }
        switch params["action"]?.string {
        case "install":
            return .object(["ok": .bool(true), "plugin_name": "beacon", "restart_required": .bool(restart),
                            "missing_env": .array(missing.map(JSONValue.string))])
        case "list":
            return .object(["plugins": .array([.object(["name": "beacon", "key": "catalog:beacon", "catalog_name": "beacon", "version": "1.2.0",
                                                         "description": "Watches a lighthouse.", "source": "catalog", "status": "enabled"])])])
        default: return .object([:])
        }
    })
    let services = WorkServices(client)
    let parent = CapabilitiesModel(services: services, profile: "ivy", tab: .plugins)
    let entry = PluginCatalogEntry(name: "beacon", description: "Watches a lighthouse.", repo: "https://example.com/beacon",
                                   sha: String(repeating: "a", count: 40), subdir: "", tier: "community", category: .tools, maintainer: "Wren",
                                   version: "1.2.0", requiresHermes: "", platforms: [], providesTools: [], requiresEnv: missing)
    let listing = PluginCatalogEntryModel(parent: parent, entry: entry)
    let host = UIViewController()
    let navigation = UINavigationController()
    navigation.setViewControllers([UIViewController(), host], animated: false)
    listing.host = host
    let router = SettingsRouter(services: services, navigation: navigation)
    try #require(listing.canInstall, "test setup: the listing can't install")
    listing.install(router: router)
    _ = await wait(.seconds(5)) { navigation.topViewController is PluginPageController && !listing.installing }
    let page = try #require(navigation.topViewController as? PluginPageController,
                            "test setup: the install did not open the plugin's page (\(listing.error ?? "no error"))")
    return (parent, page, client, navigation)
}

// MARK: - Files

/// The words of the note in a sheet `FilePreviewPresenter` put up, from the file its Share button sends.
@MainActor private func note(in sheet: UIViewController?) async throws -> String {
    let viewer = try #require((sheet as? UINavigationController)?.viewControllers.first as? ArtifactTextViewController,
                              "test setup: \(String(describing: sheet)) is not a note's sheet")
    let share = try #require(viewer.shareItem)
    let file = try #require(try await share() as? URL)
    return try String(contentsOf: file, encoding: .utf8)
}

/// The Artifacts page on a navigation stack in a window, with one file whose download waits on `hold`.
@MainActor private final class ArtifactsFixture {
    let client: WorkGateway
    let services: WorkServices
    let page: ArtifactsViewController
    let chat = ChatScreen()
    let navigation: UINavigationController
    let hold: Hold
    private let answered: () -> Bool
    private let window: UIWindow

    static let slow = ArtifactRecord(id: "ivy\u{1F}s_1:/Users/me/report.md", kind: .file, value: "/Users/me/report.md", href: "/Users/me/report.md",
                                     label: "report.md", sessionId: "s_1", profile: "ivy", sessionTitle: "Report", timestamp: 1_700_000_000_000)
    static let other = ArtifactRecord(id: "ivy\u{1F}s_2:/Users/me/notes.md", kind: .file, value: "/Users/me/notes.md", href: "/Users/me/notes.md",
                                      label: "notes.md", sessionId: "s_2", profile: "ivy", sessionTitle: "Notes", timestamp: 1_700_000_000_000)

    init() throws {
        let hold = Hold()
        let done = Box()
        self.hold = hold
        answered = { done.value.withLock { $0 } }
        client = WorkGateway(rest: { _, path, _ in
            guard path == "/api/fs/download" else { return Data("{}".utf8) }
            defer { done.value.withLock { $0 = true } }   // cancelled counts too: a fix may stop the download
            try await hold.wait()
            return Data("# Report".utf8)
        })
        services = WorkServices(client)
        let store = ArtifactsStore(client: client, account: client.account, directory: nil)
        page = ArtifactsViewController(store: store, scope: PagesScope(account: client.account), services: services, makeChat: { [chat] _ in chat })
        navigation = UINavigationController(rootViewController: page)
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        window = UIWindow(windowScene: scene)
        window.rootViewController = navigation
        window.isHidden = false
        window.layoutIfNeeded()
    }

    /// Lets the download finish and gives the page time to act on it.
    func finishDownload(while top: UIViewController) async throws {
        hold.open()
        try #require(await wait { self.answered() }, "test setup: the download was never asked for")
        _ = await wait(.milliseconds(1500)) { self.navigation.topViewController !== top }
    }

    func close() {
        hold.open()
        window.isHidden = true
        window.rootViewController = nil
        forget(client)
    }

    private nonisolated final class Box: Sendable { let value = Mutex(false) }
}

// MARK: - Tests

@Suite(.serialized) @MainActor struct ProofWorkTests {

    // MARK: r1-5 Changed lines whose text starts with -- or ++

    private static let deletedComment = "--- a/report.sql\n+++ b/report.sql\n@@ -1,2 +1,1 @@\n--- old comment\n SELECT 1;"
    private static let addedIncrement = "--- a/loop.c\n+++ b/loop.c\n@@ -1,1 +1,2 @@\n int i;\n+++i;"

    /// Today: (0, 0) and (0, 0), and no preview lines at all.
    @Test func bug_r1_5_editCardCountsAndPreviewsLinesStartingWithDashesOrPluses() {
        let deleted = ChangedFiles.lineStats(Self.deletedComment)
        #expect(deleted.added == 0 && deleted.removed == 1, "deleting “-- old comment” is one removed line, got +\(deleted.added) -\(deleted.removed)")
        let added = ChangedFiles.lineStats(Self.addedIncrement)
        #expect(added.added == 1 && added.removed == 0, "adding “++i;” is one added line, got +\(added.added) -\(added.removed)")
        #expect(ChangedFiles.preview(Self.deletedComment).lines.filter { $0.kind != .context }.map(\.kind) == [.removed])
        #expect(ChangedFiles.preview(Self.addedIncrement).lines.filter { $0.kind != .context }.map(\.kind) == [.added])
    }

    /// Today: both lines are `.context`, with the text "--- old comment" and "+++i;".
    @Test func bug_r1_5_stepSheetColoursLinesStartingWithDashesOrPluses() {
        #expect(StepRules.diffLines(Self.deletedComment).first == StepRules.DiffLine(kind: .removed, text: "-- old comment"))
        #expect(StepRules.diffLines(Self.addedIncrement).last == StepRules.DiffLine(kind: .added, text: "++i;"))
    }

    /// Today: the deleted line is `.context`, and the line under it is numbered 2, so a comment on it names the wrong line.
    @Test func bug_r1_5_pullRequestPageNumbersTheLineAfterADeletedComment() throws {
        let lines = PullRequestDiffLines.parse("@@ -1,2 +1,1 @@\n--- old comment\n SELECT 1;")
        try #require(lines.count == 3)
        #expect(lines[1].kind == .removed)
        #expect(lines[2].kind == .context && lines[2].number == 1, "SELECT 1; is line 1 of the new file, got \(lines[2].number ?? -1)")
    }

    @Test func control_r1_5_ordinaryLinesCountPreviewAndNumber() throws {
        let diff = "--- a/report.sql\n+++ b/report.sql\n@@ -1,2 +1,2 @@\n-old\n+new\n SELECT 1;"
        let stats = ChangedFiles.lineStats(diff)
        #expect(stats.added == 1 && stats.removed == 1)
        #expect(ChangedFiles.preview(diff).lines.map(\.kind) == [.removed, .added])
        #expect(StepRules.diffLines(diff).map(\.kind) == [.removed, .added, .context])
        let lines = PullRequestDiffLines.parse("@@ -1,2 +1,1 @@\n-old\n SELECT 1;")
        try #require(lines.count == 3)
        #expect(lines[1].kind == .removed && lines[2].number == 1)
    }

    // MARK: r1-14 The task page's quick dates and the due time

    /// Today: each choice saves the day alone ("2026-11-16"), so 2:00 PM is gone.
    @Test(arguments: [("Today", 0), ("Tomorrow", 1), ("Next Week", 7)])
    func bug_r1_14_quickDateOnTheTaskPageKeepsTheDueTime(_ choice: String, _ days: Int) async throws {
        let twoPM = try #require(Calendar.current.date(bySettingHour: 14, minute: 0, second: 0, of: Date()))
        let page = try await TaskPage(due: TodoDates.wire(twoPM, hasTime: true))
        defer { forget(page.client) }
        let sent = try await page.choose(choice, on: page.draw())
        let expected = stamp(daysFromNow: days) + "T14:00"
        #expect(sent.string?.hasPrefix(expected) == true, "\(choice) should save \(expected), it saved \(sent)")
    }

    @Test func control_r1_14_quickDatePicksTheRightDayAndNoDueDateClearsIt() async throws {
        let twoPM = try #require(Calendar.current.date(bySettingHour: 14, minute: 0, second: 0, of: Date()))
        let page = try await TaskPage(due: TodoDates.wire(twoPM, hasTime: true))
        defer { forget(page.client) }
        #expect(try await page.choose("Tomorrow", on: page.draw()).string?.hasPrefix(stamp(daysFromNow: 1)) == true)
        #expect(try await page.choose("No Due Date", on: page.draw()) == .null)
    }

    // MARK: r2-29 The task page's quick dates after midnight

    /// Today: the task is given yesterday's date, the day the page was last drawn. (A fix must read the date when the
    /// choice is made. One that only draws the page again at midnight is not seen here: nothing draws this page.)
    @Test(.timeLimit(.minutes(1))) func bug_r2_29_todayOnATaskPageLeftOpenPastMidnightIsTheNewDay() async throws {
        let result = try await chooseTodayAfterMidnight(drawnAgain: false)
        #expect(result.saved.string == result.today, "Today saved \(result.saved) after midnight; yesterday was \(result.yesterday)")
    }

    @Test(.timeLimit(.minutes(1))) func control_r2_29_todayIsTheNewDayOnceThePageDrawsAgain() async throws {
        let result = try await chooseTodayAfterMidnight(drawnAgain: true)
        #expect(result.today != result.yesterday)
        #expect(result.saved.string == result.today)
    }

    // MARK: r2-36 What a Marketplace install still needs

    /// Today: the plugin's page shows its description, version and source, and nothing about BEACON_KEY.
    @Test func bug_r2_36_pluginPageAfterAMarketplaceInstallNamesTheMissingKey() async throws {
        let (_, page, client, _) = try await installBeacon(restart: false, missing: ["BEACON_KEY"])
        defer { forget(client) }
        let shown = Drawn(page.rootView, proxy: try Drawn.proxy()).words
        #expect(shown.contains("BEACON_KEY"), "the page the install opens says nothing about the key it needs")
    }

    /// Today: the page says nothing about a restart.
    @Test func bug_r2_36_pluginPageAfterAMarketplaceInstallAsksForTheRestart() async throws {
        let (_, page, client, _) = try await installBeacon(restart: true, missing: [])
        defer { forget(client) }
        let shown = Drawn(page.rootView, proxy: try Drawn.proxy()).words
        #expect(shown.localizedCaseInsensitiveContains("restart"), "the page the install opens says nothing about restarting the gateway")
    }

    /// The report arrived (on the Plugins list's model), and a notice the plugin's page does have is found by the same reading.
    @Test func control_r2_36_theReportArrivesAndThePagesOwnNoticeIsReadable() async throws {
        let (parent, page, client, _) = try await installBeacon(restart: false, missing: ["BEACON_KEY"])
        defer { forget(client) }
        #expect(parent.pluginNotice?.contains("BEACON_KEY") == true)
        page.page.notice = "Beacon settings saved."
        let shown = Drawn(page.rootView, proxy: try Drawn.proxy()).words
        #expect(shown.contains("Beacon settings saved."))
        #expect(shown.contains("Watches a lighthouse."))
    }

    // MARK: work-x1 A file the Bot has rewritten

    /// Today: the second open shows "first draft" again, with one download in all.
    @Test func bug_work_x1_reopeningAFileTheBotRewroteShowsTheNewVersion() async throws {
        let onDisk = Mutex("first draft")
        let client = WorkGateway(files: { _ in onDisk.withLock { $0 } })
        _ = AttachmentCenter.center(for: client.account, client: client)
        defer { forget(client) }
        let context = MediaContext(accountId: client.account.id, profile: "ivy", storedSessionId: "s_1")
        let path = "/Users/me/reports/status.md"
        let screen = PresentingScreen()

        FilePreviewPresenter.shared.open(path: path, name: "status.md", context: context, from: screen, row: nil)
        try #require(await wait { screen.shown.count == 1 }, "test setup: the file never opened")
        try #require(try await note(in: screen.shown.last) == "first draft")

        onDisk.withLock { $0 = "second draft" }
        FilePreviewPresenter.shared.open(path: path, name: "status.md", context: context, from: screen, row: nil)
        try #require(await wait { screen.shown.count == 2 }, "test setup: the file did not open again")
        let again = try await note(in: screen.shown.last)
        #expect(again == "second draft", "reopened after a rewrite, the file reads “\(again)” (\(client.downloads) download(s))")
    }

    /// The same two drafts through the loader, asked to read afresh as it is for a web page.
    @Test func control_work_x1_aFreshReadGetsTheNewVersion() async throws {
        let onDisk = Mutex("first draft")
        let client = WorkGateway(files: { _ in onDisk.withLock { $0 } })
        _ = AttachmentCenter.center(for: client.account, client: client)
        defer { forget(client) }
        let context = MediaContext(accountId: client.account.id, profile: "ivy", storedSessionId: "s_1")
        let path = "/Users/me/reports/status.md"
        let first = try await MediaLoader.shared.file(path: path, name: "status.md", context: context, progressKey: "proof.x1")
        #expect(try String(contentsOf: first, encoding: .utf8) == "first draft")
        onDisk.withLock { $0 = "second draft" }
        let second = try await MediaLoader.shared.file(path: path, name: "status.md", context: context, progressKey: "proof.x1", fresh: true)
        #expect(try String(contentsOf: second, encoding: .utf8) == "second draft")
    }

    // MARK: work-x2 The same relative name in two chats

    /// Today: chat B gets "from chat_a", with one download in all.
    @Test func bug_work_x2_aRelativeFileNameOpensTheFileOfItsOwnChat() async throws {
        let client = WorkGateway(files: { "from \($0["session_id"] ?? "no chat")" })
        _ = AttachmentCenter.center(for: client.account, client: client)
        defer { forget(client) }
        var read: [String] = []
        for chat in ["chat_a", "chat_b"] {
            let context = MediaContext(accountId: client.account.id, profile: "ivy", storedSessionId: chat)
            let file = try await MediaLoader.shared.file(path: "report.md", name: "report.md", context: context, progressKey: "proof.x2")
            read.append(try String(contentsOf: file, encoding: .utf8))
        }
        #expect(read == ["from chat_a", "from chat_b"], "\(client.downloads) download(s)")
    }

    /// Today: chat B gets the bytes of chat A's picture.
    @Test func bug_work_x2_aRelativePictureNameShowsThePictureOfItsOwnChat() async throws {
        let client = WorkGateway(files: { "from \($0["session_id"] ?? "no chat")" })
        _ = AttachmentCenter.center(for: client.account, client: client)
        defer { forget(client) }
        let picture = MessageAttachment(kind: .image, source: .gateway(path: "chart.png"), name: "chart.png")
        var read: [String] = []
        for chat in ["chat_a", "chat_b"] {
            let context = MediaContext(accountId: client.account.id, profile: "ivy", storedSessionId: chat)
            read.append(try String(contentsOf: await MediaLoader.shared.original(picture, context: context), encoding: .utf8))
        }
        #expect(read == ["from chat_a", "from chat_b"], "\(client.downloads) download(s)")
    }

    /// An absolute path is one file whichever chat names it: one download, one copy.
    @Test func control_work_x2_anAbsolutePathIsSharedByBothChats() async throws {
        let client = WorkGateway(files: { "from \($0["session_id"] ?? "no chat")" })
        _ = AttachmentCenter.center(for: client.account, client: client)
        defer { forget(client) }
        for chat in ["chat_a", "chat_b"] {
            let context = MediaContext(accountId: client.account.id, profile: "ivy", storedSessionId: chat)
            let file = try await MediaLoader.shared.file(path: "/Users/me/report.md", name: "report.md", context: context, progressKey: "proof.x2")
            #expect(try String(contentsOf: file, encoding: .utf8) == "from no chat")
        }
        #expect(client.downloads == 1)
    }

    // MARK: work-x3 A slow file from Artifacts

    /// Today: the file's page (ArtifactTextViewController) is pushed on top of the chat.
    @Test func bug_work_x3_aSlowFileDoesNotOpenOverTheChatYouMovedTo() async throws {
        let fixture = try ArtifactsFixture()
        defer { fixture.close() }
        fixture.page.open(ArtifactsFixture.slow)
        try #require(await wait { fixture.client.sent.contains { $0.path == "/api/fs/download" } }, "test setup: the file was never asked for")
        fixture.page.showInChat(ArtifactsFixture.other)
        try #require(fixture.navigation.topViewController === fixture.chat, "test setup: Show in Chat did not open the chat")
        _ = await wait { fixture.chat.appeared }
        try await fixture.finishDownload(while: fixture.chat)
        #expect(fixture.navigation.topViewController === fixture.chat,
                "on top of the chat: \(String(describing: fixture.navigation.topViewController))")
    }

    @Test func control_work_x3_theFileOpensWhenYouStayOnArtifacts() async throws {
        let fixture = try ArtifactsFixture()
        defer { fixture.close() }
        fixture.page.open(ArtifactsFixture.slow)
        try await fixture.finishDownload(while: fixture.page)
        #expect(fixture.navigation.topViewController is ArtifactTextViewController)
    }
}

extension ProofWorkTests {
    @Test func consecutiveFreshPhotoReadsDoNotReuseASettledDownload() async throws {
        let client = WorkGateway(files: { _ in "current photo" })
        _ = AttachmentCenter.center(for: client.account, client: client)
        defer { forget(client) }
        let context = MediaContext(accountId: client.account.id, profile: "ivy", storedSessionId: "s1")
        let photo = MessageAttachment(kind: .image, source: .gateway(path: "chart.png"), name: "chart.png")
        for _ in 0..<12 {
            _ = try await MediaLoader.shared.original(photo, context: context, fresh: true)
        }
        #expect(client.downloads == 12)
    }

    @Test func anOfflineRetryCannotOpenWithdrawnFilesOrPhotos() async throws {
        for denial in [403, 404] {
            let status = Mutex(200)
            let client = WorkGateway(files: { _ in
                let code = status.withLock { $0 }
                if code != 200 { throw HTTPError(status: code, body: "fixture") }
                return "kept"
            })
            _ = AttachmentCenter.center(for: client.account, client: client)
            defer { forget(client) }
            let context = MediaContext(accountId: client.account.id, profile: "ivy", storedSessionId: "s1")
            let photo = MessageAttachment(kind: .image, source: .gateway(path: "chart.png"), name: "chart.png")
            func fetch(_ isPhoto: Bool) async throws -> URL {
                if isPhoto { return try await MediaLoader.shared.original(photo, context: context, fresh: true) }
                return try await MediaLoader.shared.file(path: "notes.md", name: "notes.md", context: context,
                                                        progressKey: "proof.denial", fresh: true)
            }
            for photo in [false, true] {
                status.withLock { $0 = 200 }
                _ = try await fetch(photo)
                for code in [denial, 503] {
                    status.withLock { $0 = code }
                    do {
                        _ = try await fetch(photo)
                        Issue.record("Reopened a withdrawn attachment after HTTP \(code), photo = \(photo).")
                    } catch let error as MediaLoadError {
                        let expected: MediaLoadError = code == 503 ? .unreachable : code == 403 ? .forbidden : .notFound
                        #expect(error == expected)
                    }
                }
            }
        }
    }
}

@Suite(.serialized) @MainActor struct ReplyPhotoTests {
    private let style = ChatStyleCache.shared.style(for: .large)

    @Test func replyKeepsPicturesAndExplicitPreviewsInOrder() async throws {
        let source = """
        Desktop
        MEDIA:/work/wide.png
        More
        MEDIA:/work/demo.html
        MEDIA:/work/clip.mp4
        MEDIA:/work/song.mp3
        MEDIA:/work/tall.png
        Done
        """
        let client = WorkGateway(files: { _ in "unexpected download" })
        _ = AttachmentCenter.center(for: client.account, client: client)
        defer { forget(client) }
        let context = MediaContext(accountId: client.account.id, profile: "ivy", storedSessionId: "s_1")
        let page = PageCardView(frame: .zero)
        let video = VideoCardView(frame: .zero)
        defer { page.reset(); video.reset() }
        var order: [String] = []
        for block in MarkdownRenderer.render(source, style: style, filePaths: true, pageCards: true).blocks {
            switch block {
            case .text(let words): order.append(words.string)
            case .pageCard(let ref):
                page.configure(ref, context: context, style: style)
                order.append(ref.attachment.name)
            case .videoCard(let ref):
                video.configure(ref, context: context, style: style)
                order.append(ref.attachment.name)
            case .media(let refs):
                let layout = AttachmentBubbleLayout.mediaBlock(refs, context: context, maxText: 280, mine: false, style: style)
                for group in layout.media.groups { order += group.tiles.map { $0.0.attachment.name } }
                order += layout.media.rows.map { $0.item.attachment.name }
            default: Issue.record("Unexpected reply block")
            }
        }
        #expect(order == ["Desktop", "wide.png", "More", "demo.html", "clip.mp4", "song.mp3", "tall.png", "Done"])
        try await Task.sleep(for: .milliseconds(250))
        #expect(client.downloads == 0 && client.sent.isEmpty)
        var opened: String?
        page.onOpen = { opened = $0.attachment.name }
        page.sendActions(for: .touchUpInside)
        #expect(opened == "demo.html")
    }

    private final class Host: MediaTileHost {
        var failure: MediaLoadError?
        func tileTapped(_ tile: MediaTileView) {}
        func tileLearnedSize(_ tile: MediaTileView, width: Int, height: Int) {}
        func tileUnavailable(_ tile: MediaTileView, error: MediaLoadError) { failure = error }
    }

    @Test func corruptPhotoAloneBecomesAFileRow() async throws {
        let client = WorkGateway(files: { _ in "bad image" })
        _ = AttachmentCenter.center(for: client.account, client: client)
        defer { forget(client) }
        let context = MediaContext(accountId: client.account.id, profile: "ivy", storedSessionId: "s_2")
        let path = "/work/broken.png"
        let host = Host()
        let tile = MediaTileView(frame: .zero)
        defer { tile.prepareForReuse() }
        tile.host = host
        let file = MessageAttachment(kind: .image, source: .gateway(path: path), name: "broken.png")
        tile.configure(MediaItem(attachment: file, index: -1, context: context, label: "Photo"),
                       frame: CGRect(x: 0, y: 0, width: 120, height: 120))
        try #require(await wait { host.failure != nil })
        let error = try #require(host.failure)
        var reply = BubbleRow(mine: false, text: "MEDIA:" + path, markdown: true, partIndex: 0,
                              joinsAbove: false, joinsBelow: false, tail: true, time: nil, pending: false, streaming: false)
        reply.mediaUnavailable = [path: MediaUnavailable.words(error)]
        let row = ChatRow(id: "p|b0", messageId: "p", scope: "photo", fingerprint: path.hashValue,
                          kind: .bubble(reply), gapAbove: 6, variant: 0)
        guard case .bubble(let layout) = TextLayout.layout(row, width: 360, style: style).content else {
            Issue.record("Missing bubble")
            return
        }
        #expect(layout.mediaGroups.isEmpty)
        let media = try #require(layout.blocks.first?.media)
        #expect(media.groups.isEmpty && media.rows.first?.item.attachment.name == "broken.png")
        #expect(media.rows.first?.item.detail == "Image · preview unavailable")
    }
}

@Suite(.serialized) @MainActor struct InlinePageTests {
    private let game = """
    <!doctype html><html><body><canvas></canvas>
    <button onclick="this.textContent = String(++score)">0</button>
    <script>
    let score = 0
    document.querySelector('canvas').getContext('2d').fillRect(0, 0, 1, 1)
    document.title = 'Ready'
    </script></body></html>
    """

    private func bubble(_ text: String, _ context: MediaContext) -> BubbleRow {
        var b = BubbleRow(mine: false, text: text, markdown: true, partIndex: 0, joinsAbove: false, joinsBelow: false,
                          tail: true, time: nil, pending: false, streaming: false)
        // This fixture skips ChatRow's eligibility check for a completed assistant reply.
        b.allowsInlinePage = true
        b.mediaContext = context
        return b
    }

    private func layout(_ bubble: BubbleRow, width: CGFloat = 360,
                        category: UIContentSizeCategory = .large) throws -> PlacedBlock {
        let row = ChatRow(id: "fixture|b0", messageId: "fixture", scope: UUID().uuidString, fingerprint: 0,
                          kind: .bubble(bubble), gapAbove: 6, variant: 0)
        let style = ChatStyleCache.shared.style(for: category)
        guard case .bubble(let layout) = TextLayout.layout(row, width: width, style: style).content else {
            throw MediaLoadError.unavailable
        }
        return try #require(layout.blocks.first)
    }

    private func show(_ card: BlockView, in host: UIViewController) throws -> UIWindow {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = host
        window.isHidden = false
        host.view.addSubview(card)
        window.layoutIfNeeded()
        return window
    }

    @Test func codePlayerControlsRemainReachableAtCompactWidth() async throws {
        let context = MediaContext(accountId: "local", profile: "ivy", storedSessionId: "s1")
        var code = bubble("~~~html\n" + game + "\n~~~", context)
        let card = BlockView()
        let host = UIViewController()
        host.traitOverrides.preferredContentSizeCategory = .accessibilityExtraLarge
        host.traitOverrides.accessibilityContrast = .high
        let window = try show(card, in: host)
        defer { card.prepareForReuse(); window.isHidden = true }
        card.onTogglePage = {}
        card.configure(try layout(code, width: 320, category: .accessibilityExtraLarge), mine: false, rowID: "code")
        let player = try #require(card.accessibleControls.compactMap { $0 as? InlinePagePlayer }.first)
        let run = try #require(player.subviews.first { $0.accessibilityIdentifier == "chat.page-run" } as? UIButton)
        player.layoutIfNeeded()
        #expect(run.bounds.height >= 44)
        #expect(run.bounds.width >= 44)
        #expect(run.isAccessibilityElement)
        #expect(run.accessibilityLabel == "Run in chat")
        #expect(card.copyable(at: CGPoint(x: player.frame.midX, y: player.frame.midY)) == nil)
        run.sendActions(for: .touchUpInside)
        code.openCode.insert(~0)
        card.configure(try layout(code, width: 320, category: .accessibilityExtraLarge), mine: false, rowID: "code")
        try #require(await wait { player.subviews.contains { $0 is InlinePageWebView } })
        player.layoutIfNeeded()
        let expand = try #require(player.subviews.first { $0.accessibilityIdentifier == "chat.page-expand" } as? UIButton)
        #expect(!expand.isHidden && expand.bounds.height >= 44 && expand.bounds.width >= 44)
        #expect(expand.isAccessibilityElement)
        #expect(expand.accessibilityLabel == "Expand")
        #expect(run.accessibilityLabel == "Stop")
        #expect(!expand.frame.intersects(run.frame))
        #expect(card.bounds.contains(player.frame))
    }

    @Test func onlySettledBotPagesGetAPlayer() throws {
        let context = MediaContext(accountId: "local", profile: "ivy", storedSessionId: "s1")
        var page = bubble("::preview{file=\"/work/stars.html\"}", context)
        var blocked = page
        blocked.allowsInlinePage = false
        #expect(try layout(blocked).inlinePage == nil)
        let closed = try layout(page)
        #expect(closed.inlinePage == .file(path: "/work/stars.html", name: "stars.html", context: context))
        #expect(closed.playerHeight == InlinePageSource.bar)
        page.openCode.insert(~0)
        let open = try layout(page)
        #expect(open.playerHeight >= 280 && open.frame.height > closed.frame.height)
        page.pagesUpdatedBelow = ["/work/stars.html"]
        #expect(try layout(page).inlinePage == nil)
        var code = bubble("~~~html\n" + game + "\n~~~", context)
        #expect(try layout(code).inlinePage != nil)
        code.streaming = true
        #expect(try layout(code).inlinePage == nil)
        code.streaming = false
        code.mine = true
        #expect(try layout(code).inlinePage == nil)
        #expect(try layout(bubble("~~~html\n<button>Example</button>\n~~~", context)).inlinePage == nil)
    }

    @Test func tapRunsOnceAndExpansionKeepsTheSameGame() async throws {
        let html = game
        let client = WorkGateway(files: { _ in html })
        _ = AttachmentCenter.center(for: client.account, client: client)
        defer { forget(client) }
        let context = MediaContext(accountId: client.account.id, profile: "ivy", storedSessionId: "s1")
        var reply = bubble("MEDIA:/work/stars.html", context)
        let card = BlockView()
        let host = UIViewController()
        let window = try show(card, in: host)
        defer { card.prepareForReuse(); window.isHidden = true }
        var toggles = 0
        card.onTogglePage = { toggles += 1 }
        card.configure(try layout(reply), mine: false, rowID: "fixture")
        let player = try #require(card.subviews.compactMap { $0 as? InlinePagePlayer }.first)
        let action = try #require(player.subviews.first { $0.accessibilityIdentifier == "chat.page-run" } as? UIButton)
        #expect(client.downloads == 0 && player.subviews.allSatisfy { !($0 is InlinePageWebView) })
        action.sendActions(for: .touchUpInside)
        #expect(toggles == 1)
        reply.openCode.insert(~0)
        card.configure(try layout(reply), mine: false, rowID: "fixture")
        try #require(await wait(.seconds(10)) { player.subviews.contains { ($0 as? InlinePageWebView)?.title == "Ready" } })
        let web = try #require(player.subviews.compactMap { $0 as? InlinePageWebView }.first)
        #expect(!web.configuration.websiteDataStore.isPersistent)
        let check = "typeof window.hermes + '/' + typeof window.RTCPeerConnection"
        let isolation = try await web.evaluateJavaScript(check) as? String
        #expect(isolation == "undefined/undefined")
        let play = "document.querySelector('button').click(); document.querySelector('button').textContent"
        let first = try await web.evaluateJavaScript(play) as? String
        #expect(first == "1")
        let expand = try #require(player.subviews.first { $0.accessibilityIdentifier == "chat.page-expand" } as? UIButton)
        expand.sendActions(for: .touchUpInside)
        try #require(await wait { host.presentedViewController?.isBeingPresented == false })
        let screen = try #require((host.presentedViewController as? UINavigationController)?.topViewController)
        #expect(web.isDescendant(of: screen.view))
        let second = try await web.evaluateJavaScript(play) as? String
        #expect(second == "2")
        #expect(screen.accessibilityPerformEscape())
        try #require(await wait { web.superview === player })
        let third = try await web.evaluateJavaScript(play) as? String
        #expect(third == "3")
        #expect(client.downloads == 1 && client.sent.isEmpty)
        action.sendActions(for: .touchUpInside)
        #expect(web.superview == nil && toggles == 2)
    }

    @Test func reuseCancelsAnOutstandingRead() async throws {
        let hold = Hold()
        let client = WorkGateway(files: { _ in try await hold.wait(); return "<h1>Old reply</h1>" })
        _ = AttachmentCenter.center(for: client.account, client: client)
        defer { forget(client) }
        let context = MediaContext(accountId: client.account.id, profile: "ivy", storedSessionId: "s1")
        let player = InlinePagePlayer(frame: CGRect(x: 0, y: 0, width: 290, height: 380))
        player.configure(.file(path: "/work/old.html", name: "old.html", context: context), row: "old", scope: "a")
        let action = try #require(player.subviews.first { $0.accessibilityIdentifier == "chat.page-run" } as? UIButton)
        action.sendActions(for: .touchUpInside)
        try #require(await wait { client.downloads == 1 })
        player.configure(.code(game), row: "next", scope: "a")
        hold.open()
        try await Task.sleep(for: .milliseconds(250))
        #expect(player.subviews.allSatisfy { !($0 is InlinePageWebView) })
        #expect(action.configuration?.title == "Run in chat")
        action.sendActions(for: .touchUpInside)
        try #require(await wait { player.subviews.contains { $0 is InlinePageWebView } })
        let old = try #require(player.subviews.compactMap { $0 as? InlinePageWebView }.first)
        player.configure(.code(game), row: "next", scope: "b")
        old.webViewWebContentProcessDidTerminate(old)
        #expect(old.superview == nil && action.configuration?.title == "Run in chat")
    }
}
