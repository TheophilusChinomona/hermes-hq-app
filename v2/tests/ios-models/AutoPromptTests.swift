import Testing
@testable import HermesHQNative

@MainActor
struct AutoPromptTests {
    @Test func restoredUserPromptsMatchTheOriginalMessage() {
        let words = "Please use room B.\n\nKeep the same time."
        let tag = "[Hermes HQ Auto]"
        for prefix in [tag,
                       tag + "\n[Apply this guidance only to requests tagged [Hermes HQ Auto], including this one.]",
                       tag + "\n[Use this guidance only on messages with the Auto tag. Follow the user’s directions.]"] {
            let prompt = prefix + "\n\n" + words
            let rows: [JSONValue] = [["role": "user", "content": .string(prompt)],
                                     ["role": "assistant", "content": .string(prompt)]]
            #expect(Hydration.fold(rows).messages.map(\.plainText) == [words, prompt])
            #expect(Hydration.userDisplayKey(prompt) == Hydration.userDisplayKey(words))
            #expect(PhoneChatText.shown(prompt) == words)
            let cached = ChatMessage(id: "saved", role: .user, parts: [.text(prompt)], timestamp: nil, rowId: 10)
            #expect(SentTitles().applied(to: [cached]).first?.plainText == words)
        }
        for literal in [tag, tag + "\nExample", "Explain " + tag + "\n\nExample"] {
            #expect(Hydration.strippingTurnContext(literal) == literal)
        }
    }

    @Test func repeatedLivePromptAppearsOnce() async throws {
        let h = try ChatHarness()
        h.setPage("24", rows: [])
        let s = h.make()
        try #require(await h.open())
        let start = h.event("message.start", ["user_row_id": 20, "inflight": ["user": "[Hermes HQ Auto]\n\nFrom Mac"]], seq: 50)
        await h.emit([start, start])
        #expect(s.messages.map(\.plainText) == ["From Mac"])
        s.stopObserving()
    }
}
