import Foundation
import SwiftUI
import Testing
import UIKit
@testable import HermesHQNative

@MainActor struct InterfaceFontTests {
    @Test func selectionSurvivesReloadAndResetsLocally() throws {
        let name = "font-tests-" + UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let store = ThemeStore(defaults: defaults, lookAllowed: false)
        let initial = store.load()
        #expect(initial.interfaceFont == .standard)
        store.setUIScale(125)
        store.setInterfaceFont(.nous)
        let chosen = store.load()
        #expect(chosen.uiScalePercent == 125)
        #expect(chosen.skinID == initial.skinID)
        #expect(chosen.interfaceFont == .nous)
        #expect(!chosen.desktopLook)
        store.setInterfaceFont(.standard)
        #expect(store.load().layoutSignature != chosen.layoutSignature)
        #expect(defaults.object(forKey: ThemeStore.Key.interfaceFont) == nil)
        defaults.set("retired", forKey: ThemeStore.Key.interfaceFont)
        #expect(store.load().interfaceFont == .standard)
        store.setInterfaceFont(.mono)
        store.reset()
        #expect(store.load() == initial)
    }

    @Test func nousDrawsNativeTextChatAndTitlesOnBothSides() {
        for side in [ThemeSide.hermes, .openClaw] {
            var state = ThemeState(side: side)
            state.interfaceFont = .nous
            ThemeTable.$testSet.withValue(ThemeResolver.resolve(state)) {
                let regular = ChatStyle.make(category: .large)
                let large = ChatStyle.make(category: .accessibilityLarge)
                #expect(regular.body.familyName == "Mona Sans")
                #expect(large.body.pointSize > regular.body.pointSize)
                #expect(regular.bodyBold.familyName == "Mona Sans")
                #expect(regular.inlineCode.familyName != "Mona Sans")
                #expect(HQFont.face(ofSize: 16).familyName == "Mona Sans")
                #expect(HQFont.monoDigit(ofSize: 16).familyName == "Mona Sans")
                #expect(Font.hqPortalSans)
                #expect(HQListText.scaledRoot)
                let title = ThemeChrome.interfaceTitle(large: false)?[.font] as? UIFont
                #expect(title?.familyName == "Oswald")
            }
        }
    }

    @Test func overrideWinsOverThemeAndSearchReachesTheRow() {
        var state = ThemeState(skinID: "cyberpunk")
        for font in [InterfaceFont.system, .mono, .standard] {
            state.interfaceFont = font
            ThemeTable.$testSet.withValue(ThemeResolver.resolve(state)) {
                if font == .mono {
                    #expect(HQFont.style(.body).fontDescriptor.symbolicTraits.contains(.traitMonoSpace))
                    #expect(HQFont.scaled(14, like: .body).fontDescriptor.symbolicTraits.contains(.traitMonoSpace))
                }
                let body = HQFont.preferred(.body)
                #expect(body.fontDescriptor.symbolicTraits.contains(.traitMonoSpace) == (font != .system))
            }
        }
        let row = SettingsSearch.appRows.first { $0.id == "app:interface-font" }
        #expect(row?.target == .root("row:interface-font"))
        #expect(AppearanceRows.contains("row:interface-font"))
    }

    private func weightAxis(_ font: UIFont) -> Int? {
        let weight: NSNumber = 0x7767_6874 // wght
        let values = CTFontCopyVariation(font as CTFont) as? [NSNumber: NSNumber]
        if let value = values?[weight] { return value.intValue }
        // Core Text can omit an axis at its default, e.g. Sora at 400.
        let axes = CTFontCopyVariationAxes(font as CTFont) as? [[String: Any]]
        let axis = axes?.first { ($0[kCTFontVariationAxisIdentifierKey as String] as? NSNumber) == weight }
        return (axis?[kCTFontVariationAxisDefaultValueKey as String] as? NSNumber)?.intValue
    }

    @Test func installedFamiliesRenderInSettingsAndChat() {
        let row = SettingsSearch.appRows.first { $0.id == "app:interface-font" }
        #expect(InterfaceFont.allCases.count == 20)
        for choice in InterfaceFont.allCases where ![.standard, .system, .mono, .nous].contains(choice) {
            var state = ThemeState(skinID: "cyberpunk")
            state.interfaceFont = choice
            let family = choice.title
            #expect(row?.keywords.contains(family) == true)
            ThemeTable.$testSet.withValue(ThemeResolver.resolve(state)) {
                let chat = ChatStyle.make(category: .large)
                #expect(chat.body.familyName == family)
                #expect(chat.bodyBold.familyName == family)
                if [.manrope, .outfit, .sora, .spaceGrotesk].contains(choice) {
                    #expect(weightAxis(chat.body) == 400, "Regular \(family)")
                    #expect(weightAxis(chat.bodyBold) == 600, "Semibold \(family)")
                } else if choice != .bebasNeue {
                    #expect(chat.bodyBold.fontName != chat.body.fontName)
                }
                #expect(chat.inlineCode.familyName != family)
                #expect(ChatStyle.make(category: .accessibilityLarge).body.pointSize > chat.body.pointSize)
                #expect(HQFont.scaled(14, like: .body).familyName == family)
                #expect(HQFont.digits(14, like: .body).familyName == family)
                #expect(HQFont.style(.headline).familyName == family)
                let title = ThemeChrome.interfaceTitle(large: true)?[.font] as? UIFont
                #expect(title?.familyName == family)
            }
        }
    }
}
