import UIKit
import os

enum AppearanceControls {
    private static let suite = "hqbot.appearance." + UUID().uuidString
    static var defaults: UserDefaults { UserDefaults(suiteName: suite)! }

    static func check() {
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = ThemeStore(defaults: defaults)
        checkModes(store)
        checkLayout(store)
        checkBubbles(store)
        checkLists()
        checkIcons()
        print("Appearance passed for both looks, all scale presets, densities, bubbles, mode overrides, list styles and \(AppIconChoice.allSetNames.count) icon variants")
    }

    private static func checkModes(_ store: ThemeStore) {
        precondition(AppearanceSetting.current == .system)
        for (mode, style) in [(AppearanceSetting.system, UIUserInterfaceStyle.unspecified), (.light, .light), (.dark, .dark)] {
            AppearanceSetting.current = mode
            for side in ThemeSide.allCases {
                store.setSide(side)
                for desktop in [true, false] {
                    store.setDesktopLook(desktop)
                    for skin in SkinCatalog.offered(in: store.load()) {
                        store.pick(skin: skin.id)
                        let state = ThemeStore(defaults: defaults).load()
                        precondition(state.side == side && state.skin == skin && state.desktopLook == desktop)
                        ThemeTable.install(ThemeResolver.resolve(state))
                        let expected: UIUserInterfaceStyle = skin.hasOneLook ? (skin.light.rendersDark ? .dark : .light) : style
                        precondition(AppearanceSetting.shown.style == expected && AppearanceSetting.current == mode, skin.id)
                        let portal = desktop && side == .hermes && [SkinCatalog.portalID, SkinCatalog.defaultID].contains(skin.id)
                        precondition(state.effectiveSansFamily == (portal ? Skin.portalSansFamily : skin.sansFamily), skin.id)
                    }
                }
            }
        }
        store.setSide(.hermes)
        store.pick(skin: SkinCatalog.iosID)
        store.setDesktopLook(true)
        precondition(store.load().skinID == SkinCatalog.desktopDefaultID)
        store.setDesktopLook(false)
        precondition(store.load().skinID == SkinCatalog.iosID)
        store.setDesktopLook(true)
        store.pick(skin: "cyberpunk")
        store.setDesktopLook(false)
        precondition(store.load().effectiveSansFamily == Skin.monospacedFamily)
        store.reset()
        precondition(store.load() == .default)
    }

    private static func checkLayout(_ store: ThemeStore) {
        for desktop in [false, true] {
            store.setDesktopLook(desktop)
            var signatures = Set<Int>()
            for density in ListDensity.allCases {
                store.setDensity(density, desktop: desktop)
                for percent in ThemeState.scalePresets {
                    store.setUIScale(percent)
                    let state = store.load()
                    precondition(state.appliedDensity == density && state.uiScalePercent == percent)
                    precondition(state.compact == (!desktop && density == .compact))
                    precondition(state.desktopRoomy == (desktop && density == .standard))
                    precondition(abs(state.scale / ThemeState.macBase(desktopLook: desktop) - Double(percent) / 100) < 0.001)
                    precondition(signatures.insert(state.layoutSignature).inserted)
                }
            }
        }
        store.setDensity(.standard, desktop: true)
        let normal = ThemeResolver.resolve(store.load())
        store.setHighContrast(true)
        let high = ThemeResolver.resolve(store.load())
        precondition(high.state.contrastApplies && high.light == normal.systemContrastLight && high.dark == normal.systemContrastDark)
        for radius in ThemeState.desktopRadiusRange {
            store.setDesktopRadius(radius)
            precondition(store.load().appliedDesktopRadius == radius)
        }
        store.setDesktopLook(false)
        let native = store.load()
        precondition(!native.contrastApplies && native.appliedDensity == .compact && native.desktopDensity == .standard)
        for edge in TopEdge.allCases {
            store.setTopEdge(edge)
            precondition(store.load().topEdge == edge)
        }
        store.reset()
        precondition(store.load() == .default)
    }

    private static func checkBubbles(_ store: ThemeStore) {
        store.setMessageColour(.custom(0x206AA0))
        for style in BubbleStyle.allCases {
            store.setBubbleStyle(style)
            for desktop in [true, false] {
                store.setDesktopLook(desktop)
                for points in ThemeState.bubbleCornerRange {
                    store.setBubbleCorners(points, desktop: desktop, desktopStandard: store.load().desktopCornersStandard)
                    let state = store.load()
                    ThemeTable.install(ThemeResolver.resolve(state))
                    precondition(ThemeTable.bubbleCorners == points && ThemeTable.composerCorners == state.appliedComposerCorners)
                    precondition(ThemeTable.bubbleStyle == (desktop ? .solid : style))
                    precondition(state.appliedMessageColour == (desktop ? .theme : .custom(0x206AA0)))
                }
                for plain in [true, false] {
                    store.setPlainReplies(plain)
                    precondition(store.load().appliedPlainReplies == (desktop || plain))
                }
                for box in DesktopComposer.allCases {
                    store.setDesktopComposer(box)
                    precondition(store.load().boxComposer == (desktop && (box == .box || ThemeState.textBoxIsFixed)))
                }
            }
        }
        store.reset()
        precondition(store.load() == .default)
    }

    private static func checkLists() {
        let center = NotificationCenter.default
        let changes = OSAllocatedUnfairLock(initialState: 0)
        let line = center.addObserver(forName: BotChatsStyle.changed, object: nil, queue: nil) { _ in
            changes.withLock { $0 += 1 }
        }
        let ring = center.addObserver(forName: WorkingRing.didChange, object: nil, queue: nil) { _ in
            changes.withLock { $0 += 1 }
        }
        defer { center.removeObserver(line); center.removeObserver(ring) }
        precondition(BotChatsStyle.saved == .branch && !WorkingRing.isOn && ThinkingDrive.chosen == .lightspeed)
        for style in BotChatsStyle.allCases.reversed() {
            BotChatsStyle.saved = style
            precondition(BotChatsStyle.saved == style)
        }
        precondition(changes.withLock { $0 } == BotChatsStyle.allCases.count)
        for on in [true, true, false] {
            WorkingRing.isOn = on
            precondition(WorkingRing.isOn == on)
        }
        precondition(changes.withLock { $0 } == BotChatsStyle.allCases.count + 2)
        for drive in ThinkingDrive.allCases {
            ThinkingDrive.chosen = drive
            precondition(ThinkingDrive.chosen == drive)
        }
    }

    private static func checkIcons() {
        let names = AppIconChoice.allSetNames
        precondition(Set(names).count == names.count && names.count == AppIconChoice.all.count * 3)
        for icon in AppIconChoice.all {
            for look in AppIconLook.allCases {
                let name = icon.alternateName(look)
                let worn = AppIconChoice.worn(named: name)
                precondition(worn.choice == icon && worn.look == look)
                precondition(look.isDark(onDark: false) == (look == .dark))
                precondition(look.isDark(onDark: true) == (look != .light))
            }
        }
        precondition(AppIconChoice.choice(named: "AppIcon-Retired") == AppIconChoice.choice(named: nil))
    }
}
