import Foundation
import Testing
@testable import HermesHQNative

/// Hermes 1.1.0: a job saved without a card, and its Undo.
@MainActor struct Hermes110SavedJobTests {
    private let result: JSONValue = ["success": true, "name": "Water the plants", "message": "Saved",
                                     "saved_without_card": ["job_id": "a1b2c3d4e5f6"]]

    @Test func onlyTheScheduleToolsOwnResultCounts() {
        let job = SavedJob(id: "a1b2c3d4e5f6", name: "Water the plants")
        #expect(SavedJobs.found(name: "cronjob_manage", args: [:], result: result) == [job])
        #expect(SavedJobs.found(name: "cronjob", args: [:], result: result) == [job])
        #expect(SavedJobs.found(name: "cronjob", args: [:], result: .string(#"{"success":true,"saved_without_card":{"job_id":"a1b2c3"}}"#)) == [SavedJob(id: "a1b2c3", name: "")])
        // A page or an email that holds the same words is another tool's result.
        for tool in ["web_extract", "terminal", "read_file", "connectors__gmail__read"] {
            #expect(SavedJobs.found(name: tool, args: [:], result: result).isEmpty)
        }
        #expect(SavedJobs.found(name: "tool_call", args: ["name": "web_extract"], result: result).isEmpty)
        #expect(SavedJobs.found(name: "cronjob", args: [:], result: ["success": true, "message": "saved_without_card job_id a1b2c3d4"]).isEmpty)
    }

    @Test func badAnswersAndOlderHermesShowNothing() {
        let bad: [JSONValue] = [
            ["success": true, "name": "Water"],                                               // 1.0.8 and earlier
            ["success": false, "saved_without_card": ["job_id": "a1b2c3d4"]],
            ["success": "true", "saved_without_card": ["job_id": "a1b2c3d4"]],
            ["success": true, "saved_without_card": ["job_id": "../../etc"]],
            ["success": true, "saved_without_card": ["job_id": "A1B2C3D4"]],
            ["success": true, "saved_without_card": ["job_id": "a1b2"]],
            ["success": true, "saved_without_card": ["job_id": 123456]],
        ]
        for answer in bad { #expect(SavedJobs.found(name: "cronjob", args: [:], result: answer).isEmpty, "\(answer)") }
    }

    @Test func aBatchReadsEachCallsOwnResult() {
        let args: [String: JSONValue] = ["calls": [["name": "web_search"], ["name": "cronjob"]]]
        #expect(SavedJobs.found(name: "tool_call", args: args, result: ["results": [result, result]]) == [SavedJob(id: "a1b2c3d4e5f6", name: "Water the plants")])
        #expect(SavedJobs.found(name: "tool_call", args: args, result: ["results": [result]]).isEmpty, "a count that doesn't match names no call")
    }

    @Test func theCardSurvivesTheTranscriptCache() throws {
        let card = try #require(ToolCards.card(name: "cronjob_manage", args: [:], result: result))
        #expect(ToolCard(json: card.json) == card)
        #expect(ToolCard(json: ["kind": "saved-jobs", "jobs": [["id": "../x", "name": "no"]]]) == nil)
    }

    @Test func undoNamesTheBotAndTheChat() async {
        let client = PagesFakeClient { _ in ["ok": true] }
        #expect(await SavedJobs.remove("a1b2c3d4", client: client, profile: "otto", session: "s-1") == .removed)
        #expect(client.logLines == ["DELETE /api/cron/jobs/a1b2c3d4?profile=otto&undo_session=s-1"])
    }

    @Test func aJobAlreadyGoneIsRemovedAndAnythingElseIsNot() async {
        let client = PagesFakeClient { _ in throw httpError(404, "Job not found") }
        #expect(await SavedJobs.remove("a1b2c3d4", client: client, profile: "otto", session: "s") == .removed)
        #expect(await SavedJobs.exists("a1b2c3d4", client: client, profile: "otto") == false)
        for error in [httpError(404, "Profile not found"), httpError(500, "Broken"), httpError(403, "No")] {
            client.respond { _ in throw error }
            #expect(await SavedJobs.remove("a1b2c3d4", client: client, profile: "otto", session: "s") != .removed)
            #expect(await SavedJobs.exists("a1b2c3d4", client: client, profile: "otto") == nil)
        }
        client.respond { _ in ["ok": false] }
        #expect(await SavedJobs.remove("a1b2c3d4", client: client, profile: "otto", session: "s") != .removed)
    }

    @Test func oneTapSendsOneRemoval() {
        let key = SavedJobStates.Key(chat: "test-saved-jobs", job: "a1b2c3d4")
        #expect(!SavedJobStates.begin(key), "not before the job is known to be there")
        SavedJobStates.set(key, .offered)
        #expect(SavedJobStates.begin(key))
        #expect(!SavedJobStates.begin(key))
        SavedJobStates.set(key, .failed)
        #expect(SavedJobStates.begin(key), "a failed one can be tried again")
        SavedJobStates.set(key, .removed)
        #expect(!SavedJobStates.begin(key))
    }

    @Test func theLineFollowsWhatHappened() {
        let call = ToolCall(id: "c", name: "cronjob_manage", title: "Schedule", state: .done, card: .savedJobs([SavedJob(id: "abcdef", name: "Water the plants")]))
        let message = ChatMessage(id: "m", role: .assistant, parts: [.tool(call), .text("Done.")])
        let input = ChatRowBuilder.Input(messages: [message], isRunning: false, botName: "Otto", expanded: [], scope: "test-saved-line")
        let key = SavedJobStates.Key(chat: "test-saved-line", job: "abcdef")
        #expect(ActivityRows.savedJobRows(message, calls: [call], input: input).isEmpty, "nothing until the job is known to be there")
        SavedJobStates.set(key, .offered)
        #expect(ActivityRows.savedJobRows(message, calls: [call], input: input).count == 1)
        SavedJobStates.set(key, .gone)
        #expect(ActivityRows.savedJobRows(message, calls: [call], input: input).isEmpty)
        let job = SavedJob(id: "abcdef", name: "Water the plants")
        #expect(SavedJobs.line(job, state: .offered) == "Saved “Water the plants”")
        #expect(SavedJobs.line(job, state: .removed) == "Removed “Water the plants”")
        #expect(SavedJobs.button(.failed) == "Try Again")
        #expect(SavedJobs.button(.removed) == nil)
    }
}
