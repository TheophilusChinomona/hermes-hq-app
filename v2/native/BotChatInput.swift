import UIKit

/// Search and the Main Bot launcher share one bar. Chat opens the real composer.
class BotChatInput: PhonePageInput {
    private weak var services: (any AppServices)?
    private let picker = UIButton(type: .system)
    private let launch = UIButton(type: .system)
    private let title = UILabel()
    private let chatIcon = UIImageView(image: UIImage(systemName: "ellipsis.bubble"))
    private var searchPlaceholder: String
    var showsLauncher: Bool { !launch.isHidden }
    private var recipient: String?

    convenience init(services: any AppServices) {
        self.init(page: .bots, placeholder: "Find a bot or group", action: "Open first chat", services: services)
    }

    init(page: QuickActionPage, placeholder: String, action: String = "Open first result",
         services: (any AppServices)? = nil) {
        self.services = services
        searchPlaceholder = placeholder
        super.init(id: page.rawValue + ".search", placeholder: placeholder, action: action, search: true)
        launch.isHidden = true
        picker.accessibilityIdentifier = page.rawValue + ".mainBot"
        picker.accessibilityLabel = "Main Bot"
        picker.showsMenuAsPrimaryAction = true
        picker.menu = UIMenu(title: "Main Bot", children: [
            UIDeferredMenuElement.uncached { [weak self] done in done(self?.options(save: true) ?? []) }
        ])
        picker.tintColor = ChatPalette.label2
        picker.setImage(UIImage(systemName: "person.2", withConfiguration:
            UIImage.SymbolConfiguration(pointSize: 17, weight: .medium)), for: .normal)
        launch.accessibilityIdentifier = page.rawValue + ".openChat"
        launch.addTarget(self, action: #selector(openBotChat), for: .touchUpInside)
        title.textColor = ChatPalette.label2
        title.adjustsFontSizeToFitWidth = true
        title.minimumScaleFactor = 0.8
        title.lineBreakMode = .byTruncatingTail
        chatIcon.tintColor = ChatPalette.label
        chatIcon.contentMode = .center
        chatIcon.preferredSymbolConfiguration = .init(pointSize: 20, weight: .medium)
        launch.addSubview(title)
        launch.addSubview(chatIcon)
        addSubview(launch)
        for name in [MainChatBot.didChange, SessionStrip.listChanged] {
            NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: name, object: nil)
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard !launch.isHidden else { return }
        let left = picker.convert(picker.bounds, to: self).maxX
        launch.frame = CGRect(x: left, y: 0, width: max(0, bounds.width - currentSideInset - left), height: bounds.height)
        let trailing = primaryView.convert(primaryView.bounds, to: launch)
        chatIcon.frame = trailing.insetBy(dx: 3, dy: 3)
        title.font = textView.font
        title.frame = CGRect(x: 0, y: 0, width: max(0, trailing.minX - 3), height: bounds.height)
    }

    private func options(save: Bool) -> [UIMenuElement] {
        guard let services, let account = services.account?.id, MainChatBot.canStart(in: services) else { return [] }
        let selected = save ? MainChatBot.resolve(in: services)?.id : nil
        let bots = MainChatBot.choices(in: services)
        var items: [UIMenuElement] = bots.map { bot in
            let id = bot.id
            let action = UIAction(title: bot.name, state: selected == id ? .on : .off) { [weak self] _ in
                guard let self, let services = self.services, services.account?.id == account,
                      MainChatBot.canStart(in: services), self.showsLauncher || self.restingAction != .chat,
                      let current = MainChatBot.choices(in: services).first(where: { $0.id == id }) else { return }
                if save { MainChatBot.set(current, in: services) } else { self.openPrimaryChat(current) }
            }
            if bots.contains(where: { $0.name == bot.name && $0.id != id }) { action.subtitle = id }
            return action
        }
        if save {
            let ask = UIAction(title: "Ask Every Time", state: MainChatBot.asks(in: services) ? .on : .off) { [weak self] _ in
                guard let services = self?.services, services.account?.id == account else { return }
                MainChatBot.askEveryTime(in: services)
            }
            items.append(UIMenu(options: .displayInline, children: [ask]))
        }
        return items
    }

    @objc private func openBotChat() {
        guard let services, MainChatBot.canStart(in: services), !launch.isHidden else { return }
        if let bot = MainChatBot.resolve(in: services), bot.id == recipient {
            openPrimaryChat(bot)
        } else {
            RowMoreMenu.open(UIMenu(title: "Chat with", children: options(save: false)), from: launch)
        }
    }

    /// Use the same account, recipient and picker as the resting launcher.
    /// A missing recipient must never silently start a different conversation.
    func toolbarActions() -> [UIMenuElement] {
        guard restingAction != .chat, let services, let account = services.account?.id,
              MainChatBot.canStart(in: services), !MainChatBot.choices(in: services).isEmpty else { return [] }
        let open: UIMenuElement
        let icon = UIImage(systemName: "ellipsis.bubble")
        if let bot = MainChatBot.resolve(in: services) {
            let id = bot.id
            let action = UIAction(title: "Chat with \(recipientName(bot, in: services))", image: icon) { [weak self] _ in
                guard let self, let services = self.services, services.account?.id == account,
                      MainChatBot.canStart(in: services), let current = MainChatBot.resolve(in: services),
                      current.id == id else { return }
                self.openPrimaryChat(current)
            }
            action.accessibilityIdentifier = "bots.openChat"
            open = action
        } else {
            open = UIMenu(title: "Chat with…", image: icon, children: options(save: false))
        }
        let main = UIMenu(title: "Main Bot", image: UIImage(systemName: "person.2"), children: options(save: true))
        main.accessibilityIdentifier = "bots.mainBot"
        return [UIMenu(options: .displayInline, children: [open, main])]
    }

    private func recipientName(_ bot: Bot, in services: any AppServices) -> String {
        let repeated = MainChatBot.choices(in: services).contains { $0.id != bot.id && $0.name == bot.name }
        return repeated ? "\(bot.name) · \(bot.id)" : bot.name
    }

    override func didMoveToWindow() {
        if let tabs = AppRoot.tabs(window) { services = tabs.services }
        super.didMoveToWindow()
        refresh()
    }

    var canChat: Bool {
        guard let services, MainChatBot.canStart(in: services) else { return false }
        return !MainChatBot.choices(in: services).isEmpty
    }

    func updateSearchPlaceholder(_ value: String) {
        searchPlaceholder = value
        textView.accessibilityLabel = value
        if !showsLauncher { placeholder = value }
    }

    @objc func refresh() {
        if let tabs = AppRoot.tabs(window) { services = tabs.services }
        bindDictation()
        guard host != nil, showsLauncher || page.preference() == .chat else { return }
        updateVisibility()
    }

    func showLauncher(_ show: Bool) {
        let leading: UIView = show ? picker : accessory
        if launch.isHidden == show {
            if show { searchPlaceholder = placeholder }
            launch.isHidden = !show
            textView.isHidden = show
            bindDictation()
            primaryView.isHidden = show
            dictateButton.alpha = show ? 0 : 1
            placeholder = show ? "" : searchPlaceholder
            leadingAccessories = [leading]
            updateLeading()
        }
        guard show, let services else { return }
        let bot = MainChatBot.resolve(in: services)
        recipient = bot?.id
        if let bot {
            let name = recipientName(bot, in: services)
            picker.accessibilityValue = name
            title.text = "Chat with \(name)"
        } else {
            picker.accessibilityValue = MainChatBot.asks(in: services) ? "Ask Every Time" : "Choose a Bot"
            title.text = "Chat with…"
        }
        launch.accessibilityLabel = title.text
        setNeedsLayout()
    }

    /// Route from the window that owns this field, including the iPad detail stack.
    /// Reuse the primary session and focus its real draft. Never create or send a turn.
    private func openPrimaryChat(_ bot: Bot) {
        guard let host, let navigation = host.navigationController, navigation.topViewController === host,
              let tabs = AppRoot.tabs(window), let services, tabs.services === services,
              MainChatBot.canStart(in: services) else { return }
        if let current = tabs.split?.detailScreens.last as? ChatViewController,
           let live = current.session as? LiveChatSession, live.account.id == services.account?.id,
           live.profile == bot.id, live.menus.isBotChat,
           bot.canonicalSessionId == nil || live.storedSessionId == bot.canonicalSessionId {
            current.focusComposer()
            return
        }
        guard let chat = tabs.makeChat(services.chat(for: bot)) as? ChatViewController else { return }
        Haptics.play(.soft)
        ChatViewController.dropHeldPush()
        chat.hidesBottomBarWhenPushed = true
        chat.navigationItem.largeTitleDisplayMode = .never
        chat.focusesOnAppear = true
        if tabs.split?.isDouble == true {
            navigation.pushViewController(chat, animated: true)
        } else {
            open(chat, in: navigation)
        }
    }

    /// Keep the keyboard and caret live during the transition. Only the old
    /// list fades away, under the real composer as it follows the keyboard.
    func open(_ chat: ChatViewController, in navigation: UINavigationController) {
        let host = navigation.view!
        // Keep the old title out of the new Back button's glass.
        let bar = navigation.navigationBar
        let top = bar.convert(bar.bounds, to: host).maxY
        let bottom = isHidden ? host.bounds.maxY - host.safeAreaInsets.bottom : convert(bounds, to: host).minY
        let listFrame = CGRect(x: 0, y: top, width: host.bounds.width, height: max(0, bottom - top))
        let list = listFrame.isEmpty ? nil : host.resizableSnapshotView(
            from: listFrame, afterScreenUpdates: false, withCapInsets: .zero)
        navigation.pushViewController(chat, animated: false)
        guard navigation.topViewController === chat else { return }
        // UIKit keeps the outgoing inline title in the navigation bar for
        // its own fade. Reveal the chat controls as that fade finishes.
        let fade = CAKeyframeAnimation(keyPath: "opacity")   // motion-ok: opacity only, no displacement
        fade.values = [0, 0, bar.layer.opacity]
        fade.keyTimes = [0, 0.7, 1]
        fade.duration = HQMotion.move
        fade.preferredFrameRateRange = HQMotion.interactiveFrameRate
        bar.layer.add(fade, forKey: "openBotChat")
        if let list {
            list.frame = chat.view.convert(listFrame, from: host)
            list.clipsToBounds = true
            list.isUserInteractionEnabled = false
            list.accessibilityElementsHidden = true
            chat.view.insertSubview(list, belowSubview: chat.composer)
        }
        if HQMotion.reduced {
            UIView.animate(withDuration: HQMotion.fade, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
                list?.alpha = 0
            } completion: { _ in
                list?.removeFromSuperview()
            }
        } else {
            HQMotion.ease(HQMotion.move, snap: true) {
                list?.alpha = 0
                list?.transform = CGAffineTransform(translationX: 0, y: -8)
            } completion: { _ in
                list?.removeFromSuperview()
            }
        }
    }
}
