import UIKit

// The launch-only accessibility override is off here. Exercise both contrast settings through UIKit traits.
enum HQAccessibility {
    struct Overrides { let contrast = false }
    static let overrides = Overrides()
}

@main
struct ThemeMatrix {
    static func main() {
        AppearanceControls.check()
        let suite = "hqbot.themes." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = ThemeStore(defaults: defaults, lookAllowed: ThemeFeature.desktopLook)
        precondition(!ThemeFeature.desktopLook && store.load().skin.label == "HQ")
        // Simulate an older client switching layouts with iOS System selected.
        let legacy = ThemeStore(defaults: defaults, lookAllowed: true)
        legacy.pick(skin: SkinCatalog.iosID)
        legacy.setDesktopLook(true)
        precondition(legacy.load().desktopLook && legacy.load().skinID == "nous")
        precondition(!store.load().desktopLook && store.load().skinID == SkinCatalog.iosID)
        store.setSide(.openClaw)
        precondition(store.load().skinID == SkinCatalog.defaultID)
        for skin in SkinCatalog.all {
            store.pick(skin: skin.id)
            let shared = ThemeResolver.resolve(store.load())
            let hermes = ThemeResolver.resolve(ThemeState(skinID: skin.id))
            precondition(shared.light == hermes.light && shared.dark == hermes.dark, skin.id)
        }
        store.pick(skin: "oc-tide")
        store.setDesktopLook(true)
        precondition(!store.load().desktopLook && store.load().skinID == "oc-tide")
        store.setSide(.hermes)
        store.pick(skin: "nous")
        precondition(!store.load().desktopLook && store.load().skin.label == "HQ")
        precondition(legacy.load().desktopLook)
        store.reset()
        let roles: [KeyPath<ThemeTokens, RGBA> & Sendable] = [
            \.page, \.grouped, \.sidebar, \.groupedCard, \.elevated, \.searchFill, \.separator, \.cellPressed,
            \.label, \.label2, \.label3, \.tint, \.tintText, \.onTint, \.orange, \.red, \.green,
            \.caret, \.composerGlyph, \.botBubble, \.meBubble, \.meText, \.meTime, \.chosenRow,
            \.codeText, \.codeFill, \.codeFillOnBubble, \.tabSelected, \.tabIdle, \.iconTile, \.statusWorking,
            \.fill1, \.fill2, \.fill2OnPage, \.fill3, \.fill4, \.lifted, \.alertRed, \.muted,
            \.promptCard, \.promptEdge, \.decisionCard, \.decisionEdge, \.decisionTagBg, \.decisionTagFg, \.askMark,
            \.editor, \.strokePrimary, \.strokeSecondary, \.strokeTertiary, \.meBorder, \.composerBorder,
            \.tintFill, \.onTintFill, \.selectionRing, \.detail, \.section, \.tableBody, \.tableHead, \.replyEdge,
            \.control, \.controlHover, \.controlActive, \.darkPillTint, \.accentSoft, \.successSoft, \.warningSoft, \.dangerSoft
        ]
        // Instantiate once, as the app does. Recreating a color for each theme would hide stale caches.
        let colors = roles.map { ($0, ThemedColor.make($0)) }
        let page = ThemedColor.makeGroupedPage(), card = ThemedColor.makeGroupedCard()
        let mine = ThemedColor.make(\.meBubble)
        let words = ThemedColor.make(\.meText)
        var samples = 0
        func check(_ color: UIColor, _ traits: UITraitCollection, _ expected: RGBA, _ context: String) {
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
            precondition(color.resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &a))
            let got = RGBA(unit: r, g, b, a)
            precondition(got.hexString == expected.hexString && abs(got.a - expected.a) < 0.001,
                         "\(context) got \(got), expected \(expected)")
            samples += 1
        }

        store.setUIScale(125)
        store.setDensity(.compact)
        store.setBubbleCorners(12)
        var saved: [ThemeSide: String] = [:]
        var transitions = 0
        let messages: [MessageColour] = [.theme, .botFace, .custom(0x000000), .custom(0xFFFFFF), .custom(0xD96F48)]
            + MessageColour.Preset.allCases.map(MessageColour.preset)
        for message in messages {
            store.setMessageColour(message)
            for side in ThemeSide.allCases {
                store.setSide(side)
                precondition(store.load().skinID == (saved[side] ?? SkinCatalog.defaultID(for: side)))
                let skins = SkinCatalog.offered(in: store.load())
                precondition(skins.count == (side == .hermes ? 21 : 32) && skins == side.skins)
                for skin in skins + skins.reversed() {
                    store.pick(skin: skin.id)
                    let state = ThemeStore(defaults: defaults, lookAllowed: ThemeFeature.desktopLook).load()
                    precondition(state.skinID == skin.id && state.side == side && !state.desktopLook)
                    precondition(state.messageColour == message && state.compact && state.uiScalePercent == 125 && state.appliedBubbleCorners == 12)
                    saved[side] = skin.id
                    let set = ThemeResolver.resolve(state)
                    precondition(set.forcedDark == (skin.hasOneLook ? skin.light.rendersDark : nil))
                    precondition((set.light == set.dark) == skin.hasOneLook)
                    let generation = ThemeTable.install(set)
                    transitions += 1
                    for dark in [false, true] {
                        for high in [false, true] {
                            let traits = UITraitCollection {
                                $0.userInterfaceStyle = dark ? .dark : .light
                                $0.accessibilityContrast = high ? .high : .normal
                                $0[ThemeGenerationTrait.self] = generation
                            }
                            var expected = set.tokens(dark: dark)
                            if high && set.isStandardLook {
                                expected = dark ? ThemedColor.increasedDark : ThemedColor.increasedLight
                                ThemeResolver.paintMessage(&expected, message, dark: dark)
                            }
                            let tag = "\(skin.id) dark=\(dark) contrast=\(high) message=\(message)"
                            for (role, color) in colors {
                                check(color, traits, expected[keyPath: role], "\(tag) \(role)")
                            }
                            if !set.groupedPageIsSystem {
                                check(page, traits, expected.grouped, tag + " grouped page")
                                check(card, traits, expected.groupedCard, tag + " card")
                            }
                            if !set.isStandardLook || high {
                                precondition(expected.caret == expected.tintText && expected.composerGlyph == expected.label2, tag)
                            }
                            let ground = expected.page.over(.white)
                            let bubble = expected.meBubble.over(ground)
                            precondition(expected.label.over(ground).contrast(with: ground) >= 4.5, tag)
                            precondition(expected.caret.over(ground).contrast(with: ground) >= 3, tag)
                            if set.forcedDark ?? dark {
                                let pill = expected.darkPillTint.over(ground)
                                precondition(expected.onTint.over(pill).contrast(with: pill) >= 4.5, tag + " selected pill")
                            }
                            // Preserve the system's white on system blue in light mode, as in ThemeTests.
                            let systemBlue = skin.id == SkinCatalog.iosID && !dark && (message == .theme || message == .botFace)
                            precondition(expected.meText.over(bubble).contrast(with: bubble) >= (systemBlue ? 4 : 4.5), tag)
                            switch message {
                            case .theme, .botFace, .preset(.graphite): break
                            default:
                                check(words, traits, .white, tag + " colored message")
                                precondition(RGBA.white.contrast(with: bubble) >= 4.7, tag)
                            }
                            if !set.groupedPageIsSystem {
                                let grouped = expected.grouped.over(.white)
                                let surfaces = [ground, grouped, expected.groupedCard.over(grouped),
                                                expected.botBubble.over(ground), expected.elevated.over(ground)]
                                for surface in surfaces {
                                    for ink in [expected.label, expected.label2, expected.tintText,
                                                expected.orange, expected.red, expected.green] {
                                        precondition(ink.over(surface).contrast(with: surface) >= 4.5,
                                                     "\(tag) \(ink.hexString) on \(surface.hexString)")
                                    }
                                }
                            }

                            // A per-Bot choice takes priority, even on a detached view with no generation yet.
                            let local: MessageColour
                            switch message {
                            case .botFace: local = .face(0x6B7688) // Slate already reads at 4.5, keep it exact.
                            case .preset(.graphite): local = .face(0x1E86FC) // A brighter face needs a deeper fill.
                            default: local = .preset(.graphite)
                            }
                            ThemeResolver.paintMessage(&expected, local, dark: set.forcedDark ?? dark)
                            let chat = traits.modifyingTraits { $0[ChatColourTrait.self] = ChatColourTrait.code(local) }
                            if case .face(let hex) = local {
                                precondition(expected.meText == .white, tag)
                                if hex == 0x6B7688 { precondition(expected.meBubble == RGBA(hex: hex), tag) }
                                else { precondition(RGBA.white.contrast(with: expected.meBubble) >= 4.7, tag) }
                            }
                            for view in [chat, chat.modifyingTraits({ $0[ThemeGenerationTrait.self] = 0 })] {
                                check(mine, view, expected.meBubble, tag + " per-Bot bubble")
                                check(words, view, expected.meText, tag + " per-Bot text")
                            }
                        }
                    }
                }
            }
        }
        store.setSide(.hermes)
        store.pick(skin: SkinCatalog.defaultID)
        let set = ThemeResolver.resolve(store.load())
        let generation = ThemeTable.install(set)
        for high in [false, true] {
            let traits = UITraitCollection {
                $0.userInterfaceStyle = .dark
                $0.accessibilityContrast = high ? .high : .normal
                $0[ThemeGenerationTrait.self] = generation
            }
            let tag = "HQ contrast=\(high)"
            for role: KeyPath<ThemeTokens, RGBA> & Sendable in [\.page, \.grouped, \.sidebar] {
                check(ThemedColor.make(role), traits, .black, tag + " \(role)")
            }
            precondition(ThemedColor.paintsGroupedPage(traits), tag)
            check(page, traits, .black, tag + " grouped list")
            precondition(set.dark.groupedCard != .black, tag)
        }
        store.reset()
        precondition(store.load() == .default)
        store.setSide(.openClaw)
        precondition(store.load().skinID == SkinCatalog.openClawDefaultID)
        print("Native theme checks passed for both catalogs, \(transitions) theme installations and \(samples) live color checks")
    }
}
