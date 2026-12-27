import Foundation
import Synchronization
import Testing
@testable import HermesHQNative

/// A bot that works in silence keeps its turn. Hermes keeps a live list for each bot, and `session.active_list` answers
/// for the default one when nobody is named.
@Suite(.serialized) @MainActor struct QuietTurnTests {
    nonisolated private static let rid = "5cc537d1"       // the runtime perf-resume.json opens
    private static let card = "Hermes ended this turn without a reply."

    /// Wren's chat, open. Wren isn't the default bot.
    private func wren(silence: Duration = .milliseconds(80)) async throws -> (ChatHarness, LiveChatSession) {
        let h = try ChatHarness()
        try h.setPage("24", "perf-page-latest-24.json")
        try h.setPage("1", "perf-page-probe-1.json")
        let s = LiveChatSession(client: h.client, account: h.client.account, profile: "wren", storedSessionId: h.stored,
                                title: "Wren", head: nil, cache: h.cache, resolveSessionId: nil, frameMode: .manual)
        s.silenceTimeout = silence
        h.session = s
        #expect(await h.open())
        return (h, s)
    }

    /// `session.active_list` as Hermes 1.0.8 answers it when Wren's chat is the only live one.
    nonisolated private static func list(_ params: JSONValue, _ status: String) -> JSONValue {
        params["profile"] == "wren" ? ["sessions": [["id": .string(rid), "status": .string(status)]]] : ["sessions": []]
    }

    @Test func aBusyBotThatIsNotTheDefaultOneKeepsItsTurn() async throws {
        let (h, s) = try await wren()
        h.client.onCall { method, params in
            switch method {
            case "prompt.submit": return ["status": "streaming"]
            case "session.active_list": return Self.list(params, "working")
            default: return [:]
            }
        }
        let resumes = h.client.calls("session.resume").count
        s.send("Wait 90 seconds, then say hello")
        await h.emit([h.event("message.start")])
        #expect(await waitUntil { h.client.calls("session.active_list").count >= 3 })
        #expect(s.isRunning)
        #expect(!s.messages.contains { $0.error != nil })
        #expect(h.client.calls("session.resume").count == resumes, "listed: nothing more to ask")
    }

    @Test func aChatTheListLeavesOutIsAskedBeforeItsTurnEnds() async throws {
        let (h, s) = try await wren()
        let running = Mutex(true)
        h.client.onCall { method, _ in
            switch method {
            case "prompt.submit": return ["status": "streaming"]
            case "session.active_list": return ["sessions": []]
            case "session.resume": return ["session_id": .string(Self.rid), "running": .bool(running.withLock { $0 })]
            default: return [:]
            }
        }
        s.send("anyone?")
        await h.emit([h.event("message.start")])
        #expect(await waitUntil { h.client.calls("session.active_list").count >= 3 })
        #expect(s.isRunning)
        #expect(!s.messages.contains { $0.error != nil })
        #expect(h.client.calls("session.resume").last?.params["profile"] == "wren")
        running.withLock { $0 = false }
        #expect(await waitUntil { s.messages.last?.error == Self.card })
        #expect(!s.isRunning)
    }

    /// No answer says nothing about the turn. A refusal does: that chat is gone.
    @Test func noAnswerKeepsTheTurnAndARefusalEndsIt() async throws {
        let (h, s) = try await wren()
        let gone = Mutex(false)
        h.client.onCall { method, _ in
            switch method {
            case "prompt.submit": return ["status": "streaming"]
            case "session.active_list": return ["sessions": []]
            case "session.resume":
                if gone.withLock({ $0 }) { throw RPCError(code: 4007, message: "session not found", data: nil) }
                throw RPCError.timedOut("session.resume", after: .seconds(15))
            default: return [:]
            }
        }
        s.send("anyone?")
        await h.emit([h.event("message.start")])
        #expect(await waitUntil { h.client.calls("session.active_list").count >= 3 })
        #expect(s.isRunning)
        #expect(!s.messages.contains { $0.error != nil })
        gone.withLock { $0 = true }
        #expect(await waitUntil { s.messages.last?.error == Self.card })
        #expect(!s.isRunning)
    }

    /// The list says Wren is idle again, so the next message doesn't wait out the 6 seconds a silent Stop gets.
    @Test func aMessageAfterStopGoesOutOnceThatBotIsIdle() async throws {
        let (h, s) = try await wren(silence: .seconds(45))
        h.client.onCall { method, params in
            switch method {
            case "prompt.submit": return ["status": "streaming", "user_row_id": params["text"] == "one" ? 4300 : 4302]
            case "session.active_list": return Self.list(params, "idle")
            default: return ["status": "interrupted"]
            }
        }
        s.send("one")
        #expect(await waitUntil { h.lastUser?.rowId == 4300 })
        s.stop()
        s.send("two")
        #expect(await waitUntil { h.lastUser?.rowId == 4302 })
    }

    @Test func aThreadGoesBackToTheMainChatOnlyOnceThatBotIsFree() async throws {
        let (h, s) = try await wren()
        let status = Mutex("waiting")
        h.client.onCall { method, params in
            switch method {
            case "session.resume": return ["session_id": .string(Self.rid), "running": false]
            case "session.active_list": return Self.list(params, status.withLock { $0 })
            default: return [:]
            }
        }
        #expect(await s.probeMainAvailability(checkServerRunning: true) == false)
        status.withLock { $0 = "idle" }
        #expect(await s.probeMainAvailability(checkServerRunning: true))
    }
}
