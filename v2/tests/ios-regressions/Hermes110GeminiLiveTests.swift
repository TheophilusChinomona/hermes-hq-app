// Gemini Live: the session's address, what each frame does, when the voice is handed words, and how a session ends.

import Foundation
import Testing
@testable import HermesHQNative

@Suite("Hermes110GeminiLiveTests")
struct Hermes110GeminiLiveTests {
    private static let address = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained"

    private func json(_ text: String) -> JSONValue? { try? JSONValue.parse(Data(text.utf8)) }
    private func answer(url: String = address, token: String = "auth_tokens/abc+1") -> JSONValue {
        ["ok": true, "engine": "gemini-live", "token": .string(token), "ws_url": .string(url), "model": "gemini-3.8-live", "voice": "Kore",
         "resumed": false, "greeting": " Hi there. "]
    }
    private func frame(_ text: String) throws -> GeminiServerFrame { try #require(GeminiServerFrame.parse(text)) }
    private func sent(_ actions: [GeminiAction]) -> [JSONValue] {
        actions.compactMap { if case .send(let raw) = $0 { json(raw) } else { nil } }
    }
    private func said(_ actions: [GeminiAction]) -> [String] { sent(actions).compactMap { $0["realtimeInput"]?["text"]?.string } }
    private func notes(_ actions: [GeminiAction]) -> [String] {
        sent(actions).compactMap { $0["clientContent"]?["turns"]?.array?.first?["parts"]?.array?.first?["text"]?.string }
    }
    private func events(_ actions: [GeminiAction]) -> [LiveServerEvent] {
        actions.compactMap { if case .event(let event) = $0 { event } else { nil } }
    }
    private func replies(_ actions: [GeminiAction]) -> [JSONValue] {
        sent(actions).compactMap { $0["toolResponse"]?["functionResponses"]?.array?.first }
    }
    private func ready() throws -> GeminiLiveCalls {
        var calls = GeminiLiveCalls()
        #expect(calls.receive(try frame(#"{"setupComplete":{}}"#), ms: 0) == [.event(.started(sessionId: nil))])
        return calls
    }
    private let voice = #"{"serverContent":{"modelTurn":{"parts":[{"inlineData":{"mimeType":"audio/pcm;rate=24000","data":"AAAA"}}]}}}"#
    private let done = #"{"serverContent":{"turnComplete":true}}"#

    // MARK: The session

    @Test func onlyGooglesLiveServiceIsOpened() throws {
        let session = try #require(GeminiLiveSession(json: answer()))
        #expect(session.model == "gemini-3.8-live" && session.greeting == "Hi there.")
        #expect(session.socketURL?.absoluteString == Self.address + "?access_token=auth_tokens%2Fabc%2B1")
        for bad in ["ws://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained",
                    Self.address.replacingOccurrences(of: "generativelanguage.googleapis.com", with: "generativelanguage.googleapis.com.example.com"),
                    Self.address.replacingOccurrences(of: "wss://", with: "wss://otto@"),
                    Self.address.replacingOccurrences(of: ".com/", with: ".com:8443/"),
                    "wss://generativelanguage.googleapis.com/ws/other", Self.address + "#x"] {
            #expect(GeminiLiveSession(json: answer(url: bad)) == nil, "\(bad)")
        }
        #expect(GeminiLiveSession(json: answer(token: "")) == nil)
        #expect(GatewayLiveWire.opens(answer(), engine: .geminiLive) && !GatewayLiveWire.opens(answer(), engine: .grokLive))
    }

    @Test func theRequestCarriesTheChatOrTheHandle() throws {
        let history: JSONValue = [["role": "user", "text": "hello"]]
        var setup = GeminiSetup()
        func body(_ fields: JSONValue) -> JSONValue? { try? JSONValue.parse(GatewayLiveWire.sessionBody(engine: .geminiLive, history: fields)) }
        let first = try #require(body(setup.fields(history: history)))
        #expect(first["engine"]?.string == "gemini-live" && first["history"] == history && first["no_search"] == nil)
        let next = try #require(body(setup.fields(history: history, handle: "handle-1234")))
        #expect(next["resume_handle"]?.string == "handle-1234" && next["history"] == nil)
        // Out of quota: without search, then the older model, then nothing more to try.
        let withoutSearch = setup.advance()
        #expect(withoutSearch && setup.fields(history: history)["no_search"]?.bool == true && setup.fields(history: history)["model"] == nil)
        let olderModel = setup.advance()
        #expect(olderModel && setup.fields(history: history)["model"]?.string == GeminiSetup.olderModel)
        let more = setup.advance()
        #expect(!more)
        // The other engines' request is what it was.
        #expect(try JSONValue.parse(GatewayLiveWire.sessionBody(engine: .grokLive, history: history)) == ["engine": "grok-live", "history": history])
    }

    @Test func aCloseIsQuotaARefusalOrADrop() {
        #expect(GeminiEnding.closed(code: 1011, reason: "You exceeded your current quota") == .quota(GeminiEnding.outOfQuota))
        #expect(GeminiEnding.closed(code: 1008, reason: "Token has expired") == .refused("Gemini rejected the key or token: Token has expired"))
        #expect(GeminiEnding.closed(code: 1007, reason: "") == .refused("Gemini rejected the key or token."))
        #expect(GeminiEnding.closed(code: 1006, reason: "") == .dropped && GeminiEnding.closed(code: 1000, reason: "") == .dropped)
    }

    // MARK: Frames

    @Test func wordsAndSoundComeThrough() throws {
        var calls = try ready()
        let heard = calls.receive(try frame(#"{"serverContent":{"inputTranscription":{"text":"What's the weather?"}}}"#), ms: 10)
        #expect(events(heard) == [.transcript(LiveTranscriptFragment(speaker: .user, text: "What's the weather?", startMs: 10, endMs: 10))])
        let spoken = calls.receive(try frame(#"{"serverContent":{"modelTurn":{"parts":[{"inlineData":{"mimeType":"audio/pcm;rate=24000","data":"AAAA"}},{"text":"thought"}]},"outputTranscription":{"text":"One moment."}}}"#), ms: 20)
        #expect(spoken.first == .play(Data([0, 0, 0])) && calls.spoke)
        #expect(events(spoken) == [.transcript(LiveTranscriptFragment(speaker: .assistant, text: "One moment.", startMs: 20, endMs: 20))])
        #expect(calls.receive(try frame(#"{"serverContent":{"interrupted":true}}"#), ms: 30).contains(.flushPlayback))
    }

    @Test func handOffsAreAnsweredAtOnceAndSilently() throws {
        var calls = try ready()
        let early = calls.receive(try frame(#"{"toolCall":{"functionCalls":[{"id":"c0","name":"ask_hermes","args":{"request":"old task"}}]}}"#), ms: 5)
        #expect(replies(early).first?["response"]?["status"]?.string == "not_sent" && events(early).isEmpty, "nobody has spoken yet")
        calls.microphone(level: 0.4, ms: 10)
        let asked = calls.receive(try frame(#"{"toolCall":{"functionCalls":[{"id":"c1","name":"ask_hermes","args":{"request":" Check  the mail "}}]}}"#), ms: 20)
        let reply = try #require(replies(asked).first)
        #expect(reply["id"]?.string == "c1" && reply["name"]?.string == "ask_hermes" && reply["response"] == ["status": "working"])
        #expect(reply["scheduling"]?.string == "SILENT", "beside the response, not in it")
        #expect(events(asked) == [.askAgent(callId: "c1", request: "Check the mail")])
        #expect(calls.receive(try frame(#"{"toolCall":{"functionCalls":[{"id":"c1","name":"ask_hermes","args":{"request":"again"}}]}}"#), ms: 21).isEmpty)
        let changed = calls.receive(try frame(#"{"toolCall":{"functionCalls":[{"id":"c2","name":"steer_hermes","args":{"request":"only today"}},{"id":"c3","name":"cancel_hermes"},{"id":"c4","name":"dance"}]}}"#), ms: 30)
        #expect(events(changed) == [.steerAgent(callId: "c2", message: "only today"), .cancelAgent(callId: "c3")])
        #expect(replies(changed).last?["response"]?["error"]?.string == "Unknown tool: dance")
        let off = calls.receive(try frame(#"{"toolCallCancellation":{"ids":["c5"]},"toolCall":{"functionCalls":[{"id":"c5","name":"ask_hermes","args":{"request":"x"}}]}}"#), ms: 40)
        #expect(off.isEmpty)
    }

    // MARK: The quiet moment

    @Test func aResultWaitsForQuietAndGoesOutInOneTurn() throws {
        var calls = try ready()
        _ = calls.receive(try frame(voice), ms: 1_000)
        #expect(calls.speak("Rain at three.", ms: 1_100).isEmpty, "the voice is talking")
        #expect(calls.speak("Bring a coat.", ms: 1_150).isEmpty)
        calls.playing = true
        #expect(calls.receive(try frame(done), ms: 1_200).isEmpty, "its sound is still coming out")
        #expect(calls.tick(ms: 2_000).isEmpty)
        calls.playing = false
        #expect(said(calls.tick(ms: 2_100)) == ["[Task result] Rain at three. Bring a coat."])
        #expect(calls.speak("And a hat.", ms: 2_200).isEmpty, "the answer to the last one has not started")
        _ = calls.receive(try frame(voice), ms: 2_300)
        _ = calls.receive(try frame(done), ms: 2_400)
        #expect(said(calls.tick(ms: 3_100)) == ["[Task result] And a hat."])
        // Nothing came back for it: the turn is free again after three seconds.
        #expect(calls.speak("Later.", ms: 5_000).isEmpty)
        #expect(said(calls.tick(ms: 6_200)) == ["[Task result] Later."])
    }

    @Test func aPersonWhoIsTalkingIsNotTalkedOver() throws {
        var calls = try ready()
        calls.microphone(level: 0.5, ms: 1_000)
        #expect(calls.speak("Rain at three.", ms: 1_100).isEmpty)
        #expect(said(calls.tick(ms: 1_950)) == ["[Task result] Rain at three."])

        var talker = try ready()
        _ = talker.speak("", ms: 0)
        for ms in stride(from: 1_000, through: 9_000, by: 500) {
            talker.microphone(level: 0.5, ms: ms)
            #expect(ms >= 9_000 || talker.speak(ms == 1_000 ? "Rain at three." : "", ms: ms).isEmpty)
        }
        #expect(said(talker.tick(ms: 9_100)) == ["[Task result] Rain at three."], "eight seconds is long enough")
    }

    @Test func onlyTheNewestStatusGoesInQuietly() throws {
        var calls = try ready()
        _ = calls.receive(try frame(voice), ms: 100)
        _ = calls.think("Reading the first page", ms: 200)
        _ = calls.think("Reading the second page", ms: 300)
        _ = calls.receive(try frame(done), ms: 400)
        let quiet = calls.tick(ms: 1_000)
        #expect(notes(quiet) == ["[Task status] Reading the second page"] && said(quiet).isEmpty)
        #expect(sent(quiet).first?["clientContent"]?["turnComplete"]?.bool == false)
    }

    @Test func theGreetingIsSaidOnceAndOurOwnRulesStayOut() throws {
        var calls = try ready()
        calls.greeting = "Hi there."
        #expect(said(calls.greet(ms: 10)) == ["[System] " + GeminiLiveWire.greeting("Hi there.")])
        #expect(calls.greet(ms: 5_000).isEmpty)
        #expect(calls.instruct(LiveVoiceWire.quietWhileWorking, ms: 5_000).isEmpty && calls.instruct(LiveVoiceWire.chatNote, ms: 5_000).isEmpty)
        calls.microphone(level: 0.5, ms: 5_000)
        #expect(said(calls.instruct(LiveVoiceWire.respondNow, ms: 5_001)) == ["[System] " + LiveVoiceWire.respondNow], "Send Now doesn't wait for silence")
    }

    @Test func stopTalkingSilencesTheRestOfTheTurn() throws {
        var calls = try ready()
        _ = calls.speak("Rain at three.", ms: 0)
        _ = calls.receive(try frame(voice), ms: 100)
        _ = calls.speak("Bring a coat.", ms: 110)
        let stopped = calls.instruct(LiveVoiceWire.stopTalking, ms: 200)
        #expect(stopped.first == .flushPlayback && notes(stopped).count == 1)
        #expect(calls.receive(try frame(voice), ms: 210).isEmpty, "late sound of the stopped turn")
        #expect(calls.receive(try frame(done), ms: 220).isEmpty)
        #expect(calls.tick(ms: 5_000).isEmpty, "what was waiting is gone too")
    }

    @Test func cutBeforeASoundItIsSaidAgainOrGoesWithTheNextRequest() throws {
        var calls = try ready()
        #expect(said(calls.speak("Rain at three.", ms: 0)).count == 1)
        _ = calls.receive(try frame(#"{"serverContent":{"interrupted":true}}"#), ms: 100)
        #expect(calls.tick(ms: 1_500).isEmpty, "the person is answered first")
        #expect(said(calls.tick(ms: 2_700)) == ["[Task result] Rain at three."])

        var asked = try ready()
        _ = asked.speak("Rain at three.", ms: 0)
        _ = asked.receive(try frame(#"{"serverContent":{"interrupted":true,"inputTranscription":{"text":"and tomorrow?"}}}"#), ms: 100)
        let next = asked.receive(try frame(#"{"toolCall":{"functionCalls":[{"id":"c1","name":"ask_hermes","args":{"request":"and tomorrow?"}}]}}"#), ms: 200)
        #expect(events(next).first == .unheard("Rain at three."))
        #expect(asked.tick(ms: 9_000).isEmpty)
    }

    // MARK: The end of a session

    @Test func theNextSessionOpensAtAQuietMoment() throws {
        var calls = try ready()
        _ = calls.receive(try frame(#"{"sessionResumptionUpdate":{"resumable":true,"newHandle":"handle-1234"}}"#), ms: 0)
        _ = calls.receive(try frame(#"{"sessionResumptionUpdate":{"resumable":false}}"#), ms: 1)
        #expect(calls.handle == "handle-1234")
        _ = calls.receive(try frame(voice), ms: 100)
        #expect(!calls.receive(try frame(#"{"goAway":{"timeLeft":"10s"}}"#), ms: 200).contains(.reconnect))
        #expect(calls.speak("Rain at three.", ms: 300).isEmpty)
        #expect(calls.receive(try frame(done), ms: 400).isEmpty)
        #expect(calls.tick(ms: 800) == [.reconnect])
        calls.disconnected()
        #expect(calls.tick(ms: 900).isEmpty, "nothing is sent between the sessions")
        #expect(said(calls.receive(try frame(#"{"setupComplete":{}}"#), ms: 1_500)) == ["[Task result] Rain at three."])

        var busy = try ready()
        _ = busy.receive(try frame(voice), ms: 100)
        _ = busy.receive(try frame(#"{"goAway":{}}"#), ms: 200)
        #expect(busy.tick(ms: 4_300) == [.reconnect], "four seconds is all there is")
    }

    // MARK: Captions

    @Test func captionsKeepOnlyWhatWasSaid() {
        var filter = GeminiCaptionFilter()
        #expect(filter.push("Sure, <no speech>{x} one moment.", withAudio: true) == "Sure,  one moment.")
        #expect(filter.push("On it. াবাদcall:ask_hermes{request:What's the", withAudio: false) == "On it. ")
        #expect(filter.push(" weather} Done.", withAudio: false) == " Done.")
        // Split before its brace.
        #expect(filter.push("Wait call", withAudio: true) == "Wait ")
        #expect(filter.push(":ask_hermes{request:x}", withAudio: false).isEmpty)
        // "call" was a word after all.
        #expect(filter.push("I'll give them a call", withAudio: true) == "I'll give them a ")
        #expect(filter.end() == "call")
        #expect(filter.push("I recall: yes", withAudio: true) == "I recall: yes")
        // A call that never closes ends with the next sound.
        #expect(filter.push("call:ask_hermes{request:x", withAudio: false).isEmpty)
        #expect(filter.push("Here you go.", withAudio: true) == "Here you go.")
    }

    // MARK: Settings

    @Test func anOlderGatewayDoesNotOfferIt() {
        let old = GatewayLiveStatus(json: ["ok": true, "mode": "chained", "engines": ["gpt-live": ["available": true]]])
        #expect(old?.canStart(.geminiLive) == false && old?.status(of: .geminiLive) == nil)
        let new = GatewayLiveStatus(json: ["ok": true, "mode": "gemini-live", "engines": ["gemini-live": ["available": true, "voice": "Puck"]]])
        #expect(new?.startable == [.geminiLive] && new?.gatewayDefault == .geminiLive)
        #expect(TalkEngine.geminiLive.recipient == "Google" && RealtimeVendor.vendor(for: .geminiLive) == nil)
    }

    @Test func voicesKeepGooglesSpelling() {
        #expect(LiveVoices.voices(.geminiLive).count == 30 && LiveVoices.voices(.geminiLive).first?.id == "Kore")
        #expect(LiveVoices.normalized("puck", .geminiLive) == "Puck" && LiveVoices.normalized("NewVoice", .geminiLive) == "NewVoice")
        #expect(LiveVoices.normalized("Ara", .grokLive) == "ara")
        #expect(LiveVoices.written(.geminiLive, config: ["voice": ["gemini_live": ["voice": "kore"]]]) == nil)
        #expect(LiveVoices.written(.geminiLive, config: ["voice": ["gemini_live": ["voice": "Puck"]]]) == "Puck")
        #expect(!LiveVoices.hasSamples(.geminiLive) && LiveVoices.hasSamples(.gptLive))
    }

    @Test func modelsComeFromTheGateway() {
        let list = GeminiLiveSettings.models(json: ["ok": true, "available": true, "models": [["id": "gemini-3.8-live"], ["id": ""]]])
        #expect(list == ["gemini-3.8-live"])
        #expect(GeminiLiveSettings.models(json: nil).isEmpty)
        #expect(GeminiLiveSettings.choices(list, current: "gemini-old-live") == ["", "gemini-3.8-live", "gemini-old-live"])
        #expect(GeminiLiveSettings.Turn(raw: "Snappy") == .snappy && GeminiLiveSettings.Turn(raw: "") == .balanced)
    }
}
