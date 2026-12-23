import UIKit

extension UITabBarController {
    /// Commit the first layout with the selection. Otherwise a cold page can
    /// keep the previous input visible as the dock moves to the next tab.
    func switchPage(_ select: () -> Void) {
        guard let root = viewIfLoaded, root.window != nil else {
            select()
            return
        }
        selectedViewController?.viewIfLoaded?.endEditing(true)
        UIView.performWithoutAnimation {
            select()
            root.layoutIfNeeded()
        }
    }
}

// The system tab transition keeps the old page and its editable field on
// screen after selection has changed. Keep the motion in the tab bar. Only
// swap siblings here, leaving each navigation stack's push and pop intact.
extension MainTabController {
    func tabBarController(_ tabBarController: UITabBarController,
                          animationControllerForTransitionFrom fromVC: UIViewController,
                          to toVC: UIViewController) -> (any UIViewControllerAnimatedTransitioning)? {
        TabPageSwitch()
    }
}

private final class TabPageSwitch: NSObject, UIViewControllerAnimatedTransitioning {
    func transitionDuration(using context: (any UIViewControllerContextTransitioning)?) -> TimeInterval { 0 }

    func animateTransition(using context: any UIViewControllerContextTransitioning) {
        guard !context.transitionWasCancelled, let page = context.viewController(forKey: .to),
              let incoming = context.view(forKey: .to) else {
            context.completeTransition(false)
            return
        }
        context.view(forKey: .from)?.endEditing(true)
        incoming.frame = context.finalFrame(for: page)
        context.containerView.addSubview(incoming)
        context.completeTransition(true)
    }
}

/// The iPhone presentation of HQ's existing per-gateway tabs. The tab controller
/// owns navigation and selection. A finger crossing the row only previews a choice.
final class PhoneDock: UIView, UIGestureRecognizerDelegate {
    static let countsKey = "hq.phoneDock.alwaysShowCounts"
    static let countsChanged = Notification.Name("hq.phoneDock.countsChanged")
    static var enabled: Bool { UIDevice.current.userInterfaceIdiom == .phone }

    private static let inputChanged = Notification.Name("hq.phoneDock.inputChanged")
    static func pageInputVisibilityChanged() {
        NotificationCenter.default.post(name: inputChanged, object: nil)
    }

    // Reserve the top of the dock for content, sharing the lower padding with
    // the system inset. The icon centers sit 46 pt from the foot, 28 on an SE.
    private static let targetHeight: CGFloat = 48
    static func room(above inset: CGFloat) -> CGFloat {
        targetHeight + 8 - min(20, max(0, inset - 18))
    }

    private weak var host: UITabBarController?
    private let footer = PageFooter()
    private let platter = UIVisualEffectView()
    // Keep the glass in local coordinates. Moving its backdrop layer directly
    // would apply the tab displacement again when UIKit composites the glass.
    private let lens = UIView()
    private let glassView = UIVisualEffectView()
    private let flat = UIView()
    private let fill = UIView()
    private let holdSelection = UILongPressGestureRecognizer()
    private enum LensState { case flat, traveling, held }
    private var lensState = LensState.flat
    private var materialID = 0
    private var cells: [DockButton] = []
    private var preview: Int?
    private var row: [CGRect] = []
    private var dragX: CGFloat?
    private var choosing = false
    private var selected: Int { host?.selectedIndex ?? NSNotFound }

    init(host: UITabBarController) {
        self.host = host
        super.init(frame: .zero)
        accessibilityIdentifier = "hq-phone-dock"
        accessibilityTraits = .tabBar
        accessibilityContainerType = .semanticGroup
        addSubview(footer)
        platter.accessibilityIdentifier = "hq-phone-dock-capsule"
        platter.isUserInteractionEnabled = false
        platter.cornerConfiguration = .capsule()
        for name in [PageInputPreference.didChange, Self.inputChanged] {
            NotificationCenter.default.addObserver(self, selector: #selector(setNeedsLayout), name: name, object: nil)
        }
        lens.accessibilityIdentifier = "hq-phone-dock-selection"
        lens.isUserInteractionEnabled = false
        // Clip the moving glass and its shadow together. The footer still
        // needs to extend above the dock to meet the bottom of the input.
        lens.cornerConfiguration = .capsule()
        lens.clipsToBounds = true
        flat.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        fill.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        flat.addSubview(fill)
        lens.addSubview(flat)
        glassView.cornerConfiguration = .capsule()
        glassView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(lens)
        // UIKit cancels ordinary button touches when the gesture takes over.
        // Keyboard, Switch Control and VoiceOver still use the button's primary action.
        // Leave taps with UIButton. Previewing on touch-down would put the
        // glass at its destination before the selection callback can move it.
        let scrub = UIPanGestureRecognizer(target: self, action: #selector(track(_:)))
        scrub.maximumNumberOfTouches = 1
        addGestureRecognizer(scrub)
        // The selected capsule is always a navigation handle. Only stationary
        // holds on other pins can start editing, even after a long pause.
        holdSelection.minimumPressDuration = 0.2
        holdSelection.delegate = self
        holdSelection.addTarget(self, action: #selector(track(_:)))
        addGestureRecognizer(holdSelection)
        let press = UILongPressGestureRecognizer(target: self, action: #selector(editPin(_:)))
        press.delegate = self
        addGestureRecognizer(press)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeGenerationTrait.self,
                                  UITraitAccessibilityContrast.self]) { (dock: PhoneDock, _) in dock.refresh() }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        let point = touch.location(in: self)
        guard let index = row.firstIndex(where: { $0.contains(point) }) else { return false }
        let navigates = index == selected || index == row.count - 1 // More is fixed.
        return gesture === holdSelection ? navigates : !navigates
    }

    func rebuild() {
        endHold()
        stopTravel()
        preview = nil
        dragX = nil
        row = []
        cells.forEach { $0.removeFromSuperview() }
        let pins = Pins(host)
        cells = (host?.viewControllers ?? []).enumerated().map { index, controller in
            let button = DockButton(item: controller.tabBarItem)
            button.addAction(UIAction { [weak self] _ in self?.choose(index) }, for: .primaryActionTriggered)
            if let pins { button.accessibilityCustomActions = accessibleEdits(index, pins: pins) }
            addSubview(button)
            return button
        }
        refresh()
        setNeedsLayout()
    }

    // Capture the layout when the hold starts. Never apply a drop to another
    // gateway, or overwrite a new layout that arrived during the gesture.
    private struct Pins: Equatable {
        let accountID: String
        let openClaw: Bool
        let saved: [TabChoice]
        let visible: [TabChoice]

        init?(_ host: UITabBarController?) {
            guard let main = host as? MainTabController, let account = main.services.account,
                  !account.id.isEmpty, let tabs = main.viewControllers else { return nil }
            accountID = account.id
            openClaw = account.isOpenClaw
            saved = TabOrder.tabs(for: account.id)
            visible = tabs.compactMap { TabChoice(tag: $0.tabBarItem.tag) }
        }

        func change(_ from: Int, to: Int?) -> [TabChoice]? {
            guard visible.indices.contains(from) else { return nil }
            return TabOrder.editingPin(visible[from], movingTo: to.map { visible[$0] },
                                       visible: visible, saved: saved, openClaw: openClaw)
        }
    }

    private final class Hold {
        let pins: Pins
        let source: Int
        let start: CGPoint
        let lift = UIVisualEffectView()
        let overlay = UIControl()
        let unpin = UIButton(type: .system)
        var target: Int
        var dragging = false

        init(pins: Pins, source: Int, start: CGPoint) {
            self.pins = pins
            self.source = source
            target = source
            self.start = start
        }
    }

    private var hold: Hold?
    private static let unpinTitle = "Unpin from tab bar"

    private func accessibleEdits(_ index: Int, pins: Pins) -> [UIAccessibilityCustomAction] {
        let left = effectiveUserInterfaceLayoutDirection == .rightToLeft ? 1 : -1
        var actions: [UIAccessibilityCustomAction] = []
        func add(_ title: String, to target: Int?) {
            if let target, !pins.visible.indices.contains(target) { return }
            guard let next = pins.change(index, to: target) else { return }
            actions.append(UIAccessibilityCustomAction(name: title) { [weak self] _ in
                self?.save(next, for: pins) ?? false
            })
        }
        add("Move Left", to: index + left)
        add("Move Right", to: index - left)
        add(Self.unpinTitle, to: nil)
        return actions
    }

    @discardableResult private func save(_ next: [TabChoice], for pins: Pins) -> Bool {
        guard Pins(host) == pins else { return false }
        TabOrder.setTabs(next, for: pins.accountID)
        Haptics.play(.selection)
        return true
    }

    private func beginHold(at point: CGPoint) {
        guard let container = host?.view, let pins = Pins(host),
              let index = row.firstIndex(where: { $0.contains(point) }),
              pins.visible.indices.contains(index), pins.visible.count > 1 else { return }
        stopTravel()
        updateMaterial(.flat, animated: false)
        let edit = Hold(pins: pins, source: index, start: point)
        hold = edit
        let cell = cells[index]
        let solid = HQAccessibility.reduceTransparency || Theme.solidChrome
        let lift = edit.lift
        lift.isUserInteractionEnabled = false
        lift.cornerConfiguration = .capsule()
        lift.bounds.size = CGSize(width: min(74, row[index].width), height: 46)
        lift.center = cell.center
        lift.center.y -= 6
        if solid { lift.backgroundColor = HQPalette.paneCard }
        else { lift.effect = UIGlassEffect(style: .regular) }
        lens.isHidden = selected == index
        addSubview(lift)
        bringSubviewToFront(cell)
        cell.center = lift.center

        // Keep the action outside the dock's hit area. A tap elsewhere dismisses
        // it without tapping through to the composer or changing the current tab.
        let overlay = edit.overlay
        overlay.frame = container.bounds
        overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlay.addAction(UIAction { [weak self] _ in self?.endHold() }, for: .touchDown)
        container.addSubview(overlay)
        if pins.change(index, to: nil) != nil {
            let unpin = edit.unpin
            var config: UIButton.Configuration = solid ? .filled() : .glass()
            config.title = Self.unpinTitle
            config.cornerStyle = .capsule
            config.baseForegroundColor = HQPalette.label
            if solid { config.baseBackgroundColor = HQPalette.paneCard }
            config.contentInsets = .init(top: 10, leading: 18, bottom: 10, trailing: 18)
            unpin.configuration = config
            unpin.accessibilityIdentifier = "dock.unpin"
            unpin.addAction(UIAction { [weak self] _ in self?.endHold(unpin: true) }, for: .primaryActionTriggered)
            overlay.addSubview(unpin)
            let safe = overlay.safeAreaLayoutGuide.layoutFrame.insetBy(dx: 12, dy: 0)
            let size = unpin.sizeThatFits(CGSize(width: safe.width, height: .greatestFiniteMagnitude))
            let width = min(safe.width, ceil(size.width))
            let height = max(44, ceil(size.height))
            let anchor = convert(lift.center, to: overlay)
            let x = min(safe.maxX - width, max(safe.minX, anchor.x - width / 2))
            unpin.frame = CGRect(x: x, y: anchor.y - 40 - height, width: width, height: height)
        }
        Haptics.play(.selection)
    }

    // Shift neighbors into the free slot without changing controllers until drop.
    private func move(_ edit: Hold, to point: CGPoint) {
        let dx = point.x - edit.start.x
        if !edit.dragging {
            guard abs(dx) > 10, abs(dx) > abs(point.y - edit.start.y) else { return }
            edit.dragging = true
            edit.unpin.isHidden = true
        }
        let slots = edit.pins.visible.indices
        let x = row[edit.source].midX + dx
        guard let target = slots.min(by: { abs(row[$0].midX - x) < abs(row[$1].midX - x) }) else { return }
        if target != edit.target {
            edit.target = target
            var order = Array(slots)
            order.insert(order.remove(at: edit.source), at: target)
            HQMotion.spring(duration: HQMotion.micro, damping: 0.88) {
                for (slot, index) in order.enumerated() where index != edit.source {
                    self.cells[index].frame = self.row[slot]
                    if index == self.selected { self.lens.center.x = self.row[slot].midX }
                }
            }
            Haptics.play(.selection)
        }
        let first = row[0].midX, last = row[slots.count - 1].midX
        edit.lift.center.x = HQMotion.reduced ? row[target].midX : min(max(first, last), max(min(first, last), x))
        cells[edit.source].center = edit.lift.center
    }

    private func endHold(unpin: Bool = false, drop: Bool = false) {
        guard let edit = hold else { return }
        hold = nil
        edit.overlay.removeFromSuperview()
        edit.lift.removeFromSuperview()
        for (cell, frame) in zip(cells, row) { cell.frame = frame }
        positionPill()
        if unpin || drop, let next = edit.pins.change(edit.source, to: unpin ? nil : edit.target) {
            save(next, for: edit.pins)
        }
    }

    @objc private func editPin(_ gesture: UILongPressGestureRecognizer) {
        let point = gesture.location(in: self)
        switch gesture.state {
        case .began:
            beginHold(at: point)
        case .changed:
            if let hold { move(hold, to: point) }
        case .ended:
            guard let hold else { return }
            if hold.dragging {
                endHold(drop: row[hold.source].insetBy(dx: -bounds.width, dy: -24).contains(point))
            } else if hold.unpin.frame.contains(gesture.location(in: hold.overlay)) {
                endHold(unpin: true)
            } else if hold.unpin.superview == nil || !row[hold.source].insetBy(dx: -10, dy: -10).contains(point) {
                endHold()
            }
        default:
            endHold()
        }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { endHold() }
    }

    override func accessibilityPerformEscape() -> Bool {
        guard hold != nil else { return super.accessibilityPerformEscape() }
        endHold()
        return true
    }

    func refresh() {
        endHold()
        updateBackdrop()
        if HQMotion.reduced { stopTravel() }
        updateMaterial(preview == nil ? .flat : .held, animated: false)
        positionPill()
    }

    // Keep the glass intact and fade the flat capsule over it.
    private func updateMaterial(_ state: LensState, animated: Bool = true) {
        guard state != lensState || !animated else { return }
        lensState = state
        materialID += 1
        let id = materialID
        // Keep the moving selection flat over a glass bar. Two overlapping
        // glass effects would distort the edge of the bar under the finger.
        let useGlass = state != .flat && platter.superview == nil && !HQAccessibility.reduceTransparency && !Theme.solidChrome
        if useGlass, glassView.superview == nil || !animated {
            let glass = UIGlassEffect(style: .regular)
            glass.tintColor = fill.backgroundColor
            glassView.effect = glass
            glassView.frame = lens.bounds
            lens.insertSubview(glassView, belowSubview: flat)
        }
        let scale: CGAffineTransform = switch state {
        case .flat: .identity
        case .traveling: CGAffineTransform(scaleX: 1.14, y: 1.05)
        case .held: CGAffineTransform(scaleX: 1 + 8 / max(1, lens.bounds.width), y: 1.2)
        }
        // The release begins at peak stretch, during the spring's deceleration.
        let duration = state == .flat ? HQMotion.fade : HQMotion.quick
        UIView.animate(withDuration: animated && !HQMotion.reduced ? duration : 0,
                       delay: 0, options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseInOut]) {
            self.lens.transform = HQMotion.reduced ? .identity : scale
            self.flat.alpha = useGlass ? 0 : 1
        } completion: { [weak self] _ in
            guard let self, self.materialID == id else { return }
            if state == .traveling {
                self.updateMaterial(.flat)
            } else if !useGlass {
                self.glassView.removeFromSuperview()
                self.glassView.effect = nil
            }
        }
    }

    // The capsule keeps its glass effect across appearance changes.
    private static let glassTint = UIColor { @Sendable traits in
        let high = traits.accessibilityContrast == .high || HQAccessibility.overrides.contrast
        if traits.userInterfaceStyle == .dark, !high,
           ThemeTable.withSet(generation: traits[ThemeGenerationTrait.self], { $0.isStandardLook }) {
            return RGBA(hex: 0x4A4A4E, alpha: 0.56).uiColor
        }
        return ChatPalette.promptCard.resolvedColor(with: traits).withAlphaComponent(0.56)
    }

    // Keep the row unframed across pages when quick actions are enabled.
    // With them off, chat and on-demand fields still need the footer.
    private func updatePlatter(on page: UIViewController?, solid: Bool) {
        guard !PageInputPreference.showsInputs, !(page is ChatViewController),
              page?.viewIfLoaded?.subviews.contains(where: { $0 is PhonePageInput && !$0.isHidden }) != true else {
            platter.removeFromSuperview()
            return
        }
        if platter.superview == nil { insertSubview(platter, belowSubview: lens) }
        if solid {
            platter.effect = nil
            HQElevation.clear(platter)
        } else if platter.effect == nil {
            // Keep scrolling rows visible through the glass without letting
            // their text compete with the tab artwork.
            let glass = UIGlassEffect(style: .clear)
            glass.tintColor = Self.glassTint
            platter.effect = glass
        }
        platter.backgroundColor = solid ? ChatPalette.promptCard : nil
        let contrast = traitCollection.accessibilityContrast == .high
        platter.layer.borderWidth = solid || contrast ? HQShape.hairline : 0
        let edge = contrast ? HQPalette.label.withAlphaComponent(HQAlpha.borderStrong) : ChatPalette.strokeSecondary
        platter.layer.borderColor = edge.resolvedColor(with: traitCollection).cgColor
    }

    // The floating capsule provides its own contrast. Leave the page visible
    // around it, including under the home indicator.
    func updateBackdrop() {
        let tab = host?.selectedViewController
        let page = (tab as? UINavigationController)?.topViewController ?? tab
        let solid = HQAccessibility.reduceTransparency || Theme.solidChrome
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        updatePlatter(on: page, solid: solid)
        footer.isHidden = platter.superview != nil
        let fade: CGFloat = solid ? 0 : ChatMetrics.composerBottomUp
        footer.frame = bounds.inset(by: UIEdgeInsets(top: -fade, left: 0, bottom: 0, right: 0))
        footer.align(to: footer.isHidden ? nil : page?.viewIfLoaded, fallback: HQPalette.page, solid: solid)
        footer.layer.mask = solid ? nil : footer.fade
        footer.fade.endPoint = CGPoint(x: 0.5, y: max(1, fade) / max(1, footer.bounds.height))
        updateSelection()
        CATransaction.commit()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        updateBackdrop()
        guard !cells.isEmpty else { return }
        let safe = bounds.inset(by: UIEdgeInsets(top: 0, left: safeAreaInsets.left, bottom: 0, right: safeAreaInsets.right))
        let count = CGFloat(cells.count)
        let step = min(85, max(44, safe.width * 0.84 / count))
        let top: CGFloat = 4
        let rtl = effectiveUserInterfaceLayoutDirection == .rightToLeft
        let frames = cells.indices.map { index in
            let column = rtl ? cells.count - 1 - index : index
            let x = safe.midX + (CGFloat(column) - count / 2) * step
            return CGRect(x: x, y: top, width: step, height: Self.targetHeight)
        }
        if hold != nil {
            guard frames != row else { return }
            endHold()
        }
        row = frames
        platter.frame = frames[0].union(frames[frames.count - 1])
        if platter.superview != nil, platter.effect != nil {
            HQElevation.apply(.card, to: platter, radius: Self.targetHeight / 2)
        }
        for (cell, frame) in zip(cells, row) { cell.frame = frame }
        positionPill()
    }

    static func inactiveOpacity(dark: Bool) -> CGFloat { dark ? 0.82 : 0.72 }

    private func updateSelection() {
        let highContrast = traitCollection.accessibilityContrast == .high
        let dark = traitCollection.userInterfaceStyle == .dark
        let frosted = footer.picture?.showsOwnPicture == true
        let active = frosted ? UIColor.white : HQPalette.label
        let inactive: UIColor
        if frosted {
            let ink = dark ? UIColor.white : UIColor.black
            inactive = ink.withAlphaComponent(highContrast ? 1 : Self.inactiveOpacity(dark: dark))
            // A dark selection in light mode stays distinct even on a white photo.
            fill.backgroundColor = dark ? UIColor.white.withAlphaComponent(highContrast ? 0.3 : 0.2)
                                        : UIColor.black.withAlphaComponent(highContrast ? 0.9 : 0.76)
        } else {
            inactive = platter.effect != nil && footer.isHidden
                ? active.withAlphaComponent(highContrast ? 1 : Self.inactiveOpacity(dark: dark))
                : HQPalette.label2
            fill.backgroundColor = active.resolvedColor(with: traitCollection)
                .withAlphaComponent(highContrast ? HQAlpha.borderStrong : dark ? HQAlpha.border : 0.10)
        }
        // Back the translucent fill with the page color only on plain pages.
        flat.backgroundColor = footer.isHidden || footer.picture?.showsPicture == true ? nil : footer.backgroundColor
        for (index, cell) in cells.enumerated() {
            let highlighted = index == (preview ?? selected)
            cell.apply(selected: index == selected, highlighted: highlighted, tint: highlighted ? active : inactive)
        }
    }

    private func positionPill() {
        let index = preview ?? selected
        lens.isHidden = !row.indices.contains(index)
        guard !lens.isHidden else { return }
        let frame = row[index]
        let dragging = preview != nil && !HQMotion.reduced
        let x = dragging ? dragX ?? frame.midX : frame.midX
        lens.bounds.size = CGSize(width: min(64, frame.width - 8), height: 40)
        lens.center = CGPoint(x: x, y: frame.midY)
    }

    private func choose(_ index: Int) {
        guard let host, cells.indices.contains(index) else { return }
        // Both selection callbacks can run inside switchPage's nonanimated
        // layout. Start the dock once, outside it, in the same display frame.
        let start = lens.layer.presentation()?.position.x ?? lens.center.x
        choosing = true
        DesktopTabBar.select(index, in: host, animated: !HQMotion.reduced)
        choosing = false
        settle(from: start)
        if selected == index, cells.indices.contains(index) { cells[index].playMotion() }
    }

    func settle(from origin: CGFloat? = nil) {
        guard !choosing else { return }
        endHold()
        let wasHeld = preview != nil
        preview = nil
        dragX = nil
        updateBackdrop()
        let start = origin ?? lens.layer.presentation()?.position.x ?? lens.center.x
        let wasVisible = !lens.isHidden && !lens.bounds.isEmpty
        // Layout may have already moved the model layer to a different tab.
        // Ignore a repeat only when the running spring has the same destination.
        if !HQMotion.reduced, row.indices.contains(selected),
           let spring = lens.layer.animation(forKey: "dock.travel") as? CASpringAnimation,
           (spring.toValue as? CGPoint)?.x == row[selected].midX { return }
        UIView.performWithoutAnimation { self.positionPill() }
        stopTravel()
        guard wasVisible, !lens.isHidden, !HQMotion.reduced, abs(lens.center.x - start) > 1 else {
            updateMaterial(.flat)
            return
        }
        let travel = CASpringAnimation(keyPath: "position")
        travel.fromValue = CGPoint(x: start, y: lens.center.y)
        travel.toValue = lens.center
        travel.stiffness = 300
        travel.damping = 30
        travel.duration = travel.settlingDuration
        travel.preferredFrameRateRange = HQMotion.interactiveFrameRate
        lens.layer.add(travel, forKey: "dock.travel")
        updateMaterial(wasHeld ? .flat : .traveling)
    }

    private func stopTravel() {
        lens.layer.removeAnimation(forKey: "dock.travel")
    }

    @objc private func track(_ gesture: UIGestureRecognizer) {
        guard let first = row.first, let last = row.last, cells.count == row.count else { return }
        let point = gesture.location(in: self)
        let x = min(max(first.midX, last.midX), max(min(first.midX, last.midX), point.x))
        let nearest = row.indices.min { abs(row[$0].midX - x) < abs(row[$1].midX - x) }
        let inside = first.union(last).insetBy(dx: -12, dy: -4).contains(point)
        switch gesture.state {
        case .began, .changed:
            guard inside, let nearest else { settle(); return }
            if preview == nil {
                stopTravel()
                updateMaterial(.held)
            }
            if let preview, preview != nearest { Haptics.play(.selection) }
            preview = nearest
            dragX = x
            updateSelection()
            if gesture.state == .began {
                HQMotion.spring(duration: HQMotion.move, damping: 0.83, changes: { self.positionPill() })
            } else {
                positionPill()
            }
        case .ended:
            // A hold released on the current tab must not pop its navigation stack.
            guard inside, preview != nil, let nearest, nearest != selected else { settle(); return }
            choose(nearest)
        default:
            settle()
        }
    }
}

private final class DockButton: UIButton {
    private let item: UITabBarItem
    private let glyph = TabIconView()
    private let dot = UILabel()
    private var countObserver: NSObjectProtocol?

    // UIKit writes the spoken summary after it updates the badge. A different
    // set of issues can have the same count, so resolve it when VoiceOver asks.
    override var accessibilityValue: String? {
        get {
            if let spoken = item.accessibilityValue, !spoken.isEmpty { return spoken }
            if item.badgeColor != nil, let value = item.badgeValue { return "\(value) need your attention" }
            return item.badgeValue.map { $0 + " new" }
        }
        set { super.accessibilityValue = newValue }
    }
    private let cutout = CAShapeLayer()
    private var observers: [NSKeyValueObservation] = []
    private var filled: Bool?

    init(item: UITabBarItem) {
        self.item = item
        super.init(frame: .zero)
        accessibilityIdentifier = item.accessibilityIdentifier
        accessibilityLabel = item.title
        showsLargeContentViewer = true
        largeContentTitle = item.title
        scalesLargeContentImage = true
        addInteraction(UILargeContentViewerInteraction())
        glyph.contentMode = .center
        dot.accessibilityIdentifier = "hq-tab-badge"
        dot.clipsToBounds = true
        dot.textAlignment = .center
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self, ThemeGenerationTrait.self]) { (button: DockButton, _) in
            button.refreshBadge()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(motionPreferenceChanged),
                                               name: HQAccessibility.didChange, object: nil)
        dot.adjustsFontSizeToFitWidth = true
        dot.minimumScaleFactor = 0.82
        countObserver = NotificationCenter.default.addObserver(
            forName: PhoneDock.countsChanged, object: nil, queue: .main
        ) { [weak self] _ in MainActor.assumeIsolated { self?.refreshBadge() } }
        cutout.fillRule = .evenOdd
        for view in [glyph, dot] {
            view.isUserInteractionEnabled = false
            view.isAccessibilityElement = false
            addSubview(view)
        }
        observers = [
            item.observe(\.badgeValue, options: [.initial, .new]) { [weak self] _, _ in
                MainActor.assumeIsolated { self?.refreshBadge() }
            },
            item.observe(\.badgeColor, options: [.new]) { [weak self] _, _ in
                MainActor.assumeIsolated { self?.refreshBadge() }
            },
            item.observe(\.image, options: [.new]) { [weak self] _, _ in
                MainActor.assumeIsolated { self?.refreshGlyph(); self?.refreshBadge() }
            }
        ]
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    isolated deinit {
        if let countObserver { NotificationCenter.default.removeObserver(countObserver) }
    }

    func apply(selected: Bool, highlighted: Bool, tint: UIColor) {
        accessibilityTraits = selected ? [.button, .selected] : .button
        glyph.tintColor = tint
        if filled != highlighted { filled = highlighted; refreshGlyph() }
    }

    func playMotion() {
        TabMotion.play(in: glyph, source: glyph.icon)
    }

    @objc private func motionPreferenceChanged() {
        if HQMotion.reduced { TabMotion.cancel(in: glyph) }
    }

    private func refreshGlyph() {
        // A tab switch or a running Jobs ring can replace the image while frames are being prepared.
        TabMotion.cancel(in: glyph)
        let active = filled == true
        glyph.preferredSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: 18, weight: active ? .semibold : .medium)
        if let running = TabIcons.spinner(of: item.image) {
            glyph.icon = running.still
        } else if let place = HQNavigation.place(for: item) {
            glyph.icon = place.image(selected: active)
        } else if active, let image = item.image, image.isSymbolImage {
            glyph.icon = item.selectedImage ?? image
        } else {
            glyph.icon = TabIcons.lineSymbol(of: item.image, pointSize: 18) ?? item.image
        }
        largeContentImage = glyph.icon
        setNeedsLayout()
    }

    private func refreshBadge() {
        dot.font = HQFont.digits(11, weight: .bold, like: .caption2, cap: 13,
                                 category: traitCollection.preferredContentSizeCategory)
        let raw = item.badgeValue ?? ""
        let urgent = item.badgeColor != nil
        let count = (Int(raw) ?? 0) > 99 ? "99+" : raw
        let showCount = urgent || UserDefaults.standard.bool(forKey: PhoneDock.countsKey)
        dot.isHidden = item.badgeValue == nil
        dot.text = showCount && !count.isEmpty ? count : nil
        dot.backgroundColor = item.badgeColor ?? (dot.text == nil ? .systemBlue : UIColor(red: 0.03, green: 0.36, blue: 0.77, alpha: 1))
        dot.textColor = item.badgeColor.map { PhoneCardColors.ink(on: $0) } ?? .white
        dot.layer.borderWidth = urgent ? 1 : 0
        dot.layer.borderColor = UIColor.black.withAlphaComponent(0.56).cgColor
        glyph.layer.mask = dot.isHidden ? nil : cutout
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        glyph.frame = bounds
        guard !dot.isHidden else { return }
        // Anchor to the symbol's trailing side, including narrower custom pins.
        // Whole points keep the dot still when the selected symbol changes weight.
        let offset = min(12, max(8, (glyph.intrinsicContentSize.width * 0.4).rounded()))
        let rtl = effectiveUserInterfaceLayoutDirection == .rightToLeft
        let counted = dot.text != nil
        let height: CGFloat = counted ? min(18, max(16, ceil(dot.font.lineHeight))) : 8
        let width = counted ? min(30, max(height, ceil(dot.intrinsicContentSize.width) + 6)) : height
        let shift = min(offset + (counted ? 4 : 0), max(0, bounds.width / 2 - width / 2 - 4))
        dot.bounds.size = CGSize(width: width, height: height)
        dot.layer.cornerRadius = height / 2
        dot.center = CGPoint(x: bounds.midX + (rtl ? -shift : shift), y: bounds.midY - (counted ? 12 : 8))
        // Cut the gap out of the symbol so the actual page or glass shows through.
        let path = UIBezierPath(rect: glyph.bounds)
        path.append(UIBezierPath(roundedRect: glyph.convert(dot.frame, from: self).insetBy(dx: -2, dy: -2),
                                 cornerRadius: height / 2 + 2))
        cutout.frame = glyph.bounds
        cutout.path = path.cgPath
    }
}
