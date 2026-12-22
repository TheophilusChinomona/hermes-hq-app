import Foundation
import Testing
@testable import HermesHQNative

@Suite struct ChineseLocalizationTests {
    @Test func bothScriptsArePackagedAndKeepSearchTargets() throws {
        for (script, files, appearance) in [("zh-Hans", "文件", "外观"), ("zh-Hant", "檔案", "外觀")] {
            let url = try #require(Bundle.main.url(forResource: script, withExtension: "lproj"))
            let bundle = try #require(Bundle(url: url))
            func text(_ key: String) -> String { bundle.localizedString(forKey: key, value: key, table: nil) }
            #expect(text("Files") == files)
            #expect(text("Bots") == (script == "zh-Hans" ? "机器人" : "機器人"))
            #expect(text("All Hermes Gateways") == (script == "zh-Hans" ? "所有 Hermes 网关" : "所有 Hermes 閘道"))
            #expect(text("Sleeping — tap to wake").contains("休眠"))
            #expect(text("Appearance") == appearance)
            #expect(text("Message %@").contains("%@"))
            #expect(text("Unknown label") == "Unknown label")
            #expect(bundle.localizedString(forKey: "NSCameraUsageDescription", value: "", table: "InfoPlist").contains("相"))
            let entry = SettingsSearchEntry(id: "appearance", label: text("Appearance"), context: text("Settings"),
                                            keywords: ["Appearance"], target: .root("appearance"), isPage: true)
            for query in [appearance, "Appearance"] {
                #expect(SettingsSearch.results(query, in: [entry]).first?.target == .root("appearance"))
            }
        }
    }
}
