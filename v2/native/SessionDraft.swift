import UIKit

extension SessionsViewController {
    /// A list selection or a restored chat takes precedence over the initial iPad draft.
    func showSessionDraftIfNeeded() {
        guard let tabs = tabBarController as? MainTabController, let split = tabs.split, split.isDouble,
              let navigation = navigationController, navigation.topViewController === self,
              tabs.selectedViewController === navigation, viewIfLoaded?.window != nil,
              split.detailIsEmpty || split.origin !== navigation else { return }
        // A pending deep link or launch restore owns the pane until its lists settle.
        if case .awaiting(_, let until) = tabs.launchChatWatch, Date() < until { return }
        openSessionDraft(automatic: true)
    }

    @discardableResult
    func openSessionDraft(automatic: Bool = false) -> Bool {
        guard let navigation = navigationController, let app = organizer?.services as? AppModel,
              let store, !store.account.isOpenClaw else { return false }
        guard MainChatBot.canStart(in: app), !store.readOnlyGateway else { return true }
        let bots = MainChatBot.choices(in: app)
        guard !bots.isEmpty else { return true }
        let picked = pickedBot.flatMap { id in bots.first { $0.id == id } }
        let bot = picked ?? MainChatBot.resolve(in: app)
        let projects = store.effectiveProjects
        let key = projects.count == 1 ? projects.first : nil
        // Preserve the explicit project route, including its own default Bot and setup.
        if !automatic, let key, key != SessionProjects.homeKey {
            organizer?.newChat(inProject: key, profile: picked?.id)
            return true
        }
        let draft = SessionDraft(app: app, store: store)
        guard let screen = draft.screen(bot: bot, project: key) else { return false }
        screen.hidesBottomBarWhenPushed = true
        screen.navigationItem.largeTitleDisplayMode = .never
        if !automatic { Haptics.play(.soft) }
        navigation.pushViewController(screen, animated: !automatic && !HQMotion.reduced)
        return true
    }
}

/// Owned by this draft only. Changing a target opens its own local draft through the
/// normal chat factory, including that profile's attachments and project defaults.
@MainActor final class SessionDraft {
    private weak var app: AppModel?
    private weak var store: SessionStore?
    private weak var host: UIViewController?
    private var projects: SessionsOrganizer?
    /// The model and thinking chosen in this draft, kept when only its project changes.
    private var picked: [String: JSONValue] = [:]

    init(app: AppModel, store: SessionStore) {
        self.app = app
        self.store = store
    }

    private var current: AppModel? {
        guard let app, let store, store === app.sessionStore, store.account.id == app.account?.id,
              !store.readOnlyGateway, MainChatBot.canStart(in: app),
              let host, host.navigationController?.topViewController === host,
              host.viewIfLoaded?.window != nil else { return nil }
        if let chat = host as? ChatViewController {
            guard chat.isWaitingForSessionDraft, !chat.isNamingChat else { return nil }
        }
        return app
    }

    func screen(bot: Bot?, project: String?) -> UIViewController? {
        if let bot {
            if let project, let store, let folder = BotChatProject.startFolder(project, profile: bot.id, store: store) {
                return chat(bot, folder: folder, start: store.projectNewChat(project).createParams)
            }
            return chat(bot, folder: nil, start: [:])
        }
        // Ask Every Time and unavailable saved Bots have no send target until a choice is made.
        let picker = UIViewController()
        host = picker
        picker.title = "New Chat"
        picker.view.backgroundColor = HQPalette.panePage
        var config = UIButton.Configuration.plain()
        config.title = "Choose a Bot"
        config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
            var outgoing = incoming
            outgoing.font = HQFont.preferred(.title2).pagesWeight(.semibold)
            return outgoing
        }
        config.image = UIImage(systemName: "chevron.down", withConfiguration: UIImage.SymbolConfiguration(textStyle: .subheadline))
        config.imagePlacement = .trailing
        config.imagePadding = 8
        config.baseForegroundColor = HQPalette.label
        let button = SessionBotButton(configuration: config)
        button.accessibilityIdentifier = "chat.start.bot"
        button.showsMenuAsPrimaryAction = true
        button.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [self, weak button] done in
            done(botMenu(from: button)?.children ?? [])
        }])
        button.translatesAutoresizingMaskIntoConstraints = false
        picker.view.addSubview(button)
        let area = picker.view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            button.centerXAnchor.constraint(equalTo: area.centerXAnchor),
            button.centerYAnchor.constraint(equalTo: area.centerYAnchor),
            button.widthAnchor.constraint(lessThanOrEqualTo: area.widthAnchor, constant: -32),
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
        return picker
    }

    private func chat(_ bot: Bot, folder: String?, start: [String: JSONValue]) -> ChatViewController? {
        guard let app, let model = app.startChat(for: bot, folder: folder, start: start),
              let screen = app.makeChatScreen(model) as? ChatViewController else { return nil }
        // Show what the chat will start with, not the Bot's default.
        if let live = model as? LiveChatSession { Self.show(start, on: live) }
        host = screen
        screen.sessionDraft = self
        return screen
    }

    static func show(_ start: [String: JSONValue], on live: LiveChatSession) {
        var state = live.menus.modelState
        if let model = start["model"]?.nonEmptyString {
            state.model = model
            state.provider = start["provider"]?.string ?? ""
        }
        if let effort = start["reasoning_effort"]?.nonEmptyString { state.reasoningEffort = effort }
        if state != live.menus.modelState { live.modelState = state }
    }

    /// A change made in the draft gave it a chat on the gateway, whose settings are the ones to keep.
    static func choices(on live: LiveChatSession, earlier: [String: JSONValue]) -> [String: JSONValue] {
        guard live.storedSessionId != nil else { return earlier }
        let state = live.menus.modelState
        return ProjectNewChat(provider: state.provider, model: state.model, reasoning: state.reasoningEffort).createParams
    }

    /// The person's own choice wins over the project's. A provider never outlives its model.
    static func merge(_ picked: [String: JSONValue], into start: [String: JSONValue]) -> [String: JSONValue] {
        var out = start
        if picked["model"] != nil { out["provider"] = nil }
        return out.merging(picked) { _, choice in choice }
    }

    func botMenu(from button: SessionBotButton?) -> UIMenu? {
        guard let app = current else { return nil }
        let bots = MainChatBot.choices(in: app)
        let chat = host as? ChatViewController
        let profile = chat?.session.profile
        let project = chat?.sessionProject?.key
        return UIMenu(children: bots.map { bot in
            let id = bot.id
            let action = UIAction(title: bot.name, state: id == profile ? .on : .off) { [weak self, weak button] _ in
                guard id != profile else { return }
                button?.afterMenu { [weak self] in
                    guard let self, let app = self.current, let store = self.store,
                          let bot = MainChatBot.choices(in: app).first(where: { $0.id == id }) else { return }
                    self.replace(SessionDraft(app: app, store: store).screen(bot: bot, project: project))
                }
            }
            action.accessibilityIdentifier = "chat.start.bot." + id
            if bots.contains(where: { $0.name == bot.name && $0.id != id }) { action.subtitle = id }
            return action
        })
    }

    func chooseProject() {
        guard let app = current, let chat = host as? ChatViewController, chat.presentedViewController == nil else { return }
        let picker = SessionsOrganizer(host: chat, services: app, sessionsServices: app)
        projects = picker
        picker.selectDraftProject(profile: chat.session.profile) { [weak self] profile, folder, start in
            guard let self, let app = self.current, let store = self.store,
                  let bot = MainChatBot.choices(in: app).first(where: { $0.id == profile }) else { return }
            let next = SessionDraft(app: app, store: store)
            if let live = (self.host as? ChatViewController)?.session as? LiveChatSession, live.profile == profile {
                next.picked = Self.choices(on: live, earlier: self.picked)
            }
            self.replace(next.chat(bot, folder: folder, start: Self.merge(next.picked, into: start)))
        }
    }

    private func replace(_ next: UIViewController?) {
        guard let next, let host, let navigation = host.navigationController, navigation.topViewController === host else { return }
        next.hidesBottomBarWhenPushed = host.hidesBottomBarWhenPushed
        next.navigationItem.largeTitleDisplayMode = .never
        navigation.setViewControllers(Array(navigation.viewControllers.dropLast()) + [next], animated: false)
    }
}

extension SessionDraft {
    static func projectButton(_ name: String, choose: @escaping () -> Void) -> UIButton {
        var config = UIButton.Configuration.plain()
        config.title = name
        config.image = UIImage(systemName: "folder", withConfiguration: UIImage.SymbolConfiguration(textStyle: .subheadline))
        config.imagePadding = 6
        config.baseForegroundColor = ChatPalette.label2
        config.titleLineBreakMode = .byTruncatingTail
        let button = UIButton(configuration: config)
        button.accessibilityLabel = "Choose a Project"
        button.accessibilityValue = name == button.accessibilityLabel ? nil : name
        button.accessibilityIdentifier = "chat.start.project"
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        button.addAction(UIAction { _ in choose() }, for: .touchUpInside)
        return button
    }
}

/// Keep the button in its window until UIKit finishes dismissing its menu. Removing
/// the presenter during that animation can strand the transition with the keyboard up.
final class SessionBotButton: UIButton {
    private var presentingMenu = false
    private var selection: (() -> Void)?

    func afterMenu(_ action: @escaping () -> Void) {
        if presentingMenu { selection = action } else { action() }
    }

    override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, willDisplayMenuFor configuration: UIContextMenuConfiguration,
                                         animator: (any UIContextMenuInteractionAnimating)?) {
        super.contextMenuInteraction(interaction, willDisplayMenuFor: configuration, animator: animator)
        presentingMenu = true
    }

    override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, willEndFor configuration: UIContextMenuConfiguration,
                                         animator: (any UIContextMenuInteractionAnimating)?) {
        super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
        let finish = { [weak self] in
            guard let self else { return }
            self.presentingMenu = false
            let action = self.selection
            self.selection = nil
            action?()
        }
        if let animator { animator.addCompletion(finish) } else { finish() }
    }
}
