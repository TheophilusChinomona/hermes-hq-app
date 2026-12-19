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

    fileprivate let validation = LinkedBotValidation()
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
            validation.invalidate()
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
        validation.invalidate()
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

/// Share a read only while it is running on this exact transport. Never reuse
/// a completed primary lookup for another send, even on the same account.
@MainActor final class LinkedBotValidation {
    struct Key: Hashable {
        let destination: String
        let source: ScopedBotKey
        let transport: ObjectIdentifier
    }

    typealias Answer = (bots: [Bot], primary: String?)

    private final class Flight {
        var readers: [CheckedContinuation<Answer, any Error>] = []
        var read: Task<Void, Never>?
        var deadline: Task<Void, Never>?
    }

    private var flights: [Key: Flight] = [:]

    func check(_ key: Key, timeout: Duration = .seconds(24),
               load: @escaping @MainActor () async throws -> Answer) async throws -> Answer {
        try Task.checkCancellation()
        return try await withCheckedThrowingContinuation { reader in
            if let flight = flights[key] {
                flight.readers.append(reader)
                return
            }
            let flight = Flight()
            flights[key] = flight
            flight.readers.append(reader)
            flight.read = Task { [weak self, weak flight] in
                do {
                    try Task.checkCancellation()
                    let answer = try await load()
                    self?.finish(key, flight, .success(answer))
                } catch {
                    self?.finish(key, flight, .failure(error))
                }
            }
            // A transport that ignores cancellation must not keep the composer pending.
            flight.deadline = Task { [self, weak flight] in
                do { try await Task.sleep(for: timeout) } catch { return }
                finish(key, flight, .failure(CancellationError()))
            }
        }
    }

    func invalidate() {
        for (key, flight) in flights { finish(key, flight, .failure(CancellationError())) }
    }

    private func finish(_ key: Key, _ flight: Flight?, _ result: Result<Answer, any Error>) {
        guard let flight, flights[key] === flight else { return }
        flights[key] = nil
        flight.deadline?.cancel()
        flight.read?.cancel()
        for reader in flight.readers { reader.resume(with: result) }
    }
}

/// All views of one linked primary chat edit the same revision, including
/// a replacement pushed while the previous transport awaits a receipt.
@MainActor @Observable final class LinkedBotDraft {
    private(set) var text: String
    private(set) var hasWords: Bool
    // Scan only on edits. A streaming frame or a button redraw never trims a paste.
    private static let content = CharacterSet.whitespacesAndNewlines.inverted
    private(set) var revision = 0
    private(set) var pending: Int?
    private var inFlight: String?
    private(set) var validating = false
    static let unsent = "Message not sent. Review the draft and try again."
    static let unconfirmed = "Delivery unconfirmed. Check the chat before sending again."
    private(set) var notice: String?
    @ObservationIgnored private var save: ((String, String?) -> Void)?

    init(_ text: String, notice: String?, save: @escaping (String, String?) -> Void) {
        hasWords = text.rangeOfCharacter(from: Self.content) != nil
        self.text = text
        self.notice = notice
        self.save = save
    }

    func edit(_ value: String) {
        guard save != nil, text != value else { return }
        revision += 1
        hasWords = value.rangeOfCharacter(from: Self.content) != nil
        text = value
        if text.isEmpty { notice = nil }
        persist()
    }

    // A cold launch can no longer observe this receipt. Save both drafts
    // in the same atomic record and recover them for review, never replay.
    private func persist() {
        if let inFlight {
            // Disk writes are asynchronous. A crash can interrupt the transition
            // from validation to dispatch, so recover conservatively in either phase.
            save?(text.isEmpty ? inFlight : inFlight + "\n" + text, Self.unconfirmed)
        } else {
            save?(text, notice)
        }
    }

    func begin(at expected: Int) -> Int? {
        guard save != nil, revision == expected, pending == nil, hasWords else { return nil }
        inFlight = text
        validating = true
        edit("")
        pending = revision
        return revision
    }

    func cancelValidation(_ token: Int, reason: String) {
        guard pending == token, validating, let inFlight else { return }
        settle(token, returning: inFlight, reason: reason)
    }

    func validated(_ token: Int, primary: String, expected: String?, current: String?) -> String? {
        guard pending == token, validating, !primary.isEmpty, primary == expected, primary == current else { return nil }
        validating = false
        return inFlight
    }

    func settle(_ token: Int, returning words: String? = nil, reason: String? = nil) {
        guard pending == token else { return }
        pending = nil
        inFlight = nil
        validating = false
        guard let words else { persist(); return }
        notice = reason
        edit(text.isEmpty ? words : words + "\n" + text)
    }

    func forget() {
        save = nil
        inFlight = nil
        validating = false
        pending = nil
        hasWords = false
        text = ""
        notice = nil
    }
}

/// Linked text never enters either ordinary composer. Hash both ends so a
/// sign-out can discard drafts in either direction without any credentials.
@MainActor private final class LinkedBotDrafts {
    static let shared = LinkedBotDrafts()
    private let store: DraftStore
    private var drafts: [String: StoredDraft]
    private let active = NSMapTable<NSString, LinkedBotDraft>.strongToWeakObjects()
    private var notices: [String: String] = [:]

    private init() {
        store = DraftStore(accountId: "linked-bots", base: AppModel.listsCacheDirectory.appendingPathComponent("linked"))
        drafts = store.load { _ in false }
        store.seed(drafts)
    }

    static func forget(_ account: GatewayAccount) {
        let key = RosterDisk.accountKey(account)
        func matches(_ scope: String) -> Bool {
            scope.split(separator: ".").prefix(2).contains(Substring(key))
        }
        // A submitted draft may have no text on disk. Invalidate its writer too.
        for case let scope as NSString in shared.active.keyEnumerator().allObjects where matches(scope as String) {
            shared.active.object(forKey: scope)?.forget()
            shared.active.removeObject(forKey: scope)
        }
        shared.notices = shared.notices.filter { !matches($0.key) }
        let kept = shared.drafts.filter { !matches($0.key) }
        guard kept.count != shared.drafts.count else { shared.flush(); return }
        shared.drafts = kept
        shared.store.save(kept)
        shared.flush()
    }

    func open(_ scope: String) -> LinkedBotDraft {
        if let draft = active.object(forKey: scope as NSString) { return draft }
        // This private store has no ordinary profile. Keep a recovery flag
        // in its otherwise unused profile field, without persisting errors.
        let restored = drafts[scope]?.profile == "unconfirmed" ? LinkedBotDraft.unconfirmed : nil
        let draft = LinkedBotDraft(drafts[scope]?.text ?? "", notice: notices[scope] ?? restored) { [self] text, notice in
            drafts[scope] = text.isEmpty ? nil : StoredDraft(text: text, attachments: [],
                updatedAt: Date().timeIntervalSince1970 * 1000, profile: notice == nil ? "" : "unconfirmed")
            drafts = DraftStore.trimmed(drafts)
            notices[scope] = notice
            if drafts.count == DraftStore.maxChats { notices = notices.filter { drafts[$0.key] != nil } }
            store.save(drafts)
        }
        active.setObject(draft, forKey: scope as NSString)
        return draft
    }

    func flush() { store.flushSoon() }
}

/// Keep one observable object per visible message. Token and tool updates
/// change an individual bubble without copying the list held by ForEach.
@MainActor @Observable final class LinkedBotTranscript {
    @MainActor @Observable final class Bubble: Identifiable {
        let id: String
        // Keep text extraction lazy for off-screen pages.
        var message: ChatMessage
        var outgoing: Bool { message.role == .user }
        var text: String { message.plainText }
        var error: String? { message.error }

        init(_ message: ChatMessage) {
            id = message.id
            self.message = message
        }
    }

    private(set) var rows: [Bubble] = []
    @ObservationIgnored private var byID: [String: Bubble] = [:]
    @ObservationIgnored private var count = 0

    func apply(_ change: ChatChange, messages: [ChatMessage], index: [String: Int]) {
        switch change {
        case .state: return
        case .reset: break
        case .updated(let ids) where count == messages.count:
            for id in ids {
                guard let position = index[id], messages.indices.contains(position),
                      messages[position].id == id else { return reset(messages) }
                let message = messages[position]
                guard (message.role != .system) == (byID[id] != nil) else { return reset(messages) }
                byID[id]?.message = message
            }
            return
        case .appended(let ids) where count + ids.count == messages.count:
            let tail = messages.suffix(ids.count)
            guard tail.lazy.map(\.id).elementsEqual(ids) else { return reset(messages) }
            let added = bubbles(tail)
            if !added.isEmpty { rows.append(contentsOf: added) }
            count = messages.count
            return
        case .prependedOlder(let added) where count + added == messages.count:
            let older = bubbles(messages.prefix(added))
            if !older.isEmpty { rows.insert(contentsOf: older, at: 0) }
            count = messages.count
            return
        case .removed(let ids) where count == messages.count + ids.count:
            let removed = Set(ids)
            for id in removed { byID[id] = nil }
            rows.removeAll { removed.contains($0.id) }
            count = messages.count
            return
        default: break  // A refresh, or the first frame after a snapshot.
        }
        reset(messages)
    }

    private func bubbles(_ messages: ArraySlice<ChatMessage>) -> [Bubble] {
        messages.compactMap { message in
            guard message.role != .system else { return nil }
            let row = Bubble(message)
            byID[row.id] = row
            return row
        }
    }

    func reset(_ messages: [ChatMessage]) {
        count = messages.count
        byID.removeAll(keepingCapacity: !messages.isEmpty)
        rows = bubbles(messages[...])
    }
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
    private var composer: LinkedBotDraft?
    private var visible = false
    @ObservationIgnored private var receipt: (token: Int, text: String, row: String?)?
    @ObservationIgnored private var deadline: Task<Void, Never>?
    @ObservationIgnored private var sending: Task<Void, Never>?

    let transcript = LinkedBotTranscript()
    private(set) var loading = true
    private(set) var error: String?
    private var transportNotice: String?
    var notice: String? {
        if primaryChanged { return "The primary chat changed. Copy your draft before reopening the Bot." }
        if let notice = composer?.notice { return notice }
        if composer?.validating == true { return "Checking the primary chat…" }
        if composer?.pending != nil { return "Waiting for the source gateway to confirm delivery…" }
        return transportNotice
    }
    private(set) var hasOlder = false
    private(set) var status: String?
    private var validationToken: Int?
    private var primaryChanged = false
    var checking: Bool { validationToken != nil }
    var draft: String {
        get { composer?.text ?? "" }
        set { if visible { composer?.edit(newValue) } }
    }

    init(links: LinkedBots, source: LinkedBots.Source, row: LinkedBotRow, readOnly: Bool) {
        self.links = links
        self.source = source
        self.row = row
        self.readOnly = readOnly
    }

    isolated deinit { stop() }

    func start() async {
        guard !Task.isCancelled else { return }
        visible = true
        if let client {
            if valid(client) { sync(.reset) }
            return
        }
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
        // A linked chat has no ordinary session outbox or retry card.
        chat.usesLinkedDraft = true
        chat.submitTimeout = .seconds(60)
        chat.ownerWaitWindow = chat.ownerWaitShortWindow
        live = chat
        let scope = [RosterDisk.accountKey(id: row.destination), RosterDisk.accountKey(source.account),
                     RosterDisk.accountKey(id: chat.layoutScope)].joined(separator: ".")
        composer = LinkedBotDrafts.shared.open(scope)
        chat.onChange = { [weak self, weak chat] change in
            guard let self, self.live === chat else { return }
            self.sync(change)
        }
        chat.onNotice = { [weak self] message in self?.transportNotice = message }
        chat.start()
        sync(.reset)
    }

    private func primary(on transport: any GatewayClient) async -> (Bot, String)? {
        do {
            let key = LinkedBotValidation.Key(destination: row.destination, source: row.key,
                                              transport: ObjectIdentifier(transport))
            let (bots, id) = try await links.validation.check(key) { [weak links, row, source] in
                let bots = try await LinkedBotRoster.read(transport, directory: AppModel.listsCacheDirectory)
                try Task.checkCancellation()
                guard !transport.isShutDown, links?.accepts(source, row: row) == true else { throw CancellationError() }
                guard let bot = bots.first(where: { $0.id == row.key.profile && !$0.hidden }) else { return (bots, nil) }
                return (bots, try await LinkedBotRoster.primaryID(bot, client: transport))
            }
            guard valid(transport) else { return nil }
            links.remember(bots, for: source)
            guard let bot = bots.first(where: { $0.id == row.key.profile && !$0.hidden }) else {
                fail("This Bot is hidden or no longer available on its gateway.")
                return nil
            }
            guard valid(transport) else { return nil }
            guard let id, !id.isEmpty else {
                fail("This Bot doesn’t have a primary chat available.")
                return nil
            }
            return (bot, id)
        } catch {
            if valid(transport) {
                let reason = "Couldn’t check this Bot. Check the gateway connection and try again."
                if checking { cancelValidation(reason) }
                else { fail(reason) }
            }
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

    private func sync(_ change: ChatChange = .state) {
        guard let live, let client else { return }
        checkReceipt(live)
        if case .signedOut = live.connection { fail("Sign in to the source gateway again to open this chat."); return }
        if live.chatGone { fail("This chat is no longer on the source gateway."); return }
        if let reason = live.openError { fail(reason); return }
        if !visible {
            if receipt == nil { stop() }
            return
        }
        transcript.apply(change, messages: live.messages, index: live.indexById)
        loading = !live.openSettled
        hasOlder = live.hasOlder && !live.isLoadingOlder
        status = sendStatus(live, client: client)
    }

    private func sendStatus(_ chat: LiveChatSession, client: any GatewayClient, submitting: Bool = false) -> String? {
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
        return !submitting && chat.isRunning ? "Waiting for a reply. Review any requests on the original gateway." : nil
    }

    var canSend: Bool {
        visible && !checking && !primaryChanged && !loading && error == nil && status == nil && composer?.pending == nil
            && composer?.hasWords == true
    }

    private func cancelValidation(_ reason: String) {
        guard let token = validationToken else { return }
        validationToken = nil
        composer?.cancelValidation(token, reason: reason)
        LinkedBotDrafts.shared.flush()
    }

    func send() {
        guard canSend, let composer, let live, let client, valid(client),
              let token = composer.begin(at: composer.revision) else { return }
        let expected = live.resolvedStoredId ?? live.storedSessionId
        validationToken = token
        transportNotice = nil
        LinkedBotDrafts.shared.flush()
        sending = Task { [weak self, live] in
            guard let self, let (_, id) = await self.primary(on: client), self.live === live,
                  self.validationToken == token, self.valid(client) else { return }
            self.sync()
            guard self.visible, self.live === live, self.composer === composer,
                  composer.pending == token, self.status == nil, !self.loading else {
                self.cancelValidation(LinkedBotDraft.unsent)
                return
            }
            guard let text = composer.validated(token, primary: id, expected: expected,
                                                current: live.resolvedStoredId ?? live.storedSessionId) else {
                self.primaryChanged = true
                self.cancelValidation(LinkedBotDraft.unsent)
                return
            }
            self.validationToken = nil
            LinkedBotDrafts.shared.flush()
            self.receipt = (token, text, nil)
            // A resume or a busy retry can suspend before the actual RPC.
            live.linkedCanSubmit = { [weak self, weak live] in
                guard let self, let live, self.live === live, self.receipt?.token == token,
                      composer.pending == token, self.client === client, !client.isShutDown,
                      client.account.id == self.row.key.accountId, client.account.isOpenClaw == self.row.openClaw,
                      self.links.accepts(self.source, row: self.row), !live.chatGone,
                      (live.resolvedStoredId ?? live.storedSessionId) == id else { return false }
                return self.sendStatus(live, client: client, submitting: true) == nil
            }
            live.onDraftReturned = { [weak self, weak live] _, reason in
                guard let self, self.live === live, self.receipt?.token == token else { return }
                self.finishReceipt(reason: reason)
                self.sync()
            }
            // Keep the isolated session alive across Back, even without a screen.
            // Bound that hold independently of frame delivery and transport timeouts.
            self.deadline = Task { [self] in
                do { try await Task.sleep(for: .seconds(90)) } catch { return }
                guard self.live === live, self.receipt?.token == token else { return }
                self.checkReceipt(live)
                if self.receipt != nil {
                    self.finishReceipt(reason: Self.unconfirmed)
                    self.fail(Self.unconfirmed)
                } else { self.sync() }
            }
            live.send(text, display: text)
            self.receipt?.row = live.linkedSubmission
            self.sync()
        }
    }

    private static let unconfirmed = LinkedBotDraft.unconfirmed

    private func checkReceipt(_ chat: LiveChatSession) {
        guard let receipt else { return }
        // A previous turn can be confirmed by an event before its RPC returns.
        // Its late RPC must not settle a newer bubble that is still pending.
        if let id = receipt.row, let i = chat.indexById[id] {
            guard !chat.messages[i].isPending else { return }
            finishReceipt(reason: chat.messages[i].error == nil ? nil : Self.unconfirmed)
        } else if let id = receipt.row, chat.linkedAccepted == id {
            // History may already have replaced the local row.
            finishReceipt()
        }
    }

    private func finishReceipt(reason: String? = nil) {
        guard let receipt else { return }
        self.receipt = nil
        deadline?.cancel()
        deadline = nil
        live?.onDraftReturned = nil
        live?.linkedCanSubmit = nil
        composer?.settle(receipt.token, returning: reason == nil ? nil : receipt.text, reason: reason)
        LinkedBotDrafts.shared.flush()
    }

    func loadOlder() {
        guard let live else { return }
        if live.olderFailed { live.retryOlder() } else { live.loadOlder() }
    }

    func sceneChanged(_ phase: ScenePhase) {
        if phase == .background {
            if composer != nil { LinkedBotDrafts.shared.flush() }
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
        visible = false
        if composer != nil { LinkedBotDrafts.shared.flush() }
        if let live { checkReceipt(live) }
        if receipt == nil { stop() }
    }

    func stop() {
        links.observe(observer, change: nil)
        sending?.cancel()
        sending = nil
        cancelValidation(LinkedBotDraft.unsent)
        if let live { checkReceipt(live) }
        finishReceipt(reason: Self.unconfirmed)
        composer = nil
        live?.linkedDeliveryClosed = true
        live?.onChange = nil
        live?.onDraftReturned = nil
        live?.onNotice = nil
        live?.stopObserving()
        live = nil
        if ownsClient { client?.shutdown() }
        ownsClient = false
        client = nil
        transcript.reset([])
        primaryChanged = false
        transportNotice = nil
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
            } else if model.loading && model.transcript.rows.isEmpty {
                ProgressView("Opening chat…")
            } else {
                transcript.safeAreaInset(edge: .bottom) { LinkedBotComposer(model: model) }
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
                if model.transcript.rows.isEmpty {
                    Text("No messages yet").foregroundStyle(Color.hqLabel2)
                }
                ForEach(model.transcript.rows) { row in
                    LinkedBotBubble(row: row)
                }
            }
            .padding()
        }
        .defaultScrollAnchor(.bottom)
        .scrollDismissesKeyboard(.interactively)
    }
}

private struct LinkedBotBubble: View {
    let row: LinkedBotTranscript.Bubble

    var body: some View {
        let outgoing = row.outgoing
        let text = row.text
        if !text.isEmpty || row.error != nil {
            VStack(alignment: .leading, spacing: 4) {
                if !text.isEmpty { Text(verbatim: text).textSelection(.enabled) }
                if let error = row.error { Text(verbatim: error).font(Font.hq(.footnote)) }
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

private struct LinkedBotComposer: View {
    @Bindable var model: LinkedBotChat

    var body: some View {
        VStack(spacing: 6) {
            if let note = model.notice ?? model.status {
                Text(note).font(Font.hq(.footnote)).foregroundStyle(Color.hqLabel2)
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Message", text: $model.draft, axis: .vertical)
                    .font(Font.hq(.body))
                    .lineLimit(1...6)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel("Message")
                    .accessibilityIdentifier("bots.linked.message")
                Button(action: model.send) {
                    if model.checking { ProgressView() }
                    else { Image(systemName: "arrow.up.circle.fill").font(.hq(.title)) }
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
