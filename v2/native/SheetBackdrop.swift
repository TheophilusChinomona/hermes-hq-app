import UIKit

/// Cover the presenter, including the strip above a tall sheet. UIKit keeps its
/// own dimming view, dismissal gestures and sheet material above this layer.
final class SheetBackdrop: UIVisualEffectView {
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
        let backdrop = SheetBackdrop(effect: nil)
        backdrop.frame = container.bounds
        backdrop.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        backdrop.isUserInteractionEnabled = false
        backdrop.accessibilityElementsHidden = true
        backdrop.refresh()
        NotificationCenter.default.addObserver(backdrop, selector: #selector(refresh),
                                               name: HQAccessibility.didChange, object: nil)
        container.insertSubview(backdrop, at: 0)
    }

    @objc private func refresh() {
        apply(reduceTransparency: HQAccessibility.reduceTransparency, highContrast: HQAccessibility.increaseContrast)
    }

    func apply(reduceTransparency: Bool, highContrast: Bool) {
        effect = reduceTransparency ? nil : UIBlurEffect(style: .systemThinMaterial)
        contentView.backgroundColor = reduceTransparency
            ? UIColor.systemGray5.withAlphaComponent(0.94)
            : UIColor.black.withAlphaComponent(highContrast ? 0.28 : 0.12)
    }
}
