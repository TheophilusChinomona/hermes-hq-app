import Foundation
import Testing
@testable import HermesHQNative

/// Hermes 1.1.0 approvals answered by voice in a live call: what counts as an answer, which cards a voice may answer,
/// and that one utterance answers one card once.
@Suite("Hermes110SpokenApprovalTests") @MainActor struct Hermes110SpokenApprovalTests {
    // MARK: Yes and no

    @Test(arguments: ["Yes, go ahead.", "go ahead", "Okay, run it.", "Yeah, go ahead and do it.", "Sure, please.", "Hermes, approve it.", "Yes please",
                      "Yes, it should.", "It should.", "That’s fine.", "Yes, that is fine."])
    func aWholeYesAllowsOnce(_ said: String) { #expect(SpokenApproval.decide(said) == .once) }

    @Test(arguments: ["No, don't do that.", "Okay, don't run it.", "Sure... no, wait.", "Yeah no.", "Yes, actually no.", "Go ahead, never mind.",
                      "Okay wait, cancel that.", "I don’t think so", "run it? no", "Stop."])
    func aRefusalAnywhereDenies(_ said: String) { #expect(SpokenApproval.decide(said) == .deny) }

    @Test(arguments: ["what does it do?", "Yes, but delete the other folder first", "okay so what does it touch", "sure wait", "maybe", "Okay and",
                      "yes but", "You sure?", "Okay?", "Okay？", "yes you can", "", ".", "it should be the other one", "that's fine but wait", "should it", "that is"])
    func anythingElseAnswersNothing(_ said: String) { #expect(SpokenApproval.decide(said) == nil) }

    @Test func aYesWithAnyOtherWordIsNoYes() {
        for yes in ["yes", "okay", "sure", "go ahead", "run it", "yeah go ahead and do it"] {
            for extra in ["wait", "and", "then", "you", "can", "first", "what", "maybe", "later", "but", "it", "that"] {
                #expect(SpokenApproval.decide("\(yes) \(extra)") != .once)
                #expect(SpokenApproval.decide("\(extra) \(yes)") != .once)
            }
        }
    }

    // MARK: The conversation

    private struct Loop {
        var state = TalkLoopState(now: 0, speaksReplies: true)
        var live = LiveTalkState(personSpoke: true)
        var now: TimeInterval = 0

        @discardableResult mutating func send(_ input: LiveTalkInput, at time: TimeInterval) -> [LiveTalkEffect] {
            now = time
            return LiveTalkLoop.reduce(&state, &live, input, now: now)
        }
        /// The person says something. The engine tells that they began.
        @discardableResult mutating func said(_ words: String, at time: TimeInterval) -> [LiveTalkEffect] {
            if live.utteranceBegan == nil, live.speechStarts.isEmpty, !live.assistantSpeaking { send(.speechStarted(item: nil), at: time) }
            return caption(of: words, at: time)
        }
        /// Their words alone.
        @discardableResult mutating func caption(of words: String, at time: TimeInterval) -> [LiveTalkEffect] {
            send(.transcript(LiveTranscriptFragment(speaker: .user, text: words, startMs: Int(time * 1000), endMs: Int(time * 1000))), at: time)
        }
        /// A request runs and the voice is quiet.
        mutating func working(_ engine: TalkEngine = .gptLive) {
            live.engine = engine
            live.gateway = engine != .gptLive
            send(.start, at: 0)
            send(.sessionReady, at: 0)
            said("Clean the build folder", at: 1)
            send(engine == .gptLive ? .delegation(id: "d1") : .askAgent(id: "d1", request: "Clean the build folder"), at: 2)
            send(.turnRunning(true), at: 2)
            send(.tick, at: 3)
        }
        /// The voice says `words` from `time` to a second later, captioned as it speaks.
        mutating func voices(_ words: String, at time: TimeInterval) {
            send(.assistantSpeaking(true), at: time)
            caption(words, at: time + 0.5)
            send(.assistantSpeaking(false), at: time + 1)
        }
        /// The voice's own captions, word by word.
        mutating func caption(_ words: String, at time: TimeInterval) {
            for word in words.split(separator: " ") {
                send(.transcript(LiveTranscriptFragment(speaker: .assistant, text: word + " ", startMs: 0, endMs: 0)), at: time)
            }
        }
        /// The person's words from an engine with final captions.
        @discardableResult mutating func item(_ id: String, _ words: String, final: Bool = true, at time: TimeInterval) -> [LiveTalkEffect] {
            if live.utteranceBegan == nil, live.speechStarts.isEmpty, !live.assistantSpeaking, !live.spentCaptions.contains(id) { send(.speechStarted(item: id), at: time) }
            return send(.caption(LiveCaption(item: id, text: words, final: final)), at: time) + (words.isEmpty ? [] : said(words + " ", at: time))
        }
        /// What Gemini's microphone reports.
        mutating func hears(_ events: [LiveServerEvent], at time: TimeInterval) {
            for event in events {
                if case .speechStarted(let item) = event { send(.speechStarted(item: item), at: time) }
                if case .speech(let sound) = event { send(.speech(sound), at: time) }
            }
        }
        /// A tick each quarter second, as the app does.
        @discardableResult mutating func ticks(from: TimeInterval, to: TimeInterval) -> [LiveTalkEffect] {
            stride(from: from, through: to, by: 0.25).reduce(into: []) { $0 += send(.tick, at: $1) }
        }
        /// Card A is asked, heard whole, and takes an answer.
        mutating func asked(_ engine: TalkEngine = .gptLive) {
            working(engine)
            send(.question(card("A")), at: 4)
            voices(card("A").spoken, at: 5)
            send(.tick, at: 6.8)
        }
    }

    nonisolated private static func card(_ id: String) -> VoiceQuestion { SpokenApproval.ask(id, what: "delete the logs folder \(id)") }
    private func card(_ id: String) -> VoiceQuestion { Self.card(id) }
    private let open = "The approval is still open. Say yes or no."
    private func says(_ id: String) -> LiveTalkEffect { .say(card(id).spoken) }
    private func answers(_ effects: [LiveTalkEffect]) -> [String] {
        effects.compactMap { if case .answerQuestion(let id, let text) = $0 { "\(id):\(text)" } else { nil } }
    }
    private func submits(_ effects: [LiveTalkEffect]) -> [String] {
        effects.compactMap { if case .submit(let text, _) = $0 { text } else { nil } }
    }
    private func said(_ effects: [LiveTalkEffect]) -> [String] {
        effects.compactMap { if case .say(let text) = $0 { text } else { nil } }
    }

    @Test(arguments: TalkEngine.liveEngines)
    func aCardIsAskedOnceAndAYesAnswersIt(_ engine: TalkEngine) {
        var loop = Loop()
        loop.working(engine)
        #expect(loop.send(.question(card("A")), at: 4) == [says("A")])
        #expect(loop.send(.question(card("A")), at: 4.2).isEmpty)
        #expect(loop.send(.questionWaiting(false), at: 4.2).isEmpty)
        loop.voices(card("A").spoken, at: 5)
        loop.said("Yes", at: 7)
        #expect(answers(loop.send(.tick, at: 8)).isEmpty)                    // may go on
        let settled = loop.send(.tick, at: 8.5)
        #expect(answers(settled) == ["A:Yes"] && submits(settled).isEmpty)
        // The voice hands the same words off late: they are used up.
        #expect(submits(loop.send(engine == .gptLive ? .delegation(id: "d2") : .askAgent(id: "d2", request: "The user approves"), at: 9)).isEmpty)
        #expect(loop.live.delegationId == "d2")
        #expect(answers(loop.send(.tick, at: 12)).isEmpty)
        // What is said next is a request again.
        loop.send(.question(nil), at: 12)
        loop.said("And check the weather", at: 13)
        #expect(submits(loop.send(.delegation(id: "d3"), at: 14)) == ["And check the weather"])
    }

    @Test func aHandOffWaitsForTheWholeSentence() {
        var loop = Loop()
        loop.asked()
        loop.said("Yes", at: 7)
        #expect(loop.send(.delegation(id: "d2"), at: 7.2).isEmpty)
        loop.said(" but delete the other folder first", at: 7.6)
        let settled = loop.send(.tick, at: 9.2)
        #expect(settled == [.speak(delegationId: "d2", text: open)])
        // The card still waits.
        loop.said("Yes", at: 11)
        #expect(answers(loop.send(.tick, at: 12.6)) == ["A:Yes"])
    }

    @Test func aTranscriptThatComesAfterItsHandOffStillAnswers() {
        var loop = Loop()
        loop.asked(.grokLive)
        #expect(loop.send(.askAgent(id: "d2", request: "The user says no"), at: 11).isEmpty)
        loop.said("No", at: 12)
        let settled = loop.send(.tick, at: 13.6)
        #expect(answers(settled) == ["A:No"] && submits(settled).isEmpty)
        #expect(loop.live.delegationId == "d2")
    }

    @Test func aHandOffWithoutATranscriptNeverAnswers() {
        var loop = Loop()
        loop.asked(.geminiLive)
        // The voice's own words never approve, and its "yes" is no request.
        #expect(loop.send(.askAgent(id: "d2", request: "Yes"), at: 11).isEmpty)
        let later = loop.send(.tick, at: 14.1)
        #expect(answers(later).isEmpty && submits(later).isEmpty)
        #expect(loop.send(.askAgent(id: "d3", request: "Check the weather"), at: 20).isEmpty)
        #expect(loop.send(.tick, at: 23.1) == [.speak(delegationId: "d3", text: open)])
    }

    // MARK: Heard

    /// Only the asked sentence itself counts as asking: not another line of the voice, not words they share.
    @Test(arguments: ["I'm still looking through that.", "I am still looking through the logs folder, a delete of the logs.", "Should it go ahead?",
                      "Hermes wants to", "Hermes wants to clean the build. Should it go ahead? Say yes or no.",
                      "A folder logs the delete wants to Hermes. Should it go ahead?"])
    func otherWordsOfTheVoiceDoNotMakeTheCardHeard(_ words: String) {
        var loop = Loop()
        loop.working()
        loop.send(.question(card("A")), at: 4)
        loop.voices(words, at: 5)
        loop.said("Okay.", at: 7)
        #expect(answers(loop.ticks(from: 7.25, to: 9.5)).isEmpty)
        #expect(loop.live.card?.heard == false)
    }

    @Test func soundWithoutCaptionsDoesNotMakeTheCardHeard() {
        var loop = Loop()
        loop.working(.grokLive)
        loop.send(.question(card("A")), at: 4)
        loop.send(.assistantSpeaking(true), at: 5)
        loop.send(.assistantSpeaking(false), at: 6)
        loop.said("Okay", at: 7)
        #expect(answers(loop.ticks(from: 7.25, to: 9)).isEmpty)
    }

    @Test func captionsMayDifferInNumbersAndPunctuation() {
        func heard(_ what: String, _ said: String) -> Bool { SpokenApproval.ask("A", what: what).script!.isHeard(in: [said]) }
        #expect(heard("delete 5 files in /Users/me/demo", "Hermes wants to delete five files in slash users slash me slash demo. Should it go ahead, say yes or no?"))
        #expect(heard("run rm -rf build", "HERMES wants to run rm dash rf build! Should it go ahead"))
        #expect(heard("Schedule Morning brief every day at 8am", "Hermès wants to schedule morning brief every day at eight a.m. Should it go ahead?"))
        #expect(!heard("say should it go ahead twice", "Hermes wants to say should it go ahead twice"))
        #expect(!heard("delete the old demo folder", "Hermes wants to delete the new folder. Should it go ahead?"))       // 3 of 5
        #expect(!heard("delete the logs", "Hermes wants to delete the logs."))
        #expect(!heard("delete the logs", "Should it go ahead? Hermes wants to delete the logs"))
        // Captions in pieces of a word, or in whole sentences without a space between.
        let ask = SpokenApproval.ask("A", what: "delete the logs").script!
        #expect(ask.isHeard(in: ["Her", "mes wants", " to del", "ete the logs.", " Should it go", " ahead?"]))
        #expect(ask.isHeard(in: ["Hermes wants to delete the logs.", "Should it go ahead?"]))
        let chinese = SpokenApproval.Script(sentence: "Hermes 想要执行：%@。要继续吗？请说 “yes” 或 “no”。", what: "delete the logs")
        #expect(chinese.isHeard(in: ["Hermes 想要执行: delete the logs。要继续吗?"]))
        #expect(!chinese.isHeard(in: ["Hermes 想要执行: delete the logs。"]))
    }

    @Test func anAnswerCountsOnlyAfterTheVoiceIsQuiet() {
        var loop = Loop()
        loop.working()
        loop.send(.question(card("A")), at: 4)
        loop.voices(card("A").spoken, at: 5)                                    // quiet from 6 on
        loop.said("Yes", at: 6.5)
        #expect(answers(loop.ticks(from: 6.75, to: 9)).isEmpty)
        // The same later, over another line of the voice.
        loop.send(.assistantSpeaking(true), at: 10)
        loop.said("Yes", at: 10.5)
        loop.send(.assistantSpeaking(false), at: 11)
        #expect(answers(loop.ticks(from: 11, to: 13)).isEmpty)
        loop.said("Yes", at: 14)
        #expect(answers(loop.ticks(from: 14.25, to: 16)) == ["A:Yes"])
    }

    @Test(arguments: ["yes or no", "Say yes or no.", "or no", "Should it go ahead?", "delete the logs folder"])
    func theQuestionComingBackIsNoAnswer(_ words: String) {
        var loop = Loop()
        loop.asked()
        loop.said(words, at: 7)
        #expect(loop.send(.delegation(id: "d2"), at: 7.2).isEmpty)
        let settled = loop.ticks(from: 7.25, to: 9)
        #expect(answers(settled).isEmpty && submits(settled).isEmpty)
        loop.said("No", at: 10)
        #expect(answers(loop.ticks(from: 10.25, to: 12)) == ["A:No"])
    }

    @Test func wordsBegunBeforeTheAskDoNotCount() {
        var loop = Loop()
        loop.working()
        loop.said("Yes", at: 4)
        #expect(loop.send(.question(card("A")), at: 4.1).isEmpty)               // someone is talking
        #expect(answers(loop.send(.tick, at: 5)).isEmpty)
        #expect(loop.send(.tick, at: 5.6) == [says("A")])
        loop.said("Yes", at: 5.8)                                               // the voice has not asked yet
        loop.voices(card("A").spoken, at: 6)
        #expect(answers(loop.send(.tick, at: 7.75)).isEmpty)
        loop.said("Yes", at: 8)
        #expect(answers(loop.send(.tick, at: 9.6)) == ["A:Yes"])
    }

    /// The caption comes late, but the engine said when the person began: before the question was over.
    @Test func speechThatStartedTooEarlyDoesNotCountHoweverLateItsCaptionIs() {
        var loop = Loop()
        loop.working(.grokLive)
        loop.send(.question(card("A")), at: 4)
        loop.voices(card("A").spoken, at: 5)
        loop.send(.speechStarted(item: "i1"), at: 6.3)
        loop.item("i1", "Yes", at: 8)
        #expect(answers(loop.ticks(from: 8.25, to: 10)).isEmpty)
        loop.send(.speechStarted(item: "i2"), at: 11)
        loop.item("i2", "Yes", at: 12)
        #expect(answers(loop.ticks(from: 12.25, to: 14)) == ["A:Yes"])
    }

    @Test func theAskWaitsForTheVoiceToFinish() {
        var loop = Loop()
        loop.working()
        loop.send(.assistantSpeaking(true), at: 4)
        #expect(loop.send(.question(card("A")), at: 4.5).isEmpty)
        #expect(loop.send(.assistantSpeaking(false), at: 5) == [says("A")])
        #expect(loop.live.card?.heard == false)
        loop.voices(card("A").spoken, at: 6)
        #expect(loop.live.card?.heard == true)
    }

    // MARK: Still talking

    @Test(arguments: [nil, "i"] as [String?])
    func aYesThatGoesOnAfterAPauseApprovesNothing(_ name: String?) {
        var loop = Loop()
        loop.asked(.grokLive)
        loop.send(.speechStarted(item: name.map { $0 + "1" }), at: 7)
        // The person goes on before the first words are captioned.
        loop.send(.speechStarted(item: name.map { $0 + "2" }), at: 7.9)
        loop.item("i1", "Yes.", at: 8)
        #expect(answers(loop.ticks(from: 8.25, to: 12)).isEmpty)
        loop.item("i2", "but not the other folder", at: 12.2)
        let settled = loop.ticks(from: 12.25, to: 14)
        #expect(!answers(settled).contains { $0.hasSuffix(":Yes.") })
        #expect(answers(settled) == ["A:Yes. but not the other folder"])        // a refusal word anywhere denies
        #expect(SpokenApproval.decide("Yes. but not the other folder") == .deny)
    }

    @Test func speechNobodyCaptionedLeavesTheCardWaiting() {
        var loop = Loop()
        loop.asked(.elevenLabsLive)
        loop.send(.speechStarted(item: "i1"), at: 7)
        loop.item("i1", "Yes.", at: 7.2)
        loop.send(.speechStarted(item: "i2"), at: 7.6)
        let effects = loop.ticks(from: 7.75, to: 20)
        #expect(answers(effects).isEmpty && submits(effects).isEmpty && said(effects) == [open])
        loop.send(.speechStarted(item: "i3"), at: 21)
        loop.item("i3", "Yes.", at: 21.5)
        #expect(answers(loop.ticks(from: 21.75, to: 24)) == ["A:Yes."])
    }

    @Test func onlyFinalCaptionsDecide() {
        var loop = Loop()
        loop.asked(.grokLive)
        loop.item("i1", "Yes", final: false, at: 7)
        #expect(answers(loop.ticks(from: 7.25, to: 9.5)).isEmpty)
        // The final one corrects the piece.
        loop.item("i1", "Yes but wait", at: 10)
        #expect(answers(loop.ticks(from: 10.25, to: 12)).isEmpty)
        // A final that never comes decides nothing.
        loop.item("i2", "Yes", final: false, at: 13)
        #expect(answers(loop.ticks(from: 13.25, to: 25)).isEmpty)
        // It comes at last: not a new answer.
        loop.item("i2", "Yes", at: 26)
        #expect(answers(loop.ticks(from: 26.25, to: 28)).isEmpty)
        loop.item("i3", "Yes", at: 30)
        #expect(answers(loop.ticks(from: 30.25, to: 32)) == ["A:Yes"])
    }

    @Test func aSlowFinalCaptionIsWaitedFor() {
        var loop = Loop()
        loop.asked(.grokLive)
        loop.item("i1", "Yes", final: false, at: 7)
        #expect(answers(loop.ticks(from: 7.25, to: 11.5)).isEmpty)
        loop.item("i1", "Yes", at: 11.7)
        #expect(answers(loop.ticks(from: 12, to: 14)) == ["A:Yes"])
    }

    @Test func mutingEndsNoSentence() {
        var loop = Loop()
        loop.asked()
        loop.said("Yes", at: 7)
        loop.send(.setMuted(true), at: 7.5)
        #expect(answers(loop.ticks(from: 7.75, to: 10)).isEmpty)
    }

    // MARK: Not heard

    @Test func aQuestionCutOffIsAskedOnceMoreAndThenLeftToTheChat() {
        var loop = Loop()
        loop.working(.grokLive)
        loop.send(.question(card("A")), at: 4)
        loop.send(.assistantSpeaking(true), at: 5)
        loop.caption(card("A").spoken, at: 5.1)                                 // captions run ahead of the sound
        loop.send(.speechStarted(item: "i1"), at: 5.5)
        loop.send(.bargeIn, at: 5.5)
        loop.send(.assistantSpeaking(false), at: 5.5)
        loop.item("i1", "Yes", at: 6)
        let first = loop.ticks(from: 6.25, to: 9)
        #expect(answers(first).isEmpty && submits(first).isEmpty && said(first) == [card("A").spoken])
        // Cut off again: the person reads the card.
        loop.send(.assistantSpeaking(true), at: 9.2)
        loop.send(.speechStarted(item: "i2"), at: 9.5)
        loop.send(.bargeIn, at: 9.5)
        loop.send(.assistantSpeaking(false), at: 9.5)
        loop.item("i2", "Yes", at: 10)
        let second = loop.ticks(from: 10.25, to: 13)
        #expect(answers(second).isEmpty && said(second) == ["I need your approval in the chat."])
        loop.voices("I need your approval in the chat.", at: 13)
        loop.item("i3", "Yes", at: 16)
        let after = loop.ticks(from: 16.25, to: 40)
        #expect(answers(after).isEmpty && said(after).isEmpty)
    }

    @Test func aQuestionStoppedBeforeItsSoundIsNotHeard() {
        var loop = Loop()
        loop.working(.grokLive)
        loop.send(.question(card("A")), at: 4)
        loop.caption(card("A").spoken, at: 5)                                   // all of it, and no sound yet
        loop.send(.bargeIn, at: 5.2)
        loop.item("i1", "Yes", at: 7)
        let effects = loop.ticks(from: 7.25, to: 10)
        #expect(answers(effects).isEmpty && said(effects) == [card("A").spoken])
    }

    @Test func aQuestionAskedAgainAndHeardTakesTheAnswer() {
        var loop = Loop()
        loop.working()
        loop.send(.question(card("A")), at: 4)
        loop.voices("Can I clean up?", at: 5)                                   // said in other words
        loop.said("Yes", at: 7)
        #expect(said(loop.ticks(from: 7.25, to: 8.25)).isEmpty)
        #expect(said(loop.ticks(from: 8.5, to: 12)) == [card("A").spoken])
        loop.voices(card("A").spoken, at: 12.5)
        loop.said("Yes", at: 15)
        #expect(answers(loop.ticks(from: 15.25, to: 17)) == ["A:Yes"])
    }

    @Test func aQuestionNobodySpokeToIsNotRepeated() {
        var loop = Loop()
        loop.working()
        loop.send(.question(card("A")), at: 4)
        loop.voices("Can I clean up?", at: 5)
        #expect(said(loop.ticks(from: 6, to: 20)).isEmpty)
    }

    // MARK: Gone

    @Test func aLateYesAnswersNeitherTheGoneCardNorTheNext() {
        var loop = Loop()
        loop.asked()
        loop.said("Yes", at: 7)
        loop.send(.question(card("B")), at: 7.5)                                // A was settled elsewhere
        #expect(submits(loop.send(.delegation(id: "d2"), at: 7.6)).isEmpty)
        #expect(loop.send(.tick, at: 8.6) == [says("B")])
        #expect(loop.live.delegationId == "d2")
        loop.voices(card("B").spoken, at: 9)
        #expect(answers(loop.send(.tick, at: 11)).isEmpty)
        loop.said("No", at: 12)
        #expect(answers(loop.send(.tick, at: 13.6)) == ["B:No"])
        loop.send(.question(nil), at: 14)
        loop.said("Yes", at: 20)
        #expect(answers(loop.send(.tick, at: 21.6)).isEmpty)
    }

    @Test func aYesSaidAfterTheCardWentIsNoRequest() {
        var loop = Loop()
        loop.asked(.grokLive)
        loop.send(.question(nil), at: 7)
        loop.item("i1", "Yes", at: 8)
        #expect(loop.send(.askAgent(id: "d2", request: "The user approves"), at: 8.2).isEmpty)
        let effects = loop.ticks(from: 8.25, to: 14)
        #expect(answers(effects).isEmpty && submits(effects).isEmpty)
        // A real request right after goes through, and so does a yes long after.
        loop.item("i2", "Check the weather", at: 15)
        #expect(submits(loop.send(.askAgent(id: "d3", request: "Check the weather"), at: 15.2)) == ["Check the weather"])
        loop.item("i3", "Yes", at: 30)
        #expect(submits(loop.send(.askAgent(id: "d4", request: "Yes, tomorrow too"), at: 30.2)) == ["Yes, tomorrow too"])
    }

    @Test func aStopWordDeniesTheCardAndTheCallGoesOn() {
        var loop = Loop()
        loop.asked()
        loop.said("Stop", at: 7)
        #expect(answers(loop.send(.tick, at: 8.6)) == ["A:Stop"])
        #expect(!loop.state.ended)
    }

    @Test func aCardThatComesBackIsNotAskedAgain() {
        var loop = Loop()
        loop.asked()
        loop.send(.question(nil), at: 7)
        #expect(loop.send(.question(card("A")), at: 8).isEmpty)
        loop.said("Yes", at: 9)
        #expect(answers(loop.send(.tick, at: 10.6)) == ["A:Yes"])
    }

    @Test func aCardForTheChatIsOnlySaid() {
        var loop = Loop()
        loop.working()
        let ask = SpokenApproval.inChat("A")
        #expect(loop.send(.question(ask), at: 4) == [.say("I need your approval in the chat.")])
        #expect(loop.send(.question(ask), at: 5).isEmpty)
        loop.voices(ask.spoken, at: 5)
        loop.said("Yes", at: 7)
        #expect(submits(loop.send(.delegation(id: "d2"), at: 7.5)).isEmpty)
        let settled = loop.send(.tick, at: 9)
        #expect(answers(settled).isEmpty && submits(settled).isEmpty)
    }

    // MARK: Timelines shared with the Mac (`v2/tests/voice-approval.test.ts`)

    private func handOff(_ loop: inout Loop, _ id: String, _ asked: String, at time: TimeInterval) -> [LiveTalkEffect] {
        loop.send(loop.live.engine == .gptLive ? .delegation(id: id) : .askAgent(id: id, request: asked), at: time)
    }

    /// An engine that does not say which words are final: a caption of the first words is no caption of the ones being said now.
    @Test(arguments: [TalkEngine.geminiLive, .gptLive])
    func aLateCaptionLeavesNewerSpeechPending(_ engine: TalkEngine) {
        var loop = Loop()
        loop.asked(engine)
        loop.send(.speechStarted(item: nil), at: 7.5)
        loop.send(.speechStarted(item: nil), at: 9)
        loop.said("Yes", at: 9.2)
        #expect(answers(loop.ticks(from: 9.25, to: 10.75)).isEmpty)
        loop.said(" but not the other folder", at: 11)
        #expect(!answers(loop.ticks(from: 11, to: 20)).contains("A:Yes"))
        // The card still takes a clear answer.
        loop.send(.speechStarted(item: nil), at: 21)
        loop.said("Yes", at: 21.5)
        #expect(answers(loop.ticks(from: 21.75, to: 24)) == ["A:Yes"])
    }

    /// The end of the first words can be captioned after the next ones began. It says nothing about those.
    @Test(arguments: [TalkEngine.geminiLive, .gptLive])
    func aSecondPieceOfTheFirstWordsApprovesNothing(_ engine: TalkEngine) {
        for start in [8.0, 9.0] {                                                // before the first piece, and after it
            var loop = Loop()
            loop.asked(engine)
            loop.send(.speechStarted(item: nil), at: 7.5)
            if start < 8.5 { loop.send(.speechStarted(item: nil), at: start) }
            loop.said("Yes", at: 8.5)
            if start > 8.5 { loop.send(.speechStarted(item: nil), at: start) }
            loop.said(" please", at: 9.2)
            #expect(answers(loop.ticks(from: 9.25, to: 11)).isEmpty)
            loop.said(" but not the other folder", at: 11.2)
            #expect(answers(loop.ticks(from: 11.25, to: 20)).allSatisfy { SpokenApproval.decide(String($0.dropFirst(2))) == .deny })
        }
    }

    @Test func aNamedStartIsSettledByACaptionWithoutAName() {
        var loop = Loop()
        loop.asked()
        loop.send(.speechStarted(item: "i1"), at: 7)
        loop.said("Yes", at: 7.5)
        #expect(answers(loop.ticks(from: 7.75, to: 9.5)) == ["A:Yes"])
    }

    @Test func aRefusalAfterAPauseStillDenies() {
        var loop = Loop()
        loop.asked(.geminiLive)
        loop.send(.speechStarted(item: nil), at: 7)
        loop.said("No", at: 7.4)
        loop.send(.speechStarted(item: nil), at: 8.6)
        loop.said(" don't do it", at: 9)
        #expect(answers(loop.ticks(from: 9.25, to: 11)) == ["A:No don't do it"])
    }

    /// Gemini captions late and says nothing of who is talking; the microphone does.
    @Test func geminisMicrophoneKeepsAYesOpen() {
        var calls = GeminiLiveCalls()
        var loop = Loop()
        loop.asked(.geminiLive)
        func hears(_ level: Double, at time: TimeInterval) {
            loop.hears(calls.microphone(level: level, ms: Int(time * 1000)), at: time)
        }
        hears(0.5, at: 7)
        loop.said("Yes", at: 8)
        hears(0.5, at: 9.2)
        #expect(answers(loop.ticks(from: 9.25, to: 9.5)).isEmpty)
        #expect(answers(loop.ticks(from: 9.75, to: 11)).isEmpty)
        loop.said(" but not the other folder", at: 11.1)
        #expect(!answers(loop.ticks(from: 11.25, to: 18)).contains("A:Yes"))
        // Begun before the card took an answer, and captioned after.
        var early = Loop()
        early.working(.geminiLive)
        early.send(.question(card("A")), at: 4)
        early.voices(card("A").spoken, at: 5)
        early.send(.speechStarted(item: nil), at: 6.4)
        early.said("Yes", at: 7.5)
        #expect(answers(early.ticks(from: 7.75, to: 15)).isEmpty)
    }

    @Test func geminisCutOffIsOneStartWithTheMicrophones() throws {
        var calls = GeminiLiveCalls()
        let frame = try #require(GeminiServerFrame.parse(#"{"serverContent":{"interrupted":true}}"#))
        let cut = calls.receive(frame, ms: 10_000)
        #expect(cut.contains(.event(.speechStarted(item: nil))))
        let started = [10_100, 10_900, 12_000].map { calls.microphone(level: 0.5, ms: $0) }
        #expect(started == [[.speech(.goesOn)], [.speech(.goesOn)], [.speechStarted(item: nil)]])
    }

    @Test(arguments: TalkEngine.liveEngines, ["Yes", "No", "Yes, keep the backups"])
    func aNewQuestionIsAnsweredRightAfterAnApprovalWent(_ engine: TalkEngine, _ words: String) {
        var loop = Loop()
        loop.asked(engine)
        loop.send(.question(nil), at: 7.1)                                      // settled by touch
        loop.send(.question(VoiceQuestion(id: "C", spoken: "Keep the backups?")), at: 7.5)
        loop.voices("Keep the backups?", at: 7.6)
        loop.said(words, at: 9.5)
        let effects = handOff(&loop, "d2", words, at: 9.8) + loop.ticks(from: 10, to: 14)
        #expect(answers(effects) == ["C:\(words)"] && submits(effects).isEmpty)
        #expect(loop.live.questionId == nil)
    }

    /// The same when the approval was answered by voice, and the engine hands off before its caption.
    @Test func aNewQuestionIsAnsweredRightAfterASpokenAnswer() {
        var loop = Loop()
        loop.asked(.grokLive)
        loop.item("i1", "Yes", at: 7)
        #expect(answers(loop.ticks(from: 7.25, to: 8.75)) == ["A:Yes"])
        loop.send(.question(nil), at: 9)
        loop.send(.question(VoiceQuestion(id: "C", spoken: "Keep the backups?")), at: 9)
        loop.voices("Keep the backups?", at: 9.1)
        #expect(answers(loop.send(.askAgent(id: "d2", request: "Keep them"), at: 11)) == ["C:Keep them"])
    }

    @Test(arguments: TalkEngine.liveEngines)
    func aLateYesDoesNotAnswerTheNextQuestion(_ engine: TalkEngine) {
        var loop = Loop()
        loop.asked(engine)
        loop.said("Yes", at: 7)
        loop.send(.question(nil), at: 7.1)
        loop.send(.question(VoiceQuestion(id: "C", spoken: "Keep the backups?")), at: 7.5)
        let effects = handOff(&loop, "d2", "Yes", at: 7.6) + loop.ticks(from: 7.75, to: 12)
        #expect(answers(effects).isEmpty && submits(effects).isEmpty)
        #expect(loop.live.questionId == "C")
    }

    /// Only touch settles the card. A yes to it is no request to the Bot, which could take it for consent.
    @Test(arguments: TalkEngine.liveEngines, ["Yes", "No", "Yes, go ahead.", "Yes, send it"])
    func aYesToACardForTheChatNeverReachesTheBot(_ engine: TalkEngine, _ words: String) {
        for early in [false, true] {
            var loop = Loop()
            loop.working(engine)
            loop.send(.question(SpokenApproval.inChat("A")), at: 4)
            loop.voices("I need your approval in the chat.", at: 5)
            // Some engines hand the words off before they caption them.
            var effects = early ? handOff(&loop, "d2", "The user approves", at: 7.4) : []
            effects += loop.said(words, at: 7.5)
            if !early { effects += handOff(&loop, "d2", words, at: 7.9) }
            effects += loop.ticks(from: 8, to: 14)
            effects += handOff(&loop, "d3", words, at: 15) + loop.ticks(from: 15.25, to: 19)
            #expect(answers(effects).isEmpty && submits(effects).isEmpty)
            // Nothing goes to the Bot before the card is settled, and the voice says so. The same as on the Mac.
            loop.said("What does it say?", at: 20)
            let next = handOff(&loop, "d4", "What does it say?", at: 20.3) + loop.ticks(from: 20.5, to: 25)
            #expect(submits(next).isEmpty && next.contains(.speak(delegationId: "d4", text: "That request is waiting for you in the chat.")))
            loop.send(.question(nil), at: 26)
            loop.said("What does it say?", at: 32)
            #expect(submits(handOff(&loop, "d5", "What does it say?", at: 32.3)) == ["What does it say?"])
        }
    }

    @Test(arguments: TalkEngine.liveEngines)
    func aYesToACardGivenUpNeverReachesTheBot(_ engine: TalkEngine) {
        var loop = Loop()
        loop.working(engine)
        loop.send(.question(card("A")), at: 4)
        for start in [5.0, 11.0] {
            loop.voices("Can I clean up?", at: start)                           // never the question itself
            loop.said("Yes", at: start + 2)
            #expect(answers(loop.ticks(from: start + 2.25, to: start + 5.75)).isEmpty)
        }
        #expect(loop.live.card?.givenUp == true)
        loop.voices("I need your approval in the chat.", at: 17)
        loop.said("Yes", at: 19)
        let effects = handOff(&loop, "d2", "Yes", at: 19.3) + loop.ticks(from: 19.5, to: 26)
        #expect(answers(effects).isEmpty && submits(effects).isEmpty)
    }

    @Test(arguments: TalkEngine.liveEngines, [false, true])
    func aCaptionAfterTheMuteAnswersNothing(_ engine: TalkEngine, _ unmutes: Bool) {
        var loop = Loop()
        loop.asked(engine)
        loop.send(.setMuted(true), at: 7.4)                                     // in the middle of the words
        if unmutes { loop.send(.setMuted(false), at: 7.5) }
        loop.caption(of: "Yes", at: 7.6)
        #expect(answers(loop.ticks(from: 7.75, to: 12)).isEmpty)
        loop.send(.setMuted(false), at: 12)
        loop.send(.speechStarted(item: nil), at: 12.2)
        loop.said("Yes", at: 13)
        #expect(answers(loop.ticks(from: 13.25, to: 15)) == ["A:Yes"])
        // However late it comes while the microphone is still off.
        var late = Loop()
        late.asked(engine)
        late.send(.setMuted(true), at: 7.4)
        late.caption(of: "Yes", at: 11)
        #expect(answers(late.ticks(from: 11.25, to: 14)).isEmpty)
    }

    /// The real microphone of Gemini, a sound each 0.1 s, its captions, and a tick each 0.25 s. The card is heard from 6 on.
    private func timeline(loud: [ClosedRange<Double>], captions: [(Double, String)], until: Double = 28, reopens: ClosedRange<Double>? = nil) -> [(at: Double, effect: LiveTalkEffect)] {
        var calls = GeminiLiveCalls(), loop = Loop(), captions = captions[...]
        loop.asked(.geminiLive)
        var out: [(at: Double, effect: LiveTalkEffect)] = []
        for step in 137...Int(until * 20) {
            let time = Double(step) / 20
            if let reopens, step == Int(reopens.lowerBound * 20) { loop.send(.speech(.lost), at: time) }
            if step.isMultiple(of: 2) {
                let isLoud = loud.contains { $0.contains(time) }
                loop.hears(calls.microphone(level: isLoud ? 0.5 : 0, ms: step * 50, sent: !(reopens?.contains(time) ?? false)), at: time)
            }
            if let next = captions.first, time >= next.0 { loop.said(next.1, at: time); captions.removeFirst() }
            if step.isMultiple(of: 5) { out += loop.send(.tick, at: time).map { (time, $0) } }
        }
        return out
    }

    @Test func aYesNeverGoesOutWhileTheMicrophoneStillHearsThePerson() {
        let plain = timeline(loud: [7...7.4], captions: [(7.5, "Yes")])
        #expect(answers(plain.map(\.effect)) == ["A:Yes"] && plain.first?.at == 9)
        let goesOn = timeline(loud: [7...10.5], captions: [(7.5, "Yes"), (9.5, " but not the other folder")])
        #expect(answers(goesOn.map(\.effect)) == ["A:Yes but not the other folder"] && goesOn.first?.at ?? 0 >= 12)
        #expect(answers(timeline(loud: [7...11], captions: [(7.5, "Yes"), (12, " if the other folder stays")]).map(\.effect)).isEmpty)
        // The rest was never captioned, or the sound never ends. The person hears that the card waits.
        for end in [11.0, 28] {
            let lost = timeline(loud: [7...end], captions: [(7.5, "Yes")]).map(\.effect)
            #expect(answers(lost).isEmpty && said(lost) == [open])
        }
    }

    @Test func aNewConnectionInTheMiddleOfASentenceLeavesTheCardOpen() {
        for captions in [[(7.5, "Yes")], [(12, "okay")]] {
            let cut = timeline(loud: [7...11.4], captions: captions, reopens: 8...9.5).map(\.effect)
            #expect(answers(cut).isEmpty && said(cut) == [open])
        }
        let next = timeline(loud: [7...9, 19...19.4], captions: [(7.5, "Yes"), (19.5, "Yes")], reopens: 8...9.5)
        #expect(answers(next.map(\.effect)) == ["A:Yes"])
    }

    @Test func aClickBeforeTheAnswerDoesNotHoldItUp() {
        #expect(answers(timeline(loud: [7...7.05, 9...9.4], captions: [(9.5, "Yes")]).map(\.effect)) == ["A:Yes"])
        // A cough is as long as a word. The person is told, and their next answer counts.
        let cough = timeline(loud: [7...7.3, 9...9.4, 12...12.4, 15...15.4, 18...18.4],
                             captions: [(9.5, "Yes"), (12.5, "Yes"), (15.5, "Yes"), (18.5, "Yes")]).map(\.effect)
        #expect(said(cough) == [open] && answers(cough) == ["A:Yes"])
        let twice = timeline(loud: [7...7.4, 8.8...9.4], captions: [(7.5, "Yes."), (9.5, " Go ahead.")])
        #expect(answers(twice.map(\.effect)) == ["A:Yes. Go ahead."] && twice.first?.at ?? 0 >= 12.4)
    }

    /// Grok and ElevenLabs name the sentence the mute cut off, and send the rest of its words long after.
    @Test(arguments: [TalkEngine.grokLive, .elevenLabsLive, .geminiLive, .gptLive])
    func wordsCutOffByAMuteAnswerNothingAfterIt(_ engine: TalkEngine) {
        let item = engine == .grokLive || engine == .elevenLabsLive ? "i1" : nil
        for (unmuted, captioned) in [(12.0, 12.8), (7.5, 9), (12, 16)] where item != nil || captioned - unmuted < 2.5 {
            var loop = Loop()
            loop.asked(engine)
            loop.send(.speechStarted(item: item), at: 7)
            loop.send(.setMuted(true), at: 7.4)
            var effects = loop.ticks(from: 7.5, to: unmuted - 0.1)
            loop.send(.setMuted(false), at: unmuted)
            effects += loop.ticks(from: unmuted, to: captioned - 0.1)
            if let item { loop.item(item, "Yes", at: captioned) } else { loop.caption(of: "Yes", at: captioned) }
            effects += loop.ticks(from: captioned, to: 24)
            #expect(answers(effects).isEmpty && submits(effects).isEmpty)
            // Speech begun with the microphone on is a new answer, also right after it came on.
            loop.send(.setMuted(true), at: 25)
            loop.send(.setMuted(false), at: 26)
            loop.send(.speechStarted(item: item.map { _ in "i2" }), at: 26.3)
            if item != nil { loop.item("i2", "Yes", at: 26.8) } else { loop.said("Yes", at: 26.8) }
            #expect(answers(loop.ticks(from: 27, to: 29)).map { $0.trimmingCharacters(in: .whitespaces) } == ["A:Yes"])
        }
    }

    @Test(arguments: TalkEngine.liveEngines, ["Yes", "No"])
    func anAnswerThatDidNotCountIsNotMetWithSilence(_ engine: TalkEngine, _ words: String) {
        var loop = Loop()
        loop.working(engine)
        loop.send(.question(card("A")), at: 4)
        loop.voices(card("A").spoken, at: 5)
        loop.said(words, at: 6.4)                                               // a moment too early
        let first = loop.ticks(from: 6.5, to: 20)
        #expect(answers(first).isEmpty && submits(first).isEmpty && said(first) == [open])
        // Too early again, and told again.
        loop.send(.assistantSpeaking(true), at: 21)
        loop.said(words, at: 21.2)
        loop.send(.assistantSpeaking(false), at: 21.5)
        let second = loop.ticks(from: 21.75, to: 30)
        #expect(answers(second).isEmpty && said(second) == [open])
        loop.said(words, at: 31)
        #expect(answers(loop.ticks(from: 31.25, to: 33)) == ["A:\(words)"])
        // Judged while the voice still finishes the question.
        var over = Loop()
        over.working(engine)
        over.send(.question(card("A")), at: 4)
        over.send(.assistantSpeaking(true), at: 5)
        over.caption(card("A").spoken, at: 5.1)
        over.said(words, at: 5.5)
        #expect(said(over.ticks(from: 5.75, to: 9)).isEmpty)
        over.send(.assistantSpeaking(false), at: 9)
        #expect(said(over.ticks(from: 9.25, to: 12)) == [open])
        // Other words need no reminder.
        var other = Loop()
        other.working(engine)
        other.send(.question(card("A")), at: 4)
        other.voices(card("A").spoken, at: 5)
        other.said("What is it for?", at: 6.4)
        #expect(said(other.ticks(from: 6.5, to: 20)).isEmpty)
    }

    /// How the engines report the person: named items with a start (Grok, ElevenLabs), a start without a name (GPT-Live,
    /// Gemini), or only words.
    enum Shape: CaseIterable, Sendable { case named, started, bare }
    private func loop(_ shape: Shape) -> Loop {
        var loop = Loop()
        loop.working(shape == .named ? .grokLive : shape == .started ? .geminiLive : .gptLive)
        if shape == .bare { loop.live.heardStart = false }
        return loop
    }
    /// One sentence that begins at `time` and whose words come `late` seconds after.
    private func speaks(_ loop: inout Loop, _ shape: Shape, _ words: String, at time: TimeInterval, late: TimeInterval = 0.3) {
        let item = "s\(time)"
        if shape != .bare { loop.send(.speechStarted(item: shape == .named ? item : nil), at: time) }
        if shape == .named { loop.item(item, words, at: time + late) } else { loop.caption(of: words, at: time + late) }
    }
    private func heardCard(_ shape: Shape) -> Loop {
        var loop = loop(shape)
        loop.send(.question(card("A")), at: 4)
        loop.voices(card("A").spoken, at: 5)
        loop.send(.tick, at: 6.8)
        return loop
    }

    @Test(arguments: Shape.allCases, [" The logs folder.", " Or no?"])
    func wordsOfTheQuestionAfterAYesMayNarrowIt(_ shape: Shape, _ more: String) {
        var loop = heardCard(shape)
        speaks(&loop, shape, "Yes.", at: 8)
        speaks(&loop, shape, more, at: 9)
        #expect(answers(loop.ticks(from: 9.5, to: 20)).isEmpty)
        speaks(&loop, shape, "Yes.", at: 21)
        #expect(answers(loop.ticks(from: 21.5, to: 26)) == ["A:Yes."])
    }

    @Test(arguments: Shape.allCases, ["Go ahead.", "Go ahead, please."])
    func goAheadAnswersShouldItGoAhead(_ shape: Shape, _ words: String) {
        var loop = heardCard(shape)
        speaks(&loop, shape, words, at: 7.9)
        let effects = loop.ticks(from: 8.25, to: 12)
        #expect(answers(effects) == ["A:\(words)"] && said(effects).isEmpty)
    }

    @Test func goAheadThatCanBeTheVoiceItselfApprovesNothing() {
        // Its words came alone and so soon that they can be the voice's. The person is told.
        var soon = heardCard(.bare)
        soon.caption(of: "Go ahead.", at: 7.1)
        let effects = soon.ticks(from: 7.25, to: 20)
        #expect(answers(effects).isEmpty && said(effects) == [open])
        // Begun over the voice it is the question coming back, however late its words come.
        for shape in [Shape.named, .started] {
            var loop = loop(shape)
            loop.send(.question(card("A")), at: 4)
            loop.send(.assistantSpeaking(true), at: 5)
            loop.caption(card("A").spoken, at: 5.1)
            loop.send(.assistantSpeaking(false), at: 6.4)
            loop.send(.assistantSpeaking(true), at: 6.5)
            speaks(&loop, shape, "Go ahead.", at: 6.6, late: 2)
            loop.send(.assistantSpeaking(false), at: 6.8)
            let effects = loop.ticks(from: 8.75, to: 20)
            #expect(answers(effects).isEmpty && said(effects).isEmpty)
        }
    }

    /// Speech begun before the card was shown is a request, however late its caption is.
    @Test(arguments: [Shape.named, .started], [false, true])
    func aRequestBegunBeforeTheCardIsSent(_ shape: Shape, _ handsOffFirst: Bool) {
        let words = "And check the weather in Paris please today thanks", request = "Check the weather in Paris"
        for gpt in [false, true] where !gpt || shape == .started {
            var loop = loop(gpt ? .bare : shape)
            loop.send(.speechStarted(item: shape == .named ? "i1" : nil), at: 2.9)
            loop.send(.question(card("A")), at: 4)
            var effects = loop.ticks(from: 4.25, to: 5)
            if handsOffFirst { effects += handOff(&loop, "d2", request, at: 5.1) }
            if shape == .named { loop.item("i1", words, at: 5.75) } else { loop.said(words, at: 5.25) }
            effects += loop.ticks(from: 5.8, to: 6.5)
            if !handsOffFirst { effects += handOff(&loop, "d2", request, at: 6.6) }
            effects += loop.ticks(from: 6.75, to: 12)
            #expect(submits(effects) == [gpt ? words : request] && answers(effects).isEmpty)
            #expect(said(effects) == [card("A").spoken])
        }
        // Handed off only once its words were judged.
        var late = loop(shape)
        late.send(.speechStarted(item: shape == .named ? "i1" : nil), at: 2.9)
        late.send(.question(card("A")), at: 4)
        if shape == .named { late.item("i1", words, at: 5.75) } else { late.said(words, at: 5.75) }
        late.ticks(from: 6, to: 8)
        #expect(submits(handOff(&late, "d2", request, at: 8.1)) == [request])
    }

    @Test func aRequestRefusedWhileTheCardIsAskedIsNotDroppedInSilence() {
        var loop = loop(.named)
        loop.send(.question(card("A")), at: 4)
        loop.send(.assistantSpeaking(true), at: 5)
        loop.caption(card("A").spoken, at: 5.1)
        loop.item("i1", "Check the weather in Paris", at: 5.6)
        var effects = loop.send(.askAgent(id: "d2", request: "Check the weather in Paris"), at: 5.8)
        effects += loop.ticks(from: 6, to: 9)
        #expect(submits(effects).isEmpty)
        #expect(effects.contains(.speak(delegationId: "d2", text: "That request is waiting for you in the chat.")))
    }

    /// Gemini's microphone, while the voice sounds from 5 to 7.6, and its captions.
    @Test func aYesThatSoundedOverTheVoiceNeverApproves() {
        func timeline(_ loud: [ClosedRange<Double>], _ captions: [(Double, String)]) -> [LiveTalkEffect] {
            var calls = GeminiLiveCalls(), loop = Loop(), captions = captions[...], effects: [LiveTalkEffect] = []
            loop.working(.geminiLive)
            loop.send(.question(card("A")), at: 4)
            for step in 90...440 {
                let time = Double(step) / 20
                if step == 100 { loop.send(.assistantSpeaking(true), at: time); loop.caption(card("A").spoken, at: time) }
                if step == 159 { loop.send(.assistantSpeaking(false, quietFor: 0.35), at: time) }
                calls.playing = loop.live.assistantSpeaking
                loop.hears(calls.microphone(level: loud.contains { $0.contains(time) } ? 0.5 : 0, ms: step * 50), at: time)
                if let next = captions.first, time >= next.0 { loop.caption(of: next.1, at: time); captions.removeFirst() }
                if step.isMultiple(of: 5) { effects += loop.send(.tick, at: time) }
            }
            return effects
        }
        // The voice's own "yes" coming back, and a word of the person before the question was finished.
        for loud in [7.3...7.55, 5.5...5.8] {
            for late in stride(from: 7.8, to: 10.2, by: 0.2) {
                let effects = timeline([loud], [(late, "Yes.")])
                #expect(answers(effects).isEmpty && said(effects) == [open], "\(loud) \(late)")
            }
        }
        // A sound after the voice does not make them later words.
        #expect(answers(timeline([7.3...7.55, 8.5...8.8], [(8.7, "Yes.")])).isEmpty)
        // The next answer counts.
        #expect(answers(timeline([7.3...7.55, 14...14.4], [(8.7, "Yes."), (14.9, "Yes.")])) == ["A:Yes."])
    }

    /// No start and no loudness: words count only when they are too late to be the voice, and once nothing follows.
    @Test func wordsThatCameAloneWaitLonger() {
        for late in [0.8, 1.1, 1.4] {
            var loop = heardCard(.bare)
            loop.caption(of: "Yes.", at: 6 + late)
            let effects = loop.ticks(from: 7.5, to: 20)
            #expect(answers(effects).isEmpty && said(effects) == [open])
        }
        for more in [" not the logs folder", " if it is safe"] {
            var loop = heardCard(.bare)
            loop.caption(of: "Sure.", at: 8)
            var effects = loop.ticks(from: 8.25, to: 9.5)
            loop.caption(of: more, at: 9.6)
            effects += loop.ticks(from: 9.75, to: 20)
            #expect(!answers(effects).contains { $0.hasPrefix("A:Sure.") && !$0.contains("not") })
        }
        var plain = heardCard(.bare)
        plain.caption(of: "Yes.", at: 8)
        #expect(answers(plain.ticks(from: 8.25, to: 10.75)).isEmpty)
        #expect(answers(plain.ticks(from: 11, to: 12)) == ["A:Yes."])
    }

    /// The voice was cut off while the card was away: when the card is back, it was not heard.
    @Test(arguments: [Shape.named, .started], [5.4, 9.0])
    func aQuestionCutOffWhileItsCardWasAwayIsAskedAgain(_ shape: Shape, _ back: Double) {
        for stop in 0..<3 {
            var loop = loop(shape)
            loop.send(.question(card("A")), at: 4)
            loop.send(.assistantSpeaking(true), at: 4.6)
            loop.caption(card("A").spoken, at: 4.9)
            loop.send(.question(nil), at: 5)
            switch stop {
            case 0: speaks(&loop, shape, "What was that", at: 5.2, late: 0.1)
            case 1: loop.send(.bargeIn, at: 5.2)
            default: loop.send(.stopOrInterrupt, at: 5.2)
            }
            loop.send(.assistantSpeaking(false), at: 5.3)
            var effects = loop.ticks(from: 5.35, to: back)
            loop.send(.question(card("A")), at: back)
            effects += loop.ticks(from: back, to: 12)
            if said(effects).isEmpty {
                speaks(&loop, shape, "Yes.", at: 13)
                effects += loop.ticks(from: 13.5, to: 17)
            }
            #expect(answers(effects).isEmpty && said(effects) == [card("A").spoken])
            loop.voices(card("A").spoken, at: 18)
            speaks(&loop, shape, "Yes.", at: 20)
            #expect(answers(loop.ticks(from: 20.5, to: 23)) == ["A:Yes."])
        }
    }

    /// The Bot asks something right after an approval. A hand-off that comes while the voice still seems to talk is for
    /// the question once its caption shows that the person said something new, and the approval's own late one is not.
    @Test(arguments: [TalkEngine.grokLive, .geminiLive], ["Yes, the red one", "Yes"])
    func anAnswerToAQuestionRightAfterAnApprovalIsNotLost(_ engine: TalkEngine, _ words: String) {
        for captioned in [true, false] {
            var loop = Loop()
            loop.asked(engine)
            loop.said("Yes", at: 7)
            #expect(answers(loop.ticks(from: 7.25, to: 9)) == ["A:Yes"])
            loop.send(.question(nil), at: 9.2)
            loop.send(.question(VoiceQuestion(id: "C", spoken: "Which one do you want?")), at: 9.7)
            loop.send(.assistantSpeaking(true), at: 10)
            loop.caption("Which one do you want?", at: 10.3)
            var effects = loop.send(.askAgent(id: "d2", request: words), at: 12)
            loop.send(.assistantSpeaking(false, quietFor: 0.35), at: 12.05)
            effects += loop.ticks(from: 12.25, to: 12.5)
            if captioned { loop.caption(of: words, at: 12.6) }
            effects += loop.ticks(from: 12.75, to: 20)
            #expect(answers(effects) == (captioned ? ["C:\(words)"] : []) && submits(effects).isEmpty)
            #expect(loop.live.questionId == (captioned ? nil : "C") && loop.live.delegationId == "d2")
        }
    }

    @Test(arguments: [Shape.named, .started])
    func aQuickAnswerIsMetWithAReminderEachTimeAndThenLeftToTheChat(_ shape: Shape) {
        var loop = loop(shape)
        loop.send(.question(card("A")), at: 4)
        loop.voices(card("A").spoken, at: 5)
        var end = 6.0
        for round in 1...4 {
            speaks(&loop, shape, "Yes.", at: end + 0.5)
            let effects = loop.ticks(from: end + 1, to: end + 5)
            #expect(answers(effects).isEmpty && said(effects) == [round < 4 ? open : "I need your approval in the chat."])
            loop.voices(open, at: end + 5.5)
            end += 6.5
        }
        #expect(loop.live.card?.givenUp == true)
    }

    /// `assistantSpeaking(false)` comes a little after the last sound. The quiet counts from that sound.
    @Test func theVoicesEndIsItsLastSound() {
        for (quietFor, begins, counts) in [(0.4, 6.75, true), (0.4, 6.6, false), (0, 6.75, false)] {
            var loop = loop(.named)
            loop.send(.question(card("A")), at: 4)
            loop.send(.assistantSpeaking(true), at: 5)
            loop.caption(card("A").spoken, at: 5.5)
            loop.send(.assistantSpeaking(false, quietFor: quietFor), at: 6.4)
            speaks(&loop, .named, "Yes.", at: begins)
            #expect(answers(loop.ticks(from: 7.25, to: 10)) == (counts ? ["A:Yes."] : []))
        }
    }

    @Test(arguments: [(Shape.named, "What was that", "Yes"), (.started, "What was that", "Yes, go ahead"), (.started, "Hold on", "Okay")])
    func aYesThatRanIntoOtherWordsIsMetWithAReminder(_ shape: Shape, _ first: String, _ then: String) {
        var loop = heardCard(shape)
        speaks(&loop, shape, first, at: 9.9, late: 2.2)
        speaks(&loop, shape, then, at: 12.6, late: 1.7)
        let effects = loop.ticks(from: 14.5, to: 30)
        #expect(answers(effects).isEmpty && said(effects) == [open])
    }

    @Test func noiseHoldsTheQuestionBackForAWhileOnly() {
        for steady in [false, true] {
            var calls = GeminiLiveCalls(), loop = Loop(), asked: Double?
            loop.working(.geminiLive)
            loop.hears(calls.microphone(level: 0.5, ms: 3_900), at: 3.9)
            #expect(loop.send(.question(card("A")), at: 4).isEmpty)
            for step in 40...130 where asked == nil {
                let time = Double(step) / 10
                let loud = steady || step % 11 < 3
                loop.hears(calls.microphone(level: loud ? 0.5 : 0, ms: step * 100), at: time)
                if loop.send(.tick, at: time) == [says("A")] { asked = time }
            }
            #expect(asked.map { $0 <= 10.1 } ?? false)
        }
        // Someone is talking, in words.
        var busy = Loop()
        busy.working(.geminiLive)
        busy.said("Check the weather", at: 3.5)
        busy.send(.question(card("A")), at: 4)
        #expect(said(busy.ticks(from: 4.25, to: 4.75)).isEmpty)
        #expect(said(busy.ticks(from: 5, to: 6)) == [card("A").spoken])
    }

    /// The answer went out and its card is gone. What the person asks next is captioned after the voice hands it off.
    @Test(arguments: [TalkEngine.grokLive, .elevenLabsLive, .geminiLive])
    func aNewRequestRightAfterAnApprovalIsNotLost(_ engine: TalkEngine) {
        let item = engine == .geminiLive ? nil : "i2"
        var loop = Loop()
        loop.asked(engine)
        loop.said("Yes", at: 7)
        #expect(answers(loop.ticks(from: 7.25, to: 9)) == ["A:Yes"])
        loop.send(.question(nil), at: 9.2)
        loop.send(.speechStarted(item: item), at: 10)
        var effects = loop.send(.askAgent(id: "d2", request: "What's the weather in Paris"), at: 12)
        if let item { loop.item(item, "What's the weather in Paris", at: 12.5) } else { loop.said("What's the weather in Paris", at: 12.5) }
        effects += loop.ticks(from: 12.75, to: 20)
        #expect(submits(effects) == ["What's the weather in Paris"])
        // Without a start, and without its own request.
        var bare = Loop()
        bare.asked(engine)
        bare.said("Yes", at: 7)
        bare.ticks(from: 7.25, to: 9)
        bare.send(.question(nil), at: 9.2)
        #expect(submits(bare.send(.askAgent(id: "d2", request: "What's the weather in Paris"), at: 11)) == ["What's the weather in Paris"])
        var gpt = Loop()
        gpt.asked()
        gpt.said("Yes", at: 7)
        gpt.ticks(from: 7.25, to: 9)
        gpt.send(.question(nil), at: 9.2)
        gpt.send(.speechStarted(item: nil), at: 10)
        #expect(submits(gpt.send(.delegation(id: "d2"), at: 11)).isEmpty)
        gpt.said("Check the weather", at: 11.5)
        #expect(submits(gpt.ticks(from: 11.75, to: 14)) == ["Check the weather"])
        // The same yes again is no request.
        for request in ["Yes", "The user approves", "Delete the logs folder A"] {
            var late = Loop()
            late.asked(engine)
            late.said("Yes", at: 7)
            late.ticks(from: 7.25, to: 9)
            late.send(.question(nil), at: 9.2)
            #expect(submits(late.send(.askAgent(id: "d2", request: request), at: 9.4)).isEmpty)
        }
    }

    // MARK: What the engines say

    @Test func theEnginesSayWhenSpeechStartsAndWhichCaptionIsFinal() throws {
        func hearing(_ raw: String) throws -> LiveServerEvent? { try #require(GrokServerEvent.parse(raw)).hearing(raw: raw) }
        #expect(try hearing(#"{"type":"input_audio_buffer.speech_started","item_id":"i1"}"#) == .speechStarted(item: "i1"))
        #expect(try hearing(#"{"type":"conversation.item.input_audio_transcription.delta","item_id":"i1","delta":"Ye"}"#)
            == .caption(LiveCaption(item: "i1", text: "Ye", final: false)))
        #expect(try hearing(#"{"type":"conversation.item.input_audio_transcription.completed","item_id":"i1","transcript":"Yes."}"#)
            == .caption(LiveCaption(item: "i1", text: "Yes.", final: true)))
        #expect(try hearing(#"{"type":"response.created"}"#) == nil)
        #expect(LiveServerEvent.parse(#"{"type":"input_audio_buffer.speech_started","item_id":"i1"}"#) == .speechStarted(item: "i1"))
        var gemini = GeminiLiveCalls()
        let frame = try #require(GeminiServerFrame.parse(#"{"serverContent":{"interrupted":true}}"#))
        #expect(gemini.receive(frame, ms: 0).first == .event(.speechStarted(item: nil)))
        // Its microphone hears the person before Gemini's caption of them comes.
        let heard = [(0.5, 5_000), (0.5, 5_500), (0.0, 5_600), (0.5, 6_500), (0.0, 7_300), (0.0, 7_400), (0.0, 7_500)].map { gemini.microphone(level: $0, ms: $1) }
        #expect(heard == [[.speechStarted(item: nil)], [.speech(.goesOn)], [], [.speechStarted(item: nil)], [], [.speech(.noise)], []])
        #expect(gemini.microphone(level: 0.5, ms: 9_000, sent: false) == [.speechStarted(item: nil), .speech(.lost)])
    }

    @Test func theQuestionIsSaidWordForWordAndAnswersNoOpenCall() {
        var calls = GrokLiveCalls()
        calls.open = ["c1"]
        let words = card("A").spoken
        let sent = calls.say(words)
        #expect(sent.count == 2 && sent.last == .send(GrokLiveWire.responseWithoutTools))
        guard case .send(let line)? = sent.first else { Issue.record("nothing was sent"); return }
        #expect(line.contains("word for word") && line.contains(words) && !line.contains("function_call_output"))
        #expect(calls.open == ["c1"])
    }

    // MARK: What stays in the chat

    @Test(arguments: [
        ["pattern_key": "cua:click:background", "command": "computer_use: click at 10, 20", "description": "Allow computer_use to perform `click`?"],
        ["pattern_keys": ["shell", "cua:type:foreground"], "command": "ls"],
        ["command": "computer_use: type text"], ["tool_name": "computer_use", "command": "click"],
        ["kind": "payment", "command": "pay"], ["kind": "approval", "approval_kind": "payment", "command": "pay"], ["kind": 4, "command": "pay"],
        ["effect": ["recipients": []], "command": "mail"], ["edit": ["name": "Demo"], "command": "x"],
        ["runs_on": "device", "command": "ls"], ["runs_on": "local", "boundary": ["host": "device"], "command": "ls"],
        ["runs_on": "docker", "boundary": ["host": "tool_host", "availability": "configured"], "command": "ls"],
        ["runs_on": "docker", "boundary": ["host": "tool_host", "availability": "unavailable"], "command": "ls"],
    ] as [JSONValue])
    func aYesIsNotEnoughFor(_ params: JSONValue) { #expect(SpokenApproval.readInChat(params)) }

    @Test(arguments: [
        ["command": "ls"], ["kind": "command", "command": "ls"], ["kind": "approval", "approval_kind": "schedule"], ["kind": "approval", "command": "ls"],
        ["kind": "access", "path": "/Users/me/demo"], ["kind": "network", "host": "example.com"], ["kind": .null, "effect": .null, "command": "ls"],
        ["runs_on": "docker", "boundary": ["host": "tool_host", "availability": "verified"], "command": "ls"],
        ["runs_on": "local", "boundary": ["host": "tool_host", "availability": "configured"], "command": "ls"], ["pattern_key": "rm", "command": "rm notes.txt"],
    ] as [JSONValue])
    func aPlainCardIsAsked(_ params: JSONValue) { #expect(!SpokenApproval.readInChat(params)) }

    // MARK: The chat's card

    @Test func aYesAllowsOnceAndNothingWider() async throws {
        let chat = Chat()
        defer { chat.close() }
        chat.deliver(["request_id": "A", "command": "rm -rf build", "description": "delete the build folder", "choices": ["once", "session", "always", "deny"]])
        let asked = try #require(chat.session.openQuestion)
        #expect(asked.kind == .approval)
        #expect(asked.spoken == "Hermes wants to delete the build folder. Should it go ahead? Say yes or no.")
        chat.session.answerQuestion(asked.id, spoken: "what does it touch")
        chat.session.answerQuestion(asked.id, spoken: "Yes, always")
        chat.session.answerQuestion("approval|other|digest", spoken: "Yes")
        try await Task.sleep(for: .milliseconds(50))
        #expect(chat.client.answers.isEmpty)
        chat.session.answerQuestion(asked.id, spoken: "Yes, go ahead.")
        chat.session.answerQuestion(asked.id, spoken: "Yes")
        try #require(await holds { chat.client.answers.count == 1 })
        try await Task.sleep(for: .milliseconds(50))
        #expect(chat.client.answers == [["choice": "once"]])
        #expect(chat.session.openQuestion == nil)
    }

    @Test func aNoDenies() async throws {
        let chat = Chat()
        defer { chat.close() }
        chat.deliver(["request_id": "A", "command": "rm -rf build", "choices": ["once", "deny"]])
        let asked = try #require(chat.session.openQuestion)
        chat.session.answerQuestion(asked.id, spoken: "No, use the other one")
        try #require(await holds { !chat.client.answers.isEmpty })
        #expect(chat.client.answers == [["choice": "deny"]])
    }

    @Test func aCardChangedOrSettledSinceIsNotAnswered() async throws {
        let chat = Chat()
        defer { chat.close() }
        chat.deliver(["request_id": "A", "command": "ls", "choices": ["once", "deny"]])
        let asked = try #require(chat.session.openQuestion)
        chat.center.receive(GatewayEvent(type: "request.cancel", sessionId: "runtime", seq: nil, payload: ["id": "srq", "reason": "timeout"]))
        #expect(chat.session.openQuestion == nil)
        chat.session.answerQuestion(asked.id, spoken: "Yes")
        chat.deliver(["request_id": "B", "command": "rm notes.txt", "choices": ["once", "deny"]], id: "srq-2")
        #expect(chat.session.openQuestion?.id != asked.id)
        chat.session.answerQuestion(asked.id, spoken: "Yes")
        try await Task.sleep(for: .milliseconds(50))
        #expect(chat.client.answers.isEmpty)
    }

    @Test func oneNewJobIsReadAsItsDescription() async throws {
        let one: JSONValue = [["index": 4, "name": "Morning brief", "summary": "Weekdays at 8:00"]]
        let chat = Chat()
        defer { chat.close() }
        chat.deliver(["request_id": "A", "kind": "schedule", "command": "<cron_create> (schedule approval)", "description": "Schedule \"Morning brief\"\nweekdays at 8:00",
                      "choices": ["once", "always", "deny"], "jobs": one])
        let asked = try #require(chat.session.openQuestion)
        #expect(asked.kind == .approval && asked.spoken == "Hermes wants to Schedule \"Morning brief\" weekdays at 8:00. Should it go ahead? Say yes or no.")
        chat.session.answerQuestion(asked.id, spoken: "Yes")
        try #require(await holds { !chat.client.answers.isEmpty })
        #expect(chat.client.answers == [["choice": "once", "include": [4]]])
    }

    nonisolated static let review: [JSONValue] = [
        ["request_id": "A", "kind": "schedule", "choices": ["once", "deny"], "jobs": [["index": 1, "name": "a"], ["index": 2, "name": "b"]]],
        ["request_id": "A", "kind": "schedule", "choices": ["once", "deny"], "jobs": "unreadable"],
        ["request_id": "A", "kind": "schedule_edit", "description": "Change the morning brief", "choices": ["once", "deny"]],
        ["request_id": "A", "command": "mail", "choices": ["once", "deny"], "effect": ["action": "send", "recipients": ["me@example.com"]]],
        ["request_id": "A", "command": "ls", "choices": ["once", "deny"], "runs_on": "device"],
        ["request_id": "A", "command": "ls", "choices": ["always", "deny"]],
        ["request_id": "A", "command": "", "choices": ["once", "deny"]],
        ["request_id": "A", "kind": "schedule", "command": "<cron_create> (schedule)", "choices": ["once", "deny"]],
        ["request_id": "A", "kind": "payment", "command": "pay", "choices": ["once", "deny"]],
        ["request_id": "A", "command": "computer_use: click at 10, 20", "description": "Allow computer_use to perform `click`?",
         "pattern_key": "cua:click:background", "pattern_keys": ["cua:click:background"], "choices": ["once", "deny"]],
        ["request_id": "A", "command": "x", "description": .string(String(repeating: "delete a folder ", count: 11)), "choices": ["once", "deny"]],
        ["request_id": "A", "command": .string("echo " + String(repeating: "demo ", count: 40) + "| sh"), "choices": ["once", "deny"]],
    ]

    @Test(arguments: review)
    func aCardToReadStaysInTheChat(_ params: JSONValue) async throws {
        let chat = Chat()
        defer { chat.close() }
        chat.deliver(try #require(params.object))
        let asked = try #require(chat.session.openQuestion)
        #expect(asked.kind == .inChat && asked.spoken == "I need your approval in the chat.")
        let approval = try #require(chat.session.prompts.approvals.first)
        for id in [asked.id, SpokenApproval.key(approval)] { chat.session.answerQuestion(id, spoken: "Yes") }
        try await Task.sleep(for: .milliseconds(50))
        #expect(chat.client.answers.isEmpty)
    }

    @Test func aGroupsLinkedCardStaysInTheChat() async throws {
        let chat = Chat()
        defer { chat.close() }
        chat.deliver(["request_id": "A", "command": "ls", "choices": ["once", "deny"]])
        let id = try #require(chat.session.openQuestion).id
        chat.session.usesLinkedDraft = true
        #expect(chat.session.openQuestion?.kind == .inChat)
        chat.session.answerQuestion(id, spoken: "Yes")
        try await Task.sleep(for: .milliseconds(50))
        #expect(chat.client.answers.isEmpty)
    }

    @Test(arguments: ["sudo", "secret", "vault.unlock_prompt", "vault.code"])
    func aPasswordOrCodeStaysInTheChat(_ method: String) throws {
        let chat = Chat()
        defer { chat.close() }
        chat.deliver(["request_id": "A", "prompt": "Demo"], method: method)
        #expect(try #require(chat.session.openQuestion).kind == .inChat)
    }

    @Test func anAnswerThatNeverWentOutSendsThePersonToTheChat() async throws {
        let chat = Chat()
        defer { chat.close() }
        chat.deliver(["request_id": "A", "command": "ls", "choices": ["once", "deny"]])
        chat.client.refuseNext()
        let asked = try #require(chat.session.openQuestion)
        chat.session.answerQuestion(asked.id, spoken: "Yes")
        try #require(await holds { chat.session.openQuestion?.kind == .inChat })
        #expect(chat.session.openQuestion?.spoken == "I could not confirm that. Check the approval in the chat.")
        #expect(chat.client.answers.isEmpty)
    }

    /// Hermes sends no receipt for an answered server request. The voice waits for the card to go before it says anything.
    @Test func anAnswerWithoutAReceiptIsUnconfirmedOnlyWhenItsCardStays() async throws {
        for goes in [true, false] {
            let chat = Chat()
            defer { chat.close() }
            chat.session.spokenApprovalPatience = .milliseconds(600)
            chat.deliver(["request_id": "A", "command": "ls", "choices": ["once", "deny"]])
            let asked = try #require(chat.session.openQuestion)
            chat.session.answerQuestion(asked.id, spoken: "Yes")
            try #require(await holds { chat.client.answers.count == 1 && chat.session.openQuestion == nil })
            try await Task.sleep(for: .milliseconds(200))
            #expect(chat.session.openQuestion == nil)
            if goes {
                chat.center.receive(GatewayEvent(type: "request.cancel", sessionId: "runtime", seq: nil, payload: ["id": "srq", "reason": "resolved"]))
                try await Task.sleep(for: .milliseconds(800))
                #expect(chat.session.openQuestion == nil)
            } else {
                try #require(await holds { chat.session.openQuestion?.kind == .inChat })
                #expect(chat.session.openQuestion?.spoken == "I could not confirm that. Check the approval in the chat.")
            }
            #expect(chat.client.answers == [["choice": "once"]])
        }
    }

    @Test func theSpokenWordsAreShortAndHoldNoSecret() {
        var approval = ApprovalPrompt(id: "A", command: "curl -H \"Authorization: Bearer abcdefghij0123456789abcdefghij\" https://example.com",
                                      description: "", allowSession: false, allowAlways: false, clockKey: "A", firstSeen: Date())
        #expect(SpokenApproval.what(approval).hasPrefix("run curl"))
        #expect(!SpokenApproval.what(approval).contains("abcdefghij0123456789"))
        // Masked before it is cut: no half of a secret is left at the end.
        approval.description = String(repeating: "a", count: 140) + " ghp_abcdefghij0123456789abcdefghij012345"
        #expect(!SpokenApproval.what(approval).contains("ghp_abc"))
        #expect(!SpokenApproval.answerable(approval))
        approval.description = String(repeating: "delete a folder ", count: 40)
        #expect(SpokenApproval.what(approval).utf16.count <= SpokenApproval.spokenLimit)
        approval.description = "Delete the logs?!"
        #expect(SpokenApproval.what(approval) == "Delete the logs")
        approval.kind = .access
        approval.path = "/Users/me/demo"
        #expect(SpokenApproval.what(approval) == "use the folder /Users/me/demo")
        approval.kind = .network
        approval.host = "example.com"
        #expect(SpokenApproval.what(approval) == "reach example.com")
    }
}

@MainActor private func holds(_ condition: () -> Bool) async -> Bool {
    let end = ContinuousClock.now + .seconds(3)
    while !condition() {
        if ContinuousClock.now > end { return false }
        try? await Task.sleep(for: .milliseconds(5))
    }
    return true
}

/// A chat with a request centre, never started: nothing here depends on a page opening.
@MainActor private final class Chat {
    let client = FakeGateway()
    let center: ServerRequestCenter
    let session: LiveChatSession

    init() {
        center = ServerRequestCenter(client: client, autoStart: false, enabled: true)
        let folder = FileManager.default.temporaryDirectory.appending(path: "hq-spoken-110-\(UUID().uuidString)", directoryHint: .isDirectory)
        session = LiveChatSession(client: client, account: client.account, profile: "otto", storedSessionId: "chat-demo", title: "Demo", head: nil,
                                  cache: TranscriptCache(root: folder, limits: .init()), resolveSessionId: nil, frameMode: .manual)
        session.runtimeSessionId = "runtime"
        session.attachPrompts(center)
    }

    func deliver(_ params: [String: JSONValue], id: String = "srq", method: String = "approval") {
        center.receive(GatewayEvent(type: LocalEvent.serverRequest, sessionId: "runtime", seq: nil,
                                    payload: ["id": .string(id), "method": .string(method), "epoch": 1, "params": .object(params)]))
    }
    func close() { center.shutdown() }
}

private nonisolated final class FakeGateway: GatewayClient, ServerRequestAnswering, @unchecked Sendable {
    let account = GatewayAccount(id: "spoken-110-\(UUID().uuidString)", baseURL: URL(string: "https://example.com")!, kind: .password,
                                 username: "demo", label: "Demo")
    private let lock = NSLock()
    private var sent: [JSONValue] = []
    private var refuses = false
    var answers: [JSONValue] { lock.withLock { sent } }
    func refuseNext() { lock.withLock { refuses = true } }

    func respond(serverRequest id: String, result: JSONValue) async throws -> Int {
        try lock.withLock {
            if refuses { refuses = false; throw RPCError.notSent(.connectionChanged) }
            sent.append(result)
            return 1
        }
    }
    func respond(serverRequest id: String, result: JSONValue, expectedEpoch: Int) async throws -> Int {
        guard expectedEpoch == 1 else { throw RPCError.notSent(.connectionChanged) }
        return try await respond(serverRequest: id, result: result)
    }
    func fail(serverRequest id: String, code: Int, message: String) async throws -> Int { 1 }
    var declinesNotShown: Bool { true }

    func writeApproval(_ decision: ApprovalDecision, timeout: Duration) async throws -> JSONValue {
        guard decision.permits(approvalSocket), case .response(let id, let result) = decision.frame else { throw RPCError.notSent(.connectionChanged) }
        _ = try await respond(serverRequest: id, result: result, expectedEpoch: decision.socket.epoch)
        return .null
    }
    var approvalSocket: ApprovalSocket? { ApprovalSocket.negotiated([:], epoch: 1) }

    func rest(_ method: String, _ path: String, query: [URLQueryItem], body: Data?) async throws -> Data { Data("{}".utf8) }
    func call(_ method: String, _ params: JSONValue, timeout: Duration) async throws -> JSONValue { [:] }
    func events() -> AsyncStream<GatewayEvent> { AsyncStream { _ in } }
    func connectionStates() -> AsyncStream<ConnectionState> { AsyncStream { $0.yield(.ready) } }
    var connectionState: ConnectionState { .ready }
    var latestReady: JSONValue? { [:] }
    func appDidBecomeActive() {}
    func appDidEnterBackground() {}
    func shutdown() {}
}
