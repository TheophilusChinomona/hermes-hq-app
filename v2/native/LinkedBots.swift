import SwiftUI
import UIKit

/// Only the profile handles and opaque account keys live in device preferences.
/// In particular, a GatewayAccount.id can contain a URL and a username.
nonisolated struct LinkedBotLinks: Codable, Equatable {
    struct Selection: Codable, Equatable {
        var all = false
        var profiles: Set<String> = []

        func includes(_ profile: String, openClaw: Bool) -> Bool {
            all ? openClaw : profiles.contains(profile)
        }
    }

    private var destinations: [String: [String: Selection]] = [:]
    private static let key = "hqn.linkedBots.v1"

    func selection(for destination: String, from source: String) -> Selection {
        destinations[RosterDisk.accountKey(id: destination)]?[RosterDisk.accountKey(id: source)] ?? Selection()
    }

    mutating func set(_ selection: Selection, for destination: GatewayAccount, from source: GatewayAccount) {
        guard destination.id != source.id, !selection.all || source.isOpenClaw else { return }
        let owner = RosterDisk.accountKey(destination)
        let key = RosterDisk.accountKey(source)
        var choices = destinations[owner] ?? [:]
        choices[key] = selection == Selection() ? nil : selection
        destinations[owner] = choices.isEmpty ? nil : choices
    }

    mutating func remove(_ account: GatewayAccount) {
        let key = RosterDisk.accountKey(account)
        destinations[key] = nil
        for owner in destinations.keys {
            destinations[owner]?[key] = nil
            if destinations[owner]?.isEmpty == true { destinations[owner] = nil }
        }
    }

    static func read() -> Self {
        guard let data = UserDefaults.standard.data(forKey: key),
              let links = try? JSONDecoder().decode(Self.self, from: data) else { return Self() }
        return links
    }

    func save() {
        if destinations.isEmpty {
            UserDefaults.standard.removeObject(forKey: Self.key)
        } else if let data = try? JSONEncoder().encode(self) {
            UserDefaults.standard.set(data, forKey: Self.key)
        }
    }

    @MainActor static func forget(_ account: GatewayAccount) {
        LinkedBotDrafts.forget(account)
        var links = read()
        links.remove(account)
        links.save()
    }
}

/// A linked row is never a local Bot, even if both gateways have a profile named "default".
/// Keep messages, drafts, pins, and session identifiers out of the destination roster.
nonisolated struct LinkedBotRow: Hashable, Sendable {
    let destination: String
    let key: ScopedBotKey
    let openClaw: Bool
    let bot: Bot

    func matches(_ account: GatewayAccount, active: String?, selection: LinkedBotLinks.Selection) -> Bool {
        active == destination && destination != account.id && key.accountId == account.id
            && account.isOpenClaw == openClaw && selection.includes(key.profile, openClaw: openClaw)
    }

    static func validPrimary(_ id: String, for profile: String, openClaw: Bool) -> Bool {
        guard !id.isEmpty else { return false }
        guard openClaw else { return true }
        let parts = id.split(separator: ":", maxSplits: 2, omittingEmptySubsequences: false)
        return parts.count == 3 && parts[0] == "agent" && parts[1] == profile && !parts[2].isEmpty
    }

    static func visible(_ bots: [Bot]) -> [Bot] {
        var seen = Set<String>()
        return bots.filter { !$0.hidden && !$0.id.isEmpty && seen.insert($0.id).inserted }.map {
            Bot(id: $0.id, name: $0.name, role: nil, preview: nil, lastActive: $0.lastActive,
                isWorking: false, unread: false, pinned: false, pinOrder: nil, sectionName: nil,
                hidden: false, canonicalSessionId: nil, head: $0.head)
        }
    }

    static func rows(for destination: String, from source: GatewayAccount, title: String,
                     visible: [Bot], selection: LinkedBotLinks.Selection, unified: Bool,
                     query: String, activity: BotActivityFilter) -> [Self] {
        // All Gateways Together already renders each Hermes account, including its pins and search hits.
        guard destination != source.id, !unified || source.isOpenClaw else { return [] }
        let selected = visible.compactMap { bot -> Bot? in
            guard !bot.hidden, selection.includes(bot.id, openClaw: source.isOpenClaw) else { return nil }
            var row = bot
            row.role = "Linked from \(title)"
            return row
        }
        return BotsBar.results(selected, query: query, activity: activity, showHidden: false).map {
            Self(destination: destination, key: ScopedBotKey(accountId: source.id, profile: $0.id),
                 openClaw: source.isOpenClaw, bot: $0)
        }
    }
}

@MainActor @Observable final class LinkedBots {
    struct Source: Identifiable, Equatable {
        let account: GatewayAccount
        let title: String
        let signedIn: Bool
        var id: String { account.id }
    }

    private weak var app: AppModel?
    private var destination: GatewayAccount?
    private(set) var destinationTitle = ""
    private(set) var sources: [Source] = []
    private var links = LinkedBotLinks.read()
    private var cached: [String: [Bot]] = [:]
    private var picking = false
    private var fresh: [String: [Bot]] = [:]
    private(set) var checking = Set<String>()
    private(set) var failed = Set<String>()
    @ObservationIgnored private var lastCheck: [String: Date] = [:]
    @ObservationIgnored private var observers: [UUID: () -> Void] = [:]
    @ObservationIgnored private var loading: Task<Void, Never>?
    @ObservationIgnored private var observer: UUID?

    init(_ app: AppModel) {
        self.app = app
        observer = app.settingsHub.observe { [weak self] in self?.refresh() }
        refresh()
    }

    isolated deinit {
        loading?.cancel()
        if let observer { app?.settingsHub.stopObserving(observer) }
    }

    /// Rebuild on account changes, never on a search keystroke or a streaming chat update.
    private func refresh(force: Bool = false) {
        guard let app else { return }
        let current = app.account
        let rows = current == nil ? [] : app.settingsHub.accounts
        let next = rows.filter { !$0.isCurrent && !app.settingsHub.removing.contains($0.id) }.map { row in
            let twin = rows.contains { $0.id != row.id && $0.title == row.title }
            let name = twin ? "\(row.title) (\(row.hostAndPort))" : row.title
            let engine = row.account.isOpenClaw ? GatewayEngine.openclaw : .hermes
            return Source(account: row.account, title: "\(name) · \(engine.displayName)", signedIn: row.hasSession)
        }
        destinationTitle = rows.first(where: \.isCurrent)?.title ?? ""
        guard force || destination != current || sources != next else { return }
        loading?.cancel()
        if destination != current || sources != next {
            fresh = [:]
            lastCheck = [:]
            failed = []
        }
        destination = current
        sources = next
        links = LinkedBotLinks.read()
        let wanted = next.filter { picking || selection($0) != .init() }.map(\.account)
        cached = cached.filter { key, _ in wanted.contains { $0.id == key } }
        changed()
        guard !wanted.isEmpty else { return }
        let directory = AppModel.listsCacheDirectory
        loading = Task { [weak self] in
            let result = await Self.readRosters(wanted, directory: directory)
            guard !Task.isCancelled, let self else { return }
            self.cached = result
            self.changed()
            if !self.picking { self.listShown() }
        }
    }

    @concurrent private static func readRosters(_ accounts: [GatewayAccount], directory: URL) async -> [String: [Bot]] {
        var result: [String: [Bot]] = [:]
        for account in accounts {
            guard !Task.isCancelled else { break }
            // OpenClaw translates agents.list into profiles.list. BotStore writes the same RosterDisk file
            // for both engines. A session list can contain removed or internal agents and isn't a roster.
            let bots = GatewayPoolPolicy.cachedBots(for: account, directory: directory)
            result[account.id] = LinkedBotRow.visible(bots)
        }
        return result
    }

    private func changed() {
        for observer in observers.values { observer() }
        guard let app, let tabs = MainTabController.current, tabs.services === app else { return }
        tabs.botsViewController.setNeedsReload(animated: false)  // also refreshes the copy in More
    }

    func visible(_ source: Source) -> [Bot]? {
        let context = app?.gatewayPool.context(for: source.id)
        if let store = context?.botStore, store.phase == .full { return LinkedBotRow.visible(store.bots) }
        if let bots = fresh[source.id] { return bots }
        if let context, !context.bots.isEmpty { return LinkedBotRow.visible(context.bots) }
        return cached[source.id]
    }

    func selection(_ source: Source) -> LinkedBotLinks.Selection {
        guard let destination else { return .init() }
        return links.selection(for: destination.id, from: source.id)
    }

    func update(_ choice: LinkedBotLinks.Selection, source: Source, owner: String) {
        guard let app, let destination, destination.id == owner, app.account?.id == owner,
              app.settingsHub.switchingTo == nil, sources.contains(source) else { return }
        links = LinkedBotLinks.read()
        links.set(choice, for: destination, from: source.account)
        links.save()
        changed()
        if choice.all && visible(source)?.isEmpty != false { reload(source, owner: owner) }
    }

    func rows(query: String, activity: BotActivityFilter, unified: Bool) -> [LinkedBotRow] {
        guard let destination, destination.id == app?.account?.id else { return [] }
        return sources.flatMap { source -> [LinkedBotRow] in
            let choice = selection(source)
            guard choice != .init(), !unified || source.account.isOpenClaw else { return [] }
            return LinkedBotRow.rows(for: destination.id, from: source.account, title: source.title,
                                     visible: visible(source) ?? [], selection: choice, unified: unified,
                                     query: query, activity: activity)
        }
    }

    func action(from host: BotsViewController, owner: String) -> UIAction {
        let action = UIAction(title: "Add Bots from gateways", image: UIImage(systemName: "link")) { [weak self, weak host] _ in
            guard let self, let host, self.app?.account?.id == owner, self.app?.settingsHub.switchingTo == nil else { return }
            self.picking = true
            self.refresh(force: true)
            let picker = LinkedBotPicker(model: self, owner: owner)
            let page = UIHostingController(rootView: HQScaledRoot(picker))
            host.present(ChatSheet.wrap(page, title: "Add Bots from gateways", detents: [.large()]), animated: true)
        }
        action.accessibilityIdentifier = "bots.linked.add"
        return action
    }

    func endPicking() {
        picking = false
        refresh(force: true)
    }
}

private struct LinkedBotPicker: View {
    let model: LinkedBots
    let owner: String

    var body: some View {
        List {
            Section {
                Text(model.sources.isEmpty
                     ? "Add another gateway in More → Settings → Gateway to link its Bots here."
                     : "Add Bots to \(model.destinationTitle) on this device. You can chat here while each Bot stays on its original gateway.")
                    .foregroundStyle(Color.hqLabel2)
                    .font(Font.hq(.subheadline))
            }.hqSheetRows()
            ForEach(model.sources) { source in
                section(source)
            }
        }
        .listStyle(.insetGrouped)
        .hqGroupedPage()
        .accessibilityIdentifier("bots.linked.picker")
        .onDisappear { model.endPicking() }
    }

    private func section(_ source: LinkedBots.Source) -> some View {
        let selected = model.selection(source)
        let bots = model.visible(source)
        return Section {
            if source.account.isOpenClaw {
                Toggle("All Bots, including future Bots", isOn: Binding(get: { selected.all }, set: { value in
                    var next = model.selection(source)
                    next.all = value
                    model.update(next, source: source, owner: owner)
                }))
                .accessibilityIdentifier("bots.linked.all.\(RosterDisk.accountKey(source.account))")
            }
            if model.checking.contains(source.id) {
                ProgressView("Checking Bots…")
            } else if source.signedIn {
                Button("Refresh Bots") { model.reload(source, owner: owner) }
                    .accessibilityIdentifier("bots.linked.refresh.\(RosterDisk.accountKey(source.account))")
            }
            if let bots {
                if bots.isEmpty {
                    Text("No visible Bots saved on this device.")
                        .foregroundStyle(Color.hqLabel2)
                }
                ForEach(bots) { bot in
                    Toggle(isOn: Binding(get: { selected.includes(bot.id, openClaw: source.account.isOpenClaw) }, set: { value in
                        var next = model.selection(source)
                        guard !next.all else { return }
                        if value { next.profiles.insert(bot.id) } else { next.profiles.remove(bot.id) }
                        model.update(next, source: source, owner: owner)
                    })) {
                        HStack(spacing: BotRowMetrics.gap) {
                            BotAvatar(bot: bot, size: 36, accountId: source.id).accessibilityHidden(true)
                            VStack(alignment: .leading) {
                                Text(bot.name)
                                if bot.name != bot.id {
                                    Text(bot.id).font(Font.hq(.footnote)).foregroundStyle(Color.hqLabel2)
                                }
                            }
                        }
                    }
                    .disabled(selected.all)
                    .accessibilityIdentifier("bots.linked.toggle.\(RosterDisk.accountKey(source.account)).\(bot.id)")
                }
                let unavailable = selected.profiles.subtracting(bots.map(\.id))
                if !unavailable.isEmpty {
                    Button("Remove unavailable links (\(unavailable.count))") {
                        var next = model.selection(source)
                        next.profiles.subtract(unavailable)
                        model.update(next, source: source, owner: owner)
                    }
                }
            } else {
                ProgressView("Loading Bots…")
            }
        } header: {
            Text(source.title)
        } footer: {
            if !source.signedIn { Text("Sign in to this gateway again to open its Bots.") }
            else if model.failed.contains(source.id) { Text("Couldn’t refresh Bots. Check the gateway connection and try again.") }
        }
        .hqSheetRows()
    }
}
/// A one-shot roster read uses the same decoder and visibility rules as BotStore. It runs no
/// polling, pin reconciliation, read receipts or draft restoration on the source account.
private nonisolated enum LinkedBotRoster {
    @concurrent static func read(_ client: any GatewayClient, directory: URL) async throws -> [Bot] {
        let result = try await client.call("profiles.list", [:], timeout: .seconds(12))
        let snapshot = try RosterSnapshot.decode(result)
        let url = RosterDisk.url(directory, RosterDisk.botStateKind, client.account)
        let meta = RosterDisk.read(BotDeviceState.self, from: url)?.meta ?? [:]
        return RosterBuilder.build(.init(profiles: snapshot.profiles, meta: meta)).layout.flat
    }

    /// Lookup only. Never mint a Bot Chat, open a side session or fall back to another profile.
    static func primaryID(_ bot: Bot, client: any GatewayClient) async throws -> String? {
        if let id = bot.canonicalSessionId, !id.isEmpty {
            return LinkedBotRow.validPrimary(id, for: bot.id, openClaw: client.account.isOpenClaw) ? id : nil
        }
        guard !client.account.isOpenClaw else { return nil }
        let result = try await client.call("session.list", [
            "profile": .string(bot.id), "title": .string(RosterRules.botChatTitle),
            "limit": 200, "include_hidden": true
        ], timeout: .seconds(10))
        let refs = (result["sessions"]?.array ?? []).compactMap { RosterSessionRef(json: $0) }
        return refs.first { $0.isBotChat && !$0.id.isEmpty }?.openId
    }
}

extension LinkedBots {
    /// Only the chosen accounts are contacted. Recheck dynamic OpenClaw selections on return,
    /// including gateways whose regular three-account roster cache has been evicted.
    func listShown(force: Bool = false) {
        guard let owner = destination?.id, !picking else { return }
        for source in sources where source.signedIn {
            let choice = selection(source)
            guard choice != .init() else { continue }
            let incomplete = !choice.profiles.isSubset(of: (visible(source) ?? []).map(\.id))
            guard force || choice.all || incomplete,
                  force || Date().timeIntervalSince(lastCheck[source.id] ?? .distantPast) > 60,
                  !CloudSleepTracker.shared.isSleeping(source.account.baseURL) else { continue }
            reload(source, owner: owner)
        }
    }

    private func allowed(_ source: Source, owner: String) -> Bool {
        guard let app, source.id != owner, app.account?.id == owner, destination?.id == owner,
              app.settingsHub.switchingTo == nil, !app.settingsHub.removing.contains(source.id),
              !app.settingsHub.removing.contains(owner), sources.contains(source),
              app.signIn.savedAccounts.contains(source.account),
              app.settingsHub.switcher.hasUsableSession(source.account),
              !app.gatewayPool.parkedAuthAccounts.contains(source.id) else { return false }
        return true
    }

    fileprivate func accepts(_ source: Source, row: LinkedBotRow) -> Bool {
        row.matches(source.account, active: app?.account?.id, selection: selection(source))
            && allowed(source, owner: row.destination)
    }

    fileprivate func connect(_ source: Source, owner: String) -> (client: any GatewayClient, owned: Bool)? {
        guard allowed(source, owner: owner), let connection = app?.signIn.linkedBotClient(for: source.account) else { return nil }
        let client = connection.client
        guard client.account.id == source.id, client.account.isOpenClaw == source.account.isOpenClaw, !client.isShutDown else {
            if connection.owned { client.shutdown() }
            return nil
        }
        return connection
    }

    fileprivate func remember(_ bots: [Bot], for source: Source) {
        let visible = LinkedBotRow.visible(bots)
        lastCheck[source.id] = Date()
        failed.remove(source.id)
        guard fresh[source.id] != visible else { return }
        fresh[source.id] = visible
        changed()
    }

    func reload(_ source: Source, owner: String) {
        guard !checking.contains(source.id), let (client, owned) = connect(source, owner: owner) else { return }
        checking.insert(source.id)
        failed.remove(source.id)
        lastCheck[source.id] = Date()
        Task { [weak self] in
            defer {
                if owned { client.shutdown() }
                self?.checking.remove(source.id)
            }
            let bots = try? await LinkedBotRoster.read(client, directory: AppModel.listsCacheDirectory)
            guard let self, self.allowed(source, owner: owner) else { return }
            if let bots { self.remember(bots, for: source) }
            else { self.failed.insert(source.id) }
        }
    }

    /// All Gateways Together has its own scoped tiles and rows. Keep their layout and route
    /// only an explicitly linked profile to the in-place conversation.
    func openIfLinked(_ bot: Bot, accountId: String, from host: BotsViewController) -> Bool {
        guard let owner = destination?.id, let source = sources.first(where: { $0.id == accountId }),
              selection(source).includes(bot.id, openClaw: source.account.isOpenClaw) else { return false }
        open(LinkedBotRow(destination: owner, key: .init(accountId: accountId, profile: bot.id),
                          openClaw: source.account.isOpenClaw, bot: bot), from: host)
        return true
    }

    func open(_ row: LinkedBotRow, from host: UIViewController) {
        guard let app, let tabs = MainTabController.current, tabs.services === app,
              host.viewIfLoaded?.window != nil, app.account?.id == row.destination else { return }
        guard let source = sources.first(where: { $0.id == row.key.accountId }), !row.bot.hidden,
              accepts(source, row: row) else {
            FailureAlert.present(title: "Bot unavailable", reason: "Check that the gateway is still signed in and the Bot is linked.", from: host)
            return
        }
        let model = LinkedBotChat(links: self, source: source, row: row, readOnly: app.readOnlyGateway)
        let page = UIHostingController(rootView: HQScaledRoot(LinkedBotConversation(model: model)))
        page.title = row.bot.name
        page.navigationItem.subtitle = source.title
        page.hidesBottomBarWhenPushed = true
        page.navigationItem.largeTitleDisplayMode = .never
        if tabs.split?.isDouble == true {
            page.navigationItem.rightBarButtonItem = .hqClose(action: UIAction { [weak page] _ in page?.hqBackOut() })
        }
        host.openDetail(page)
    }

    fileprivate func observe(_ id: UUID, change: (() -> Void)?) {
        observers[id] = change
    }
}

/// Linked text never enters either ordinary composer. Hash both ends so a
/// sign-out can discard drafts in either direction without any credentials.
@MainActor private final class LinkedBotDrafts {
    static let shared = LinkedBotDrafts()
    private let store: DraftStore
    private var drafts: [String: StoredDraft]

    private init() {
        store = DraftStore(accountId: "linked-bots", base: AppModel.listsCacheDirectory.appendingPathComponent("linked"))
        drafts = store.load { _ in false }
        store.seed(drafts)
    }

    static func forget(_ account: GatewayAccount) {
        let key = RosterDisk.accountKey(account)
        let kept = shared.drafts.filter { entry in
            !entry.key.split(separator: ".").prefix(2).contains(Substring(key))
        }
        guard kept.count != shared.drafts.count else { return }
        shared.drafts = kept
        shared.store.save(kept)
        shared.flush()
    }

    subscript(scope: String) -> String {
        get { drafts[scope]?.text ?? "" }
        set {
            drafts[scope] = newValue.isEmpty ? nil : StoredDraft(text: newValue, attachments: [],
                updatedAt: Date().timeIntervalSince1970 * 1000, profile: "")
            drafts = DraftStore.trimmed(drafts)
            store.save(drafts)
        }
    }

    func flush() { store.flushSoon() }
}

/// Bind only the source transport and its primary chat. AppModel's active-client wiring would
/// attach the destination's approvals, attachments, command handlers and unread bookkeeping.
@MainActor @Observable private final class LinkedBotChat {
    private let links: LinkedBots
    private let source: LinkedBots.Source
    private let row: LinkedBotRow
    private let readOnly: Bool
    private let observer = UUID()
    @ObservationIgnored private var client: (any GatewayClient)?
    @ObservationIgnored private var ownsClient = false
    @ObservationIgnored private var live: LiveChatSession?
    @ObservationIgnored private var drafts: LinkedBotDrafts?
    @ObservationIgnored private var scope = ""
    @ObservationIgnored private var sending: Task<Void, Never>?

    private(set) var messages: [ChatMessage] = []
    private(set) var loading = true
    private(set) var error: String?
    private(set) var notice: String?
    private(set) var hasOlder = false
    private(set) var status: String?
    private(set) var checking = false
    var draft = "" {
        didSet { if draft != oldValue { drafts?[scope] = draft } }
    }

    init(links: LinkedBots, source: LinkedBots.Source, row: LinkedBotRow, readOnly: Bool) {
        self.links = links
        self.source = source
        self.row = row
        self.readOnly = readOnly
    }

    isolated deinit { stop() }

    func start() async {
        guard client == nil else { return }
        error = nil
        loading = true
        guard links.accepts(source, row: row), let (transport, owned) = links.connect(source, owner: row.destination) else {
            fail("Check that the source gateway is signed in and the Bot is still linked.")
            return
        }
        client = transport
        ownsClient = owned
        links.observe(observer) { [weak self] in
            guard let self, !self.links.accepts(self.source, row: self.row) else { return }
            self.fail("This Bot is no longer available here.")
        }
        guard let (bot, id) = await primary(on: transport) else { return }
        let chat = LiveChatSession(client: transport, account: source.account, profile: row.key.profile,
                                   storedSessionId: id, title: bot.name, head: bot.head, cache: .shared,
                                   resolveSessionId: nil, lastActive: bot.lastActive)
        chat.menus.isBotChat = true
        live = chat
        scope = [RosterDisk.accountKey(id: row.destination), RosterDisk.accountKey(source.account),
                 RosterDisk.accountKey(id: chat.layoutScope)].joined(separator: ".")
        let store = LinkedBotDrafts.shared
        draft = store[scope]
        drafts = store
        chat.onChange = { [weak self] _ in self?.sync() }
        chat.onNotice = { [weak self] message in self?.notice = message }
        chat.onDraftReturned = { [weak self] text, reason in
            guard let self else { return }
            self.draft = self.draft.isEmpty ? text : text + "\n" + self.draft
            self.notice = reason
        }
        chat.start()
        sync()
    }

    private func primary(on transport: any GatewayClient) async -> (Bot, String)? {
        do {
            let bots = try await LinkedBotRoster.read(transport, directory: AppModel.listsCacheDirectory)
            guard valid(transport) else { return nil }
            links.remember(bots, for: source)
            guard let bot = bots.first(where: { $0.id == row.key.profile && !$0.hidden }) else {
                fail("This Bot is hidden or no longer available on its gateway.")
                return nil
            }
            let id = try await LinkedBotRoster.primaryID(bot, client: transport)
            guard valid(transport) else { return nil }
            guard let id, !id.isEmpty else {
                fail("This Bot doesn’t have a primary chat available.")
                return nil
            }
            return (bot, id)
        } catch {
            if valid(transport) { fail("Couldn’t check this Bot. Check the gateway connection and try again.") }
            return nil
        }
    }

    private func valid(_ transport: any GatewayClient) -> Bool {
        guard !Task.isCancelled, client === transport else { return false }
        guard !transport.isShutDown, transport.account.id == row.key.accountId,
              transport.account.isOpenClaw == row.openClaw, links.accepts(source, row: row) else {
            fail("This Bot is no longer available here.")
            return false
        }
        return true
    }

    private func sync() {
        guard let live, let client else { return }
        if case .signedOut = live.connection { fail("Sign in to the source gateway again to open this chat."); return }
        if live.chatGone { fail("This chat is no longer on the source gateway."); return }
        if let reason = live.openError { fail(reason); return }
        messages = live.messages.filter { $0.role != .system }
        loading = !live.openSettled
        hasOlder = live.hasOlder && !live.isLoadingOlder
        status = sendStatus(live, client: client)
    }

    private func sendStatus(_ chat: LiveChatSession, client: any GatewayClient) -> String? {
        guard chat.connection == .ready, client.connectionState == .ready else { return "Waiting for the source gateway…" }
        guard chat.openSettled else { return "Opening chat…" }
        guard !readOnly else { return "This chat is read-only." }
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "HQPagesReadOnly") { return "This chat is read-only." }
        #endif
        if row.openClaw {
            guard let info = client.openClawHandshakeInfo, info.isPopulated,
                  info.supportsMethod("chat.send"), info.hasScope("operator.write", method: "chat.send") else {
                return "This gateway hasn’t granted permission to send messages."
            }
        }
        return chat.isRunning ? "Waiting for a reply. Review any requests on the original gateway." : nil
    }

    var canSend: Bool {
        !checking && !loading && error == nil && status == nil && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    func send() {
        guard canSend, let live, let client, valid(client) else { return }
        let text = draft
        checking = true
        notice = nil
        sending = Task { [weak self] in
            guard let self, let (_, id) = await self.primary(on: client), self.live === live else { return }
            self.checking = false
            guard id == (live.resolvedStoredId ?? live.storedSessionId) else {
                self.fail("The primary chat changed. Open the Bot again to continue.")
                return
            }
            self.sync()
            guard self.canSend, self.draft == text, self.live === live, self.valid(client) else { return }
            self.draft = ""
            live.send(text, display: text)
            self.sync()
        }
    }

    func loadOlder() { live?.loadOlder() }

    func sceneChanged(_ phase: ScenePhase) {
        if phase == .background {
            drafts?.flush()
            if ownsClient { client?.appDidEnterBackground() }
        } else if phase == .active && ownsClient {
            client?.appDidBecomeActive()
        }
    }

    private func fail(_ message: String) {
        stop()
        error = message
        loading = false
    }

    func leave() {
        guard let live, live.messages.contains(where: { $0.isPending }) else { stop(); return }
        // Keep the isolated client until the pending send settles. A refusal
        // must return to this draft even if Back was tapped right after Send.
        live.onChange = { [self] _ in
            guard let live = self.live, !live.messages.contains(where: { $0.isPending }) else { return }
            self.stop()
        }
    }

    func stop() {
        links.observe(observer, change: nil)
        sending?.cancel()
        sending = nil
        checking = false
        drafts?.flush()
        drafts = nil
        draft = ""
        live?.onChange = nil
        live?.onDraftReturned = nil
        live?.onNotice = nil
        live?.stopObserving()
        live = nil
        if ownsClient { client?.shutdown() }
        ownsClient = false
        client = nil
        messages = []
        notice = nil
        status = nil
        hasOlder = false
    }
}

private struct LinkedBotConversation: View {
    @Bindable var model: LinkedBotChat
    @Environment(\.scenePhase) private var scenePhase
    @State private var attempt = 0

    var body: some View {
        ZStack {
            if let error = model.error {
                ContentUnavailableView {
                    Label("Chat unavailable", systemImage: "link")
                } description: {
                    Text(error)
                } actions: {
                    Button("Try Again") { attempt += 1 }
                }
            } else if model.loading && model.messages.isEmpty {
                ProgressView("Opening chat…")
            } else {
                transcript.safeAreaInset(edge: .bottom) { composer }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.hqPage)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bots.linked.chat")
        .task(id: attempt) { await model.start() }
        .onDisappear { model.leave() }
        .onChange(of: scenePhase) { _, phase in model.sceneChanged(phase) }
    }

    private var transcript: some View {
        ScrollView {
            LazyVStack(spacing: 10) {
                if model.hasOlder {
                    Button("Load earlier messages") { model.loadOlder() }
                }
                if model.messages.isEmpty {
                    Text("No messages yet").foregroundStyle(Color.hqLabel2)
                }
                ForEach(model.messages) { message in
                    let outgoing = message.role == .user
                    let text = message.plainText
                    if !text.isEmpty || message.error != nil {
                        VStack(alignment: .leading, spacing: 4) {
                            if !text.isEmpty { Text(verbatim: text).textSelection(.enabled) }
                            if let error = message.error { Text(verbatim: error).font(Font.hq(.footnote)) }
                        }
                        .font(Font.hq(.body))
                        .foregroundStyle(outgoing ? Color.hqMeText : Color.hqLabel)
                        .padding(.horizontal, 14).padding(.vertical, 10)
                        .background(outgoing ? Color.hqMeBubble : Color.hqBotBubble, in: RoundedRectangle(cornerRadius: 18))
                        .padding(outgoing ? .leading : .trailing, 36)
                        .frame(maxWidth: .infinity, alignment: outgoing ? .trailing : .leading)
                    }
                }
            }
            .padding()
        }
        .defaultScrollAnchor(.bottom)
        .scrollDismissesKeyboard(.interactively)
    }

    private var composer: some View {
        VStack(spacing: 6) {
            if let note = model.notice ?? model.status {
                Text(note).font(Font.hq(.footnote)).foregroundStyle(Color.hqLabel2)
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Message", text: $model.draft, axis: .vertical)
                    .font(Font.hq(.body))
                    .lineLimit(1...6)
                    .textFieldStyle(.roundedBorder)
                    .disabled(model.checking)
                    .accessibilityIdentifier("bots.linked.message")
                Button(action: model.send) {
                    if model.checking { ProgressView() }
                    else { Image(systemName: "arrow.up.circle.fill").font(.title) }
                }
                .frame(minWidth: 44, minHeight: 44)
                .accessibilityLabel("Send")
                .accessibilityIdentifier("bots.linked.send")
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(!model.canSend)
            }
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(.bar)
    }
}
