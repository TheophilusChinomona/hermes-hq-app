import SwiftUI
import UIKit

extension UIViewController {
    // PagesTabs owns one reader per gateway, even when both lists show the rings.
    var providerUsageToolbar: UsageToolbar? {
        (tabBarController as? MainTabController)?.pages?.usageToolbar
    }
}

@MainActor
final class UsageToolbar {
    static let listsKey = "hq.usageOnBotsAndSessions"
    static let placementChanged = Notification.Name(listsKey + ".didChange")

    private let engine = SidebarUsageEngine()
    private weak var host: UIViewController?
    private var enabled = false
    private var item: UIBarButtonItem?
    private var slots = 0
    private let accounts = UsageAccounts()
    private let popoverPolicy = UsagePopoverPolicy()
    private weak var popover: UIViewController?
    private var observers: [NSObjectProtocol] = []
    private var onDemandCache: (account: String, profile: String, slugs: [String], fetchedAt: Date, options: ModelOptions)?
    private var manualDemandRefresh = false
    private var nousBarsBlock: UsageBlock?
    private var nousBarsScope: (account: String, profile: String)?
    private var openClawTask: Task<Void, Never>?
    private var openClawAccount: String?
    private var openClawProvider = ""
    private var openClawUpdatedAt: Date?

    isolated deinit {
        observers.forEach(NotificationCenter.default.removeObserver)
        openClawTask?.cancel()
        engine.forget()
    }

    init() {
        engine.setVisible(false)
        engine.isAppActive = { UIApplication.shared.applicationState == .active }
        engine.cachedCatalog = { ModelCatalogCache.shared.latest(account: $0, normalizedProfile: $1) }
        engine.onChange = { [weak self] in self?.update() }
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: Self.placementChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.applyPlacement() }
        })
        observers.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.enabled else { return }
                if MorePages.context?.account.isOpenClaw == true {
                    self.refreshOpenClaw(force: false)
                } else {
                    self.engine.refresh()
                }
            }
        })
        observers.append(center.addObserver(forName: LiveChatSession.turnCompleted, object: nil, queue: .main) { [weak self] note in
            let account = note.userInfo?["account"] as? String
            let profile = note.userInfo?["profile"] as? String
            MainActor.assumeIsolated {
                guard let self, self.enabled else { return }
                if MorePages.context?.account.isOpenClaw == true {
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
        return host
    }

    private func applyPlacement() {
        guard let host else { return }
        let onLists = UserDefaults.standard.bool(forKey: Self.listsKey)
        let list = host is BotsViewController || host is SessionsViewController
        guard onLists == list else {
            stop()
            return
        }
        enabled = true
        refreshSelection(onlyIfChanged: false)
        layout()
    }

    // The selected chat can change beside a visible list in an iPad split view.
    func refreshSelection(onlyIfChanged: Bool = true) {
        guard enabled, let host, let context = MorePages.context else { return }
        let tabs = host.tabBarController as? MainTabController
        let account = context.account.id
        if context.account.isOpenClaw {
            engine.forget()
            onDemandCache = nil
            nousBarsBlock = nil
            if openClawAccount != account {
                openClawTask?.cancel()
                openClawTask = nil
                openClawAccount = account
                openClawUpdatedAt = nil
                accounts.blocks = []
                slots = 0
                layout()
            }
            let provider = (tabs?.chatOnShow?.session as? LiveChatSession)?.modelState.provider ?? ""
            let changed = provider != openClawProvider
            guard changed || !onlyIfChanged else { return }
            openClawProvider = provider
            refreshOpenClaw(force: changed)
            return
        }
        openClawTask?.cancel()
        openClawTask = nil
        openClawAccount = nil
        let last = tabs?.chatOnShow?.session.profile ?? MoreChatFolderRecord.read(account: account)?.profile
        let profile = context.bots.first { $0.id == last }?.id ?? MainChatBot.resolve(in: context.services)?.id
        let normalized = SidebarUsage.normalizeProfile(profile)
        if onlyIfChanged && engine.profileKey == normalized { return }
        // Never carry a provisional reading across profiles, even during a cold catalog read.
        if engine.profileKey != normalized {
            onDemandCache = nil
            nousBarsBlock = nil
            nousBarsScope = nil
            engine.forget()
            update()
        }
        if onDemandCache?.account != account || onDemandCache?.profile != normalized {
            onDemandCache = nil
        }
        if nousBarsScope?.account != account || nousBarsScope?.profile != normalized {
            nousBarsBlock = nil
            nousBarsScope = nil
        }
        engine.currentAccount = { MorePages.context?.account.id }
        engine.fetchCatalog = { [weak self] profile in
            guard let self, let current = MorePages.context, current.account.id == account, current.services.account?.id == account else {
                throw CancellationError()
            }
            let api = GatewaySettingsAPI(client: current.client, profile: profile)
            var options = try await api.modelCatalog()
            try Task.checkCancellation()
            guard MorePages.context?.account.id == account else { throw CancellationError() }
            let slugs = options.onDemandSlugs
            if !slugs.isEmpty {
                let now = Date()
                let cached = self.onDemandCache
                let fresh = !self.manualDemandRefresh && cached?.account == account && cached?.profile == normalized
                    && cached?.slugs == slugs && (cached.map { now.timeIntervalSince($0.fetchedAt) < 15 * 60 } ?? false)
                self.manualDemandRefresh = false
                if fresh, let cached {
                    options = options.mergingOnDemand(cached.options)
                } else if let demand = try? await api.pickerUsage(), !Task.isCancelled, MorePages.context?.account.id == account {
                    self.onDemandCache = (account, normalized, slugs, Date(), demand)
                    options = options.mergingOnDemand(demand)
                } else {
                    options = options.mergingOnDemand(ModelOptions(providers: []))
                }
            } else {
                self.manualDemandRefresh = false
                self.onDemandCache = nil
            }
            try Task.checkCancellation()
            let nous = options.providers.first { $0.slug == "nous" }
            let needsBars = nous.map { !$0.isUserDefined && $0.authenticated != false && ($0.plan?.gauges.isEmpty ?? true) && ($0.plan?.pausedReason?.isEmpty ?? true) }
                ?? (options.provider == "nous")
            if needsBars {
                var params: [String: JSONValue] = [:]
                if let profile, !profile.isEmpty { params["profile"] = .string(profile) }
                if let bars = try? await current.client.call("usage.bars", .object(params), timeout: .seconds(10)),
                   !Task.isCancelled, MorePages.context?.account.id == account {
                    self.nousBarsBlock = UsageLimitsModel.nousBarsBlock(json: bars, current: options.provider == "nous")
                    self.nousBarsScope = (account, normalized)
                }
            } else {
                self.nousBarsBlock = nil
                self.nousBarsScope = (account, normalized)
            }
            return options
        }
        engine.setProfile(profile)
        engine.setVisible(true)
        if MorePages.context?.account.isOpenClaw != true {
            engine.refresh(reason: .click)
        }
    }

    private func stop() {
        enabled = false
        engine.setVisible(false)
        openClawTask?.cancel()
        openClawTask = nil
        accounts.refreshing = engine.isRefreshing
        layout()
    }

    private func refreshOpenClaw(force: Bool) {
        guard let context = MorePages.context, context.account.isOpenClaw else { return }
        let account = context.account.id
        if !force, let updated = openClawUpdatedAt, Date().timeIntervalSince(updated) < 60, !accounts.blocks.isEmpty {
            return
        }
        openClawTask?.cancel()
        accounts.refreshing = true
        let activeProvider = openClawProvider.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let activeBrand = activeProvider.isEmpty ? nil : ProviderBrand.resolve(provider: activeProvider)
        openClawTask = Task { @MainActor [weak self] in
            defer {
                if let self, !Task.isCancelled {
                    self.accounts.refreshing = false
                    self.openClawTask = nil
                }
            }
            let delaysMs = [1_000, 2_000, 4_000, 6_000]
            for attempt in 0...delaysMs.count {
                guard !Task.isCancelled, let self, let current = MorePages.context, current.account.id == account else { return }
                do {
                    let res = try await current.client.openClawNativeRequest("usage.status", params: .object([:]), timeout: .seconds(15))
                    guard !Task.isCancelled, MorePages.context?.account.id == account else { return }
                    let snap = OpenClawUsageStatusSnapshot.parse(res)
                    let now = Date()
                    var mapped = snap.toUsageBlocks(now: now).compactMap { block -> UsageBlock? in
                        let live = block.gauges.filter { $0.resetsAt.map { $0 > now } ?? true }
                        guard !live.isEmpty else { return nil }
                        var copy = block
                        copy.gauges = live
                        copy.current = !activeProvider.isEmpty && (
                            block.provider.lowercased() == activeProvider ||
                            (activeBrand != nil && activeBrand != .custom && ProviderBrand.resolve(provider: block.provider) == activeBrand)
                        )
                        return copy
                    }
                    mapped = mapped.filter(\.current) + mapped.filter { !$0.current }
                    if !mapped.isEmpty || !snap.refreshing || attempt == delaysMs.count {
                        let changed = mapped != self.accounts.blocks
                        self.accounts.blocks = mapped
                        self.openClawUpdatedAt = snap.updatedAt ?? now
                        self.accounts.updatedAt = self.openClawUpdatedAt
                        if changed {
                            self.slots = 0
                            self.layout()
                        }
                        if !snap.refreshing { return }
                    }
                    if attempt < delaysMs.count {
                        try? await Task.sleep(for: .milliseconds(delaysMs[attempt]))
                    }
                } catch {
                    return
                }
            }
        }
    }

    private func update() {
        accounts.refreshing = engine.isRefreshing
        accounts.updatedAt = engine.updatedAt
        let now = Date()
        var combined = engine.blocks.compactMap { block -> UsageBlock? in
            let gauges = block.gauges.filter { $0.expiresAt.map { $0 > now } ?? true }
            var copy = block
            copy.gauges = gauges
            guard !copy.gauges.isEmpty || copy.notes.contains(where: { !SidebarUsage.quietNotes.contains($0) }) else {
                return nil
            }
            return copy
        }
        if let nous = nousBarsBlock, !combined.contains(where: { $0.provider == "nous" }) {
            if nous.current { combined.insert(nous, at: 0) } else { combined.append(nous) }
        }
        guard combined != accounts.blocks else { return }
        accounts.blocks = combined
        slots = 0
        layout()
    }

    func layout(on page: UIViewController) {
        if page === host { layout() }
    }

    private func layout() {
        guard let host, enabled || item != nil else { return }
        let project = (host as? SessionsViewController)?.isProjectPage == true
        let blocks = enabled && !project ? accounts.blocks : []
        let nav = host.navigationItem
        let width = host.view.safeAreaLayoutGuide.layoutFrame.width
        let font = HQFont.style(.title2, weight: .bold, category: host.traitCollection.preferredContentSizeCategory)
        let titleWidth = ((host.title ?? "More") as NSString).size(withAttributes: [.font: font]).width
        let back: CGFloat = host.navigationController?.viewControllers.first === host ? 0 : 52
        let room = width - max(140, ceil(titleWidth) + 62) - back
        // Leave space for at least one ring alongside the full iPad action group.
        if let bots = host as? BotsViewController {
            bots.fitUsageToolbar(compact: !blocks.isEmpty && room < 4 * 56 + 44)
        }
        let actions = (nav.rightBarButtonItems ?? []).filter { $0 !== item }
        let available = room - CGFloat(actions.count) * 56
        let capacity = 1 + Int(max(0, available - 44) / UsageButton.pitch)
        let count = min(blocks.count, capacity, 3)
        if count == 0 {
            if item != nil {
                slots = 0
                item = nil
                nav.rightBarButtonItems = actions
            }
            return
        }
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
            guard let self, !self.accounts.refreshing else { return }
            if MorePages.context?.account.isOpenClaw == true {
                self.refreshOpenClaw(force: true)
            } else if !self.engine.isRefreshing {
                self.manualDemandRefresh = true
                self.engine.refresh(reason: .manual)
            }
        }
        let title = "Usage remaining"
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
            page.view.backgroundColor = ChatPalette.elevated.withAlphaComponent(UIAccessibility.isReduceTransparencyEnabled ? 1 : 0.94)
            if let panel = page.popoverPresentationController {
                panel.sourceView = bar
                panel.sourceRect = source.convert(source.bounds, to: bar)
                panel.permittedArrowDirections = .up
                panel.delegate = popoverPolicy
            }
            host.present(page, animated: !HQMotion.reduced)
        } else {
            let sheet = ChatSheet.wrap(page, title: title, detents: [.large()])
            let reload = UIBarButtonItem(systemItem: .refresh, primaryAction: UIAction { _ in refresh() })
            reload.accessibilityLabel = "Refresh usage"
            reload.accessibilityIdentifier = "more.usage.refresh"
            page.navigationItem.rightBarButtonItem = reload
            host.present(sheet, animated: !HQMotion.reduced)
        }
        if MorePages.context?.account.isOpenClaw != true {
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

private struct UsageAccountsList: View {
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
                Text("Usage remaining")
                    .font(Font.hq(.headline))
                    .accessibilityAddTraits(.isHeader)
            }
            Spacer(minLength: 0)
            if accounts.blocks.count > 1 {
                Button { lowestFirst.toggle() } label: {
                    ViewThatFits(in: .horizontal) {
                        Label("Lowest first", systemImage: "arrow.up.arrow.down")
                            .fixedSize()
                        Image(systemName: "arrow.up.arrow.down")
                    }
                    .font(Font.hq(.footnote, weight: .medium))
                    .foregroundStyle(lowestFirst ? Color.hqGreen : Color.hqLabel2)
                    .padding(.horizontal, dp(7))
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .accessibilityLabel("Lowest first")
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
            UsageSummary(block: block)
                .padding(dp(6))
                .accessibilityElement(children: .combine)
        } else {
            let active = choice == block.id
            Button {
                choice = active ? nil : block.id
            } label: {
                UsageSummary(block: block)
                    .padding(.horizontal, dp(6))
                    .padding(.vertical, dp(10))
                    .frame(minHeight: 48)
                    .background(active ? Color.hqFill3 : Color.clear, in: RoundedRectangle(cornerRadius: dp(12)))
                    .contentShape(Rectangle())
            }
            .accessibilityLabel(block.meterSummary)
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

    var meterSummary: String {
        let readings: [String] = gauges.map { $0.meterTitle + " " + $0.leftText }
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
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .footnote) private var labelWidth = dp(68)
    @ScaledMetric(relativeTo: .subheadline) private var figureWidth = dp(54)
    @State private var appeared = false

    var body: some View {
        let stacked = typeSize > .large || block.meterName.count > 14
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
                VStack(spacing: dp(5)) {
                    ForEach(block.windows) { window in
                        meter(window.gauge)
                    }
                }
                .frame(maxWidth: .infinity)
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
        let figure = Text(UsageLimitsModel.percent(gauge.left, precision: gauge.precision))
            .font(Font.hq(.subheadline, weight: .semibold))
            .monospacedDigit()
            .fixedSize()
            .foregroundStyle(gauge.warning || gauge.low ? gauge.meterColor : Color.hqLabel)
            .contentTransition(.numericText(value: gauge.left))
        let fraction = appeared || reduceMotion ? gauge.left : 0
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
        return [gauge.meterTitle, gauge.leftText, UsageLimitsModel.percent(1 - gauge.left, precision: gauge.precision) + " used", reset]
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
                Text(UsageLimitsModel.percent(1 - gauge.left, precision: gauge.precision) + " used")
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
        accessibilityValue = marks.map { entries in
            guard entries.count == 1 else { return "\(entries.count) more accounts" }
            let block = entries[0]
            let limits = block.gauges.map { gauge in
                let reset = gauge.resetsAt.map { "Resets " + UsageLimitsModel.clock($0, now: Date()) } ?? gauge.reset
                return [gauge.meterTitle, gauge.leftText, reset].compactMap { $0 }.joined(separator: " · ")
            }
            return ([block.meterName] + limits + block.notes).joined(separator: ", ")
        }.joined(separator: "\n")
        accessibilityHint = "Shows usage remaining for all providers"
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
        CGSize(width: 44 + CGFloat(marks.count - 1) * Self.pitch, height: 44)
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
            guard gauge.left > 0 else { continue }
            let arc = UIBezierPath(arcCenter: center, radius: radius, startAngle: -.pi / 2,
                                   endAngle: .pi * (2 * gauge.left - 0.5), clockwise: true)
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
