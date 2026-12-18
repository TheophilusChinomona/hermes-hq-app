import UIKit

/// Native button templates and tap frames are rendered from src/navigationArt.ts.
/// Keep the bar item's identity separate from its position in a user's pin order.
extension HQNavigation {
    static func page(_ id: String) -> Self? {
        if let mapped = aliases[id] { return mapped }
        if let direct = Self(rawValue: id) { return direct }
        guard id.hasPrefix("openclaw-") else { return nil }
        return Self(rawValue: String(id.dropFirst("openclaw-".count)))
    }

    static func place(for item: UITabBarItem) -> Self? {
        if item.tag == HQTab.more.rawValue { return .more }
        switch TabChoice(tag: item.tag) {
        case .main(.workspace):
            return item.image === TabIcons.kanban || item.accessibilityIdentifier == "tab-kanban" ? .board : .artifacts
        case .main(let tab): return page(tab.key)
        case .page(let id): return page(id)
        case nil: return nil
        }
    }

    /// Keep the single-ink artwork legible on both the phone page and grouped iPad rows.
    var moreTint: UIColor { Self.featureTint(moreColor) }

    nonisolated static func featureTint(_ tone: UIColor) -> UIColor {
        UIColor { @Sendable traits in Self.moreInk(tone, traits: traits).uiColor }
    }

    static func taskSymbol(_ symbol: String, key: String, listColor: UIColor? = nil) -> UIImage? {
        let image = UIImage(systemName: symbol)
        guard let tint = listColor ?? taskTints[key] else { return image }
        return image?.withTintColor(tint, renderingMode: .alwaysOriginal)
    }

    /// The face renderer resolves the same icon ink off the main thread.
    nonisolated static func moreInk(_ tone: UIColor, traits: UITraitCollection) -> RGBA {
        func rgba(_ color: UIColor) -> RGBA {
            var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
            color.resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &a)
            return RGBA(unit: r, g, b, a)
        }
        let ink = rgba(HQPalette.label)
        let page = rgba(HQPalette.panePage)
        let card = rgba(HQPalette.paneCard).over(page)
        let high = traits.accessibilityContrast == .high || HQAccessibility.overrides.contrast
        return ThemeMath.readable(rgba(tone).mix(72, ink), text: ink, on: [page, card], ratio: high ? 4.5 : 3.2)
    }

    var kind: TabMotion.Kind {
        switch self {
        case .bots: .bot
        case .sessions: .typing
        case .jobs: .clock
        case .more: .grid
        case .board: .kanban
        case .files: .folder
        default: .hq
        }
    }

    private var name: String { "HQTab-" + rawValue }
    // Only cache templates the user has actually seen. The sheet stays lazy until a tap.
    private static var templates: [String: UIImage] = [:]
    private static var owners: [ObjectIdentifier: Self] = [:]

    func image(selected: Bool) -> UIImage {
        let key = name + (selected ? "-selected" : "")
        if let existing = Self.templates[key] { return existing }
        let image = UIImage(named: key)!.withRenderingMode(.alwaysTemplate)
        Self.templates[key] = image
        Self.owners[ObjectIdentifier(image)] = self
        return image
    }

    static func place(for image: UIImage) -> Self? {
        owners[ObjectIdentifier(image)]
    }

    static func install(on item: UITabBarItem) {
        guard let place = place(for: item), TabIcons.spinner(of: item.image) == nil else { return }
        item.image = place.image(selected: false)
        item.selectedImage = place.image(selected: true)
    }

    var sheet: UIImage? { UIImage(named: name + "-motion") }

    nonisolated static func motion(sheet: UIImage) -> TabMotion.Motion? {
        guard let bitmap = sheet.cgImage else { return nil }
        let side = bitmap.width / 8
        let size = CGSize(width: 32, height: 32)
        var frames: [CGImage] = []
        for i in 0..<64 {
            let rect = CGRect(x: i % 8 * side, y: i / 8 * side, width: side, height: side)
            guard let frame = bitmap.cropping(to: rect) else { return nil }
            frames.append(frame)
        }
        let format = UIGraphicsImageRendererFormat()
        format.scale = sheet.scale
        let blank = UIGraphicsImageRenderer(size: CGSize(width: 24, height: 24), format: format).image { _ in }
        return TabMotion.Motion(frames: frames, size: size, scale: sheet.scale,
                                duration: Double(frames.count) / 60, blank: blank)
    }
}
