import SwiftUI
import UIKit

// The card above the message box when a Bot needs an app: one tap opens the sign-in, and the Bot carries on by itself.
// Hermes' own request (`ConnectionAsk`) and a sign-in link a Bot wrote in its newest reply share the card.
// The desktop app draws the same card in src/components/ConnectionCard.tsx.

@MainActor @Observable final class ConnectionCardModel {
    struct Link: Equatable, Identifiable {
        var url: URL
        var slug: String?
        var id: String { url.absoluteString }
    }

    private(set) var ask: ConnectionAsk?
    private(set) var links: [Link] = []
    private(set) var sending = false
    var locked = false
    var setup: String?
    var error: String?
    @ObservationIgnored var answer: ((ConnectionAsk, ConnectionAsk.Answer) async throws -> Void)?
    @ObservationIgnored var finishedLinks: (() -> Void)?
    @ObservationIgnored var openApps: (() -> Void)?
    @ObservationIgnored var window: (() -> UIWindow?)?
    @ObservationIgnored private var browser: (any NousBrowser)?
    @ObservationIgnored private var browsing: String?
    let bot: String

    // The person's own tap, kept when they leave the chat and come back. A link that arrives after the tap opens by
    // itself; a link that arrives without one never does.
    private static var wanted: Set<String> = []
    private static var opened: Set<String> = []
    private(set) var wants: Set<String> = []

    init(bot: String) { self.bot = bot }

    var isEmpty: Bool { ask == nil && links.isEmpty }

    /// True when what the card draws changed.
    @discardableResult
    func show(ask next: ConnectionAsk?, links nextLinks: [Link]) -> Bool {
        let before = (ask, links)
        if ask?.id != next?.id { setup = nil; error = nil }
        if ask != next { ask = next }
        let rows = next == nil ? nextLinks : []
        if links != rows { links = rows }
        for target in next?.targets ?? [] {
            if target.finished || target.failed { want(target, false) }
            // A missing value sends the row back to its fields.
            if wantsNow(target), target.state == .pending, !target.fields.isEmpty, target.detail?.hasPrefix("waiting for ") == true {
                want(target, false)
                setup = target.name
            }
            if wantsNow(target), target.state == .initiated, let url = target.link, !Self.opened.contains(url.absoluteString) { open(target, url) }
        }
        refreshWants()
        // The gateway saw the sign-in finish: its page goes.
        if let browsing, next?.targets.contains(where: { $0.link?.absoluteString == browsing && $0.state == .initiated }) != true,
           !links.contains(where: { $0.id == browsing }) { closeBrowser() }
        return before.0 != ask || before.1 != links
    }

    func waiting(_ target: ConnectionAsk.Target) -> Bool {
        target.state == .initiated && target.link.map { Self.opened.contains($0.absoluteString) } == true
    }
    func working(_ target: ConnectionAsk.Target) -> Bool {
        wants.contains(target.name) && !target.finished && !target.failed && !waiting(target)
    }
    func waiting(_ link: Link) -> Bool { wants.contains(link.id) }

    func start(_ target: ConnectionAsk.Target, env: [String: String] = [:]) {
        if target.state == .initiated, let url = target.link { return open(target, url) }
        if target.failed { return send(target, .retry(target.name)) }
        if !target.fields.isEmpty, setup != target.name { setup = target.name; return }
        send(target, .approve(target.name, env: env))
    }

    func skip(_ target: ConnectionAsk.Target) {
        want(target, false)
        closeBrowser()
        run(.skip(target.name))
    }

    func proceed() { run(.proceed) }

    func open(_ link: Link) {
        guard browse(link.url, then: nil) else { return }
        Self.opened.insert(link.id)
        refreshWants()
    }

    func done() {
        closeBrowser()
        finishedLinks?()
    }

    private func send(_ target: ConnectionAsk.Target, _ answer: ConnectionAsk.Answer) {
        want(target, true)
        setup = nil
        run(answer) { [weak self] in self?.want(target, false) }
    }

    private func run(_ value: ConnectionAsk.Answer, failed: (() -> Void)? = nil) {
        guard let ask, let answer, !sending else { return }
        sending = true
        error = nil
        Task { [weak self] in
            do { try await answer(ask, value) } catch {
                failed?()
                self?.error = error.localizedDescription
            }
            self?.sending = false
        }
    }

    private func open(_ target: ConnectionAsk.Target, _ url: URL) {
        guard let ask else { return }
        Self.opened.insert(url.absoluteString)
        want(target, true)
        // Closing the page is the moment the sign-in usually finished: Hermes reads the account now.
        browse(url) { [weak self] in
            guard let self, let answer = self.answer else { return }
            Task { try? await answer(ask, .wake) }
        }
    }

    @discardableResult
    private func browse(_ url: URL, then closed: (() -> Void)?) -> Bool {
        closeBrowser()
        let sheet = ManagedSignInBrowser.make(window?(), false)
        browser = sheet
        browsing = url.absoluteString
        let shown = sheet.open(url) { [weak self] in
            self?.browser = nil
            self?.browsing = nil
            closed?()
        }
        if !shown {
            closeBrowser()
            error = String(localized: "Couldn’t open the sign-in page. Try again.")
        }
        return shown
    }

    private func closeBrowser() {
        browser?.close()
        browser = nil
        browsing = nil
    }

    private func key(_ name: String) -> String { "\(ask?.id ?? "")|\(name)" }
    private func wantsNow(_ target: ConnectionAsk.Target) -> Bool { Self.wanted.contains(key(target.name)) }
    private func want(_ target: ConnectionAsk.Target, _ on: Bool) {
        if on { Self.wanted.insert(key(target.name)) } else { Self.wanted.remove(key(target.name)) }
        refreshWants()
    }
    private func refreshWants() {
        let next = Set((ask?.targets ?? []).filter(wantsNow).map(\.name)).union(links.map(\.id).filter(Self.opened.contains))
        if next != wants { wants = next }
    }
}

struct ConnectionCardView: View {
    @Bindable var model: ConnectionCardModel
    @State private var values: [String: String] = [:]

    private var single: Bool { (model.ask?.targets.count ?? model.links.count) == 1 }

    var body: some View {
        VStack(alignment: .leading, spacing: dp(14)) {
            if let ask = model.ask {
                if ask.targets.isEmpty {
                    directory(ask)
                } else {
                    if !single {
                        Text("\(model.bot) needs \(ask.targets.count) apps for this").font(Font.hq(.headline)).foregroundStyle(Color.hqLabel)
                            .accessibilityAddTraits(.isHeader)
                    }
                    ForEach(ask.targets) { row($0) }
                    if !single {
                        Button(ask.open.count > 1 ? "Continue without them" : "Continue without it") { model.proceed() }
                            .buttonStyle(HQButtonStyle(.secondary, size: .large, onCard: true, fullWidth: true))
                            .accessibilityIdentifier("connection-card.continue")
                    }
                }
            } else {
                ForEach(model.links) { link($0) }
                if !single, model.links.contains(where: model.waiting) { finished }
            }
            if let error = model.error {
                Text(error).font(Font.hq(.subheadline)).foregroundStyle(Color.hqRed).fixedSize(horizontal: false, vertical: true)
            }
        }
        .disabled(model.locked || model.sending)
        .padding(dp(16))
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.hqGroupedCard, in: shape)
        .overlay(shape.strokeBorder(Color.hqStroke, lineWidth: 1))
        .shadow(color: .black.opacity(0.08), radius: 12, y: 4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("connection-card")
    }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: HQShape.radius(22, .card), style: .continuous) }

    // MARK: An app Hermes asked for

    @ViewBuilder private func row(_ target: ConnectionAsk.Target) -> some View {
        let waiting = model.waiting(target), working = model.working(target), setup = model.setup == target.name && !working && !waiting
        let words = Self.words(target, bot: model.bot, waiting: waiting, working: working)
        VStack(alignment: .leading, spacing: dp(12)) {
            HStack(spacing: dp(12)) {
                AppLogo(slug: target.name, name: Self.name(target), size: dp(40))
                copy(words.title, words.detail, alert: target.failed, provider: target.kind == "connector" ? "Via Nous" : target.kind == "mcp" ? "Via Bot server" : nil)
                if target.state == .connected {
                    Image(systemName: "checkmark").foregroundStyle(Color.hqGreen).accessibilityHidden(true)
                } else if waiting || working {
                    ProgressView()
                } else if !single, !target.finished, !setup {
                    Button(verb(target)) { model.start(target) }.hqRowActionButtonStyle()
                        .accessibilityLabel("\(Text(verb(target))) \(Self.name(target))")
                        .accessibilityIdentifier("connection-card.connect-\(target.name)")
                }
            }
            if !target.finished {
                if target.state == .pending, let launch = target.launch {
                    Text(verbatim: launch).font(.system(.footnote, design: .monospaced)).foregroundStyle(Color.hqLabel2)
                        .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                }
                if let warning = target.warning {
                    Text(verbatim: warning).font(Font.hq(.subheadline)).foregroundStyle(Color.hqRed).fixedSize(horizontal: false, vertical: true)
                }
                if setup { fields(target) }
                if single || waiting || working || setup {
                    HStack(spacing: dp(10)) {
                        Button(waiting || working || setup ? "Cancel" : "Not now") {
                            if setup { model.setup = nil } else { model.skip(target) }
                        }
                        .buttonStyle(HQButtonStyle(.secondary, size: .large, onCard: true, fullWidth: true))
                        .accessibilityIdentifier("connection-card.skip-\(target.name)")
                        if waiting {
                            Button("Open again") { model.start(target) }
                                .buttonStyle(HQButtonStyle(.secondary, size: .large, onCard: true, fullWidth: true))
                                .accessibilityIdentifier("connection-card.again-\(target.name)")
                        } else if !working {
                            Button(verb(target, setup: setup)) {
                                let env = Dictionary(uniqueKeysWithValues: target.fields.map { ($0.name, values[$0.name] ?? $0.value) })
                                model.start(target, env: setup ? env : [:])
                                if setup { values = [:] }
                            }
                            .buttonStyle(HQButtonStyle(.primary, size: .large, fullWidth: true))
                            .disabled(setup && target.fields.contains { $0.required && (values[$0.name] ?? $0.value).trimmingCharacters(in: .whitespaces).isEmpty })
                            .accessibilityIdentifier("connection-card.connect-\(target.name)")
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private func fields(_ target: ConnectionAsk.Target) -> some View {
        if let words = target.instructions {
            Text(verbatim: words).font(Font.hq(.subheadline)).foregroundStyle(Color.hqLabel2).fixedSize(horizontal: false, vertical: true)
        }
        ForEach(target.fields) { field in
            VStack(alignment: .leading, spacing: dp(6)) {
                Text(verbatim: field.prompt).font(Font.hq(.subheadline)).foregroundStyle(Color.hqLabel)
                let text = Binding(get: { values[field.name] ?? field.value }, set: { values[field.name] = $0 })
                Group {
                    if field.secret { SecureField(field.prompt, text: text) } else { TextField(field.prompt, text: text) }
                }
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(.horizontal, dp(12)).frame(minHeight: 44)
                .background(Color.hqFill3, in: RoundedRectangle(cornerRadius: HQShape.radius(12, .field), style: .continuous))
                .accessibilityIdentifier("connection-card.field-\(field.name)")
            }
        }
    }

    // MARK: A link in the Bot's reply

    @ViewBuilder private func link(_ link: ConnectionCardModel.Link) -> some View {
        let waiting = model.waiting(link), name = link.slug.map(Self.name)
        VStack(alignment: .leading, spacing: dp(12)) {
            HStack(spacing: dp(12)) {
                AppLogo(slug: link.slug ?? "composio", name: name ?? "Composio", size: dp(40))
                copy(waiting ? name.map { "Finish signing in to \($0)" } ?? "Finish signing in in your browser"
                        : name.map { "Connect \($0)" } ?? "Connect your app",
                     waiting ? "Come back here when you’re done." : "\(model.bot) needs this to continue.", provider: "Via Composio")
                if !single {
                    Button(waiting ? "Open again" : "Connect") { model.open(link) }.hqRowActionButtonStyle()
                }
            }
            if single {
                HStack(spacing: dp(10)) {
                    if waiting {
                        Button("Open again") { model.open(link) }
                            .buttonStyle(HQButtonStyle(.secondary, size: .large, onCard: true, fullWidth: true))
                        finished
                    } else {
                        Button("Connect") { model.open(link) }
                            .buttonStyle(HQButtonStyle(.primary, size: .large, fullWidth: true))
                            .accessibilityIdentifier("connection-card.connect-link")
                    }
                }
            }
        }
    }

    private var finished: some View {
        Button("I’m done") { model.done() }
            .buttonStyle(HQButtonStyle(.primary, size: .large, fullWidth: true))
            .accessibilityIdentifier("connection-card.done")
    }

    // MARK: "Pick your apps"

    @ViewBuilder private func directory(_ ask: ConnectionAsk) -> some View {
        copy("Connect your apps", ask.suggested.isEmpty
            ? "Choose the apps \(model.bot) can use, then continue."
            : "\(model.bot) suggests \(ask.suggested.map(Self.name).formatted(.list(type: .and))).")
        HStack(spacing: dp(10)) {
            Button("Continue") { model.proceed() }
                .buttonStyle(HQButtonStyle(.secondary, size: .large, onCard: true, fullWidth: true))
                .accessibilityIdentifier("connection-card.continue")
            Button("Connect Apps") { model.openApps?() }
                .buttonStyle(HQButtonStyle(.primary, size: .large, fullWidth: true))
                .accessibilityIdentifier("connection-card.apps")
        }
    }

    // MARK: Words

    private func copy(_ title: LocalizedStringKey, _ detail: LocalizedStringKey?, alert: Bool = false, provider: LocalizedStringKey? = nil) -> some View {
        VStack(alignment: .leading, spacing: dp(2)) {
            Text(title).font(Font.hq(.body, weight: .semibold)).foregroundStyle(Color.hqLabel)
            if let provider { Text(provider).font(Font.hq(.subheadline, weight: .medium)).foregroundStyle(Color.hqLabel2) }
            if let detail {
                Text(detail).font(Font.hq(.subheadline)).foregroundStyle(alert ? Color.hqRed : Color.hqLabel2)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func verb(_ target: ConnectionAsk.Target, setup: Bool = false) -> LocalizedStringKey {
        if target.failed { return "Try again" }
        if !target.fields.isEmpty, !setup { return "Set up" }
        switch target.action {
        case .enable: return "Turn on"
        case .disable: return "Turn off"
        case .remove: return "Remove"
        case .reconnect where target.signsIn: return "Reconnect"
        default: return target.signsIn ? "Connect" : "Install"
        }
    }

    static func name(_ slug: String) -> String {
        AppDirectory.name(slug.replacingOccurrences(of: "_", with: "-"), index: ConnectAppsList.index, slugs: ConnectAppsList.slugs)
    }
    static func name(_ target: ConnectionAsk.Target) -> String { target.title ?? name(target.name) }

    static func words(_ target: ConnectionAsk.Target, bot: String, waiting: Bool, working: Bool) -> (title: LocalizedStringKey, detail: LocalizedStringKey?) {
        let name = name(target)
        if target.state == .connected { return (target.signsIn ? "\(name) connected" : "\(name) is ready", nil) }
        if target.state == .skipped { return ("\(name)", "Skipped") }
        if target.state == .expired { return ("\(name) didn’t connect", "The sign-in took too long. Try again.") }
        if target.state == .failed { return ("\(name) didn’t connect", target.detail.map { "\($0)" } ?? "Check the account and try again.") }
        if waiting { return ("Finish signing in to \(name)", "\(bot) will continue when you’re done.") }
        if working { return ("Setting up \(name)…", "\(bot) will continue when it’s ready.") }
        if target.action == .reconnect { return ("Sign in to \(name) again", "Your sign-in expired.") }
        let detail: LocalizedStringKey = !target.fields.isEmpty ? "Needs a one-time setup."
            : target.about.map { "\($0)" } ?? "\(bot) needs this to continue."
        switch target.action {
        case .enable: return ("Turn on \(name)", detail)
        case .disable: return ("Turn off \(name)", detail)
        case .remove: return ("Remove \(name)", detail)
        default: return (target.signsIn ? "Connect \(name)" : "Install \(name)", detail)
        }
    }
}

// MARK: - The chat's side

/// Keeps one chat's card in step with its session. The chat screen owns it and asks it to `sync` when anything changed.
@MainActor final class ChatConnectionCard {
    private weak var chat: ChatViewController?
    private weak var session: LiveChatSession?
    private let model: ConnectionCardModel
    private var host: UIHostingController<ConnectionCardView>?
    private var expiry: Task<Void, Never>?
    private var read: (key: String, links: [ConnectionCardModel.Link]) = ("", [])

    init(chat: ChatViewController, session: LiveChatSession) {
        self.chat = chat
        self.session = session
        model = ConnectionCardModel(bot: chat.botName)
        model.window = { [weak chat] in chat?.view.window }
        model.answer = { [weak self] ask, answer in
            guard let session = self?.session else { return }
            try await session.answerConnection(ask, answer)
        }
        model.finishedLinks = { [weak self] in
            self?.session?.send(String(localized: "I finished signing in. Please continue."))
        }
        model.openApps = { [weak self] in self?.openApps() }
    }

    isolated deinit { expiry?.cancel() }

    func sync() {
        guard let chat, let session else { return }
        let ask = session.connectionAsk
        model.locked = chat.gatewayLocked
        let changed = model.show(ask: ask, links: ask == nil && session.prompts.isEmpty && !session.isRunning ? links(session) : [])
        expiry?.cancel()
        if let deadline = ask?.deadline {
            expiry = Task { [weak self] in
                try? await Task.sleep(for: .seconds(max(0, deadline.timeIntervalSinceNow) + 0.5))
                if !Task.isCancelled { self?.sync() }
            }
        }
        if model.isEmpty {
            guard let host else { return }
            self.host = nil
            host.willMove(toParent: nil)
            chat.setConnectionCard(nil)
            host.removeFromParent()
        } else if host == nil {
            let card = UIHostingController(rootView: ConnectionCardView(model: model))
            card.sizingOptions = .intrinsicContentSize
            card.safeAreaRegions = []
            card.view.backgroundColor = .clear
            card.view.clipsToBounds = false
            host = card
            chat.addChild(card)
            chat.setConnectionCard(card.view)
            card.didMove(toParent: chat)
            UIAccessibility.post(notification: .layoutChanged, argument: card.view)
        } else if changed {
            chat.connectionCardResized()
        }
    }

    /// The newest reply's own sign-in links, until something newer is said.
    private func links(_ session: LiveChatSession) -> [ConnectionCardModel.Link] {
        guard let last = session.messages.last(where: { $0.role == .user || $0.role == .assistant }), last.role == .assistant, !last.isStreaming else { return [] }
        let key = "\(last.id)|\(last.revision)"
        if read.key != key {
            read = (key, AppDirectory.signInLinks(last.plainText, index: ConnectAppsList.index, slugs: ConnectAppsList.slugs).map { .init(url: $0.url, slug: $0.slug) })
        }
        return read.links
    }

    private func openApps() {
        guard let chat, let session, let services = M2Wiring.model else { return }
        let page = ConnectAppsScreens.makeDirectory(services: services, profile: session.profile)
        page.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak page] _ in page?.dismiss(animated: true) })
        chat.present(UINavigationController(rootViewController: page), animated: true)
    }
}

extension LiveChatSession {
    /// The app this chat's Bot waits for, if one is open.
    var connectionAsk: ConnectionAsk? {
        guard let link = promptLink else { return nil }
        return link.center?.connections.ask(for: link.sessionIds)
    }

    func answerConnection(_ ask: ConnectionAsk, _ answer: ConnectionAsk.Answer) async throws {
        guard let session = promptLink?.sessionIds.first(where: { promptLink?.center?.connections.ask(for: [$0])?.id == ask.id }),
              let call = ask.call(answer, session: session, profile: profileParam) else {
            if answer == .wake { return }
            throw PromptAnswerError(message: String(localized: "This request is no longer pending."), offline: false)
        }
        _ = try await client.call(call.method, call.params)
    }

    /// "Google Calendar connected": the card's one line in the chat once it is over.
    func appendConnectedNotice(_ names: [String]) {
        guard !names.isEmpty else { return }
        localCounter += 1
        let id = "local-notice-connected-\(localCounter)"
        let text = String(localized: "\(names.formatted(.list(type: .and))) connected")
        // The Bot is still in the middle of its reply, so the note belongs above it.
        let running = messages.last.map { $0.role == .assistant && $0.isStreaming } ?? false
        insertMessage(ChatMessage(id: id, role: .system, parts: [.text(text)], timestamp: Date(), rowId: nil),
                      at: messages.count - (running ? 1 : 0))
        var meta = MessageMeta()
        meta.systemNotice = true
        meta.serverRowSpan = 0
        metaById[id] = meta
        scheduleFlush()
    }
}
