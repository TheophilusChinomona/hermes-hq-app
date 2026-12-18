import UIKit

/// Keep the current view visible even when the available lists outgrow the toolbar.
@MainActor
func workViewPicker(id: String, hint: String) -> UIButton {
    var face = UIButton.Configuration.plain()
    face.baseForegroundColor = HQPalette.label
    face.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
        var title = attributes
        title.font = HQFont.preferred(.headline)
        return title
    }
    face.image = UIImage(systemName: "chevron.down", withConfiguration:
        UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold))?.withTintColor(HQPalette.label2, renderingMode: .alwaysOriginal)
    face.imagePlacement = .trailing
    face.imagePadding = 6
    face.contentInsets = .zero
    face.titleLineBreakMode = .byTruncatingTail
    let picker = UIButton(configuration: face)
    picker.contentHorizontalAlignment = .leading
    picker.accessibilityIdentifier = id
    picker.accessibilityHint = hint
    picker.showsMenuAsPrimaryAction = true
    picker.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
    return picker
}

/// Let UIKit render the full-size page title, even when the page is a pinned tab.
@MainActor
func workViewRow(_ picker: UIButton) -> UIStackView {
    let row = UIStackView(arrangedSubviews: [picker, UIView()])
    row.isLayoutMarginsRelativeArrangement = true
    row.insetsLayoutMarginsFromSafeArea = false
    row.directionalLayoutMargins = .init(top: 0, leading: ListGutter.side, bottom: 0, trailing: ListGutter.side)
    picker.setContentHuggingPriority(.defaultHigh, for: .horizontal)
    return row
}
