// Proof tests for r1-4, r1-7, r1-13 and r2-31. Each `bug_…` test asserts the correct behaviour, so it fails while the
// bug is there; each `control_…` test drives the same rig and passes today. The gateway is a stub in memory: no network,
// no saved account, and everything the app writes for the made-up account is removed at the end of each test.

import Foundation
import ObjectiveC
import Testing
import UIKit
@testable import HermesHQNative

// MARK: - Stub gateway

private nonisolated let proofMethodNotFound = RPCError(code: -32601, message: "method not found", data: nil)

/// A scripted gateway. Unknown RPC methods answer -32601 and unknown routes 404, as Hermes does.
private nonisolated final class ProofGateway: GatewayClient, @unchecked Sendable {
    typealias RPC = @Sendable (JSONValue) throws -> JSONValue
    typealias REST = @Sendable (_ method: String, _ path: String, _ query: [URLQueryItem], _ body: Data?) throws -> Data

    let account: GatewayAccount
    let capabilities: GatewayCapabilities

    private let lock = NSLock()
    private var rpc: [String: RPC] = [:]
    private var restAnswer: REST?
    private var callLog: [(method: String, params: JSONValue)] = []
    private var restLog: [(method: String, path: String, body: Data?)] = []
    private var ended = false

    init(_ name: String, extraCapabilities: GatewayCapabilities = []) {
        capabilities = extraCapabilities.union([.profiles, .profileConfigure, .sessions, .chat, .groupRooms])
        // Never dialled: every call is answered below.
        account = GatewayAccount(id: "https://example.com|proof-\(name)-\(UUID().uuidString)",
                                 baseURL: URL(string: "https://example.com")!, kind: .password, username: "wren", label: "example.com")
    }

    func on(_ method: String, _ answer: @escaping RPC) { lock.withLock { rpc[method] = answer } }
    func onREST(_ answer: @escaping REST) { lock.withLock { restAnswer = answer } }
    func calls(_ method: String) -> [JSONValue] { lock.withLock { callLog.filter { $0.method == method }.map(\.params) } }
    func requests(_ method: String, _ path: String) -> [Data?] {
        lock.withLock { restLog.filter { $0.method == method && $0.path == path }.map(\.body) }
    }

    func rest(_ method: String, _ path: String, query: [URLQueryItem], body: Data?) async throws -> Data {
        let answer = lock.withLock { () -> REST? in restLog.append((method, path, body)); return restAnswer }
        guard let answer else { throw HTTPError(status: 404, body: nil) }
        return try answer(method, path, query, body)
    }

    func call(_ method: String, _ params: JSONValue, timeout: Duration) async throws -> JSONValue {
        let answer = lock.withLock { () -> RPC? in callLog.append((method, params)); return rpc[method] }
        guard let answer else { throw proofMethodNotFound }
        return try answer(params)
    }

    func events() -> AsyncStream<GatewayEvent> { AsyncStream { _ in } }
    func connectionStates() -> AsyncStream<ConnectionState> { AsyncStream { $0.yield(.ready) } }
    var connectionState: ConnectionState { .ready }
    var latestReady: JSONValue? { ["heartbeat": true, "change_events": true, "replay_epoch": "proof"] }
    var isShutDown: Bool { lock.withLock { ended } }
    func appDidBecomeActive() {}
    func appDidEnterBackground() {}
    func shutdown() { lock.withLock { ended = true } }
}

/// A value shared between a test and the stub's handlers.
private nonisolated final class ProofBox<Value: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: Value
    init(_ value: Value) { stored = value }
    var value: Value {
        get { lock.withLock { stored } }
        set { lock.withLock { stored = newValue } }
    }
}

@MainActor private func proofWait(_ timeout: Duration = .seconds(5), _ condition: () -> Bool) async -> Bool {
    let deadline = ContinuousClock.now + timeout
    while !condition() {
        if ContinuousClock.now > deadline { return false }
        try? await Task.sleep(for: .milliseconds(20))
    }
    return true
}

@MainActor @Suite(.serialized)
struct Hermes108Tests {
    @Test func restoredQuestionsKeepTheOriginalDeadlineAndReview() throws {
        let now = Date(timeIntervalSince1970: 100)
        let timing = try #require(ClarifyPrompt.Timing(["deadline_at": 113, "remaining_s": 45, "restored": true], now: now))
        #expect(timing.deadline == now.addingTimeInterval(13))
        #expect(ClarifyPrompt.Timing(["remaining_s": 0, "timeout_s": 60], now: now)?.deadline == now)
        #expect(ClarifyPrompt.Timing([:], now: now) == nil)
        var prompt = ClarifyPrompt(id: "q", questions: [], explanation: "Choose a day.")
        let original = prompt.draftReview
        prompt.timing = timing
        #expect(prompt.displayExplanation?.contains("Restored") == true)
        #expect(prompt.displayExplanation?.contains("Expires at") == true)
        #expect(prompt.draftReview == original)
    }

    @Test func replySurfaceIsNegotiatedAndPreservesVoice() {
        let plain: JSONValue = ["text": "Hello", "queued": true]
        let old = AuthorityWire.adapt("prompt.submit", plain, authority: true)
        #expect(old.params["surface"] == nil)
        for method in ["prompt.submit", "prompt.replace_queued"] {
            let adapted = AuthorityWire.adapt(method, plain, authority: true, replySurface: true)
            #expect(adapted.params["surface"] == "desktop")
        }
        let voice = AuthorityWire.adapt("prompt.submit", ["surface": "voice-live"], authority: true, replySurface: true)
        #expect(voice.params["surface"] == "voice-live")
        let other = AuthorityWire.adapt("session.create", [:], authority: true, replySurface: true)
        #expect(other.params["surface"] == nil)
    }

    @Test func vaultEditUsesTheReviewedRevisionOnlyWhenAvailable() async throws {
        let gateway = ProofGateway("vault")
        gateway.on("vault.update") { _ in ["id": "item"] }
        let api = GatewaySettingsAPI(client: gateway)
        let item = try #require(VaultItem(["id": "item", "revision": 0]))
        _ = try await api.updateVaultItem(id: item.id, expectedRevision: item.revision, label: "Work")
        _ = try await api.updateVaultItem(id: item.id, label: "Personal")
        let requests = gateway.calls("vault.update")
        try #require(requests.count == 2)
        #expect(requests[0]["expected_revision"] == 0 && requests[1]["expected_revision"] == nil)
    }

    @Test func vaultFiltersBeforeGroupingAndSendsOnlyReviewedFields() async throws {
        let gateway = ProofGateway("vault-edit")
        gateway.on("vault.list") { _ in ["items": [
            ["id": "one", "kind": "login", "backend": "local", "label": "Example", "revision": 0,
             "identifier": "demo", "identifier_type": "username", "origin": "https://example.invalid", "has_otp": true],
            ["id": "two", "kind": "payment", "backend": "disabled"],
            ["id": "three", "kind": "address", "backend": "locked"],
            ["id": "four", "kind": "login", "backend": "unlocked"]
        ]] }
        gateway.on("vault.sources") { _ in ["sources": [
            ["name": "disabled", "enabled": false, "needs_unlock": false],
            ["name": "locked", "enabled": true, "needs_unlock": true, "unlocked": false],
            ["name": "unlocked", "enabled": true, "needs_unlock": true, "unlocked": true]
        ]] }
        gateway.on("vault.update") { _ in ["id": "one"] }
        let api = GatewaySettingsAPI(client: gateway, profile: "garden")
        let model = VaultModel(api: api, readOnly: false)
        await model.load()
        #expect(model.items.map(\.id) == ["one", "four"])
        #expect(model.items.last?.editable == false)
        #expect(ShoppingVaultSummary.summary(for: model.items) == "None saved")
        let item = try #require(model.items.first)
        let rename = try VaultChange(item: item, kind: "login", label: "Example 2", origin: "https://example.invalid/",
                                     values: ["identifier": "demo", "identifier_type": "username", "password": ""])
        #expect(rename.secret.isEmpty)
        let change = try VaultChange(item: item, kind: "login", label: "Example", origin: "https://example.invalid",
                                     values: ["identifier_type": "phone", "identifier": "5550100"], clear: ["otp_secret"])
        #expect(!change.review.contains("5550100"))
        #expect(gateway.calls("vault.update").isEmpty)
        let locked = VaultModel(api: api, readOnly: true)
        locked.items = [item]
        #expect(await locked.save(change) == false)
        #expect(await model.save(change))
        let requests = gateway.calls("vault.update")
        try #require(requests.count == 1)
        #expect(requests[0]["profile"] == "garden" && requests[0]["expected_revision"] == 0)
        #expect(requests[0]["kind"] == nil && requests[0]["id"] == "one")
        #expect(requests[0]["secret"] == ["identifier_type": "phone", "identifier": "5550100", "otp_secret": ""])
        gateway.on("vault.update") { _ in throw RPCError(code: 5195, message: "fixture-private", data: nil) }
        let replacement = try VaultChange(item: item, kind: "login", label: "Example", origin: "https://other.invalid",
                                          values: ["password": "fixture-private", "otp_secret": "fixture-seed"])
        #expect(!replacement.review.contains("fixture"))
        #expect(await model.save(replacement) == false)
        #expect(model.lastWrite == nil && model.failure?.contains("fixture-private") == false)
        gateway.on("vault.sources") { _ in throw proofMethodNotFound }
        await model.load()
        #expect(model.items.isEmpty && model.loadError != nil)
    }

    @Test func vaultEditsPreserveWebsiteAccessAndRequiredFields() throws {
        let login = try #require(VaultItem(["id": "one", "backend": "local", "kind": "login", "origin": "https://example.invalid"]))
        let card = try #require(VaultItem(["id": "two", "backend": "local", "kind": "payment", "origin": "https://example.invalid"]))
        let address = try #require(VaultItem(["id": "three", "backend": "local", "kind": "address"]))
        #expect(throws: VaultChange.Invalid.self) {
            try VaultChange(item: login, kind: "login", label: "A", origin: "https://other.invalid", values: ["otp_secret": "demo"])
        }
        #expect(throws: VaultChange.Invalid.self) {
            try VaultChange(item: card, kind: "payment", label: "B", origin: "", values: [:])
        }
        #expect(throws: VaultChange.Invalid.self) {
            try VaultChange(item: address, kind: "address", label: "C", origin: "https://other.invalid", values: ["city": "Sample"])
        }
        #expect(throws: VaultChange.Invalid.self) {
            try VaultChange(item: login, kind: "login", label: "D", origin: "https://example.invalid", values: [:], clear: ["password"])
        }
        let added = try VaultChange(item: nil, kind: "login", label: "Shop", origin: "https://example.invalid",
                                    values: ["identifier_type": "phone", "identifier": "5550100", "password": "fixture", "otp_secret": "seed"])
        #expect(added.secret["otp_secret"] == "seed" && added.secret["identifier_type"] == "phone")
    }

    @Test func shopPayRemovalRequiresTheConfiguredEndpoint() {
        var shop = McpServer(name: "shop", transport: "http", enabled: false, source: "config",
                             plugin: nil, status: nil, tools: nil, url: "https://mcp.shop.com/")
        #expect(ShopPayWallet.removable([shop]) == shop)
        #expect(ShopPayWallet.removable([shop, shop]) == nil)
        shop.source = "plugin"
        #expect(ShopPayWallet.removable([shop]) == nil)
        shop.source = "config"
        for url in ["https://example.invalid", "https://mcp.shop.com/other", "http://mcp.shop.com", "https://user@mcp.shop.com/"] {
            shop.url = url
            #expect(ShopPayWallet.removable([shop]) == nil)
        }
    }

    @Test(arguments: [false, true])
    func releaseUsesTheOriginalProfileEvenIfHangUpWinsRace(late: Bool) async throws {
        let gateway = ProofGateway("voice")
        let profile = ProofBox<String?>(nil)
        gateway.onREST { _, _, query, _ in
            profile.value = query.first(where: { $0.name == "profile" })?.value
            return Data()
        }
        let lease = LiveVoiceLease()
        if late { lease.close() }
        let data: JSONValue = ["release_id": "call-7", "auth_fallback": ["to": "nous"]]
        lease.register(try data.encoded(), client: gateway, profile: "travel")
        #expect(lease.notice == (late ? nil : "GPT-Live switched to Nous credits for this call."))
        lease.close()
        lease.close()
        try #require(await proofWait { profile.value == "travel" })
        let requests = gateway.requests("POST", "/api/audio/voice-live/release")
        try #require(requests.count == 1)
        let body = try JSONValue.parse(try #require(requests[0]))
        #expect(body["engine"] == "gpt-live" && body["release_id"] == "call-7")
    }
}

// MARK: - The app model on the stub gateway

/// A real `AppModel` signed in to a stub gateway through `SignInService.debugClientFactory`, with an empty vault of its
/// own (no account is ever saved in it).
@MainActor private final class ProofApp {
    let gateway: ProofGateway
    let model: AppModel
    private let vault: AccountVault
    private let pushOwner = PushRegistrar.shared.owner

    init(_ gateway: ProofGateway) {
        self.gateway = gateway
        let tag = UUID().uuidString
        vault = AccountVault(service: "hqn.tests.proofchat.\(tag)", signedOutKey: "hqn.tests.proofchat.signedOut.\(tag)")
        let service = SignInService(store: AccountStore(vault: vault))
        service.debugClientFactory = { [gateway] _ in gateway }
        model = AppModel(signIn: service)
        model.activate(gateway.account)
    }

    /// Ends the session, then removes what the app keeps for the account (as Sign Out does).
    func close() {
        let account = gateway.account
        let bots = model.botStore, sessions = model.sessionStore
        model.endSession(SignInService.Prefill(address: account.baseURL.absoluteString, username: account.username))
        model.shareLeaving()
        model.intentsSignedOut()
        bots?.removeCachedData()
        sessions?.removeCachedData()
        GroupStore.removeFiles(directory: AppModel.listsCacheDirectory, account: account)
        BotPhotoStore.purge(cacheDirectory: AppModel.listsCacheDirectory, account: account)
        SyncHub.forgetLists(accountId: account.id)
        proofForgetChats(account.id)
        LaunchChatMemory.shared.forget(account: account.id)
        PagesCache.purge(account: account)
        PagesTabs.forgetDefaults(account)
        LogUploader.shared.forget(account: account.id)
        SoulDraftStore.standard.removeAll(account: account.id)
        PhoneCallController.signOut(accountID: account.id)
        if let pushOwner { PushRegistrar.shared.setOwner(pushOwner) } else { PushRegistrar.shared.clear() }
        vault.removeAll()
        UserDefaults.standard.removeObject(forKey: vault.signedOutKey)
        RosterDiskWriter.shared.flush()
    }
}

/// Drafts, saved tails, kept queues and memos of a made-up account.
@MainActor private func proofForgetChats(_ accountId: String) {
    AttachmentCenter.signedOut(accountId: accountId)
    TranscriptCache.shared.purge(account: accountId)
    QueueStash.shared.purge(accountId: accountId)
    LostSends.shared.purge(accountId: accountId)
    SideResultStash.shared.purge(accountId: accountId)
    MemoDisk.flush()
    MemoPaths.purge(accountId: accountId)
}

// MARK: - r1-13's gateway

private nonisolated enum ProofRename {
    static let folder = "/Users/me/site"
    static let sideChat = "side-chat-1"

    static func roster(_ names: [String]) -> JSONValue {
        ["profiles": .array(names.map { name in
            ["name": .string(name), "path": .string("/Users/me/profiles/\(name)"), "is_default": .bool(name == "default"),
             "display_name": .string(name == "default" ? "Otto" : name.capitalized), "ui_meta": [:], "ui_meta_revisions": [:]]
        }), "bot_mode_protocol": true]
    }

    static func session(_ id: String, _ profile: String, _ title: String, at: Double) -> JSONValue {
        ["id": .string(id), "profile": .string(profile), "title": .string(title), "preview": "hi", "last_active": .number(at),
         "started_at": .number(at - 60), "message_count": 4, "source": "desktop", "cwd": .string(folder),
         "pinned": false, "unread": false, "hidden": false, "is_active": false]
    }

    /// A gateway with the bots default, wren and `inbox`; a PATCH moves everything it holds for `inbox` to the new name.
    static func gateway() -> ProofGateway {
        let gateway = ProofGateway("rename")
        let name = ProofBox("inbox")
        gateway.on("profiles.list") { _ in roster(["default", "wren", name.value]) }
        gateway.onREST { method, path, _, body in
            switch (method, path) {
            case ("GET", "/api/profiles"):
                return try roster(["default", "wren", name.value]).encoded()
            case ("PATCH", "/api/profiles/inbox"):
                name.value = try body.map(JSONValue.parse)?["new_name"]?.string ?? "inbox"
                return try (["ok": true, "name": .string(name.value), "path": .string("/Users/me/profiles/\(name.value)")] as JSONValue).encoded()
            case ("GET", SessionStore.sidebarPath):
                let rows: JSONValue = [session(sideChat, name.value, "Brass samples", at: 1_791_000_000),
                                       session("wren-chat-1", "wren", "Site copy", at: 1_790_000_000)]
                return try (["recents": ["sessions": rows], "cron": ["sessions": []], "messaging": ["sessions": []]] as JSONValue).encoded()
            default:
                throw HTTPError(status: 404, body: nil)
            }
        }
        return gateway
    }
}

/// Takes the Rename Bot prompt instead of showing it.
@MainActor private final class ProofPromptHost: UIViewController {
    private(set) var prompt: UIAlertController?
    override func present(_ controller: UIViewController, animated flag: Bool, completion: (() -> Void)? = nil) {
        prompt = controller as? UIAlertController
        completion?()
    }
}

/// What tapping a button of an alert runs: UIKit has no public way to press one without a person.
@MainActor private func proofTap(_ title: String, in alert: UIAlertController) throws {
    let action = try #require(alert.actions.first { $0.title == title })
    try #require(action.responds(to: NSSelectorFromString("handler"))
        || class_getInstanceVariable(UIAlertAction.self, "_handler") != nil, "UIKit no longer exposes an alert button's handler")
    let block = try #require(action.value(forKey: "handler")) as AnyObject
    typealias Handler = @convention(block) (UIAlertAction) -> Void
    unsafeBitCast(block, to: Handler.self)(action)
}

/// More › Bot Profiles of a signed-in app, with a side chat shown under the bot "inbox", "inbox" as a project's default
/// bot, and a thread of its Bot Chat.
@MainActor private final class ProofRenameRig {
    let app: ProofApp
    let sessions: SessionStore
    let profiles: ProfilesModel
    let organizer: SessionsOrganizer
    private let prompts = ProofPromptHost()

    init() async throws {
        app = ProofApp(ProofRename.gateway())
        let model = app.model
        do {
            sessions = try #require(model.sessionStore)
            let store = sessions
            try #require(await proofWait { model.bots.contains { $0.id == "inbox" } && store.sessions.count == 2 }, "the lists never loaded")
            profiles = ProfilesModel(context: MorePages.Context(services: model, pages: model, client: app.gateway,
                                                               account: app.gateway.account, makeChat: { _ in UIViewController() }))
            organizer = SessionsOrganizer(host: prompts, services: model, sessionsServices: model)
        } catch {
            app.close()
            throw error
        }
    }

    /// The owner's choices, made through the same calls the menus make.
    func choose() throws {
        let side = try #require(sessions.sessions.first { $0.id == ProofRename.sideChat })
        sessions.setBotShortcut(side, true)
        sessions.setProjectBotChoice(ProofRename.folder, "inbox")
        sessions.recordBotThread(BotThreadLink(storedId: "thread-1", profile: "inbox", parentId: "bot-chat-1", startedAt: 1_791_000_000))
    }

    /// Rename Bot…, "mail", Rename; returns once the gateway has taken the name and every list was read again.
    func renameToMail() async throws {
        await profiles.refresh()
        let row = try #require(profiles.row(named: "inbox"))
        profiles.rename(row, from: prompts)
        let prompt = try #require(prompts.prompt, "the Rename prompt never opened")
        try #require(prompt.textFields?.first).text = "mail"
        try proofTap("Rename", in: prompt)
        let model = app.model, profiles = profiles
        try #require(await proofWait {
            profiles.renaming == nil && profiles.row(named: "mail") != nil && model.bots.contains { $0.id == "mail" }
        }, "the rename never finished")
        await sessions.refresh()      // pull to refresh: the gateway now lists the chats under the new name
        let store = sessions
        try #require(await proofWait { store.sessions.contains { $0.id == ProofRename.sideChat && $0.profile == "mail" } })
    }
}

// MARK: - r2-31's gateway

private nonisolated enum ProofRoom {
    static let first = "Who has time today?"
    static let fromTheMac = "Posted from the Mac."

    private static func entry(_ id: String, _ text: String, at: Double) -> JSONValue {
        ["id": .string(id), "at": .number(at), "from": ["kind": "user", "name": "You"], "text": .string(text), "thread": "t1"]
    }

    /// The roster whose default profile carries the mirrored group document (a group the app runs itself).
    static func roster(posted: Bool) -> JSONValue {
        let log = [entry("m1", first, at: 1_791_000_000_000)] + (posted ? [entry("m2", fromTheMac, at: 1_791_000_060_000)] : [])
        let revision: JSONValue = posted ? 2 : 1
        let room: JSONValue = ["name": "Launch", "roomId": "r1", "holdDetection": true, "revision": revision, "omitted": 0,
                               "members": [["name": "default"], ["name": "ivy"]], "log": .array(log)]
        let mirror: JSONValue = ["version": 3, "updatedAt": 1_791_000_000_000, "rooms": ["id:r1": room], "deleted": [:]]
        let seat: JSONValue = ["groups": ["Launch"]]
        return ["profiles": [
            ["name": "default", "path": "/Users/me/profiles/default", "is_default": true, "display_name": "Otto",
             "ui_meta": ["hermes-bots": seat, "hermes-bots-groups": mirror], "ui_meta_revisions": ["hermes-bots-groups": revision]],
            ["name": "ivy", "path": "/Users/me/profiles/ivy", "is_default": false, "display_name": "Ivy",
             "ui_meta": ["hermes-bots": seat], "ui_meta_revisions": [:]],
        ], "bot_mode_protocol": true]
    }
}

/// A signed-in app with the group "Launch" open on screen.
@MainActor private final class ProofRoomRig {
    let app: ProofApp
    let session: GroupRoomSession
    private let posted: ProofBox<Bool>

    init() async throws {
        let posted = ProofBox(false)
        let gateway = ProofGateway("room")
        gateway.on("profiles.list") { _ in ProofRoom.roster(posted: posted.value) }
        self.posted = posted
        app = ProofApp(gateway)
        let model = app.model
        do {
            try #require(await proofWait { model.botStore?.phase == .full && model.groupStore?.rooms.first { $0.roomId == "r1" }?.log.count == 1 }, "the group never arrived")
            // The launch's own roster reads are over: from here on a read is one the open group (or the test) asked for.
            var seen = -1
            while seen != gateway.calls("profiles.list").count {
                seen = gateway.calls("profiles.list").count
                try #require(seen < 20)
                try await Task.sleep(for: .milliseconds(700))
            }
            let room = try #require(model.groupStore?.rooms.first { $0.roomId == "r1" })
            try #require(!room.isHosted)
            session = try #require(model.room(for: room.key) as? GroupRoomSession)
            session.start()           // what the chat screen calls as it shows
            try #require(model.groupsHub.focused == room.uid.value)
            try #require(shows(ProofRoom.first) && !shows(ProofRoom.fromTheMac))
        } catch {
            app.close()
            throw error
        }
    }

    /// Another device wrote its message to the group's document on the gateway.
    func postFromTheMac() { posted.value = true }

    /// The open group draws this message.
    func shows(_ text: String) -> Bool {
        session.messages.contains { ChatTranscript.messageText($0).contains(text) }
    }

    func close() {
        session.stopObserving()
        app.close()
    }
}

// MARK: - Tests

@MainActor @Suite(.serialized) struct ProofChatTests {
    @Test func sessionLinkOpensUnlistedChatAndBackKeepsDraft() async throws {
        let gateway = ProofGateway("session-link")
        let id = "local-" + String(repeating: "c0de", count: 16)
        let roster = ProofRename.roster(["default", "ivy", "wren"])
        gateway.on("profiles.list") { _ in roster }
        gateway.on("session.resume") { params in
            let stored = params["session_id"]?.string ?? ""
            return ["session_id": .string("run-\(stored)"), "session_key": .string(stored), "running": false, "messages": []]
        }
        gateway.onREST { _, path, query, _ in
            if path == "/api/profiles" { return try roster.encoded() }
            guard path == "/api/sessions/\(id)/messages",
                  query.contains(URLQueryItem(name: "profile", value: "wren")) else { throw HTTPError(status: 404, body: nil) }
            return try (["session_id": .string(id), "profile": "wren", "messages": []] as JSONValue).encoded()
        }
        let app = ProofApp(gateway)
        defer { app.close() }
        try #require(await proofWait { app.model.routeBots.contains { $0.id == "wren" } })
        let original = LiveChatSession(client: gateway, account: gateway.account, profile: "ivy", storedSessionId: "first",
                                       title: "Sketches", head: nil, cache: .shared, resolveSessionId: nil)
        defer { original.stopObserving() }
        let screen = try #require(app.model.makeChatScreen(original) as? ChatViewController)
        let navigation = UINavigationController(rootViewController: screen)
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = navigation
        window.isHidden = false
        defer { window.isHidden = true; window.rootViewController = nil }
        window.layoutIfNeeded()
        screen.composer.text = "Keep this sketch"
        let style = ChatStyleCache.shared.style(for: .large)
        let body = MarkdownRenderer.render("**Next** @session:wren/" + id, style: style, filePaths: true)
        guard case .text(let text) = try #require(body.blocks.first) else { Issue.record("Missing link"); return }
        let url = try #require(text.attribute(.chatLink, at: 5, effectiveRange: nil) as? URL)
        screen.chatCellOpen(url: url)
        try #require(await proofWait { navigation.topViewController !== screen && navigation.transitionCoordinator == nil })
        let next = try #require((navigation.topViewController as? ChatViewController)?.session as? LiveChatSession)
        #expect(next.profile == "wren")
        #expect(next.storedSessionId == id)
        navigation.popViewController(animated: false)
        #expect(navigation.topViewController === screen)
        #expect(screen.composer.text == "Keep this sketch")
        #expect(gateway.calls("session.create").isEmpty && gateway.calls("prompt.submit").isEmpty)
    }

    @Test func htmlResultsStayOutOfTheMobileComposer() throws {
        let gateway = ProofGateway("preview", extraCapabilities: [.previewTabs])
        let app = ProofApp(gateway)
        defer { app.close() }
        try #require(app.model.previewTabs != nil)
        let chat = LiveChatSession(client: gateway, account: gateway.account, profile: "ivy", storedSessionId: "pages",
                                   title: "Pages", head: nil, cache: .shared, resolveSessionId: nil)
        defer { chat.stopObserving() }
        let call = ToolCall(id: "write", name: "write_file", title: "Save page", argsText: nil, summary: nil,
                            state: .done, durationSeconds: nil)
        chat.appendMessage(ChatMessage(id: "reply", role: .assistant, parts: [.tool(call)]))
        chat.metaById["reply", default: MessageMeta()].tools[call.id] = ToolPresentation.detail(
            args: ["path": "/tmp/report.html"], argsText: nil, result: ["success": true], isError: false,
            inlineDiff: nil, payloadRef: nil, toolName: call.name)
        let links = PreviewSuggestion.recent(in: chat.messages, folder: nil, detail: chat.toolDetail)
        try #require(links == [.html("/tmp/report.html")])

        let screen = try #require(app.model.makeChatScreen(chat) as? ChatViewController)
        func hasPreviewRow(_ view: UIView) -> Bool {
            view is PreviewSuggestionBar || view.subviews.contains { hasPreviewRow($0) }
        }
        #expect(!hasPreviewRow(screen.view))
    }

    // MARK: r1-4

    @Test func bug_r1_4_markersInsideInlineCodeSurviveShareAndFind() {
        // Today: "Edit init.py next."
        #expect(ChatTranscript.readableText("Edit `__init__.py` next.") == "Edit __init__.py next.")
        // Today: "Pass kwargs or opts."
        #expect(ChatTranscript.readableText("Pass `**kwargs` or `**opts`.") == "Pass **kwargs or **opts.")
        // Today: "Type old here."
        #expect(ChatTranscript.readableText("Type `~~old~~` here.") == "Type ~~old~~ here.")
        // Today: "Set id now."
        #expect(ChatTranscript.readableText("Set `_id_` now.") == "Set _id_ now.")
        // Find in chat counts matches in the same stripped text. Today: 0.
        let reply = ChatMessage(id: "a1", role: .assistant, parts: [.text("Edit `__init__.py` next.")], timestamp: nil, rowId: 1)
        #expect(ChatFind.matches("__init__", in: [reply]).count == 1)
    }

    @Test func control_r1_4_formattingOutsideCodeStillLosesItsMarkers() {
        #expect(ChatTranscript.readableText("**Edit** the _old_ `main.py` ~~now~~ later.") == "Edit the old main.py now later.")
        #expect(ChatTranscript.readableText("Pass `**kwargs` on.") == "Pass **kwargs on.")
        let reply = ChatMessage(id: "a1", role: .assistant, parts: [.text("Edit `__init__.py` next.")], timestamp: nil, rowId: 1)
        #expect(ChatFind.matches("init", in: [reply]).count == 1)
    }

    // MARK: r1-7

    private static let words = "Order the brass samples"

    /// New Chat with Ivy on the real chat screen: the words are typed, /status is run from the Commands sheet when
    /// asked, and the words are sent. Returns what the field of the next New Chat with Ivy opens with.
    private func nextNewChatField(runningStatusFirst: Bool) async throws -> String {
        let gateway = ProofGateway("draft")
        gateway.on("session.resume") { params in
            let stored = params["session_id"]?.string ?? ""
            return ["session_id": .string("run-\(stored)"), "session_key": .string(stored), "running": false, "messages": []]
        }
        gateway.on("session.status") { _ in ["output": "Model: example"] }
        gateway.on("prompt.submit") { _ in ["status": "accepted"] }
        let root = FileManager.default.temporaryDirectory.appending(path: "proofchat-\(UUID().uuidString)", directoryHint: .isDirectory)
        let cache = TranscriptCache(root: root)
        let accountId = gateway.account.id
        defer {
            proofForgetChats(accountId)
            cache.flush()
            try? FileManager.default.removeItem(at: root)
        }
        // As AppModel.freshChat makes a New Chat.
        func newChat(_ stored: String) -> LiveChatSession {
            let chat = LiveChatSession(client: gateway, account: gateway.account, profile: "ivy", storedSessionId: nil, title: "New Chat",
                                       head: nil, cache: cache, resolveSessionId: { stored }, startsNew: true)
            chat.listsWhenStarted = true
            chat.pendingScope = "new"
            return chat
        }

        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let first = newChat("stored-1")
        let screen = ChatViewController(session: first)
        window.rootViewController = screen
        window.isHidden = false
        screen.view.layoutIfNeeded()
        defer {
            window.isHidden = true
            window.rootViewController = nil
            first.stopObserving()
        }
        first.start()      // the screen's own call when it appears; a second one does nothing
        try #require(await proofWait { first.storedSessionId == "stored-1" && first.runtimeSessionId != nil }, "the new chat never opened")

        screen.composer.text = Self.words
        try #require(AttachmentCenter.existing(accountId)?.draft("\(accountId)|ivy|new").text == Self.words, "the typed words were not kept")
        if runningStatusFirst {
            screen.runCommand("/status")
            try #require(await proofWait { first.messages.contains { $0.role == .system } }, "/status added no row")
            try #require(screen.composer.text == Self.words, "the command leaves the typed words in the field")
        }
        screen.composer.submit()
        try #require(await proofWait { gateway.calls("prompt.submit").contains { $0["text"]?.string == Self.words } }, "the message never went out")
        #expect(screen.composer.text.isEmpty)

        let next = ChatViewController(session: newChat("stored-2"))
        next.loadViewIfNeeded()
        return next.composer.text
    }

    @Test func bug_r1_7_sentWordsDoNotComeBackInTheNextNewChatAfterACommand() async throws {
        // Today: "Order the brass samples", which has already been sent.
        #expect(try await nextNewChatField(runningStatusFirst: true) == "")
    }

    @Test func control_r1_7_sentWordsStayGoneWithoutACommand() async throws {
        #expect(try await nextNewChatField(runningStatusFirst: false) == "")
    }

    // MARK: r1-13

    @Test func bug_r1_13_renamingABotKeepsWhatWasChosenForIt() async throws {
        let rig = try await ProofRenameRig()
        defer { rig.app.close() }
        try rig.choose()
        try await rig.renameToMail()
        let sessions = rig.sessions, organizer = rig.organizer
        // Any moving of the settings may finish a moment after the lists.
        _ = await proofWait(.seconds(2)) {
            !sessions.botShortcutRows.isEmpty && organizer.projectDefaultBot(key: ProofRename.folder) != nil
        }
        // Today: [] (the chat is gone from under the bot).
        #expect(sessions.botShortcutRows.map(\.id) == [ProofRename.sideChat])
        // Today: nil (the project's New Chat asks which bot to use).
        #expect(organizer.projectDefaultBot(key: ProofRename.folder) == "mail")
        // Today: ["inbox"].
        #expect(sessions.botThreads.map(\.profile) == ["mail"])
    }

    @Test func control_r1_13_choicesHoldUntilTheRenameAndTheRenameIsTaken() async throws {
        let rig = try await ProofRenameRig()
        defer { rig.app.close() }
        try rig.choose()
        #expect(rig.sessions.botShortcutRows.map(\.id) == [ProofRename.sideChat])
        #expect(rig.organizer.projectDefaultBot(key: ProofRename.folder) == "inbox")
        #expect(rig.sessions.botThreads.map(\.profile) == ["inbox"])
        try await rig.renameToMail()
        let sent = rig.app.gateway.requests("PATCH", "/api/profiles/inbox")
        #expect(sent.count == 1)
        #expect(try sent.first?.map(JSONValue.parse)?["new_name"]?.string == "mail")
        #expect(!rig.app.model.bots.contains { $0.id == "inbox" })
        // The same choices made again under the new name work, so the lists themselves are fine after a rename.
        let side = try #require(rig.sessions.sessions.first { $0.id == ProofRename.sideChat })
        if !rig.sessions.hasBotShortcut(side) { rig.sessions.setBotShortcut(side, true) }
        rig.sessions.setProjectBotChoice(ProofRename.folder, "mail")
        #expect(rig.sessions.botShortcutRows.map(\.id) == [ProofRename.sideChat])
        #expect(rig.organizer.projectDefaultBot(key: ProofRename.folder) == "mail")
    }

    // MARK: r2-31

    @Test func bug_r2_31_anOpenAppRunGroupShowsAnotherDevicesMessageWithinSeconds() async throws {
        let rig = try await ProofRoomRig()
        defer { rig.close() }
        rig.postFromTheMac()
        // Today: false. Nothing reads the group's document while it is open; the next roster read is 30 to 60 s away.
        // (A group Hermes hosts is read every 2 s while it is open; 6 s leaves room for a 4 or 5 s read.)
        #expect(await proofWait(.seconds(6)) { rig.shows(ProofRoom.fromTheMac) })
    }

    @Test func control_r2_31_aRosterReadBringsTheSameMessageIn() async throws {
        let rig = try await ProofRoomRig()
        defer { rig.close() }
        rig.postFromTheMac()
        rig.app.model.refreshBots()
        #expect(await proofWait(.seconds(4)) { rig.shows(ProofRoom.fromTheMac) })
    }
}

struct CodingTimelineParityTests {
    @Test func acceptsOnlyCompleteResults() async throws {
        let rows: [JSONValue] = [
            ["role":"tool", "timestamp":10, "tool_name":"terminal", "args":["command":"git commit"],
             "result":["output":"[main (root-commit) 1234567] First change", "exit_code":0]],
            ["role":"tool", "timestamp":11, "tool_name":"terminal", "args":["command":"gh pr checks"],
             "result":["output":"Build\tpass\nLayout\tfail", "exit_code":1]],
            ["role":"tool", "timestamp":12, "tool_name":"terminal", "args":["command":"gh pr checks"],
             "result":["output":"Build\tfail", "exit_code":1, "truncated":true]],
            ["role":"tool", "timestamp":13, "tool_name":"terminal", "args":["command":"gh pr checks"],
             "result":["output":"Build\tfail\nunknown", "exit_code":1]]
        ]
        let page = HistoryPage(sessionId:"fixture", profile:"default", rows:rows, pagination:nil,
                               requestedLimit:50, requestedOffset:0, order:"latest")
        let events = try await CodingEvent.read(page, profile:"default", id:"fixture", started:nil)
        #expect(events.count == 2)
        #expect(events.contains { $0.title == "First change" && $0.note == "main · 1234567" })
        #expect(events.contains { $0.title == "1 check failed" && $0.note == "1 passed · Layout" })
    }
}
