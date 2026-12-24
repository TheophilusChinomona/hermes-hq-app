import Foundation
import Testing
@testable import HermesHQNative

@Suite("Hermes110SpeechProvidersTests")
@MainActor
struct Hermes110SpeechProvidersTests {
    private nonisolated static func answer(auto: JSONValue = "nous") -> JSONValue {
        ["name": "stt", "has_category": true, "stt_auto_provider": auto, "providers": [
            ["name": "Local Whisper", "stt_provider": "local", "status": "needs_setup", "post_setup": "faster_whisper"],
            ["name": "Nous Subscription", "stt_provider": "openai", "managed_nous_feature": "stt", "status": "needs_auth", "auth_detail": "not_entitled"],
            ["name": "OpenAI", "stt_provider": "openai", "status": "needs_keys"],
            ["name": "Google Gemini", "stt_provider": "gemini", "status": "ready"],
            ["name": "Birdsong", "stt_provider": "birdsong", "status": "something_new"],
        ]]
    }

    private func list(_ current: String, auto: JSONValue = "nous", listed: [String] = []) throws -> SpeechProviders {
        try #require(SpeechProviders(ToolsetConfig.read(Self.answer(auto: auto)), current: current, listed: listed))
    }

    @Test func eachRowSaysWhatItNeeds() throws {
        let rows = try list("gemini").rows
        #expect(rows.map(\.value) == ["local", "nous", "openai", "gemini", "birdsong"])
        #expect(rows.map(\.state) == ["Needs setup", "Not in your plan", "Needs a key", "Ready", nil])
        #expect(SpeechProviders.need(rows[0].provider) == .setup("faster_whisper"))
        #expect(SpeechProviders.need(rows[2].provider) == .key && SpeechProviders.need(rows[3].provider) == nil)
    }

    @Test func automaticNamesWhatRunsNow() throws {
        let unset = try list("")
        #expect(unset.automaticDetail == "Using Nous Subscription now")
        #expect(unset.summary(current: "") == "Automatic (Nous Subscription)")
        #expect(try list("", auto: "none").summary(current: "") == "Automatic")
        #expect(try list("gemini").automatic == nil, "a pick is not Automatic")
        #expect(try list("gemini").summary(current: "gemini") == "Google Gemini")
    }

    @Test func aNameTheGatewayDoesNotListStaysShown() throws {
        let rows = try list("mynah", listed: ["field-recorder"]).rows
        #expect(rows.suffix(2).map(\.value) == ["field-recorder", "mynah"])
    }

    @Test func anOlderGatewayKeepsThePlainList() {
        #expect(SpeechProviders(nil, current: "local") == nil)
        let old: JSONValue = ["has_category": true, "providers": [["name": "OpenAI", "status": "ready"]]]
        #expect(SpeechProviders(ToolsetConfig.read(old), current: "openai") == nil)
    }

    @Test func geminisSettingsShowWhileItIsTheOneInUse() {
        #expect(VoiceSettingsCatalog.isShown("stt.gemini.mode", config: ["stt": ["provider": "gemini"]]))
        #expect(!VoiceSettingsCatalog.isShown("stt.gemini.mode", config: ["stt": ["provider": "local"]]))
        #expect(VoiceSettingsCatalog.isShown("stt.local.model", config: ["stt": [:]], automaticSpeech: "local"))
        #expect(!VoiceSettingsCatalog.isShown("stt.local.model", config: ["stt": [:]]))
        #expect(ConfigRenderer.optionLabel(key: "stt.gemini.mode", "smart") == "Clean Up")
    }

    @Test func theProviderRowStaysWhileNothingIsPicked() {
        let enabled = ConfigFieldModel(key: "stt.enabled", label: "Speech to Text", description: nil, control: .toggle, value: true, defaultValue: nil)
        #expect(SpeechProviderModel.withProviderField([enabled], value: nil).map(\.key) == ["stt.enabled", "stt.provider"])
        let both = SpeechProviderModel.withProviderField([enabled], value: nil)
        #expect(SpeechProviderModel.withProviderField(both, value: nil).count == 2)
    }

    @Test func aGatewayWithoutTheRouteLeavesNoList() async {
        let client = FakeGatewayClient()
        client.onRest { _, _ in throw HTTPError(status: 404, body: nil) }
        let store = GatewayConfigStore(api: GatewaySettingsAPI(client: client))
        let model = SpeechProviderModel()
        await model.load(store: store)
        #expect(model.list(store) == nil && model.problem == nil)
        client.onRest { path, _ in
            path == "/api/tools/toolsets/stt/config" ? try Self.answer().encoded() : Data("{}".utf8)
        }
        await model.load(store: store)
        #expect(model.list(store)?.rows.count == 5)
    }
}
