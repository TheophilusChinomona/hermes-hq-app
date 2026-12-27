import Foundation
import Testing
@testable import HermesHQNative

/// A voice conversation's record asks the bot for silence. Hermes can put its own notice where the bot wrote only a
/// silence marker; the chat then draws no reply.
@MainActor @Suite("Voice record silence", .serialized)
struct VoiceRecordSilenceTests {
    typealias Frame = (type: String, payload: JSONValue)
    private static let record = VoiceChatRecord.message([.init(user: true, text: "Is the greenhouse warm?"),
                                                         .init(user: false, text: "Yes, 21 degrees.")], seconds: 65) ?? ""
    private static let notice = "⚠️ The model returned only a silence marker for a message that needed a reply. Try again or rephrase."
    private static let translated = "⚠️ El modelo devolvió solo un marcador de silencio para un mensaje que necesitaba respuesta. Inténtalo de nuevo o reformúlalo."
    private static let words = "I also wrote down the greenhouse temperature."

    /// Sends `prompt` and ends its turn with `text`. The read after the turn finds the reply Hermes stored.
    private func finish(_ prompt: String = Self.record, live: [Frame] = [], text: String, status: String = "complete",
                        stored: String = "NO_REPLY") async throws -> LiveChatSession {
        let h = try ChatHarness()
        h.setPage("24", rows: [])
        let s = h.make()
        #expect(await h.open())
        h.client.onCall { method, _ in method == "prompt.submit" ? ["status": "streaming"] : [:] }
        if prompt == Self.record { s.sendVoiceRecord(prompt) } else { s.send(prompt) }
        #expect(await waitUntil { h.client.calls("prompt.submit").count == 1 })
        h.setPage("24", rows: [["role": "user", "content": .string(prompt), "row_id": 12],
                               ["role": "assistant", "content": .string(stored), "row_id": 13]])
        await h.emit([h.event("message.start")])
        await h.emit(live.map { h.event($0.type, $0.payload) })
        let read = s.tailReadApplied
        await h.emit([h.event("message.complete", ["text": .string(text), "status": .string(status),
                                                   "persisted_turn": ["user_row_id": 12, "final_assistant_row_id": 13]]),
                      h.event("session.info", ["running": false])])
        #expect(!s.isRunning)
        #expect(await waitUntil { s.tailReadApplied > read })
        return s
    }

    private func bubbles(_ s: LiveChatSession) -> [String] {
        ChatRowBuilder.build(.init(messages: TimelineNotes.resolve(s.messages), isRunning: s.isRunning, botName: "Otto", expanded: []))
            .compactMap { if case .bubble(let b) = $0.kind { return b.text } else { return nil } }
    }

    @Test func theNoticeOverASilentAnswerIsNotDrawn() async throws {
        let marker: Frame = ("message.delta", ["text": "NO_REPLY"])
        let thought: Frame = ("reasoning.delta", ["text": "Nothing to add."])
        for live in [[], [marker], [thought], [thought, marker]] {
            let s = try await finish(live: live, text: Self.notice)
            #expect(bubbles(s).isEmpty)
        }
        let s = try await finish(live: [marker], text: Self.translated)
        #expect(bubbles(s).isEmpty)
    }

    @Test func anAnswerInWordsIsDrawn() async throws {
        let streamed = try await finish(live: [("message.delta", ["text": .string(Self.words)])], text: Self.words, stored: Self.words)
        #expect(bubbles(streamed) == [Self.words])
        // Never streamed: the stored reply brings it.
        let stored = try await finish(text: Self.words, stored: Self.words)
        #expect(bubbles(stored) == [Self.words])
    }

    @Test func anErrorIsStillShown() async throws {
        let s = try await finish(text: "The provider is offline.", status: "error")
        #expect(s.messages.contains { $0.error == "The provider is offline." })
    }

    @Test func aTurnThatUsedAToolKeepsItsEnd() async throws {
        let s = try await finish(live: [("tool.start", ["tool_id": "one", "name": "read_file", "args": ["path": "notes.md"]]),
                                        ("tool.complete", ["tool_id": "one", "name": "read_file", "result": "ok"])], text: Self.notice)
        #expect(bubbles(s) == [Self.notice])
    }

    @Test func theSameNoticeAfterATypedMessageIsStillDrawn() async throws {
        let s = try await finish("Is it warm?", live: [("message.delta", ["text": "NO_REPLY"])], text: Self.notice)
        #expect(bubbles(s) == ["Is it warm?", Self.notice])
    }
}
