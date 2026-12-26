import UIKit

/// The tab bar alone softens the wallpaper and adjusts contrast behind its icons.
final class PageFooter: UIView {
    let fade = CAGradientLayer()
    private(set) var picture: BackdropView?
    private let wash = CAGradientLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
        // Smoothstep sampled at equal intervals, with a soft shoulder at each end.
        fade.colors = (0...8).map { step in
            let t = CGFloat(step) / 8
            return UIColor.black.withAlphaComponent(t * t * (3 - 2 * t)).cgColor
        }
        layer.mask = fade
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func align(to page: UIView?, fallback: UIColor, solid: Bool) {
        let color = page?.backgroundColor?.resolvedColor(with: traitCollection)
        backgroundColor = color.flatMap { $0.cgColor.alpha == 1 ? $0 : nil } ?? fallback
        fade.frame = bounds

        // Only pages with their own backdrop participate. A chat can have a
        // different picture, blur and dim level from the surrounding app.
        let source = page?.subviews.first { $0 is BackdropView } as? BackdropView
        guard !solid, let source else {
            picture?.removeFromSuperview()
            wash.removeFromSuperlayer()
            picture = nil
            return
        }
        if picture?.place != source.place {
            picture?.removeFromSuperview()
            let copy = BackdropView(place: source.place, frosted: true)
            copy.hidesInSheets = source.hidesInSheets
            copy.onShowChange = { [weak self] _ in self?.superview?.setNeedsLayout() }
            addSubview(copy)
            picture = copy
            copy.layer.addSublayer(wash)
            copy.onDockTones = { [weak self] tones, band, dim in
                self?.updateContrast(tones, band: band, dim: dim)
            }
        }
        picture?.frame = bounds
        // Re-align even on a position-only change (keyboard, rotation or tab switch).
        picture?.alignedTo = page
        wash.isHidden = picture?.showsOwnPicture != true
        wash.frame = bounds
    }

    // Reuse the wallpaper's cached luminance grid. A bright or dark patch
    // behind one icon can be lost in an average over the whole photograph.
    private func updateContrast(_ tones: BackdropTones, band: CGRect, dim: Double) {
        let dark = traitCollection.userInterfaceStyle == .dark
        let page = SoftCard.luminance(HQPalette.page.resolvedColor(with: traitCollection))
        let ink = dark ? UIColor.black : UIColor.white
        let amount = Self.dockContrast(tones, band: band, dim: dim, page: page, dark: dark)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        wash.colors = [0, 0.05, 0.45, 1].map { ink.withAlphaComponent($0 * amount).cgColor }
        wash.locations = [0, 0.12, 0.26, 0.44]
        CATransaction.commit()
    }

    static func dockContrast(_ tones: BackdropTones, band: CGRect, dim: Double, page: Double, dark: Bool) -> CGFloat {
        let row = band.insetBy(dx: 0, dy: band.height * 0.3)
        let width = row.width / CGFloat(BackdropTones.columns)
        var worst: Double = dark ? 0 : 1
        for i in 0..<BackdropTones.columns {
            let tone = tones.tone(in: CGRect(x: row.minX + CGFloat(i) * width, y: row.minY,
                                            width: width, height: row.height))
            worst = dark ? max(worst, tone) : min(worst, tone)
        }
        let ground = BackdropInkMath.ground(picture: worst, dim: dim, page: page)
        let alpha = Double(PhoneDock.inactiveOpacity(dark: dark))
        return CGFloat(BackdropInkMath.leastDim(from: 0, picture: ground, page: dark ? 0 : 1,
                                                ink: dark ? 1 : 0, alpha: alpha))
    }
}

/// Mask only the scrolling surface. The page artwork and the field's own
/// glass stay outside the mask, including during keyboard transitions.
final class PageContentFade: UIView {
    override class var layerClass: AnyClass { CAGradientLayer.self }
    private var gradient: CAGradientLayer { layer as! CAGradientLayer }
    private var offset: NSKeyValueObservation?
    private var end: CGFloat = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        // A long gentle lead-in keeps the last resting row legible. Most of
        // the change happens as the row passes under the rim of the field.
        gradient.colors = (0...16).map { step in
            let t = CGFloat(step) / 16
            let x = t * t
            return UIColor.black.withAlphaComponent(1 - x * x * (3 - 2 * x)).cgColor
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func follow(_ content: UIView) {
        offset = (content as? UIScrollView)?.observe(\.contentOffset) { [weak self] scroll, _ in
            MainActor.assumeIsolated {
                UIView.performWithoutAnimation { self?.position(in: scroll) }
            }
        }
    }

    /// Fade into the first line even when a multiline field grows taller.
    /// Return the same cutoff in composer coordinates for the system edge.
    @discardableResult
    func apply(to content: UIView, behind input: ComposerView) -> CGFloat {
        let field = input.fieldFrame
        let top = input.convert(field, to: content).minY - content.bounds.minY
        let overlap = min(field.height, input.minFieldHeight) * 0.42
        end = top + overlap
        gradient.startPoint = CGPoint(x: 0.5, y: 1 - (40 + overlap) / max(1, content.bounds.height))
        position(in: content)
        if content.layer.mask == nil { content.mask = self }
        return field.minY + overlap
    }

    private func position(in content: UIView) {
        frame = content.bounds.offsetBy(dx: 0, dy: end - content.bounds.height)
    }
}

/// A separate instance of the chat composer for each list. It shares the
/// glass, type, growing field, dictation button and primary control with Chat.
/// Only the owning page can act on the draft or decide when to clear it.
class PhonePageInput: ComposerView {
    // Keep page glass independent of a separately chosen chat wallpaper.
    override var barGlassTint: UIColor? { nil }

    private let id: String
    let search: Bool
    let resultHighlight = PageResultHighlight()
    private let addLabel: String
    let accessory: ComposerGlassButton
    private let fade = PageContentFade()
    private let edgeAnchor = UIView()
    private let edge = UIScrollEdgeElementContainerInteraction()
    private weak var content: UIView?
    private let voice: DictationController
    private weak var recording: PageVoice?
    private weak var observedHub: SettingsHub?
    private var accountObserver: UUID?
    private(set) weak var host: UIViewController?
    let page: QuickActionPage
    // A create field keeps the owner's draft, metadata and save pipeline. Its
    // search partner has an independent query, first result and keyboard state.
    private weak var entry: PhonePageInput?
    private weak var pairedSearch: PhonePageInput?
    private var suspendedQuery: String?
    var searchField: PhonePageInput? { search ? self : pairedSearch }
    var visibleField: PhonePageInput {
        if let pairedSearch, !pairedSearch.isHidden { return pairedSearch }
        return self
    }
    var restingAction: PageQuickAction {
        page.resting(canCreate: !search || entry != nil, canChat: (searchField as? BotChatInput)?.canChat == true)
    }

    func installSearch(_ field: PhonePageInput, in host: UIViewController) {
        precondition(!search && field.search && field.page == page)
        pairedSearch = field
        field.entry = self
        field.install(in: host)
    }

    private var priorPlaceholder: String?
    private var keyboardLimit: NSLayoutConstraint?
    private var keyboardGuideLimit: NSLayoutConstraint?
    private var dockRest: NSLayoutConstraint?
    private var onDemand = false
    var isQuickAddOpen: Bool { onDemand && !search }
    private var searchItem: UIBarButtonItem?
    private var updateAddButton: (() -> Void)?
    // The owning page can suppress its field independently of the preference
    // (e.g. selecting tasks, editing tiles, or showing a task view without quick add).
    var hiddenByPage = false {
        didSet {
            guard hiddenByPage != oldValue else { return }
            if hiddenByPage { onDemand = false }
            updateVisibility()
        }
    }
    var onAdd: (() -> Void)?
    var onSubmit: ((String) -> Void)?
    var optionsMenu: (() -> UIMenu)?
    var keepsKeyboardOnSubmit = false
    var onChange: ((String) -> Void)?
    var available = true { didSet { syncEnabled() } }
    var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    init(id: String, placeholder: String, action: String, search: Bool = false, addLabel: String? = nil,
         voice: DictationController = .shared) {
        self.voice = voice
        self.id = id
        guard let page = QuickActionPage(rawValue: String(id.prefix { $0 != "." })) else {
            preconditionFailure("Unknown page field: \(id)")
        }
        self.page = page
        self.search = search
        self.addLabel = addLabel ?? (id == "jobs.capture" ? "New job options" : "New card options")
        accessory = ComposerGlassButton(symbol: search ? "magnifyingglass" : "plus",
                                        label: search ? placeholder : action, identifier: id + ".leading")
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        edgeAnchor.isUserInteractionEnabled = false
        edgeAnchor.accessibilityElementsHidden = true
        edge.edge = .bottom
        edgeAnchor.addInteraction(edge)
        insertSubview(edgeAnchor, at: 0)
        self.placeholder = placeholder
        textView.accessibilityIdentifier = id + ".field"
        textView.accessibilityLabel = placeholder
        textView.returnKeyType = .go
        offersSteerQueue = false
        let symbol = switch id {
        case "jobs.capture": "calendar.badge.plus"
        case "kanban.capture": "rectangle.stack.badge.plus"
        case "tasks.capture": "checkmark"
        case "bots.search": "bubble.left"
        case "sessions.search": "bubble.left.and.bubble.right"
        case "tiles.capture": "plus.square"
        case "tiles.search": "square.grid.2x2"
        case "artifacts.search": "doc.text"
        default: "arrow.forward"
        }
        pageAction = (id + ".action", action, symbol)
        if search {
            // Keep UITextView's dynamic accessibility traits, including keyboard focus.
            textView.autocorrectionType = .no
            textView.autocapitalizationType = .none
        }
        accessory.showsDisc = !Self.oneBox
        accessory.onTap = { [weak self] in self?.leadingTapped() }
        leadingAccessories = [accessory]
        onTextChange = { [weak self] text in
            self?.updateLeading()
            self?.updateSearchItem()
            self?.onChange?(text)
        }
        onHardwareReturnEmpty = { [weak self] in self?.textView.resignFirstResponder() }
        dictateButton.accessibilityIdentifier = id + ".voice"
        registerForTraitChanges([ThemeGenerationTrait.self, UITraitUserInterfaceStyle.self,
                                 UITraitAccessibilityContrast.self]) { (input: PhonePageInput, _) in
            input.accessory.showsDisc = !ComposerView.oneBox
            input.setNeedsLayout()
        }
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (input: PhonePageInput, _) in
            if input.topAccessory != nil { input.topAccessoryHeight = input.chipHeight }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(setNeedsLayout),
                                              name: HQAccessibility.didChange, object: nil)
        updateLeading()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func install(in host: UIViewController, searchButton: Bool = false) {
        self.host = host
        let view = host.view!
        let safe = view.safeAreaLayoutGuide
        let gap = -ChatMetrics.composerBottomUp
        let rest = bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: gap)
        rest.priority = .defaultHigh
        let limit = bottomAnchor.constraint(lessThanOrEqualTo: view.bottomAnchor, constant: gap)
        keyboardLimit = limit
        keyboardGuideLimit = bottomAnchor.constraint(lessThanOrEqualTo: view.keyboardLayoutGuide.topAnchor, constant: gap)
        view.addSubview(self)
        NSLayoutConstraint.activate([
            leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            rest, limit
        ])
        for name in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardWillHideNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)), name: name, object: nil)
        }
        if searchButton {
            let item = UIBarButtonItem(image: UIImage(systemName: "magnifyingglass"),
                                       primaryAction: UIAction { [weak self] _ in self?.openSearch() })
            item.accessibilityLabel = id == "sessions.search" ? "Search and filter conversations" : "Search"
            item.accessibilityIdentifier = id
            searchItem = item
        }
        if entry == nil {
            NotificationCenter.default.addObserver(self, selector: #selector(preferenceChanged(_:)),
                                                   name: PageInputPreference.didChange, object: nil)
        }
        updateVisibility()
    }

    /// Reuse the page's + button. Its original action still opens the full editor
    /// with the same owner and draft, even while quick entry is tucked away.
    func connectAddButton(_ button: UIBarButtonItem) {
        guard !search, let editor = button.primaryAction, let label = button.accessibilityLabel else { return }
        let identifier = button.accessibilityIdentifier
        let image = button.image
        let quick = UIAction(title: "Quick Add", image: UIImage(systemName: "text.cursor")) { [weak self] _ in
            self?.openInput()
        }
        quick.accessibilityIdentifier = id + ".quick"
        let full = UIAction(title: label + "…", image: UIImage(systemName: "square.and.pencil")) { _ in
            editor.performWithSender(nil, target: nil)
        }
        let menu = UIMenu(children: [quick, full])
        let close = UIAction(image: UIImage(systemName: "xmark")) { [weak self] _ in self?.closeInput() }
        var customized = false
        updateAddButton = { [weak self, weak button] in
            guard let self, let button else { return }
            let useMenu = restingAction != .create && !hiddenByPage && !onDemand
            // Other views can reuse + for a different action, such as New Goal.
            guard useMenu || onDemand || customized else { return }
            customized = useMenu || onDemand
            button.primaryAction = useMenu ? nil : onDemand ? close : editor
            button.menu = useMenu ? menu : nil
            button.image = onDemand ? close.image : image
            button.accessibilityLabel = onDemand ? "Close Quick Add" : label
            button.accessibilityIdentifier = onDemand ? id + ".close" : identifier
        }
        updateAddButton?()
    }

    @objc private func preferenceChanged(_ note: Notification) {
        if let changed = note.object as? String, changed != page.rawValue { return }
        onDemand = false
        pairedSearch?.onDemand = false
        updateVisibility()
    }

    /// Only an active search may filter its page. Keep a suspended query separate
    /// from a draft even when the app changes the resting action while editing.
    private func showQuery(_ active: Bool) {
        if active, let saved = suspendedQuery {
            suspendedQuery = nil
            text = saved
        } else if !active, !text.isEmpty {
            suspendedQuery = text
            text = ""
        }
    }

    private func updateSearchItem() {
        searchItem?.isSelected = !trimmed.isEmpty
        searchItem?.accessibilityValue = trimmed.isEmpty ? nil : trimmed
    }

    func updateVisibility() {
        if let entry { entry.updateVisibility(); return }
        let resting = restingAction
        let finder = searchField
        let action: PageQuickAction
        if finder?.onDemand == true { action = .search }
        else if onDemand { action = .create }
        else { action = resting }
        let showsSearch = action == .search || action == .chat
        if !search { setVisible(action == .create && !hiddenByPage) }
        if let finder {
            finder.setVisible(showsSearch && !finder.hiddenByPage, editable: action == .search)
            finder.showQuery(action == .search)
            (finder as? BotChatInput)?.showLauncher(action == .chat && !finder.isHidden)
        }
        if let searchItem, let nav = host?.navigationItem {
            var items = (nav.rightBarButtonItems ?? []).filter { $0 !== searchItem }
            if resting != .search && !hiddenByPage { items.append(searchItem) }
            if items != nav.rightBarButtonItems { nav.rightBarButtonItems = items }
            updateSearchItem()
        }
        updateAddButton?()
        superview?.setNeedsLayout()
    }

    private func setVisible(_ visible: Bool, editable: Bool = true) {
        if (!visible || !editable) && (textView.isFirstResponder || voice.isActive(for: self)) { endInput() }
        accessibilityElementsHidden = !visible
        isHidden = !visible
        bindDictation()
        updateLeading()
    }

    private func openInput(focus: Bool = true) {
        guard !hiddenByPage else { return }
        pairedSearch?.onDemand = false
        entry?.onDemand = false
        onDemand = restingAction != (search ? .search : .create)
        updateVisibility()
        if focus {
            superview?.layoutIfNeeded()
            textView.becomeFirstResponder()
        }
    }

    private func closeInput() {
        endInput()
        guard onDemand else { return }
        onDemand = false
        updateVisibility()
    }

    /// After a tab reorder UIKit can leave a page's keyboard guide at its
    /// resting position. Bound the row by the docked keyboard's actual frame
    /// as well, without moving the tab bar or following a floating keyboard.
    @objc private func keyboardChanged(_ note: Notification) {
        guard let window, let view = superview, let keyboardLimit else { return }
        // A keyboard raised in another pane still lifts this field. One that is
        // leaving with the page on top must not.
        if note.name == UIResponder.keyboardWillChangeFrameNotification, host?.transitionCoordinator == nil,
           let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect,
           end.minY < window.screen.bounds.maxY {
            keyboardGuideLimit?.isActive = true
        }
        // Other panes and sheets also post keyboard frames. Let UIKit handle
        // those, without starting a second animation on an inactive page.
        guard textView.isFirstResponder || keyboardLimit.constant < -ChatMetrics.composerBottomUp else { return }
        var overlap: CGFloat = 0
        if textView.isFirstResponder, note.name != UIResponder.keyboardWillHideNotification,
           let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect {
            let frame = view.convert(end, from: window.screen.coordinateSpace)
            if frame.maxY >= view.bounds.maxY - 1, frame.width >= view.bounds.width - 1 {
                overlap = view.bounds.intersection(frame).height
            }
        }
        let limit = -overlap - ChatMetrics.composerBottomUp
        guard abs(keyboardLimit.constant - limit) > 0.5 else { return }
        keyboardLimit.constant = limit
        let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0
        let curve = note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt ?? 0
        let options = UIView.AnimationOptions(rawValue: curve << 16)
        UIView.animate(withDuration: HQMotion.reduced ? 0 : duration, delay: 0, options: [options, .beginFromCurrentState, .allowUserInteraction]) {
            view.layoutIfNeeded()
        }
    }

    override func layoutSubviews() {
        columnMargin = ReadableColumn.fit(pane: bounds.width).margin
        super.layoutSubviews()
        updateFade()
    }

    override var isHidden: Bool {
        didSet {
            guard isHidden != oldValue else { return }
            bindDictation()
            updateFade()
            if window != nil { PhoneDock.pageInputVisibilityChanged() }
        }
    }

    private func updateFade() {
        guard let content else { return }
        let soft = !isHidden && !Theme.solidChrome && !HQAccessibility.reduceTransparency
        let scroll = soft ? content as? UIScrollView : nil
        if edge.scrollView !== scroll {
            scroll?.bottomEdgeEffect.style = .soft
            edge.scrollView = scroll
        }
        if isHidden {
            if content.mask === fade { content.mask = nil }
            return
        }
        // UIKit starts softening *above* its anchor. Set it inside the first
        // line so the row still has detail when it crosses the glass rim.
        let edgeTop = fade.apply(to: content, behind: self)
        edgeAnchor.frame = CGRect(x: 0, y: edgeTop, width: bounds.width, height: max(0, bounds.maxY - edgeTop))
    }

    /// Full-height lists scroll under the fade. Keep the last item reachable
    /// as the keyboard moves or the composer grows by a line.
    func updateInsets(of scroll: UIScrollView, surface: UIView? = nil) {
        if visibleField !== self {
            visibleField.updateInsets(of: scroll, surface: surface)
            return
        }
        let target = surface ?? scroll
        if content !== target {
            if content?.mask === fade { content?.mask = nil }
            content = target
            fade.follow(target)
        }
        followPosition()
        updateFade()
        let top = convert(bounds, to: scroll).minY
        let safe = scroll.adjustedContentInset.bottom - scroll.contentInset.bottom
        let room = isHidden ? 0 : max(0, scroll.bounds.maxY - top - safe + 24)
        if abs(scroll.contentInset.bottom - room) > 0.5 {
            scroll.contentInset.bottom = room
            scroll.verticalScrollIndicatorInsets.bottom = room
        }
    }

    /// Bind the arrow to the first selectable item whenever the results change.
    func firstMatch<T>(_ item: T?, open: @escaping (T) -> Void) {
        available = item != nil
        onSubmit = { _ in if let item { open(item) } }
    }

    override func textViewDidBeginEditing(_ textView: UITextView) {
        super.textViewDidBeginEditing(textView)
        keyboardGuideLimit?.isActive = window != nil
        bindDictation()
        updateLeading()
        // The keyboard also widens the bar. A short lift makes focus visible
        // with a hardware keyboard without changing the resting geometry.
        guard holdsOwnGlass, !HQMotion.reduced, !HQAccessibility.reduceTransparency else { return }
        let lift = CAKeyframeAnimation(keyPath: "transform.scale")
        lift.values = [1, 1.014, 1]
        lift.duration = 0.28
        lift.calculationMode = .cubic
        layer.add(lift, forKey: "focus")
    }

    override func textViewDidEndEditing(_ textView: UITextView) {
        super.textViewDidEndEditing(textView)
        layer.removeAnimation(forKey: "focus")
        keyboardLimit?.constant = -ChatMetrics.composerBottomUp
        updateLeading()
    }

    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText replacement: String) -> Bool {
        guard replacement == "\n", textView.markedTextRange == nil,
              (textView as? ComposerTextView)?.insertingLineBreak != true else { return true }
        submit()
        return false
    }

    override func submit() {
        guard textView.markedTextRange == nil, !voice.isActive(for: self) else { return }
        guard available, !trimmed.isEmpty else {
            if trimmed.isEmpty { textView.resignFirstResponder() }
            return
        }
        if keepsKeyboardOnSubmit {
            // A menu can relinquish focus while the user edits a date.
            // Keep the insertion point ready even for a dictated task.
            textView.becomeFirstResponder()
        } else {
            textView.resignFirstResponder()
        }
        onSubmit?(trimmed)
    }

    func endInput() {
        if let pairedSearch, !pairedSearch.isHidden { pairedSearch.endInput() }
        cancelDictation()
        textView.resignFirstResponder()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { cancelDictation() }
        observeVoiceInWindow()
        if PhoneDock.enabled && !isHidden { PhoneDock.pageInputVisibilityChanged() }
        // Rest at the foot until a keyboard rises for this page. Going back from
        // a chat, the guide still holds the chat's keyboard for the whole slide,
        // which left the field in mid-page and then dropped it in one frame.
        // A guide can also report a zero frame until its page joins the window.
        keyboardGuideLimit?.isActive = window != nil && textView.isFirstResponder
        dockRest?.isActive = false
        dockRest = nil
        if window == nil {
            if onDemand && search && text.isEmpty { cancelSearch() }
            else if isQuickAddOpen { closeInput() }
            else { endInput() }
            keyboardLimit?.constant = -ChatMetrics.composerBottomUp
        } else if PhoneDock.enabled, let tabs = host?.tabBarController as? MainTabController,
                  let page = superview, tabs.desktopTabBar.isDocked, page.isDescendant(of: tabs.view) {
            // After a tab is removed, the page's safe area can still reserve
            // space for UIKit's hidden bar. Follow the visible dock instead.
            // Keep the safe-area constraint as a fallback for detached pages.
            page.keyboardLayoutGuide.usesBottomSafeArea = false
            let rest = bottomAnchor.constraint(equalTo: tabs.desktopTabBar.topAnchor,
                                                constant: -ChatMetrics.composerBottomUp)
            rest.priority = UILayoutPriority(UILayoutPriority.defaultHigh.rawValue + 1)
            dockRest = rest
            rest.isActive = true
        }
    }

    func openSearch() {
        openInput()
    }

    /// A selection made before setup can seed a search without raising the keyboard.
    func showSearchResults(for query: String) {
        guard search, !hiddenByPage, text != query else { return }
        if !query.isEmpty {
            suspendedQuery = nil
            openInput(focus: false)
        }
        text = query
    }

    var showsCancel: Bool { search && (onDemand || textView.isFirstResponder || !text.isEmpty) }

    func cancelSearch() {
        suspendedQuery = nil
        text = ""
        closeInput()
    }

    private func leadingTapped() {
        if voice.isActive(for: self) { endInput() }
        else if !search {
            if let menu = optionsMenu?() { RowMoreMenu.open(menu, from: accessory) }
            else { onAdd?() }
        }
        else if showsCancel { cancelSearch() }
        else { openSearch() }
    }

    struct Chip {
        let id: String
        let title: String
        let symbol: String
        let menu: UIMenu
    }

    private var chipHeight: CGFloat { max(44, ceil(HQFont.preferred(.subheadline).lineHeight) + 16) }

    /// Use the same slot and height negotiation as attachments in a conversation.
    /// Keep the scroll position and accessible buttons stable as the user types.
    func showChips(_ chips: [Chip]) {
        guard !chips.isEmpty else {
            if topAccessory != nil { topAccessoryHeight = 0; topAccessory = nil }
            return
        }
        let tray = topAccessory as? PageChipTray ?? PageChipTray()
        tray.update(chips, page: id)
        if topAccessory !== tray { topAccessory = tray }
        topAccessoryHeight = chipHeight
    }

    func created(_ label: String, undo: @escaping () -> Void) {
        guard let host, window != nil, !hiddenByPage else { return }
        PagesHaptics.success()
        UndoPill.show(label: label, duration: 6, in: host, onUndo: undo)
    }

    func updateLeading() {
        let active = voice.isActive(for: self)
        let cancel = active || showsCancel
        accessory.setSymbol(cancel ? "xmark" : search ? "magnifyingglass" : "plus", tint: nil)
        accessory.accessibilityIdentifier = id + (cancel ? ".cancel" : ".leading")
        accessory.accessibilityLabel = active ? "Cancel dictation" : cancel ? "Cancel search" :
            search ? textView.accessibilityLabel : addLabel
        accessory.largeContentTitle = accessory.accessibilityLabel
    }

    override var keyCommands: [UIKeyCommand]? {
        [UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(dismissInput))]
    }

    @objc private func dismissInput() {
        if voice.isActive(for: self) { endInput() }
        else if search { cancelSearch() }
        else { closeInput() }
    }

    // The page can outlive its gateway. Resolve the window's services again on
    // focus and at the mic, including a field mounted before sign-in completed.
    func pageVoiceClient() -> (any GatewayClient)? {
        guard let services = AppRoot.tabs(window)?.services, let pages = services as? any PagesServices,
              !pages.readOnlyGateway, let account = services.account, let client = pages.gateway,
              client.account.id == account.id, client.account.isOpenClaw == account.isOpenClaw,
              !client.isShutDown else { return nil }
        if case .signedOut = client.connectionState { return nil }
        if let app = services as? AppModel, app.settingsHub.switchingTo != nil { return nil }
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "HQPagesReadOnly") { return nil }
        #endif
        return client
    }

    private func observeVoiceInWindow() {
        if let accountObserver { observedHub?.stopObserving(accountObserver) }
        accountObserver = nil
        observedHub = (AppRoot.tabs(window)?.services as? AppModel)?.settingsHub
        accountObserver = observedHub?.observe { [weak self] in self?.bindDictation() }
        let center = NotificationCenter.default
        center.removeObserver(self, name: DictationController.didChange, object: voice)
        if window != nil {
            center.addObserver(self, selector: #selector(voiceChanged), name: DictationController.didChange, object: voice)
        }
        bindDictation()
    }

    func bindDictation() {
        let client = window == nil || isHidden || textView.isHidden ? nil : pageVoiceClient()
        if let recording, recording.window !== window || recording.voiceClient !== client || recording.accountID != client?.account.id {
            cancelDictation()
        }
        if client == nil {
            if onDictate != nil { onDictate = nil }
        } else if onDictate == nil {
            onDictate = { [weak self] in self?.dictate() }
        }
        dictateButton.isEnabled = !voice.isActive || (voice.isActive(for: self) && voice.phase == .recording)
    }

    private func owns(_ take: PageVoice) -> Bool {
        guard recording === take, let window, window === take.window, !isHidden, !textView.isHidden,
              !hiddenByPage, let host, host.viewIfLoaded?.window === window,
              host.presentedViewController == nil, let client = pageVoiceClient() else { return false }
        return take.accountID == client.account.id && take.voiceClient === client
    }

    private func cancelDictation() {
        recording = nil
        voice.cancel(for: self, why: "left page input")
    }

    @objc private func focusChanged(_ note: Notification) {
        guard let view = note.object as? UIView, view !== textView, view.window === window else { return }
        cancelDictation()
    }

    private func dictate() {
        // A stale Finish tap may cancel an old take, but must never start
        // a recording on the gateway that just replaced it.
        if voice.isActive(for: self) {
            guard let recording, owns(recording) else { cancelDictation(); bindDictation(); return }
            voice.done()
            return
        }
        bindDictation()
        guard !voice.isActive, let window, let client = pageVoiceClient(), textView.isEditable,
              textView.markedTextRange == nil else { return }
        let take = PageVoice(client, window: window, page: id)
        recording = take
        guard owns(take) else { return }
        textView.resignFirstResponder()
        // The controller closes (and publishes idle) before delivering words
        // or permission errors. Keep the identity through that final callback.
        let draft = DictationDraft(textView) { [weak self, weak take] in
            guard let take else { return false }
            return self?.owns(take) == true
        }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(wordsChanged), name: DictationController.wordsChanged, object: voice)
        for name in [UITextView.textDidBeginEditingNotification, UITextField.textDidBeginEditingNotification] {
            center.addObserver(self, selector: #selector(focusChanged(_:)), name: name, object: nil)
        }
        voice.start(in: take, for: self, draft: draft, onNotice: { [weak self] notice in
            guard let self, self.owns(take), draft.unchanged, let host = self.host else { return }
            let alert = UIAlertController(title: notice.title, message: notice.message, preferredStyle: .alert)
            if notice.action == .openSettings {
                alert.addAction(UIAlertAction(title: PrivacySettingsLink.openTitle, style: .default) { _ in
                    PrivacySettingsLink.open(.microphone)
                })
            }
            alert.addAction(UIAlertAction(title: "OK", style: .cancel))
            host.present(alert, animated: true)
        }) { [weak self] words in
            guard let self, self.owns(take), draft.unchanged else { return }
            self.insertDictation(words, focus: false)
        }
        if !voice.isActive(for: self) { stopObservingTake() }
    }

    private func stopObservingTake() {
        let center = NotificationCenter.default
        center.removeObserver(self, name: DictationController.wordsChanged, object: voice)
        center.removeObserver(self, name: UITextView.textDidBeginEditingNotification, object: nil)
        center.removeObserver(self, name: UITextField.textDidBeginEditingNotification, object: nil)
    }

    @objc private func wordsChanged() {
        guard voice.isActive(for: self), voice.phase == .recording else { return }
        guard let recording, owns(recording) else { cancelDictation(); return }
        placeholder = voice.words.isEmpty ? "Listening…" : voice.words.whole
    }

    private func syncEnabled() {
        let enabled = available && !voice.isActive(for: self)
        if isEnabled != enabled { isEnabled = enabled; setNeedsLayout() }
    }

    @objc private func voiceChanged() {
        let active = voice.isActive(for: self)
        let recording = active && voice.phase == .recording
        dictateButton.isEnabled = recording || !voice.isActive
        guard active || priorPlaceholder != nil else { return }
        if active {
            guard let take = self.recording, owns(take) else { cancelDictation(); return }
        } else {
            stopObservingTake()
        }
        dictateButton.setSymbol(recording ? "stop.fill" : "mic", tint: recording ? HQPalette.red : nil)
        dictateButton.accessibilityLabel = recording ? "Finish dictation" : "Dictate"
        if textView.isEditable == active { textView.isEditable = !active }
        if active {
            if priorPlaceholder == nil { priorPlaceholder = placeholder }
            placeholder = recording ? (voice.words.isEmpty ? "Listening…" : voice.words.whole)
                : voice.phase == .starting ? "Starting…" : "Transcribing…"
        } else if let priorPlaceholder {
            placeholder = priorPlaceholder
            self.priorPlaceholder = nil
        }
        syncEnabled()
        updateLeading()
    }
}

private final class PageChipTray: UIScrollView {
    private var buttons: [UIButton] = []

    func update(_ chips: [PhonePageInput.Chip], page: String) {
        showsHorizontalScrollIndicator = false
        while buttons.count > chips.count { buttons.removeLast().removeFromSuperview() }
        for (index, chip) in chips.enumerated() {
            if index == buttons.count {
                let button = UIButton(type: .system)
                button.showsMenuAsPrimaryAction = true
                addSubview(button)
                buttons.append(button)
            }
            let button = buttons[index]
            var config = UIButton.Configuration.tinted()
            config.cornerStyle = .capsule
            config.title = chip.title
            config.titleLineBreakMode = .byTruncatingTail
            config.image = UIImage(systemName: chip.symbol)
            config.imagePadding = 5
            config.indicator = .popup
            config.buttonSize = .small
            config.background.backgroundInsets = .init(top: 5, leading: 0, bottom: 5, trailing: 0)
            button.configuration = config
            button.accessibilityIdentifier = page + ".chip." + chip.id
            button.accessibilityLabel = chip.title
            button.menu = chip.menu
        }
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        var x: CGFloat = 12
        for button in buttons {
            let width = max(44, ceil(button.sizeThatFits(.init(width: .greatestFiniteMagnitude, height: bounds.height)).width))
            button.frame = CGRect(x: x, y: 0, width: width, height: bounds.height)
            x += width + 6
        }
        contentSize = CGSize(width: x + 6, height: bounds.height)
    }
}

private final class PageVoice: DictationSource {
    let memoScope: String
    let profile = ""
    let voiceClient: any GatewayClient

    let accountID: String
    weak var window: UIWindow?

    init(_ client: any GatewayClient, window: UIWindow, page: String) {
        accountID = client.account.id
        memoScope = "\(accountID)|page|\(page)"
        voiceClient = client
        self.window = window
    }
}

/// UIKit puts a controller's unavailable view over every control. Keep list states
/// behind the page input and filters, reusing buttons while a refresh is in flight.
extension UICollectionView {
    var pageBackgroundState: (any UIContentConfiguration)? {
        get { (backgroundView as? (any UIView & UIContentView))?.configuration }
        set {
            guard let newValue else {
                if backgroundView != nil { backgroundView = nil }
                return
            }
            if let shown = backgroundView as? (any UIView & UIContentView), shown.supports(newValue) {
                shown.configuration = newValue
            } else {
                backgroundView = newValue.makeContentView()
            }
        }
    }
}
