package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ChatEventTest {
    private val ref = ThreadRef("ivy", "stored", "Studio")
    private val idle = ChatSnapshot(ref, "live", generation = 4)
    private fun event(type: String, text: String, run: String? = null) =
        GatewayEvent(type, "live", obj("text" to text, "run_id" to run))
    private fun approval() = obj("prompt_id" to "prompt", "execution_generation" to 4, "kind" to "approval",
        "choices" to JSONArray(listOf("once", "deny")), "description" to "Review a document", "command" to "Read a page")
    private fun current(request: JSONObject = approval()) = obj("session_id" to "live", "stored_session_id" to ref.sid,
        "profile" to "ivy", "subscription_id" to "present", "execution_generation" to 4, "prompts" to JSONArray().put(request))

    @Test fun lateDuplicateAdvancesOnlyTheCursorAndNeverCompletesTheFollowingRun() {
        val first = event("message.complete", "Answer", "a").copy(sequence = 7)
        val completed = idle.consume(first, 1000)
        val pending = completed.consume(event("message.delta", "Later", "b").copy(sequence = 8), 1200)
        val duplicate = pending.consume(first.copy(sequence = 9), 1500)
        assertEquals(pending.copy(sequence = 9), duplicate)
        assertTrue(duplicate.running)
        assertSame(duplicate, duplicate.consume(first.copy(sequence = 8)))
        assertSame(completed.rows.first(), duplicate.rows.first())
    }

    @Test fun storedRowDeduplicatesWithoutRelyingOnMatchingReplyText() {
        val old = idle.copy(rows = listOf(Bubble("50", "assistant", "Same", 1000, rowId = 50)))
        val late = GatewayEvent("message.complete", "live", obj("row_id" to 50, "text" to "Same"), sequence = 3)
        assertEquals(old.copy(sequence = 3), old.consume(late, 1200))
        assertEquals(2, old.consume(event("message.complete", "Same"), 1200).rows.size)
    }

    @Test fun streamingAndToolHistoryAreNotDuplicated() {
        val start = idle.consume(event("message.delta", "Hello "))
        val tool = start.consume(GatewayEvent("tool.start", "live", obj("tool_id" to "tool", "name" to "calendar")))
            .consume(GatewayEvent("tool.complete", "live", obj("tool_id" to "tool", "summary" to "Empty")))
        val done = tool.consume(event("message.delta", "there")).consume(event("message.complete", "Hello there"))
        assertEquals(listOf("Empty", "Hello there"), done.rows.map { it.text })
        assertFalse(done.running)
        assertFalse(done.rows.any { it.partial })
        val replay = cachedSnapshot(done.cache())!!
        assertEquals("", replay.runtime)
        assertEquals(done.rows.map { it.text }, replay.rows.map { it.text })
    }
    @Test fun replacementSnapshotsNeverConcatenate() {
        val initial = idle.consume(event("message.replace", "Some", "r"))
            .consume(event("message.replace", "Some text", "r"))
        val done = initial.consume(event("message.complete", "Some text", "r"))
        assertEquals("Some text", done.rows.single().text)
        assertEquals(done.rows, done.consume(event("message.complete", "Some text", "r"), done.rows.single().time).rows)
    }
    @Test fun ignoresOtherSessionsAndOldGenerations() {
        assertSame(idle, idle.consume(event("message.delta", "foreign").copy(session = "other")))
        assertSame(idle, idle.consume(GatewayEvent("message.complete", "live", obj("execution_generation" to 3))))
        val live = snapshot(ref, current())
        assertTrue(live.consume(GatewayEvent("turn.started", "live", obj("execution_generation" to 5))).questions.isEmpty())
        assertThrows(GatewayError::class.java) { snapshot(ref, current().put("profile", "wren")) }
        assertThrows(GatewayError::class.java) { snapshot(ref, current().put("stored_session_id", "other")) }
    }
    @Test fun approvalRequiresUnchangedQuestionScopeAndGeneration() {
        val live = idle.consume(GatewayEvent("approval.request", "live", approval().also { it.remove("kind") }))
        val q = live.questions.single()
        val result = verifiedAnswer(live, q, "once", current())
        assertEquals("once", result.text("choice"))
        for (state in listOf(current(approval().put("command", "Another command")),
            current(approval().put("kind", "clarify")), current(approval().put("path", "/different")),
             current(approval().put("choices", JSONArray(listOf("deny")))), current().put("subscription_id", ""),
             current().put("execution_generation", 6), current(approval().put("prompt_id", "another")),
             current().put("prompts", JSONArray().put(approval()).put(approval())), current().put("session_id", "other"))) {
            assertThrows(GatewayError::class.java) { verifiedAnswer(live, q, "once", state) }
        }
        assertThrows(GatewayError::class.java) { verifiedAnswer(live, q, "always", current()) }
        assertFalse(live.cache().toString().contains("Read a page"))
        val old = snapshot(ref, current(approval().put("deadline_at", 1)))
        assertThrows(GatewayError::class.java) { verifiedAnswer(old, old.questions.single(), "deny", current()) }
    }
    @Test fun sidecarBatchQuestionsHaveNamedAnswersAndCanBeWithdrawn() {
        val fields = JSONArray().put(obj("question" to "Which day?", "qid" to "q0"))
            .put(obj("question" to "Which samples?", "qid" to "q1", "multi_select" to true,
                "choices" to JSONArray(listOf("Ash", "Oak"))))
        val params = obj("session_id" to "live", "questions" to fields, "answers" to obj("q0" to "Friday"))
        val snap = snapshot(ref, current().put("prompts", JSONArray()).put("open_requests", JSONArray()
            .put(obj("id" to "ask", "method" to "clarify", "params" to params))))
        val q = snap.questions.single()
        assertTrue(q.fields.last().multiple)
        val response = obj("q0" to "Friday", "q1" to JSONArray(listOf("Oak", "Ash")).toString())
        val body = sidecarAnswer(q, response.toString())
        assertEquals("submitted", body.text("outcome"))
        assertEquals("Friday", body.child("answers").text("q0"))
        assertThrows(GatewayError::class.java) { sidecarAnswer(q, response.put("q0", "Thursday").toString()) }
        assertTrue(snap.consume(GatewayEvent("request.cancel", "live", obj("id" to "ask"))).questions.isEmpty())
    }
    @Test fun retryAndEditingHaveDifferentIdentities() {
        val draft = Draft("  Keep spaces  ", listOf(Picked("attachment", "notes.md", "text/plain", 20)), "Prior quote",
            input = "draft", uncertain = true)
        val restored = Draft.parse(JSONObject(draft.json().toString()))
        assertEquals(draft, restored)
        assertNotEquals(restored.input, restored.editing().input)
        assertFalse(restored.editing().uncertain)
        assertNotEquals(threadKey("abc", "d"), threadKey("ab", "cd"))
        val authority = submitParams(idle.copy(running = true), restored, ModelChoice("mini", "fictional"),
            listOf("@file"), JSONArray(), true, JSONObject())
        assertEquals("hq-draft", authority.text("submission_id"))
        assertEquals("@file\n\n> Prior quote\n\nKeep spaces", authority.text("text"))
        assertTrue(authority.optBoolean("queued"))
        val legacy = submitParams(idle, restored, ModelChoice(), emptyList(), JSONArray(), false, JSONObject())
        assertEquals(setOf("session_id", "text"), legacy.keys().asSequence().toSet())
    }
}
