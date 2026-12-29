import UIKit

/// Keep the screen behind a pop-up in view, softly blurred, including the strip above a
/// tall sheet. The iPad's model card uses it too. Behind a sheet, UIKit keeps its own light
/// dimming, dismissal gestures and sheet material above this layer.
final class SheetBackdrop: UIVisualEffectView {
    /// How much of the system blur to use. All of it smears a dark chat to solid black. At this
    /// strength its bubbles and layout stay recognizable while its words stop competing.
    static let strength: CGFloat = 0.2

    /// Holds the blur part of the way in. UIKit has no public radius for a blur.
    private(set) var partial: UIViewPropertyAnimator?

    static func layout(_ sheet: UISheetPresentationController) {
        guard let container = sheet.containerView else { return }
        let existing = container.subviews.first { $0 is SheetBackdrop }
        // Preview and dashboard sheets deliberately leave the workspace usable.
        guard sheet.largestUndimmedDetentIdentifier == nil,
              sheet.presentationStyle != .popover else {
            existing?.removeFromSuperview()
            return
        }
        guard existing == nil else { return }
        let backdrop = SheetBackdrop()
        backdrop.frame = container.bounds
        backdrop.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        container.insertSubview(backdrop, at: 0)
    }

    init() {
        super.init(effect: nil)
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
        // iOS can finish a held animation while the app is away, which would leave the full blur.
        for name in [HQAccessibility.didChange, UIApplication.willEnterForegroundNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: name, object: nil)
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    @objc private func refresh() {
        guard window != nil else { return }
        apply(reduceTransparency: HQAccessibility.reduceTransparency, highContrast: HQAccessibility.increaseContrast)
    }

    func apply(reduceTransparency: Bool, highContrast: Bool) {
        release()
        effect = nil
        contentView.backgroundColor = reduceTransparency
            ? UIColor.systemGray5.withAlphaComponent(0.94)
            : highContrast ? UIColor.black.withAlphaComponent(0.28) : nil // scale-ok: The Increase Contrast dim behind sheets.
        guard !reduceTransparency else { return }
        // With animations off, UIKit would apply the whole blur at once.
        let animations = UIView.areAnimationsEnabled
        UIView.setAnimationsEnabled(true)
        defer { UIView.setAnimationsEnabled(animations) }
        // motion-ok: Held at one fraction and never run, so nothing moves.
        let held = UIViewPropertyAnimator(duration: 1, curve: .linear) { [weak self] in
            self?.effect = UIBlurEffect(style: .regular)
        }
        held.pausesOnCompletion = true
        held.fractionComplete = Self.strength
        partial = held
    }

    override func willMove(toWindow newWindow: UIWindow?) {
        super.willMove(toWindow: newWindow)
        // A held animator must be stopped before it is let go.
        if newWindow == nil { release() }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        refresh()
    }

    private func release() {
        partial?.stopAnimation(true)
        partial = nil
    }
}
