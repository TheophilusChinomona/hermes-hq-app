import Foundation
import Testing
@testable import HermesHQNative

@Suite("Hermes110LiveVoiceAccessTests")
struct Hermes110LiveVoiceAccessTests {
    private func status(_ credentials: JSONValue?) -> GatewayLiveStatus? {
        var row: [String: JSONValue] = ["id": "gpt-live", "available": true]
        if let credentials { row["credentials"] = credentials }
        return GatewayLiveStatus(json: ["ok": true, "engines": ["gpt-live": .object(row)]])
    }

    @Test func theGatewaySaysWhichCredentialsItHolds() throws {
        let held = try #require(status(["subscription": false, "api_key": true, "nous": true])?.status(of: .gptLive)?.credentials)
        #expect(held == LiveCredentials(plan: false, apiKey: true, nous: true))
        #expect(held.choices == [.automatic, .plan, .apiKey, .nous])
        #expect(held.next(.automatic) == .apiKey)
        #expect(held.next(.plan) == nil, "a named choice never moves on")
        let grok = LiveCredentials(plan: true, apiKey: true)
        #expect(!grok.choices.contains(.nous), "Grok has no Nous route")
        #expect(grok.next(.automatic) == .plan)
    }

    @Test func anOlderGatewayNamesNoneAndTheRowsStayAway() {
        #expect(status(nil)?.status(of: .gptLive) != nil)
        #expect(status(nil)?.status(of: .gptLive)?.credentials == nil)
    }

    @Test func aWrittenChoiceIsReadAsTheGatewayReadsIt() {
        #expect(LivePayment(raw: nil) == .automatic && LivePayment(raw: "") == .automatic && LivePayment(raw: "later") == .automatic)
        #expect(LivePayment(raw: " API-Key ") == .apiKey && LivePayment(raw: "subscription") == .plan && LivePayment(raw: "nous") == .nous)
        #expect(LiveVoiceAccess.authKey(.grokLive) == "voice.grok_live.auth" && LiveVoiceAccess.authKey(.standard) == nil)
    }

    @Test func theNextCallSaysWhoPays() {
        let none = LiveCredentials(plan: false, apiKey: false, nous: false)
        #expect(LiveVoiceAccess.nextCall(.automatic, engine: .gptLive, held: none) == "Nothing on this gateway can pay for GPT-Live yet.")
        #expect(LiveVoiceAccess.nextCall(.apiKey, engine: .grokLive, held: LiveCredentials(plan: true, apiKey: false)).contains("No xAI API key"))
        #expect(LiveVoiceAccess.nextCall(.automatic, engine: .grokLive, held: LiveCredentials(plan: true, apiKey: false))
            == "Next call uses your SuperGrok or X Premium+ plan.")
        #expect(LiveVoiceAccess.rule(held: none).contains("Nous credits last"))
        #expect(!LiveVoiceAccess.rule(held: LiveCredentials(plan: true, apiKey: true)).contains("Nous"))
    }

    @Test func aModelTheListDoesNotKnowStaysPicked() {
        #expect(LiveVoiceAccess.models(current: "") == ["", "gpt-live-1.2", "gpt-live-1.1", "gpt-live-1"])
        #expect(LiveVoiceAccess.models(current: "gpt-live-1.1").count == 4)
        #expect(LiveVoiceAccess.models(current: "gpt-live-9").last == "gpt-live-9")
    }

    @Test func aSwitchedCallNamesItsEngineAndPayer() {
        #expect(LiveAuthFallback.notice(["auth_fallback": ["to": "api_key"]], engine: .grokLive)
            == "Grok Live switched to your API key for this call. It’s billed separately.")
        #expect(LiveAuthFallback.notice(["auth_fallback": ["to": "nous"]], engine: .gptLive) == "GPT-Live switched to Nous credits for this call.")
        #expect(LiveAuthFallback.notice(["ok": true], engine: .grokLive) == nil)
        #expect(LiveAuthFallback.notice(nil, engine: .gptLive) == nil)
    }

    @Test func voiceSettingsSayWhatTalkStarts() {
        #expect(LiveVoiceAccess.talkSummary(chosen: .standard, status: nil) == "Talk starts Standard.")
        #expect(LiveVoiceAccess.talkSummary(chosen: .gptLive, status: nil) == nil, "nothing read yet")
        #expect(LiveVoiceAccess.talkSummary(chosen: .gptLive, status: status(nil)) == "Talk starts GPT-Live now.")
        let off = GatewayLiveStatus(json: ["ok": true, "engines": ["gpt-live": ["available": false, "reason": "No key is set."]]])
        #expect(LiveVoiceAccess.talkSummary(chosen: .gptLive, status: off)?.hasSuffix("No key is set.") == true)
    }

    @Test func anUnpickedVoiceIsTheGatewaysOwn() {
        #expect(LiveVoices.current(.gptLive, config: nil) == "cedar")
        #expect(LiveVoices.current(.grokLive, config: nil) == "ara")
        #expect(LiveVoices.current(.gptLive, config: nil, reported: "marin") == "marin", "an older gateway starts its own default")
        #expect(LiveVoices.current(.gptLive, config: ["voice": ["gpt_live": ["voice": "quartz"]]], reported: "marin") == "quartz")
    }
}
