package com.hqbot.android

import com.hqbot.android.realtime.RealtimeIssue
import com.hqbot.android.realtime.RealtimeResult
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

/** Use the same projection and event ordering as HqModel, without a socket or device. */
class RealtimeChatReplyTest {
    private val old = Bubble("past", "assistant", "An older reply", rowId = 11)
    private val idle = ChatSnapshot(ThreadRef("ivy", "stored", "Garden"), "live", listOf(old),
        generation = 3, subscription = "sub", replayEpoch = "epoch", sequence = 20)
    private val draft = Draft("Suggest a sign.", input = "local", voice = true)
    private val sent = Bubble("local", "user", draft.text, inputId = "hq-local",
        rowId = 12, admission = "a", protectedTurn = true)
    private val receipt = Receipt("started", "a", 4, 12)
    private val running = idle.copy(rows = idle.rows + sent, running = true, generation = 4, activeAdmission = "a")
    private fun tracker() = RealtimeChatReply(idle, draft, demo = false)
    private fun complete(text: String = "A **sunny** sign.", seq: Long = 22) = GatewayEvent(
        "message.complete", "live", obj("text" to text, "admission_id" to "a", "run_id" to "answer",
            "execution_generation" to 4, "row_id" to 13), sequence = seq)

    private fun RealtimeChatReply.receive(before: ChatSnapshot, frame: GatewayEvent): ChatSnapshot =
        before.consume(frame, 1000).also { event(before, it, frame) }

    private fun stopped(expected: RealtimeIssue, result: RealtimeResult) =
        assertEquals(expected, (result as RealtimeResult.Stopped).issue)

    @Test fun aLiveSendUsesTheOrdinaryPayloadAndNeverAddsAnotherPromptOrTheComposer() {
        for (authority in listOf(false, true)) {
            val payload = submitParams(idle, draft, ModelChoice(), emptyList(), JSONArray(), authority,
                obj("reply_surface" to true))
            bindRealtimeSurface(payload, idle, draft)
            assertEquals("live", payload.getString("session_id"))
            assertEquals(draft.text, payload.getString("text"))
            assertTrue(payload.getBoolean("voice_turn"))
            assertEquals("voice-live", payload.getString("surface"))
            assertEquals("", payload.getString("voice_context"))
            assertFalse(payload.has("api_text"))
            assertFalse(payload.has("attachments"))
            assertFalse(payload.has("queued"))
            assertEquals(authority, payload.has("submission_id"))
            if (authority) assertEquals("hq-local", payload.getString("submission_id"))
            assertThrows(IllegalStateException::class.java) { bindRealtimeSurface(payload, idle, draft) }
        }
        for (change in listOf("text", "session_id", "api_text", "attachments", "queued", "submission_id",
            "voice_turn", "voice_context", "surface", "instructions", "history", "tools")) {
            val payload = submitParams(idle, draft, ModelChoice(), emptyList(), JSONArray(), true, obj()).put(change, "other")
            assertThrows(IllegalStateException::class.java) { bindRealtimeSurface(payload, idle, draft) }
        }
    }

    @Test fun aRealReceiptCannotContradictDeliveryTheCurrentOwnerOrTheReviewedInput() {
        fun accepted() = obj("status" to "started", "admission_id" to "a", "input_id" to "hq-local",
            "run_id" to "reply", "session_id" to "live", "ok" to true,
            "ref" to obj("profile_id" to "ivy", "session_id" to "stored"))
        assertTrue(realtimeReceiptMatches(accepted(), idle, draft))
        assertTrue(realtimeReceiptMatches(obj("status" to "streaming", "user_row_id" to 12), idle, draft))
        for ((name, value) in listOf("session_id" to "different", "stored_session_id" to "different",
            "profile_id" to "different", "input_id" to "another", "submission_id" to "another",
            "ok" to false, "delivered" to false, "failed" to true, "success" to false, "error" to "private",
            "outcome" to "expired", "outcome" to "FAILED", "status" to "cancelled", "run_id" to 2, "admission_id" to true,
            "ref" to "invalid", "ref" to obj("profile_id" to "wren"), "ref" to obj("session_id" to "other"))) {
            assertFalse(name, realtimeReceiptMatches(accepted().put(name, value), idle, draft))
        }
    }

    @Test fun earlyCompletionWaitsForTheRightReceiptAndTheProjectedUserRow() {
        val join = tracker()
        val early = join.receive(idle, complete())
        assertFalse(early.running)
        stopped(RealtimeIssue.Delivery, join.result(early))
        join.admitted(receipt)
        stopped(RealtimeIssue.Changed, join.result(early))
        // A fast completion preceded its RPC. The coordinator inserts the local
        // message immediately before the already projected assistant row.
        val posted = early.copy(rows = listOf(old, sent, early.rows.last()))
        assertEquals("A sunny sign.", (join.result(posted) as RealtimeResult.Answer).words)
        stopped(RealtimeIssue.Changed, join.result(posted.copy(rows = posted.rows + sent.copy(inputId = "later"))))
        stopped(RealtimeIssue.Changed, join.result(posted.copy(rows = posted.rows.dropLast(1) + posted.rows.last().copy())))
        for (wrong in listOf(receipt.copy(generation = 5), receipt.copy(admission = "b"), receipt.copy(runId = "wrong"))) {
            val other = tracker()
            val full = other.receive(running, complete())
            other.admitted(wrong)
            stopped(RealtimeIssue.Changed, other.result(full))
        }
    }

    @Test fun neverSpeakDeltasToolsReasoningOrAnInterimAndUseTheCorrectFinalProjection() {
        val join = tracker()
        join.admitted(receipt)
        var current = running
        for ((index, pair) in listOf(
            "turn.started" to obj("admission_id" to "a", "execution_generation" to 4),
            "message.delta" to obj("run_id" to "answer", "text" to "Unfinished."),
            "message.interim" to obj("run_id" to "answer", "text" to "Checking"),
            "reasoning.delta" to obj("text" to "Private reasoning"),
            "tool.start" to obj("tool_id" to "tool", "name" to "note"),
            "tool.complete" to obj("tool_id" to "tool", "summary" to "Private tool result"),
            "message.replace" to obj("run_id" to "answer", "text" to "Still unfinished.")
        ).withIndex()) {
            current = join.receive(current, GatewayEvent(pair.first, "live", pair.second, 21L + index))
            assertEquals(RealtimeResult.Waiting, join.result(current))
        }
        val final = complete("Never read the model-only text", 31)
        final.payload.put("display_content", "Plant [thyme](https://example.invalid/hidden) here.")
        val done = join.receive(current, final)
        assertEquals("Plant thyme here.", (join.result(done) as RealtimeResult.Answer).words)
        val late = join.receive(done, GatewayEvent("turn.started", "live", obj("admission_id" to "other"), 32))
        stopped(RealtimeIssue.Changed, join.result(late))
    }

    @Test fun untaggedLegacyEventsRequireFreshSequencedStreamingAfterTheMatchingUserReceipt() {
        val legacy = Receipt("streaming", userRowId = 12)
        val start = running.copy(activeAdmission = "", rows = listOf(old, sent.copy(admission = "")))
        val finish = GatewayEvent("message.complete", "live", obj("text" to "A new reply"), 22)
        val unbound = tracker()
        unbound.admitted(legacy)
        stopped(RealtimeIssue.Changed, unbound.result(unbound.receive(start, finish)))
        val empty = tracker()
        empty.admitted(legacy)
        val ignored = empty.receive(start, GatewayEvent("message.delta", "live", obj("text" to "private", "model_only" to true), 21))
        stopped(RealtimeIssue.Changed, empty.result(empty.receive(ignored, finish)))
        val wrong = tracker()
        wrong.admitted(receipt)
        val unrelated = wrong.receive(running, GatewayEvent("message.delta", "live", obj("text" to "A new"), 21))
        stopped(RealtimeIssue.Changed, wrong.result(wrong.receive(unrelated, finish)))
        val join = tracker()
        join.admitted(legacy)
        val partial = join.receive(start, GatewayEvent("message.delta", "live", obj("text" to "A new"), 21))
        assertEquals("A new reply", (join.result(join.receive(partial, finish)) as RealtimeResult.Answer).words)
        val demo = RealtimeChatReply(idle, draft, demo = true)
        demo.admitted(Receipt("streaming"))
        val local = start.copy(rows = listOf(old, sent.copy(rowId = null, admission = "")))
        assertEquals("A new reply", (demo.result(demo.receive(local, finish.copy(sequence = 0))) as RealtimeResult.Answer).words)
    }

    @Test fun aSettledPartialOrAnErrorIsNeverPromotedToASpokenReply() {
        for (name in listOf("turn.interrupted", "turn.error", "error", "turn.complete")) {
            val join = tracker()
            join.admitted(receipt)
            val partial = join.receive(running, GatewayEvent("message.delta", "live", obj("text" to "Unfinished."), 21))
            val done = join.receive(partial, GatewayEvent(name, "live", obj("text" to "Error detail."), 22))
            if (name == "turn.complete") assertEquals(RealtimeResult.NoSpeech, join.result(done))
            else stopped(RealtimeIssue.NoReply, join.result(done))
        }
        for (field in listOf("error" to "internal", "outcome" to "failed", "status" to "cancelled",
            "success" to false, "is_error" to true, "failed" to true, "status" to "ERROR",
            "outcome" to "timed_out")) {
            val join = tracker()
            join.admitted(receipt)
            val event = complete().also { it.payload.put(field.first, field.second) }
            stopped(RealtimeIssue.NoReply, join.result(join.receive(running, event)))
        }
        val late = tracker()
        late.admitted(receipt)
        val final = late.receive(running, complete())
        val failed = late.receive(final, GatewayEvent("turn.complete", "live", obj("success" to false), 23))
        stopped(RealtimeIssue.NoReply, late.result(failed))
        for (status in listOf("unknown", "scheduled", "failed", "steered", "queued")) {
            val join = tracker()
            join.admitted(receipt.copy(status = status))
            stopped(RealtimeIssue.Delivery, join.result(join.receive(running, complete())))
        }
    }

    @Test fun privateOrNonPublicFinalsHaveNoSpokenContent() {
        for (event in listOf(
            complete("token=fictional"), complete("MEDIA:sample"), complete("NO_REPLY"),
            complete().also { it.payload.put("display_kind", "hidden") },
            complete().also { it.payload.put("phase", "commentary") },
            complete().also { it.payload.put("model_only", true) },
            complete().also { it.payload.put("truncated", true) },
            complete().also { it.payload.put("redacted", true) },
            complete().also { it.payload.put("summarized", true) },
            complete().also { it.payload.put("protected_turn", true) },
            complete().also { it.payload.put("attachment_refs", JSONArray().put("local")) },
            complete().also { it.payload.put("row_kind", "compaction") },
            complete().also { it.payload.put("tool_calls", JSONArray().put(obj("name" to "internal"))) },
            complete().also { it.payload.put("function_call", obj("name" to "private")) },
            complete().also { it.payload.put("role", "tool") }
        )) {
            val join = tracker()
            join.admitted(receipt)
            assertEquals(RealtimeResult.NoSpeech, join.result(join.receive(running, event)))
        }
    }

    @Test fun aNewApprovalOrQuestionCannotBeAnsweredByTheCallOrByLaterSuccessfulEvents() {
        for (name in listOf("approval.request", "clarify.request", "secret.request", "sudo.request")) {
            val join = tracker()
            join.admitted(receipt)
            val blocked = join.receive(running, GatewayEvent(name, "live",
                obj("prompt_id" to "p", "prompt" to "Review", "question" to "Continue?",
                    "command" to "Review", "execution_generation" to 4), 21))
            val done = join.receive(blocked, complete())
            stopped(RealtimeIssue.ReviewChat, join.result(done))
        }
    }

    @Test fun replayWrongOwnerAndReplacedTurnsCannotSupplyAResult() {
        for (event in listOf(
            complete().copy(replayed = true),
            complete().also { it.payload.put("profile_id", "other") },
            complete().also { it.payload.put("stored_session_id", "other") },
            complete().also { it.payload.put("input_id", "hq-other") },
            complete().also { it.payload.put("admission_id", "other") },
            complete().also { it.payload.put("execution_generation", 6) }
        )) {
            val join = tracker()
            join.admitted(receipt)
            stopped(RealtimeIssue.Changed, join.result(join.receive(running, event)))
        }
        val join = tracker()
        join.admitted(receipt)
        val done = join.receive(running, complete())
        for (stale in listOf(done.copy(runtime = "new"), done.copy(generation = 5),
            done.copy(replayEpoch = "new"), done.copy(subscription = "new"), done.copy(held = true),
            done.copy(thread = idle.thread.copy(sid = "other")), done.copy(thread = idle.thread.copy(profile = "wren")),
            done.copy(thread = idle.thread.copy(archived = true)), done.copy(thread = idle.thread.copy(protected = true)),
            done.copy(queue = listOf(Queued("next", "Later", 4))))) {
            stopped(RealtimeIssue.Changed, join.result(stale))
        }
        join.gap(done)
        stopped(RealtimeIssue.Changed, join.result(done))
    }
}
