import SwiftUI
import UIKit

extension UIViewController {
    // PagesTabs owns one reader per gateway, even when both lists show the rings.
    var providerUsageToolbar: UsageToolbar? {
        (tabBarController as? MainTabController)?.pages?.usageToolbar
    }
}

// One timer covers both the toolbar and its open panel, including credits
// which may be reported as text without a gauge.
nonisolated enum UsageTiming {
    static func next(_ blocks: [UsageBlock], extra: [Date?] = [], now: Date) -> Date? {
        let dates = blocks.flatMap(\.gauges).flatMap { [$0.resetsAt, $0.expiresAt] } + extra
        return dates.compactMap { $0 }.filter { $0 > now }.min()
    }

    static func current(_ blocks: [UsageBlock], now: Date, allowNotes: Bool = true) -> [UsageBlock] {
        blocks.compactMap { block in
            var copy = block
            copy.gauges = block.gauges.filter {
                ($0.resetsAt ?? .distantFuture) > now && ($0.expiresAt ?? .distantFuture) > now
            }
            guard !copy.gauges.isEmpty || (allowNotes && block.gauges.isEmpty &&
                block.notes.contains(where: { !SidebarUsage.quietNotes.contains($0) })) else { return nil }
            return copy
        }
    }
}

// The catalog carries percentage caps. Prepaid keys can have only a
// balance, supplied separately in the session's /usage account lines.
nonisolated enum OpenRouterUsage {
    static func provider(in options: ModelOptions, current: String) -> ModelProviderRow? {
        let rows = options.providers.filter { $0.slug == "openrouter" }
        let route = current.isEmpty ? options.provider : current
        guard rows.count == 1, let row = rows.first, row.matches(route.lowercased()),
              !row.isUserDefined, row.authenticated != false, row.usage?.accounts?.isEmpty != false else { return nil }
        return row
    }

    static func notes(_ report: JSONValue) -> [String] {
        guard report["nous_route"]?.bool == false, let input = report["lines"]?.array else { return [] }
        let lines = input.compactMap(\.string).filter { $0.utf8.count <= 256 }
        let providers = lines.filter { $0.lowercased().hasPrefix("provider:") }
        guard providers.count == 1, providers.first?.lowercased() == "provider: openrouter" else { return [] }
        var notes: [String] = []
        if let line = lines.first(where: { $0.wholeMatch(of: /Credits balance: \$[0-9]{1,15}\.[0-9]{2}/) != nil }) {
            notes.append(String(line.dropFirst("Credits balance: ".count)) + " credits left")
        }
        if let spend = lines.first(where: {
            $0.wholeMatch(of: /API key usage: \$[0-9]{1,15}\.[0-9]{2} total(?: • \$[0-9]{1,15}\.[0-9]{2} (?:today|this week|this month)){0,3}/) != nil
        }) {
            notes.append(String(spend.dropFirst("API key usage: ".count))
                .replacingOccurrences(of: " total", with: " spent on this key"))
        }
        return notes
    }

    static func merge(_ notes: [String], into blocks: inout [UsageBlock]) {
        guard !notes.isEmpty else { return }
        if let index = blocks.firstIndex(where: { $0.provider == "openrouter" }) {
            blocks[index].notes += notes
        } else {
            blocks.insert(UsageBlock(id: "openrouter", provider: "openrouter", title: "OpenRouter",
                                     account: nil, current: true, gauges: [], notes: notes), at: 0)
        }
    }
}

// One generation covers the initial catalog and its cold readbacks. A
// changed provider within those readbacks supersedes only its supplement.
@MainActor
final class UsageSupplements {
    private var demandTask: Task<Void, Never>?
    private var providers: [ModelProviderRow.UsageIdentity] = []
    private var demandRead: Int?
    private(set) var demand: ModelOptions?
    private(set) var demandExpiry: Date?
    private var demandReset: Date?
    private var barsTask: Task<Void, Never>?
    private var nous: ModelProviderRow.UsageIdentity?
    private var barsRead: Int?
    private(set) var bars: UsageBlock?
    private(set) var barsExpiry: Date?
    private var routerTask: Task<Void, Never>?
    private var routerProvider: ModelProviderRow.UsageIdentity?
    private var routerRead: Int?
    private(set) var routerNotes: [String] = []
    private(set) var routerExpiry: Date?
    private var current = false
    var refreshing: Bool { demandTask != nil || barsTask != nil || routerTask != nil }
    var now: () -> Date = { Date() }

    isolated deinit {
        demandTask?.cancel()
        barsTask?.cancel()
        routerTask?.cancel()
    }

    func cancel(except generation: Int? = nil) {
        if routerRead != generation {
            routerTask?.cancel()
            routerTask = nil
        }
        if demandRead != generation {
            demandTask?.cancel()
            demandTask = nil
        }
        if barsRead != generation {
            barsTask?.cancel()
            barsTask = nil
        }
    }

    func forget() {
        cancel()
        routerProvider = nil
        routerRead = nil
        routerNotes = []
        routerExpiry = nil
        providers = []
        demandRead = nil
        demand = nil
        demandExpiry = nil
        demandReset = nil
        nous = nil
        barsRead = nil
        bars = nil
        barsExpiry = nil
    }

    func expire(at date: Date) {
        if let routerExpiry, routerExpiry <= date {
            routerNotes = []
            self.routerExpiry = nil
        }
        if let demandExpiry, demandExpiry <= date {
            demand = nil
            self.demandExpiry = nil
            demandReset = nil
        }
        if let barsExpiry, barsExpiry <= date {
            bars = nil
            self.barsExpiry = nil
        }
    }

    func loadOpenRouter(_ row: ModelProviderRow?, generation: Int,
                        request: @escaping @MainActor () async throws -> JSONValue,
                        valid: @escaping @MainActor () -> Bool,
                        changed: @escaping @MainActor () -> Void) {
        if routerProvider != row?.usageIdentity {
            routerTask?.cancel()
            routerTask = nil
            routerRead = nil
            routerProvider = row?.usageIdentity
            routerNotes = []
            routerExpiry = nil
        }
        guard row != nil, routerRead != generation else { return }
        routerTask?.cancel()
        routerRead = generation
        routerTask = Task { [weak self] in
            guard !Task.isCancelled else { return }
            guard valid() else { self?.routerTask = nil; return }
            let report = try? await request()
            guard !Task.isCancelled, let self, self.routerRead == generation else { return }
            self.routerTask = nil
            guard valid() else { return }
            self.routerNotes = report.map(OpenRouterUsage.notes) ?? []
            self.routerExpiry = self.routerNotes.isEmpty ? nil : self.now().addingTimeInterval(15 * 60)
            changed()
        }
    }

    func load(_ options: ModelOptions, generation: Int, manual: Bool,
              picker: @escaping @MainActor () async throws -> ModelOptions,
              credits: @escaping @MainActor () async throws -> JSONValue,
              valid: @escaping @MainActor () -> Bool,
              changed: @escaping @MainActor () -> Void) {
        let identities = options.demandProviders
        if providers != identities {
            demandTask?.cancel()
            demandTask = nil
            demandRead = nil
            providers = identities
            demand = nil
            demandExpiry = nil
            demandReset = nil
        }
        let date = now()
        expire(at: date)
        // A single reset requests a fresh picker without dropping other
        // unexpired windows from that response while it is on the wire.
        let due = demandExpiry == nil || (demandReset.map { $0 <= date } ?? false)
        if !providers.isEmpty, demandRead != generation, manual || due {
            demandTask?.cancel()
            demandRead = generation
            demandTask = Task { [weak self] in
                guard !Task.isCancelled else { return }
                guard valid() else { self?.demandTask = nil; return }
                let result = try? await picker()
                guard !Task.isCancelled, let self, self.demandRead == generation, self.providers == identities else { return }
                self.demandTask = nil
                guard valid() else { return }
                // The picker can return the full model catalog. Retain only
                // requested usage rows, never an unrelated account's data.
                let slugs = Set(identities.map(\.slug))
                let rows = (result?.providers ?? []).filter { slugs.contains($0.slug) }.map { row in
                    var copy = ModelProviderRow(slug: row.slug, name: row.name, models: [], aliases: [], capabilities: [:])
                    copy.authenticated = row.authenticated
                    copy.isUserDefined = row.isUserDefined
                    copy.usageRoute = row.usageRoute
                    copy.usageLogin = row.usageLogin
                    copy.usage = row.usage
                    return copy
                }
                let demand = ModelOptions(providers: rows)
                self.demand = demand
                let now = self.now()
                let windows = UsageLimitsModel.blocks(demand, currentProvider: "", now: now)
                self.demandReset = UsageTiming.next(windows, now: now)
                self.demandExpiry = result == nil ? nil : now.addingTimeInterval(15 * 60)
                changed()
            }
        }

        let identity = options.providers.first(where: { $0.slug == "nous" })?.usageIdentity
        if !options.needsNousBars || identity != nous {
            barsTask?.cancel()
            barsTask = nil
            barsRead = nil
            bars = nil
            barsExpiry = nil
            nous = identity
        }
        current = options.provider == "nous"
        bars?.current = current
        guard options.needsNousBars, barsRead != generation else { return }
        barsTask?.cancel()
        barsRead = generation
        barsTask = Task { [weak self] in
            guard !Task.isCancelled else { return }
            guard valid() else { self?.barsTask = nil; return }
            let result = try? await credits()
            guard !Task.isCancelled, let self, self.barsRead == generation, self.nous == identity else { return }
            self.barsTask = nil
            guard valid() else { return }
            let now = self.now()
            self.bars = result.flatMap { UsageLimitsModel.nousBarsBlock(json: $0, current: self.current, now: now) }
            let reset = UsageDates.parse(result?["renews_at"]?.string)
            self.barsExpiry = self.bars == nil ? nil :
                UsageTiming.next([], extra: [reset, now.addingTimeInterval(15 * 60)], now: now)
            changed()
        }
    }
}

@MainActor
enum OpenClawUsageRefresh {
    static func run(valid: () -> Bool, request: () async throws -> JSONValue,
                    receive: (OpenClawUsageStatusSnapshot, Bool) -> Void,
                    sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) }) async {
        let delays: [Duration] = [.seconds(1), .seconds(2), .seconds(4), .seconds(6)]
        for attempt in 0...delays.count {
            guard !Task.isCancelled, valid() else { return }
            do {
                let result = try await request()
                guard !Task.isCancelled, valid() else { return }
                let snapshot = OpenClawUsageStatusSnapshot.parse(result)
                receive(snapshot, attempt == delays.count)
                guard snapshot.refreshing, attempt < delays.count, valid() else { return }
                try await sleep(delays[attempt])
            } catch { return }
        }
    }
}

@MainActor
final class UsageToolbar {
    static let listsKey = "hq.usageOnBotsAndSessions"
    static let placementChanged = Notification.Name(listsKey + ".didChange")

    private let engine = SidebarUsageEngine()
    private weak var host: UIViewController?
    private weak var scene: UIWindowScene?
    private var sceneActive = false
    private var enabled = false
    private var item: UIBarButtonItem?
    private var slots: Int?
    private let accounts = UsageAccounts()
    private let popoverPolicy = UsagePopoverPolicy()
    private weak var usageSheet: UIViewController?
    private weak var popover: UIViewController?
    private var observers: [NSObjectProtocol] = []
    private var sceneObservers: [NSObjectProtocol] = []
    private var usageAccount: String?
    private var usageSession: String?
    private var usageProvider = ""
    private let extras = UsageSupplements()
    private var manualDemandRefresh = false
    private var bypassCache = false
    private var openClawTask: Task<Void, Never>?
    private var openClawAccount: String?
    private var openClawProvider = ""
    private var openClawUpdatedAt: Date?
    private var deadlineTask: Task<Void, Never>?
    private var deadline: Date?

    private var context: MorePages.Context? {
        guard let pages = (host?.tabBarController as? MainTabController)?.pages, pages.usageToolbar === self else { return nil }
        return pages.usageContext
    }

    private var active: Bool {
        enabled && sceneActive && scene?.activationState == .foregroundActive && host?.viewIfLoaded?.window?.windowScene === scene
    }

    isolated deinit {
        (observers + sceneObservers).forEach(NotificationCenter.default.removeObserver)
        openClawTask?.cancel()
        deadlineTask?.cancel()
        extras.cancel()
        engine.forget()
        accounts.blocks = []
        accounts.refreshing = false
        accounts.updatedAt = nil
    }

    init() {
        engine.setVisible(false)
        engine.schedulesResets = false
        engine.isShown = { [weak self] in self?.active == true }
        engine.isAppActive = { [weak self] in self?.active == true }
        engine.currentAccount = { [weak self] in self?.context?.account.id }
        engine.onChange = { [weak self] in self?.update() }
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UsageBarDirection.didChange, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.usageSheet?.title = UsageBarDirection.chosen.panelTitle
                self.slots = nil
                self.layout()
            }
        })
        observers.append(center.addObserver(forName: Self.placementChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.applyPlacement() }
        })
        observers.append(center.addObserver(forName: ModelCatalogCache.usageInvalidated, object: nil, queue: .main) { [weak self] note in
            let account = note.object as? String
            let forget = note.userInfo?["forget"] as? Bool == true
            MainActor.assumeIsolated {
                guard let self, let account, account == self.usageAccount || account == self.openClawAccount else { return }
                self.accountsChanged(refresh: !forget)
            }
        })
        observers.append(center.addObserver(forName: UIApplication.significantTimeChangeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.deadlineTask?.cancel()
                self?.deadlineTask = nil
                self?.reconcile()
            }
        })
        observers.append(center.addObserver(forName: LiveChatSession.turnCompleted, object: nil, queue: .main) { [weak self] note in
            let account = note.userInfo?["account"] as? String
            let profile = note.userInfo?["profile"] as? String
            MainActor.assumeIsolated {
                guard let self, self.active, let context = self.context, account == nil || account == context.account.id else { return }
                if context.account.isOpenClaw {
                    self.refreshOpenClaw(force: false)
                } else {
                    self.engine.turnCompleted(account: account, profile: profile)
                }
            }
        })
    }

    func show(on page: UIViewController) {
        if let host, host !== page { hide(from: host) }
        host = page
        applyPlacement()
    }

    func hide(from page: UIViewController) {
        guard host === page else { return }
        stop()
        host = nil
    }

    // Focusing a linked gateway replaces PagesTabs but keeps the list controllers.
    func detachList() -> UIViewController? {
        guard let host, host is BotsViewController || host is SessionsViewController else { return nil }
        hide(from: host)
        accountsChanged(refresh: false)
        return host
    }

    private func applyPlacement() {
        guard let host else { return }
        let onLists = UserDefaults.standard.bool(forKey: Self.listsKey)
        let selected = onLists ? (host is BotsViewController || host is SessionsViewController)
                               : host is MoreViewController
        guard selected else {
            stop()
            return
        }
        enabled = true
        attachScene()
        layout()
    }

    // viewWillAppear can precede attachment to a window. Layout completes
    // the binding in that case, without borrowing another scene's state.
    private func attachScene() {
        guard enabled, let windowScene = host?.viewIfLoaded?.window?.windowScene, scene !== windowScene else { return }
        suspend()
        sceneObservers.forEach(NotificationCenter.default.removeObserver)
        sceneObservers = []
        scene = windowScene
        for name in [UIScene.didActivateNotification, UIScene.willDeactivateNotification, UIScene.didDisconnectNotification] {
            sceneObservers.append(NotificationCenter.default.addObserver(forName: name, object: windowScene, queue: .main) {
                [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self else { return }
                    if name == UIScene.didActivateNotification {
                        self.sceneActive = true
                        self.reconcile()
                    } else {
                        self.suspend()
                    }
                }
            })
        }
        sceneActive = windowScene.activationState == .foregroundActive
        reconcile()
    }

    private func suspend() {
        sceneActive = false
        deadlineTask?.cancel()
        deadlineTask = nil
        if openClawTask != nil { openClawUpdatedAt = nil }
        openClawTask?.cancel()
        openClawTask = nil
        if extras.refreshing { bypassCache = true }
        extras.cancel()
        engine.suspend()
        accounts.refreshing = false
    }

    private func stop() {
        enabled = false
        suspend()
        sceneObservers.forEach(NotificationCenter.default.removeObserver)
        sceneObservers = []
        scene = nil
        layout()
    }

    func signedOut() {
        stop()
        accountsChanged(refresh: false)
    }

    func accountsChanged(refresh: Bool = true) {
        bypassCache = true
        manualDemandRefresh = false
        usageAccount = nil
        usageSession = nil
        usageProvider = ""
        openClawAccount = nil
        openClawUpdatedAt = nil
        openClawProvider = ""
        openClawTask?.cancel()
        openClawTask = nil
        deadlineTask?.cancel()
        deadlineTask = nil
        deadline = nil
        extras.forget()
        engine.forget()
        accounts.blocks = []
        accounts.updatedAt = nil
        accounts.refreshing = false
        slots = nil
        layout()
        if refresh, active { refreshSelection(onlyIfChanged: false) }
    }

    func catalogChanged() {
        bypassCache = true
        guard active, usageAccount != nil else { return }
        engine.suspend()
        extras.cancel()
        refreshSelection(onlyIfChanged: false)
    }

    // A restored tab can appear before the gateway accepts its first request.
    func gatewayReady() {
        guard active, accounts.blocks.isEmpty else { return }
        if context?.account.isOpenClaw == true {
            if openClawTask == nil { refreshOpenClaw(force: true) }
        } else if usageAccount == nil {
            refreshSelection(onlyIfChanged: false)
        } else if engine.isRefreshing {
            let read = engine.generation
            Task { @MainActor [weak self, engine] in
                await engine.waitForIdle()
                guard self?.active == true, engine.generation == read, engine.updatedAt == nil else { return }
                engine.refresh(reason: .manual)
            }
        } else if !accounts.refreshing {
            engine.refresh(reason: .manual)
        }
    }

    // The selected chat can change beside a visible list in an iPad split view.
    func refreshSelection(onlyIfChanged: Bool = true) {
        guard enabled, let host else { return }
        guard let context else {
            accountsChanged(refresh: false)
            return
        }
        let tabs = host.tabBarController as? MainTabController
        let account = context.account.id
        if context.account.isOpenClaw {
            let switched = openClawAccount != account
            if switched {
                accountsChanged(refresh: false)
                openClawAccount = account
            }
            let provider = (tabs?.chatOnShow?.session as? LiveChatSession)?.modelState.provider ?? ""
            let changed = provider != openClawProvider
            guard changed || switched || !onlyIfChanged else { return }
            openClawProvider = provider
            if changed { openClawUpdatedAt = nil }
            refreshOpenClaw(force: changed)
            return
        }
        let chat = tabs?.chatOnShow?.session
        let live = chat as? LiveChatSession
        let recent = chat == nil ? MoreChatFolderRecord.read(account: account) : nil
        let last = chat?.profile ?? recent?.profile
        let profile = context.bots.first { $0.id == last }?.id ?? MainChatBot.resolve(in: context.services)?.id
        let normalized = SidebarUsage.normalizeProfile(profile)
        let sameProfile = SidebarUsage.normalizeProfile(last) == normalized
        let session = sameProfile && (live == nil || live?.account.id == account)
            ? live?.readSessionId ?? live?.runtimeSessionId ?? recent?.sessionId : nil
        let provider = live?.modelState.provider ?? ""
        let changed = usageAccount != account || engine.profileKey != normalized ||
            usageSession != session || usageProvider != provider
        if onlyIfChanged && !changed { return }
        if changed {
            let bypass = bypassCache
            accountsChanged(refresh: false)
            usageAccount = account
            usageSession = session
            usageProvider = provider
            bypassCache = bypass
        }
        guard active else { return }
        engine.fetchCatalog = { [weak self] profile in
            try Task.checkCancellation()
            guard let current = self?.context, current.account.id == account, self?.active == true,
                  let generation = self?.engine.generation else { throw CancellationError() }
            let api = GatewaySettingsAPI(client: current.client, profile: profile)
            // A warm chat catalog can seed the first read. Explicit refresh,
            // credential changes and cold readbacks must reach the gateway.
            let options: ModelOptions
            if self?.engine.updatedAt == nil, self?.manualDemandRefresh == false, self?.bypassCache == false,
               let cached = ModelCatalogCache.shared.freshUsageCatalog(account: account, normalizedProfile: normalized),
               cached.needsNousBars || !cached.demandProviders.isEmpty ||
                  !UsageLimitsModel.blocks(cached, currentProvider: cached.provider).isEmpty {
                options = cached
            } else {
                options = try await api.modelCatalog()
            }
            try Task.checkCancellation()
            let valid: @MainActor () -> Bool = { [weak self] in
                guard let self, self.active, self.engine.generation == generation,
                      self.engine.profileKey == normalized, self.usageAccount == account,
                      let owner = self.context else { return false }
                return owner.account.id == account && owner.client === api.client
            }
            guard valid(), let self else { throw CancellationError() }
            self.bypassCache = false
            if let session, !session.isEmpty {
                let router = OpenRouterUsage.provider(in: options, current: provider)
                self.extras.loadOpenRouter(router, generation: generation, request: {
                    var params: [String: JSONValue] = ["session_id": .string(session)]
                    if let profile = api.profile, !profile.isEmpty { params["profile"] = .string(profile) }
                    return try await api.client.call("session.account_usage", .object(params), timeout: .seconds(20))
                }, valid: valid, changed: { [weak self] in self?.update() })
            }
            self.extras.load(options, generation: generation, manual: self.manualDemandRefresh,
                picker: { try await api.pickerUsage() },
                credits: {
                    var params: [String: JSONValue] = [:]
                    if let profile = api.profile, !profile.isEmpty { params["profile"] = .string(profile) }
                    return try await api.client.call("usage.bars", .object(params), timeout: .seconds(10))
                }, valid: valid, changed: { [weak self] in self?.applyExtras() })
            self.engine.onDemandUsage = self.extras.demand
            return options
        }
        engine.setProfile(profile)
        engine.setVisible(true)
        engine.refresh(reason: bypassCache ? .manual : .click)
    }

    private func applyExtras() {
        engine.onDemandUsage = extras.demand
        engine.redisplay()
        update()
    }

    private func reconcile() {
        guard active else { return }
        let now = Date()
        let elapsed = deadline.map { $0 <= now } ?? false
        if openClawAccount != nil {
            if elapsed {
                openClawUpdatedAt = nil
                openClawTask?.cancel()
                openClawTask = nil
            }
            publish(UsageTiming.current(accounts.blocks, now: now, allowNotes: false), now: now)
        } else {
            extras.expire(at: now)
            applyExtras()
            if elapsed { bypassCache = true }
        }
        refreshSelection(onlyIfChanged: false)
    }

    private func refreshOpenClaw(force: Bool) {
        guard active, let context, context.account.isOpenClaw, context.account.id == openClawAccount else { return }
        if !force, openClawTask != nil { return }
        if !force, let updated = openClawUpdatedAt, Date().timeIntervalSince(updated) < 60, !accounts.blocks.isEmpty {
            return
        }
        openClawTask?.cancel()
        accounts.refreshing = true
        let account = context.account.id
        let client = context.client
        let provider = openClawProvider
        openClawTask = Task { @MainActor [weak self] in
            defer {
                if let self, !Task.isCancelled {
                    self.accounts.refreshing = false
                    self.openClawTask = nil
                }
            }
            await OpenClawUsageRefresh.run(valid: { [weak self] in
                guard let self, self.active, self.openClawProvider == provider, self.openClawAccount == account,
                      let context = self.context else { return false }
                return context.client === client && context.account.id == account && context.account.isOpenClaw
            }, request: {
                try await client.openClawNativeRequest("usage.status", params: .object([:]), timeout: .seconds(15))
            }, receive: { [weak self] snap, final in
                self?.accept(snap, provider: provider, final: final)
            })
        }
    }

    private func accept(_ snap: OpenClawUsageStatusSnapshot, provider: String, final: Bool) {
        let now = Date()
        let activeProvider = provider.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let activeBrand = activeProvider.isEmpty ? nil : ProviderBrand.resolve(provider: activeProvider)
        var mapped = UsageTiming.current(snap.toUsageBlocks(now: now), now: now, allowNotes: false)
        guard !mapped.isEmpty || !snap.refreshing || final else { return }
        for index in mapped.indices {
            let slug = mapped[index].provider
            mapped[index].current = !activeProvider.isEmpty && (
                slug.lowercased() == activeProvider ||
                (activeBrand != nil && activeBrand != .custom && ProviderBrand.resolve(provider: slug) == activeBrand)
            )
        }
        openClawUpdatedAt = min(snap.updatedAt ?? now, now)
        accounts.updatedAt = openClawUpdatedAt
        publish(mapped.filter(\.current) + mapped.filter { !$0.current }, now: now)
    }

    private func update() {
        guard openClawAccount == nil else { return }
        extras.cancel(except: engine.generation)
        if !engine.isRefreshing { manualDemandRefresh = false }
        accounts.refreshing = engine.isRefreshing || extras.refreshing
        accounts.updatedAt = engine.updatedAt
        let now = Date()
        if let expiry = extras.demandExpiry, expiry <= now {
            extras.expire(at: now)
            applyExtras()
            return
        }
        var combined = UsageTiming.current(engine.blocks, now: now)
        if let expiry = extras.routerExpiry, expiry > now {
            OpenRouterUsage.merge(extras.routerNotes, into: &combined)
        }
        if let nous = extras.bars, let expiry = extras.barsExpiry, expiry > now,
           !combined.contains(where: { $0.provider == "nous" }) {
            if nous.current { combined.insert(nous, at: 0) } else { combined.append(nous) }
        }
        publish(combined, now: now)
    }

    private func publish(_ blocks: [UsageBlock], now: Date) {
        let dates = openClawAccount == nil ? [extras.demandExpiry, extras.barsExpiry, extras.routerExpiry, engine.noteDeadline] : []
        schedule(UsageTiming.next(blocks, extra: dates, now: now))
        guard blocks != accounts.blocks else { return }
        accounts.blocks = blocks
        slots = nil
        layout()
    }

    private func schedule(_ next: Date?) {
        guard deadline != next || deadlineTask == nil else { return }
        deadlineTask?.cancel()
        deadlineTask = nil
        deadline = next
        guard active, let next else { return }
        deadlineTask = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(min(31_536_000, max(0, next.timeIntervalSinceNow)))) }
            catch { return }
            guard !Task.isCancelled, let self, self.active else { return }
            self.deadlineTask = nil
            if next > Date() { self.schedule(next) } else { self.reconcile() }
        }
    }

    func layout(on page: UIViewController) {
        guard page === host else { return }
        attachScene()
        layout()
    }

    private func layout() {
        guard let host, enabled || item != nil else { return }
        let project = (host as? SessionsViewController)?.isProjectPage == true
        let visible = enabled && !project
        let nav = host.navigationItem
        if !visible {
            (host as? BotsViewController)?.fitUsageToolbar(compact: false)
            if let item {
                nav.rightBarButtonItems = nav.rightBarButtonItems?.filter { $0 !== item }
                self.item = nil
                slots = nil
            }
            return
        }
        // Placement controls visibility. With no readings yet, keep a 44 pt
        // usage button so the user can open the panel and refresh.
        let blocks = accounts.blocks
        let width = host.view.safeAreaLayoutGuide.layoutFrame.width
        let font = HQFont.style(.title2, weight: .bold, category: host.traitCollection.preferredContentSizeCategory)
        let titleWidth = ((host.title ?? "More") as NSString).size(withAttributes: [.font: font]).width
        let back: CGFloat = host.navigationController?.viewControllers.first === host ? 0 : 52
        let room = width - max(140, ceil(titleWidth) + 62) - back
        // Leave space for at least one ring alongside the full iPad action group.
        if let bots = host as? BotsViewController {
            bots.fitUsageToolbar(compact: room < 4 * 56 + 44)
        }
        let actions = (nav.rightBarButtonItems ?? []).filter { $0 !== item }
        let available = room - CGFloat(actions.count) * 56
        let capacity = 1 + Int(max(0, available - 44) / UsageButton.pitch)
        let count = min(blocks.count, capacity, 3)
        if slots != count {
            slots = count
            let row = UsageRow(blocks: blocks, count: count) { [weak self] id, source in
                self?.showAccounts(id, from: source)
            }
            let capsule = UIBarButtonItem(customView: row)
            capsule.sharesBackground = false
            item = capsule
        }
        // Right items are ordered from the trailing edge. Search can appear or disappear.
        if let item, nav.rightBarButtonItems?.last !== item {
            nav.rightBarButtonItems = actions + [item]
        }
    }

    private func showAccounts(_ id: String?, from source: UIButton) {
        guard let host, host.presentedViewController == nil else { return }
        let refresh: () -> Void = { [weak self] in
            guard let self, self.active, !self.accounts.refreshing, let context = self.context else { return }
            if context.account.isOpenClaw {
                self.refreshOpenClaw(force: true)
            } else if !self.engine.isRefreshing {
                self.manualDemandRefresh = true
                self.engine.refresh(reason: .manual)
            }
        }
        let title = UsageBarDirection.chosen.panelTitle
        // Anchor to the bar, since the individual buttons are replaced by a catalog refresh.
        let bar = host.navigationController?.navigationBar
        let anchored = bar != nil && host.traitCollection.verticalSizeClass != .compact
            && !host.traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        let initial = id ?? (accounts.blocks.count == 1 ? accounts.blocks.first?.id : nil)
        let content = UsageAccountsList(accounts: accounts, anchored: anchored, refresh: refresh, choice: initial) { [weak self] height in
            guard let page = self?.popover, height > 0 else { return }
            page.preferredContentSize.height = ceil(height)
        }
        let page = MorePageController(title: title, identifier: "more.usage.sheet", content)
        page.keyRefresh = refresh
        if anchored, let bar {
            popover = page
            page.modalPresentationStyle = .popover
            page.preferredContentSize = CGSize(width: 390, height: 360)
            page.view.backgroundColor = ChatPalette.elevated.withAlphaComponent(HQAccessibility.reduceTransparency ? 1 : 0.94)
            if let panel = page.popoverPresentationController {
                panel.sourceView = bar
                panel.sourceRect = source.convert(source.bounds, to: bar)
                panel.permittedArrowDirections = .up
                panel.delegate = popoverPolicy
            }
            host.present(page, animated: !HQMotion.reduced)
        } else {
            usageSheet = page
            let sheet = ChatSheet.wrap(page, title: title, detents: [.large()])
            let reload = UIBarButtonItem(systemItem: .refresh, primaryAction: UIAction { _ in refresh() })
            reload.accessibilityLabel = "Refresh usage"
            reload.accessibilityIdentifier = "more.usage.refresh"
            page.navigationItem.rightBarButtonItem = reload
            host.present(sheet, animated: !HQMotion.reduced)
        }
        if context?.account.isOpenClaw != true {
            engine.refresh(reason: .click)
        }
    }
}

// Keep the compact panel attached to its ring on a portrait phone, too.
private final class UsagePopoverPolicy: NSObject, UIPopoverPresentationControllerDelegate {
    func adaptivePresentationStyle(for controller: UIPresentationController) -> UIModalPresentationStyle { .none }
}

@MainActor @Observable
private final class UsageAccounts {
    var blocks: [UsageBlock] = []
    var refreshing = false
    var updatedAt: Date?
}

private extension UsageBarDirection {
    var panelTitle: String { self == .used ? "Allowance used" : "Usage remaining" }
    var sortTitle: String { self == .used ? "Most used first" : "Lowest first" }
}

private struct UsageAccountsList: View {
    @AppStorage(UsageBarDirection.key) private var direction: UsageBarDirection = .left
    let accounts: UsageAccounts
    let anchored: Bool
    let refresh: () -> Void
    @State var choice: String?
    let fit: (CGFloat) -> Void
    @State private var lowestFirst = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let blocks = lowestFirst ? accounts.blocks.sorted { $0.lowest < $1.lowest } : accounts.blocks
        let selected = blocks.first { $0.id == choice && !$0.gauges.isEmpty }
        ScrollViewReader { proxy in
            TimelineView(.everyMinute) { context in
                list(blocks, selected: selected, now: context.date)
            }
            .onChange(of: selected?.id) { _, _ in
                // Reveal the first detail when a long list fills the popover.
                guard let first = selected?.windows.first else { return }
                withAnimation(reduceMotion ? nil : .smooth(duration: 0.24)) {
                    proxy.scrollTo(first.id)
                }
            }
        }
    }

    private func list(_ blocks: [UsageBlock], selected: UsageBlock?, now: Date) -> some View {
        ScrollView {
            VStack(spacing: 0) {
                header
                ForEach(blocks) { block in
                    providerRow(block)
                    Divider().padding(.horizontal, dp(5))
                }
                if let selected {
                    UsageAccountCard(block: selected, now: now)
                        .id(selected.id)
                        .padding(.vertical, dp(8))
                        .transition(.opacity)
                } else if blocks.isEmpty && !accounts.refreshing {
                    Text("No usage reported").padding()
                } else {
                    nextReset(blocks, now: now)
                }
                freshness(now: now)
            }
            .padding(.horizontal, dp(12))
            .padding(.vertical, dp(6))
            .frame(maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { if anchored { fit($0) } }
            .animation(reduceMotion ? nil : .smooth(duration: 0.24), value: lowestFirst)
            .animation(reduceMotion ? nil : .smooth(duration: 0.24), value: choice)
        }
        .contentMargins(.top, 0, for: .scrollContent)
        .buttonStyle(.plain)
        .foregroundStyle(Color.hqLabel)
        .font(Font.hq(.body))
        .accessibilityIdentifier("more.usage.accounts")
    }

    private var header: some View {
        HStack(spacing: dp(4)) {
            if anchored {
                Text(direction.panelTitle)
                    .font(Font.hq(.headline))
                    .accessibilityAddTraits(.isHeader)
            }
            Spacer(minLength: 0)
            if accounts.blocks.count > 1 {
                Button { lowestFirst.toggle() } label: {
                    ViewThatFits(in: .horizontal) {
                        Label(direction.sortTitle, systemImage: "arrow.up.arrow.down")
                            .fixedSize()
                        Image(systemName: "arrow.up.arrow.down")
                    }
                    .font(Font.hq(.footnote, weight: .medium))
                    .foregroundStyle(lowestFirst ? Color.hqGreen : Color.hqLabel2)
                    .padding(.horizontal, dp(7))
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .accessibilityLabel(direction.sortTitle)
                .accessibilityAddTraits(lowestFirst ? .isSelected : [])
                .accessibilityIdentifier("more.usage.sort")
            }
            if anchored {
                Button { dismiss() } label: {
                    Image(systemName: "xmark")
                        .font(Font.hq(.subheadline, weight: .medium))
                        .frame(width: dp(30), height: dp(30))
                        .background(Color.hqFill3, in: Circle())
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Close")
                .accessibilityIdentifier("sheet.close")
            }
        }
        .padding(.leading, dp(6))
    }

    @ViewBuilder private func providerRow(_ block: UsageBlock) -> some View {
        if block.gauges.isEmpty {
            UsageSummary(block: block, direction: direction)
                .padding(dp(6))
                .accessibilityElement(children: .combine)
        } else {
            let active = choice == block.id
            Button {
                choice = active ? nil : block.id
            } label: {
                UsageSummary(block: block, direction: direction)
                    .padding(.horizontal, dp(6))
                    .padding(.vertical, dp(10))
                    .frame(minHeight: 48)
                    .background(active ? Color.hqFill3 : Color.clear, in: RoundedRectangle(cornerRadius: dp(12)))
                    .contentShape(Rectangle())
            }
            .accessibilityLabel(block.meterSummary(direction))
            .accessibilityHint("Show usage and reset details")
            .accessibilityAddTraits(active ? .isSelected : [])
            .accessibilityIdentifier("more.usage.provider." + block.id)
        }
    }

    private func freshness(now: Date) -> some View {
        HStack(spacing: dp(6)) {
            if accounts.refreshing {
                ProgressView().controlSize(.small)
                Text("Refreshing usage…")
            } else if let text = UsageLimitsModel.freshness(accounts.updatedAt, now: now, offline: false) {
                Text(text)
            }
            if anchored {
                Spacer()
                Button(action: refresh) {
                    Label("Refresh", systemImage: "arrow.clockwise")
                        .font(Font.hq(.footnote, weight: .semibold))
                        .foregroundStyle(Color.hqLabel)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .disabled(accounts.refreshing)
                .accessibilityLabel("Refresh usage")
                .accessibilityIdentifier("more.usage.refresh")
            }
        }
        .font(Font.hq(.footnote))
        .foregroundStyle(Color.hqLabel2)
        .padding(.horizontal, dp(6))
    }

    @ViewBuilder private func nextReset(_ blocks: [UsageBlock], now: Date) -> some View {
        let next = blocks.flatMap { block in
            block.gauges.compactMap { gauge -> (String, Date)? in
                guard let at = gauge.resetsAt, at > now else { return nil }
                return (block.meterName + " · " + gauge.meterTitle, at)
            }
        }.min { $0.1 < $1.1 }
        if let next {
            HStack(spacing: dp(5)) {
                Label("Next reset", systemImage: "clock").foregroundStyle(Color.hqLabel2)
                Spacer(minLength: 0)
                Text(next.0 + " " + UsageDates.until(next.1, now: now)).multilineTextAlignment(.trailing)
            }
            .font(Font.hq(.footnote))
            .padding(.horizontal, dp(6))
            .padding(.top, dp(10))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("more.usage.next")
        }
    }
}

private extension UsageGauge {
    var meterColor: Color { low ? .hqRed : warning ? .hqOrange : .hqGreen }
    var meterTitle: String { modelOnly ? title + " · Model limit" : title }
}

private extension UsageBlock {
    var meterName: String { [title, account].compactMap { $0 }.joined(separator: " · ") }

    // Catalog IDs are positional. Keep each disclosure with its named window on reorder.
    struct Window: Identifiable {
        let id: String
        let gauge: UsageGauge
    }

    var windows: [Window] {
        var seen = [String: Int]()
        return gauges.map { gauge in
            let occurrence = seen[gauge.meterTitle, default: 0]
            seen[gauge.meterTitle] = occurrence + 1
            return Window(id: gauge.meterTitle + "#" + String(occurrence), gauge: gauge)
        }
    }

    func meterSummary(_ direction: UsageBarDirection) -> String {
        let readings: [String] = gauges.map { $0.meterTitle + " " + $0.text(direction) }
        return ([meterName] + readings + notes).joined(separator: ", ")
    }

    var lowest: Double { planGauges.map(\.left).min() ?? .infinity }

    var planGauges: [UsageGauge] {
        let plan = gauges.filter { !$0.modelOnly }
        return plan.isEmpty ? gauges : plan
    }
}

private struct UsageSummary: View {
    let block: UsageBlock
    let direction: UsageBarDirection
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .footnote) private var labelWidth = dp(68)
    @ScaledMetric(relativeTo: .subheadline) private var figureWidth = dp(54)
    @State private var appeared = false

    var body: some View {
        let stacked = typeSize > .large || block.meterName.count > 9 || block.gauges.isEmpty
        let layout = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: dp(8)))
            : AnyLayout(HStackLayout(spacing: dp(8)))
        VStack(alignment: .leading, spacing: dp(5)) {
            layout {
                HStack(spacing: dp(7)) {
                    Image(uiImage: ProviderLogo.image(provider: block.provider, size: dp(21),
                        traits: UITraitCollection(userInterfaceStyle: scheme == .dark ? .dark : .light)))
                    Text(block.meterName).font(Font.hq(.subheadline, weight: .semibold))
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(width: stacked ? nil : dp(112), alignment: .leading)
                if !block.gauges.isEmpty {
                    VStack(spacing: dp(5)) {
                        ForEach(block.windows) { window in
                            meter(window.gauge)
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            ForEach(block.notes.filter { $0 != block.account }, id: \.self) { note in
                UsageNoteRow(note: note)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onAppear { appeared = true }
    }

    @ViewBuilder private func meter(_ gauge: UsageGauge) -> some View {
        let label = Text(gauge.meterTitle).foregroundStyle(Color.hqLabel2).font(Font.hq(.footnote))
        let fill = direction.fill(left: gauge.left)
        let figure = Text(gauge.figure(direction))
            .font(Font.hq(.subheadline, weight: .semibold))
            .monospacedDigit()
            .fixedSize()
            .foregroundStyle(gauge.warning || gauge.low ? gauge.meterColor : Color.hqLabel)
            .contentTransition(.numericText(value: fill))
        let fraction = appeared || reduceMotion ? fill : 0
        let bar = UsageTicks()
            .fill(Color.hqFill3)
            .overlay {
                UsageTicks().fill(gauge.meterColor.gradient)
                    .mask(alignment: .leading) {
                        GeometryReader { proxy in
                            Rectangle().frame(width: proxy.size.width * fraction)
                                .animation(reduceMotion ? nil : .smooth(duration: 0.48), value: fraction)
                        }
                    }
            }
            .frame(minWidth: dp(48), minHeight: dp(12), maxHeight: dp(12))
        ViewThatFits(in: .horizontal) {
            if !typeSize.isAccessibilitySize {
                HStack(spacing: dp(7)) {
                    label.fixedSize(horizontal: false, vertical: true)
                        .frame(width: labelWidth, alignment: .leading)
                    bar
                    figure.frame(minWidth: figureWidth, alignment: .trailing).fixedSize()
                }
            }
            VStack(spacing: dp(4)) {
                HStack { label; Spacer(minLength: dp(5)); figure }
                bar
            }
        }
    }
}

private struct UsageAccountCard: View {
    let block: UsageBlock
    let now: Date

    var body: some View {
        VStack(alignment: .leading, spacing: dp(12)) {
            Text(block.meterName).font(Font.hq(.subheadline, weight: .semibold))
            VStack(spacing: 0) {
                ForEach(block.windows) { window in
                    if window.gauge.id != block.gauges.first?.id { Divider().padding(.horizontal, dp(7)) }
                    UsageWindowRow(gauge: window.gauge, now: now).id(window.id)
                }
            }
            if !block.shares.isEmpty && block.gauges.contains(where: { $0.left < 1 }) {
                Divider()
                Text("Share of usage by model").font(Font.hq(.subheadline, weight: .semibold))
                UsageShares(shares: block.shares)
            }
        }
        .padding(.horizontal, dp(5))
        .accessibilityElement(children: .contain)
    }
}

private struct UsageWindowRow: View {
    let gauge: UsageGauge
    let now: Date
    @State private var exact = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if let at = gauge.resetsAt {
                Button { exact.toggle() } label: { reading }
                    .accessibilityHint(exact ? "Show time remaining" : "Show exact reset time")
                    .accessibilityLabel(summary)
                    .accessibilityAddTraits(exact ? .isSelected : [])
            } else {
                reading.accessibilityElement(children: .ignore).accessibilityLabel(summary)
            }
        }
        .accessibilityIdentifier("more.usage.window." + gauge.id)
        .animation(reduceMotion ? nil : .smooth(duration: 0.22), value: exact)
    }

    private var summary: String {
        let reset = gauge.resetsAt.map { "Resets " + (exact ? $0.formatted(date: .abbreviated, time: .shortened) : UsageDates.until($0, now: now)) } ?? gauge.reset
        return [gauge.meterTitle, gauge.text(.left), gauge.text(.used), reset]
            .compactMap { $0 }.joined(separator: ", ")
    }

    private var reading: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: dp(6)))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: dp(8)))
        return VStack(spacing: dp(9)) {
            layout {
                Text(gauge.meterTitle)
                    .font(Font.hq(.headline))
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(gauge.text(.used))
                    .font(Font.hq(.subheadline))
                    .fixedSize()
            }
            layout {
                if let at = gauge.resetsAt {
                    Label(exact ? "Resets " + at.formatted(date: .abbreviated, time: .shortened)
                                : "Resets " + UsageDates.until(at, now: now), systemImage: "clock")
                        .contentTransition(.opacity)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else if let reset = gauge.reset {
                    Text(reset).frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .font(Font.hq(.footnote))
            .foregroundStyle(Color.hqLabel2)
        }
        .monospacedDigit()
        .padding(.horizontal, dp(7))
        .padding(.vertical, dp(7))
        .frame(minHeight: 44)
        .background(exact ? gauge.meterColor.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: dp(16)))
        .contentShape(Rectangle())
    }
}

private nonisolated struct UsageTicks: Shape {
    func path(in rect: CGRect) -> Path {
        let count = 28
        let pitch = rect.width / CGFloat(count)
        let width = pitch * 0.62
        var path = Path()
        for i in 0..<count {
            path.addRoundedRect(in: CGRect(x: CGFloat(i) * pitch + (pitch - width) / 2, y: 0,
                                           width: width, height: rect.height), cornerSize: CGSize(width: width / 2, height: width / 2))
        }
        return path
    }
}

private struct UsageShares: View {
    let shares: [ProviderUsage.Share]
    private let palette: [Color] = [.hqTint, .hqOrange, .hqGreen]

    var body: some View {
        GeometryReader { proxy in
            HStack(spacing: 0) {
                ForEach(Array(shares.enumerated()), id: \.offset) { index, share in
                    Rectangle().fill(palette[index % palette.count])
                        .frame(width: proxy.size.width * share.percent / 100)
                }
            }
        }
        .frame(height: dp(7))
        .background(Color.hqFill3)
        .clipShape(Capsule())
        .accessibilityHidden(true)
        ForEach(Array(shares.enumerated()), id: \.offset) { index, share in
            HStack {
                Circle().fill(palette[index % palette.count]).frame(width: dp(8), height: dp(8))
                Text(share.model)
                Spacer(minLength: dp(8))
                Text(share.percent / 100, format: .percent.precision(.fractionLength(0...2)))
                    .monospacedDigit()
            }
            .font(Font.hq(.subheadline))
            .accessibilityElement(children: .combine)
        }
    }
}

/// A bar item's content guide can be only 36 points high inside the 44-point glass.
/// Center the full button frames independently of that guide.
private final class UsageRow: UIView {
    private let button: UsageButton

    init(blocks: [UsageBlock], count: Int, expand: @escaping (String?, UIButton) -> Void) {
        button = UsageButton(blocks: blocks, count: count, expand: expand)
        super.init(frame: CGRect(origin: .zero, size: button.intrinsicContentSize))
        addSubview(button)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override var intrinsicContentSize: CGSize { button.intrinsicContentSize }

    override func layoutSubviews() {
        super.layoutSubviews()
        button.frame = CGRect(x: 0, y: bounds.midY - 22, width: bounds.width, height: 44)
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        button.frame.contains(point)
    }
}

private final class UsageButton: UIButton {
    static let pitch: CGFloat = 24
    private let marks: [[UsageBlock]]
    private let expand: (String?, UIButton) -> Void

    init(blocks: [UsageBlock], count: Int, expand: @escaping (String?, UIButton) -> Void) {
        // In a narrow list pane, keep the current allowance visible even if +N cannot fit.
        marks = (0..<count).map { count > 1 && $0 == count - 1 ? Array(blocks[$0...]) : [blocks[$0]] }
        self.expand = expand
        super.init(frame: .zero)
        isOpaque = false
        accessibilityIdentifier = "more.usage.stack"
        accessibilityLabel = "Usage limits"
        if marks.isEmpty {
            setImage(UIImage(systemName: "gauge.with.dots.needle.67percent"), for: .normal)
            tintColor = HQPalette.label
        }
        accessibilityValue = marks.map { entries in
            guard entries.count == 1 else { return "\(entries.count) more accounts" }
            let block = entries[0]
            let limits = block.gauges.map { gauge in
                let reset = gauge.resetsAt.map { "Resets " + UsageLimitsModel.clock($0, now: Date()) } ?? gauge.reset
                return [gauge.meterTitle, gauge.text(.chosen), reset].compactMap { $0 }.joined(separator: " · ")
            }
            return ([block.meterName] + limits + block.notes).joined(separator: ", ")
        }.joined(separator: "\n")
        accessibilityHint = "Shows usage limits for all providers"
        if blocks.count > 1 {
            accessibilityCustomActions = marks.map { entries in
                let block = entries.count == 1 ? entries[0] : nil
                return UIAccessibilityCustomAction(name: block?.meterName ?? "All accounts") { [weak self] _ in
                    guard let self else { return false }
                    self.expand(block?.id, self)
                    return true
                }
            }
        }
        addTarget(self, action: #selector(openUsage), for: .primaryActionTriggered)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeGenerationTrait.self]) { (button: UsageButton, _) in
            button.setNeedsDisplay()
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override var intrinsicContentSize: CGSize {
        CGSize(width: 44 + CGFloat(max(0, marks.count - 1)) * Self.pitch, height: 44)
    }

    private var firstCenter: CGFloat { bounds.midX - CGFloat(marks.count - 1) * Self.pitch / 2 }

    @objc private func openUsage() {
        expand(nil, self)
    }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        // Erase the overlap to reveal the real material through the gap around each mark.
        for index in marks.indices.reversed() {
            context.saveGState()
            context.translateBy(x: firstCenter + CGFloat(index) * Self.pitch, y: bounds.midY)
            context.scaleBy(x: 0.9, y: 0.9)
            context.setBlendMode(.clear)
            context.fillEllipse(in: CGRect(x: -19, y: -19, width: 38, height: 38))
            context.setBlendMode(.normal)
            Self.drawMeter(marks[index], at: .zero, traits: traitCollection)
            context.restoreGState()
        }
    }

    static func drawMeter(_ entries: [UsageBlock], at center: CGPoint, traits: UITraitCollection) {
        let single = entries.count == 1
        let gauges = single ? SidebarUsage.tightest(entries[0].planGauges) : []
        for index in 0..<max(1, gauges.count) {
            let radius = 15.75 - CGFloat(index) * 4.25
            let track = UIBezierPath(arcCenter: center, radius: radius, startAngle: -.pi / 2,
                                     endAngle: 1.5 * .pi, clockwise: true)
            track.lineWidth = 2.1
            if single && gauges.isEmpty { track.setLineDash([5, 5], count: 2, phase: 0) }
            HQPalette.label.resolvedColor(with: traits).withAlphaComponent(0.18).setStroke()
            track.stroke()
            guard !gauges.isEmpty else { break }
            let gauge = gauges[gauges.count - 1 - index]
            let fill = UsageBarDirection.chosen.fill(left: gauge.left)
            guard fill > 0 else { continue }
            let arc = UIBezierPath(arcCenter: center, radius: radius, startAngle: -.pi / 2,
                                   endAngle: .pi * (2 * fill - 0.5), clockwise: true)
            arc.lineWidth = track.lineWidth
            arc.lineCapStyle = .round
            let color = gauge.low ? HQPalette.red : gauge.warning ? HQPalette.orange : HQPalette.green
            color.resolvedColor(with: traits).setStroke()
            arc.stroke()
        }
        if single {
            let size: CGFloat = gauges.count > 1 ? 13 : 16
            let logo = ProviderLogo.image(provider: entries[0].provider, size: size, traits: traits)
            logo.draw(in: CGRect(x: center.x - size / 2, y: center.y - size / 2, width: size, height: size))
        } else {
            let text = NSAttributedString(string: "+\(entries.count)", attributes: [
                .font: HQFont.monoDigit(ofSize: 13, weight: .semibold), .foregroundColor: HQPalette.label2
            ])
            text.draw(at: CGPoint(x: center.x - text.size().width / 2, y: center.y - text.size().height / 2))
        }
    }
}
