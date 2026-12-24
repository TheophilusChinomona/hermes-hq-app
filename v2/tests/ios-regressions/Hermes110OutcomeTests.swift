import Foundation
import Testing
@testable import HermesHQNative

/// A connected app call that never answered, and an update Hermes stopped before changing anything (Hermes 1.1.0).
@MainActor struct Hermes110OutcomeTests {
    nonisolated static let tool = "connectors__notes__CREATE_PAGE"
    nonisolated static let lost = #"{"error":{"code":"OUTCOME_UNKNOWN","message":"No answer came back."}}"#
    nonisolated static let refused = #"{"error":{"code":"FORBIDDEN","message":"Not allowed."}}"#

    private func unknown(_ name: String, _ result: String, args: [String: JSONValue] = [:], disposition: String? = nil) -> Bool {
        ConnectorOutcome.unknown(name: name, args: args, result: .string(result), disposition: disposition)
    }

    @Test func onlyAConnectorCallCanHaveAnUnknownOutcome() {
        #expect(unknown(Self.tool, Self.lost))
        #expect(ConnectorOutcome.unknown(name: Self.tool, args: [:], result: ["error": ["code": "OUTCOME_UNKNOWN"]], disposition: nil))
        #expect(unknown("tool_call", Self.lost, args: ["calls": [["name": "read_file"], ["name": .string(Self.tool)]]]))
        #expect(unknown("tool_call", Self.lost, args: ["name": .string(Self.tool)]))
        #expect(unknown(Self.tool, "Interrupted.", disposition: "unknown"))
        #expect(!unknown(Self.tool, Self.refused) && !unknown(Self.tool, #"{"ok":true}"#, disposition: "none"))
        #expect(!unknown("terminal", Self.lost, disposition: "unknown") && !unknown("connectors__", Self.lost))
        #expect(!unknown("tool_call", Self.lost, args: ["name": "terminal"]))
    }

    private func saved(_ content: String, disposition: String? = nil) throws -> ToolCall {
        var answer: [String: JSONValue] = ["role": "tool", "tool_call_id": "c1", "tool_name": .string(Self.tool), "content": .string(content), "timestamp": 21, "row_id": 3]
        if let disposition { answer["effect_disposition"] = .string(disposition) }
        let rows: [JSONValue] = [
            ["role": "user", "content": "Make a page", "timestamp": 19, "row_id": 1],
            ["role": "assistant", "content": "", "timestamp": 20, "row_id": 2,
             "tool_calls": [["id": "c1", "type": "function", "function": ["name": .string(Self.tool), "arguments": #"{"title":"Plan"}"#]]]],
            .object(answer),
        ]
        let page = Hydration.fold(rows)
        return try #require(page.messages.flatMap(\.parts).compactMap { if case .tool(let call) = $0 { call } else { nil } }.first)
    }

    @Test func aSavedCallSaysItsOutcomeIsUnknown() throws {
        for call in [try saved(Self.lost), try saved("Interrupted.", disposition: "unknown")] {
            #expect(call.outcomeUnknown && call.failedWord == "Outcome unknown" && call.summary == ConnectorOutcome.advice)
            let line = ChatRunSummary.summarize([call], live: false)
            #expect(line.contains("1 outcome unknown") && !line.contains("failed"))
        }
        let plain = try saved(Self.refused)
        #expect(plain.state == .failed && !plain.outcomeUnknown && plain.failedWord == "Failed")
        #expect(ChatRunSummary.summarize([plain], live: false).contains("1 tool call failed"))
    }

    @Test func theSavedChatKeepsAnUnknownOutcome() throws {
        let entry = TranscriptEntry(messages: [ChatMessage(id: "m", role: .assistant, parts: [.tool(try saved(Self.lost))], timestamp: nil, rowId: 2)],
                                    meta: [:], savedAt: Date(timeIntervalSince1970: 1_700_000_000))
        guard case .tool(let kept)? = try TranscriptEntry.decode(entry.encoded()).messages.first?.parts.first else { Issue.record("no tool"); return }
        #expect(kept.outcomeUnknown)
    }

    // MARK: Update

    @Test func anUpdateStoppedBySavedChatsSaysWhy() {
        func end(_ stop: JSONValue) -> HermesUpdateEnd {
            .gateway(exitCode: 1, receipt: HermesUpdateReceipt(json: ["outcome": "refused", "stop_class": stop]), before: "1.0.8", after: "1.0.8", lines: [])
        }
        #expect(end("incompatible_saved_state") == .failed(reason: "Hermes was not updated. The new version cannot read some of your saved chats, so nothing was changed."))
        #expect(end("state_compat_unverified") == .failed(reason: "Hermes was not updated. It could not check your saved chats, so nothing was changed."))
        #expect(end("dirty_tree") == .failed(reason: "Hermes stopped with an error (exit 1)."))
        #expect(HermesUpdateReceipt(json: ["outcome": "refused"])?.stopped == nil)
    }
}
