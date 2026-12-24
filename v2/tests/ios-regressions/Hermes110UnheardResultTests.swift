// A result the live voice was cut off from before a sound came out: said again once, or carried into the next request.

import Foundation
import Testing
@testable import HermesHQNative

@MainActor struct Hermes110UnheardResultTests {
    private func calls() -> GrokLiveCalls {
        var calls = GrokLiveCalls()
        calls.vendor = .grok
        _ = calls.receive(.sessionUpdated, ms: 0)
        person(&calls, ms: 0)
        answer(&calls, ms: 0)
        return calls
    }
    private func person(_ calls: inout GrokLiveCalls, ms: Int) {
        _ = calls.receive(.speechStarted, ms: ms)
        _ = calls.receive(.speechStopped, ms: ms)
    }
    @discardableResult private func answer(_ calls: inout GrokLiveCalls, ms: Int) -> [GrokAction] {
        _ = calls.receive(.responseCreated, ms: ms)
        return calls.receive(.responseDone, ms: ms)
    }
    private func said(_ actions: [GrokAction]) -> [String] {
        actions.compactMap {
            guard case .send(let raw) = $0, let json = try? JSONValue.parse(Data(raw.utf8)), json["item"]?["type"]?.string == "force_message" else { return nil }
            return json["item"]?["content"]?.array?.first?["text"]?.string
        }
    }
    private func unheard(_ actions: [GrokAction]) -> [String] {
        actions.compactMap { if case .event(.unheard(let text)) = $0 { text } else { nil } }
    }

    @Test func cutBeforeASoundItIsSaidAgainOnce() {
        var calls = calls()
        #expect(said(calls.gatewaySpeak("Rain at three.", ms: 10)) == ["Rain at three."])
        person(&calls, ms: 20)
        #expect(said(answer(&calls, ms: 30)) == ["Rain at three."], "after the person was answered")
        person(&calls, ms: 40)
        #expect(said(answer(&calls, ms: 50)).isEmpty, "once only")
    }

    @Test func whatWasHeardIsNotRepeated() {
        var calls = calls()
        _ = calls.gatewaySpeak("Rain at three.", ms: 10)
        _ = calls.gatewaySpeak("Bring a coat.", ms: 11)
        _ = calls.receive(.responseCreated, ms: 12)
        _ = calls.receive(.audio(Data([0, 0])), ms: 13)
        person(&calls, ms: 20)
        #expect(said(answer(&calls, ms: 30)) == ["Bring a coat."])
    }

    @Test func aNewRequestCarriesItInstead() {
        var calls = calls()
        _ = calls.gatewaySpeak("Rain at three.", ms: 10)
        person(&calls, ms: 20)
        _ = calls.receive(.responseCreated, ms: 25)
        let asked = calls.receive(.functionCall(callId: "c1", name: "ask_hermes", arguments: #"{"request":"and tomorrow?"}"#), ms: 30)
        #expect(unheard(asked) == ["Rain at three."])
        #expect(said(calls.receive(.responseDone, ms: 40)).isEmpty)

        var state = TalkLoopState(now: 0, speaksReplies: true), live = LiveTalkState(engine: .grokLive, gateway: true, personSpoke: true)
        _ = LiveTalkLoop.reduce(&state, &live, .start, now: 0)
        _ = LiveTalkLoop.reduce(&state, &live, .sessionReady, now: 1)
        _ = LiveTalkLoop.reduce(&state, &live, .unheard("Rain at three."), now: 2)
        let effects = LiveTalkLoop.reduce(&state, &live, .askAgent(id: "c1", request: "and tomorrow?"), now: 3)
        let contexts = effects.compactMap { if case .submit(_, let context) = $0 { context } else { nil } }
        #expect(contexts.count == 1 && contexts[0].contains("Rain at three."))
    }

    @Test func cancelAndStopTalkingDropIt() {
        var calls = calls()
        _ = calls.gatewaySpeak("Rain at three.", ms: 10)
        person(&calls, ms: 20)
        _ = calls.receive(.responseCreated, ms: 25)
        _ = calls.receive(.functionCall(callId: "c1", name: "cancel_hermes", arguments: "{}"), ms: 30)
        #expect(said(calls.receive(.responseDone, ms: 40)).isEmpty)
        _ = calls.gatewaySpeak("Later.", ms: 50)
        _ = calls.gatewayInstruct(LiveVoiceWire.stopTalking, ms: 51)
        #expect(said(answer(&calls, ms: 60)).isEmpty)
    }

    @Test func aGreetingTalkedOverStaysUnsaid() {
        var queue = SpokenQueue()
        queue.add("Hi there.", last: true)
        _ = queue.next()
        queue.cut()
        queue.restore()
        #expect(queue.isEmpty)
    }
}
