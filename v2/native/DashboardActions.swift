import SwiftUI
import UIKit

// Collection cells are hosted by UIKit, outside a SwiftUI scene. Follow
// their own window even when another iPad window stays in the foreground.
@MainActor @Observable
final class DashboardActivity {
    private weak var scene: UIWindowScene?
    private var active = false
    var visible = false
    var isActive: Bool { active && scene?.activationState == .foregroundActive }
    @ObservationIgnored private var observers: [NSObjectProtocol] = []

    isolated deinit { observers.forEach(NotificationCenter.default.removeObserver) }

    func appear(in scene: UIWindowScene?, suspend: @escaping @MainActor () -> Void) {
        visible = true
        guard let scene else { return }
        if self.scene !== scene {
            observers.forEach(NotificationCenter.default.removeObserver)
            observers = []
            if self.scene != nil { suspend() }
            self.scene = scene
            for name in [UIScene.willDeactivateNotification, UIScene.didDisconnectNotification, UIScene.didActivateNotification] {
                observers.append(NotificationCenter.default.addObserver(forName: name, object: scene, queue: .main) {
                    [weak self] _ in
                    MainActor.assumeIsolated {
                        guard let self else { return }
                        self.active = name == UIScene.didActivateNotification
                        if !self.active { suspend() }
                    }
                })
            }
        }
        active = scene.activationState == .foregroundActive
    }
}

extension ArtifactsViewController {
    private var canPresentDashboard: Bool {
        dashboardActivity.visible && dashboardActivity.isActive && viewIfLoaded?.window != nil &&
            presentedViewController == nil && !isBeingDismissed && !isMovingFromParent &&
            (navigationController == nil || navigationController?.topViewController === self) &&
            services?.account?.id == store.account.id
    }

    func cancelDashboardActions() {
        dashboardOpening?.cancel()
        dashboardOpening = nil
        for task in dashboardRefreshes.values { task.cancel() }
        dashboardRefreshes.removeAll()
    }

    func refreshDashboard(_ reading: DashboardReading) {
        guard dashboardActivity.visible, dashboardActivity.isActive, !reading.legacy else { return }
        let id = UUID()
        dashboardRefreshes[id] = Task { [weak self] in
            await reading.load()
            self?.dashboardRefreshes[id] = nil
        }
    }

    func reconcileDashboards() {
        let retained = Set(hidden.visible(pins.pins))
        dashboardReadings = dashboardReadings.filter { _, reading in
            if retained.contains(reading.pin) { return true }
            reading.invalidate()
            return false
        }
    }

    func dashboardReading(_ pin: ArtifactPin) -> DashboardReading? {
        guard pin.dashboardCandidate else { return nil }
        if let reading = dashboardReadings[pin.id], reading.pin == pin, reading.ownsSource {
            return reading.legacy ? nil : reading
        }
        dashboardReadings[pin.id]?.invalidate()
        let reading = DashboardReading(pin, account: store.account.id, services: services, activity: dashboardActivity) { [weak self] in
            guard let self else { return false }
            return self.hidden.visible(self.pins.pins).contains(pin)
        }
        dashboardReadings[pin.id] = reading
        reading.didClassify = { [weak self, weak reading] in
            guard let self, let reading, self.dashboardReadings[pin.id] === reading else { return }
            self.dashboardChanged(pin.id)
        }
        return reading
    }

    // Keep an explicitly chosen frame on this board only. Always request
    // the ordinary picture too, so refreshes still discover changed files.
    func dashboardPinPicture(_ pin: ArtifactPin, traits: UITraitCollection, pixels: CGFloat, shape: PageSnapshots.Shape) -> UIImage? {
        let preview = dashboardReadings[pin.id]
        let picture = pinPictures.picture(pin, traits: traits, pixels: pixels, shape: shape, preview: preview)
        guard let reading = dashboardReadings[pin.id], let frame = reading.frame,
              reading.legacy, reading.approved, reading.ownsSource, let path = pin.gatewayPath else { return picture }
        guard PageSnapshots.shared.lastHash(path: path, context: pinPictures.context(pin)) == frame.hash else {
            reading.frame = nil
            return picture
        }
        guard PagePictureView.fills(frame.image.size, in: shape.size) else { return picture }
        return frame.image
    }

    func createDashboard(_ request: NewTileRequest) {
        guard canPresentDashboard, services?.readOnlyGateway == false,
              services?.bots.contains(where: { $0.id == request.bot.id }) == true,
              pins.pages.contains(where: { $0.id == request.pageId }) else { return }
        let source = request.format
        if source == "jobs" || source == "usage" {
            let name = source == "jobs" ? "Scheduled jobs" : "Token usage"
            let address = "hq-live://\(source)/\(UUID().uuidString.lowercased()).tile.json"
            var pin = ArtifactPin(
                kind: .file, value: address, label: name, profile: request.bot.id, sessionId: "", sessionTitle: "")
            pin.size = request.size
            pin.title = name
            pin.page = request.pageId
            if pins.pin(pin) {
                DashboardReading.allow(pin, account: store.account.id)
                showPage(request.pageId)
            } else {
                PagesHUD.show(PinActions.fullWords, symbol: "exclamationmark.circle", from: self)
            }
            return
        }
        dashboardOpening?.cancel()
        let gateway = services?.gateway
        let destination = dashboardDestination
        dashboardOpening = Task { [weak self] in
            let instructions = try? await DashboardEngine.shared.instructions(source)
            guard !Task.isCancelled, let self, self.canPresentDashboard, let gateway,
                  self.dashboardDestination == destination, self.services?.gateway === gateway,
                  self.pins.pages.contains(where: { $0.id == request.pageId })
            else { return }
            guard let instructions else {
                PagesHUD.show("Dashboard formats unavailable", symbol: "exclamationmark.circle", from: self)
                return
            }
            let words = """
                Create a dashboard tile for \(request.what). \(instructions)
                Design for \(request.size.shapeWords). Return each file as a MEDIA attachment for my review. Do not pin anything or schedule updates.
                """
            self.dashboardDraft(request.bot, words, placement: (request.pageId, request.size))
        }
    }

    func dashboardDraft(_ bot: Bot, _ words: String, placement: (page: String, size: PinTileSize)? = nil) {
        guard let services, !services.readOnlyGateway, let navigation = navigationController,
            services.account?.id == store.account.id,
            services.bots.contains(where: { $0.id == bot.id })
        else { return }
        let chat = services.newChat(for: bot, folder: nil)
        let screen = makeChat(chat)
        (screen as? ChatViewController)?.dashboardPlacement = placement
        screen.hidesBottomBarWhenPushed = true
        AppModel.placeNewChat(screen, on: navigation, stack: navigation.viewControllers + [screen], draft: words)
    }

    func openDashboard(_ reading: DashboardReading) {
        guard canPresentDashboard, reading.ownsSource else { return }
        dashboardOpening?.cancel()
        if !reading.approved { reading.approve(true) }
        let token = reading.generation
        let destination = dashboardDestination
        dashboardOpening = Task { [weak self] in
            if reading.document == nil && !reading.failed { await reading.load() }
            guard !Task.isCancelled, let self, self.canPresentDashboard,
                self.dashboardDestination == destination, self.dashboardReadings[reading.pin.id] === reading,
                reading.authorized(token)
            else { return }
            if reading.legacy { self.openLegacyDashboard(reading.pin) }
            else if reading.document != nil || reading.failed { self.presentDashboard(reading) }
        }
    }

    private func presentDashboard(_ reading: DashboardReading) {
        let pin = reading.pin
        var review: ((String) -> Void)?
        if services?.readOnlyGateway == false, services?.bots.contains(where: { $0.id == pin.profile && !$0.hidden }) == true {
            review = { [weak self] draft in
                guard let self else { return }
                guard let services = self.services, !services.readOnlyGateway,
                    services.account?.id == self.store.account.id, reading.authorized(reading.generation),
                    self.navigationController != nil,
                    let bot = services.bots.first(where: { $0.id == pin.profile && !$0.hidden }),
                    self.pins.pins.contains(where: { $0.id == pin.id && $0.value == pin.value && $0.profile == pin.profile && $0.sessionId == pin.sessionId })
                else {
                    PagesHUD.show("This chat is unavailable. Your draft is still here.", symbol: "exclamationmark.circle", from: self.presentedViewController ?? self)
                    return
                }
                // Fill the local composer in this authorized main-actor turn.
                // An account change during dismissal cannot redirect the draft.
                self.dashboardDraft(bot, draft)
                self.dismiss(animated: true)
            }
        }
        present(UIHostingController(rootView: DashboardReport(reading: reading, review: review)), animated: true)
    }

    func dashboardImage(_ reading: DashboardReading) -> UIImage? {
        guard reading.authorized(reading.generation), let first = reading.document?.cards.first else { return nil }
        let card = DashboardCard(card: first).padding(24).frame(width: 380, height: 380)
            .background(Color.hqGroupedCard)
            .environment(\.colorScheme, traitCollection.userInterfaceStyle == .dark ? .dark : .light)
        let renderer = ImageRenderer(content: card)
        renderer.scale = 2
        return renderer.uiImage
    }

    func dashboardVisibility() -> UIAction? {
        let entries = currentPagePins().filter(\.dashboardCandidate)
        guard !entries.isEmpty else { return nil }
        let show = entries.contains { !DashboardReading.approved($0, account: store.account.id) }
        let action = UIAction(
            title: show ? "Show previews" : "Hide previews", image: UIImage(systemName: show ? "eye" : "eye.slash")
        ) { [weak self] _ in
            guard let self, self.dashboardActivity.isActive else { return }
            for pin in entries where self.currentPagePins().contains(pin) {
                let reading = self.dashboardReading(pin) ?? self.dashboardReadings[pin.id]
                reading?.approve(show)
            }
        }
        action.accessibilityIdentifier = "dashboard.previews"
        return action
    }

    func monitorDashboard() {
        let selected = currentPagePins().compactMap { dashboardReading($0) }.filter(\.approved)
        let page = pins.pages.first { $0.id == pins.currentPage }?.name ?? "Tiles"
        let host = UIHostingController(rootView: DashboardMonitor(name: page, readings: selected, pins: pins))
        // A nonmodal sheet keeps the tab bar and chats available underneath.
        host.modalPresentationStyle = .pageSheet
        if let sheet = host.sheetPresentationController {
            sheet.detents = [.medium(), .large()]
            sheet.selectedDetentIdentifier = .medium
            sheet.hqPreferLargeAtAccessibilitySizes()
            sheet.hqGlassPage()
            sheet.largestUndimmedDetentIdentifier = .medium
            sheet.prefersGrabberVisible = true
        }
        present(host, animated: true)
    }
}

private struct DashboardMonitor: View {
    let name: String
    let readings: [DashboardReading]
    let pins: ArtifactPins
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var textSize
    @State private var report = true
    @State private var removed = Set<String>()

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVGrid(columns: report || textSize.isAccessibilitySize ? [GridItem(.flexible())] : [GridItem(.adaptive(minimum: 155))]) {
                    ForEach(readings.filter { $0.approved && !$0.legacy && !removed.contains($0.pin.id) }, id: \.pin.id)
                    { item in
                        VStack(alignment: .leading) {
                            Text(item.pin.name).font(.hq(.headline)).foregroundStyle(Color.hqLabel)
                            if report, let document = item.document {
                                ForEach(document.cards.indices, id: \.self) { i in
                                    DashboardCard(card: document.cards[i], full: true)
                                }
                                if item.failed { Text("Refresh failed").foregroundStyle(Color.hqRed) }
                            } else {
                                DashboardFace(reading: item, insideMonitor: true).frame(minHeight: 185)
                            }
                        }.padding(10).background(
                            Color(uiColor: HQPalette.sheetCard), in: RoundedRectangle(cornerRadius: 18)
                        )
                        .task(id: report && phase == .active && item.activity.isActive) { if report && phase == .active && item.activity.isActive { await item.watch() } }
                    }
                }.padding()
                if readings.allSatisfy({ !$0.approved || $0.legacy || removed.contains($0.pin.id) }) {
                    ContentUnavailableView("No native cards on this page", systemImage: "rectangle.grid.2x2")
                }
            }
            .background(Color(uiColor: HQPalette.sheetPage))
            .navigationTitle(name).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .primaryAction) { Button(report ? "Grid" : "Report view") { report.toggle() } }
            }
            .onReceive(NotificationCenter.default.publisher(for: ArtifactPins.didChange)) { _ in
                removed = Set(
                    readings.filter { item in
                        !pins.pins.contains(where: {
                            $0.id == item.pin.id && $0.value == item.pin.value && $0.profile == item.pin.profile
                                && $0.page == item.pin.page
                        })
                    }.map { $0.pin.id })
            }
        }
    }
}

// Restrict the batch to completed, non-forwarded MEDIA lines in the selected reply.
// Check identity and contents again after the user reviews the attachments.
extension ChatViewController {
    func dashboardPinAction(_ message: ChatMessage) -> UIAction? {
        guard message.role == .assistant, !message.isStreaming, !message.isPending,
            !message.interrupted, message.error == nil, message.sender == nil,
            let context = mediaContext, MorePages.context?.readOnly != true
        else { return nil }
        let pins = ArtifactPins.of(accountId: context.accountId)
        let words = ChatMenus.copyText(message)
        var paths: [String] = []
        for line in words.split(whereSeparator: \.isNewline) {
            let text = String(line).pgTrim
            guard text.hasPrefix("MEDIA:") else { continue }
            guard let path = MediaTags.value(String(text.dropFirst(6)))?.path,
                path.hasPrefix("/") || path.hasPrefix("~/"), path.utf8.count <= 4096,
                !path.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }),
                [".html", ".htm", ".tile.json"].contains(where: { path.lowercased().hasSuffix($0) }),
                !pins.isPinned(profile: context.profile, value: path), !paths.contains(path)
            else { continue }
            paths.append(path)
        }
        guard (1...12).contains(paths.count) else { return nil }
        let files = paths
        let label = files.count == 1 ? "Add to Tiles" : "Add \(files.count) to Tiles"
        return UIAction(title: label, image: UIImage(systemName: "rectangle.grid.2x2")) { [weak self] _ in
            guard let self else { return }
            let page = self.dashboardPlacement?.page ?? pins.currentPage
            let name = pins.pages.first { $0.id == page }?.name ?? "Main"
            let alert = UIAlertController(
                title: "Add to \(name)?", message: files.joined(separator: "\n"), preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
            alert.addAction(
                UIAlertAction(title: label, style: .default) { [weak self] _ in
                    guard let self, self.mediaContext == context, MorePages.context?.readOnly != true,
                        self.session.messages.contains(message), pins.pages.contains(where: { $0.id == page })
                    else { return }
                    let additions = files.map { path in
                        var pin = ArtifactPin(
                            kind: .file, value: path, label: (path as NSString).lastPathComponent,
                            profile: context.profile, sessionId: context.storedSessionId ?? "",
                            sessionTitle: self.session.title)
                        pin.page = page
                        pin.size = self.dashboardPlacement?.size
                        return pin
                    }
                    let saved = pins.pinDashboard(additions)
                    if saved {
                        for pin in additions { DashboardReading.allow(pin, account: context.accountId) }
                        self.dashboardPlacement = nil
                    }
                    PagesHUD.show(
                        saved ? "Added to \(name)" : "Check available space in Tiles",
                        symbol: saved ? "checkmark" : "exclamationmark.circle", from: self)
                })
            self.present(alert, animated: true)
        }
    }
}
