import Testing
@testable import HermesHQNative

@MainActor
struct AutoPromptTests {
    @Test func userTextIsNotStrippedAgainAfterHistoryProjection() {
        let words = "Please use room B.\n\nKeep the same time."
        let tag = "[Hermes HQ Auto]"
        for prefix in [tag, tag + "\n" + UserTextProjection.autoParagraph,
                       tag + "\n[Use this guidance only on messages with the Auto tag. Follow the user’s directions.]"] {
            let literal = prefix + "\n\n" + words
            let rows: [JSONValue] = [["role": "user", "content": .string(literal)],
                                     ["role": "assistant", "content": .string(literal)]]
            #expect(Hydration.fold(rows).messages.map(\.plainText) == [literal, literal])
            #expect(Hydration.userDisplayKey(literal) != Hydration.userDisplayKey(words))
            #expect(PhoneChatText.shown(literal) == literal)
            let cached = ChatMessage(id: "saved", role: .user, parts: [.text(literal)], timestamp: nil, rowId: 10)
            #expect(SentTitles().applied(to: [cached]).first?.plainText == literal)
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
        let start = h.event("message.start", ["user_row_id": 20, "inflight": [
            "user": "[Hermes HQ Auto]\n\nFrom Mac", "display_metadata": ["typed_ask": "From Mac"]]], seq: 50)
        await h.emit([start, start])
        #expect(s.messages.map(\.plainText) == ["From Mac"])
        s.stopObserving()
    }
}
