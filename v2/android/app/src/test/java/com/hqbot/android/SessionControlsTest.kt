package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SessionControlsTest {
    private val ref = ThreadRef("ivy", "stored", "Studio")
    private fun response() = obj("session_id" to "live", "stored_session_id" to "stored", "revision" to 5,
        "profile" to "ivy", "execution_generation" to 2, "messages" to JSONArray()
            .put(obj("row_id" to 237, "role" to "user", "content" to "First"))
            .put(obj("row_id" to 298, "role" to "assistant", "content" to "Another")))
    private val fence = Revision("request", 5, 2)
    private val session = snapshot(ref, response())

    @Test fun branchNamesTheDurableMessageAndOneRequest() {
        val params = historyChange(session, response(), HistoryAction.BRANCH, session.rows[0], fence)
        assertEquals(237, params.child("payload").getInt("through_message_id"))
        assertEquals("live", params.text("session_id"))
        assertEquals("request", params.text("request_id"))
        assertEquals(5, params.getInt("expected_revision"))
        assertEquals(2, params.getInt("expected_generation"))
        assertEquals(fence, Revision.parse(fence.json()))
        assertFalse(params.toString().contains("Another"))
        assertEquals(0, historyChange(session, response(), HistoryAction.BRANCH, null, fence).child("payload").length())
        assertThrows(GatewayError::class.java) {
            historyChange(session, response(), HistoryAction.BRANCH, session.rows[0].copy(rowId = null), fence)
        }
    }
    @Test fun branchRefusesRebasedAndPreviouslyPendingFences() {
        for ((latest, request) in listOf(
            response().put("revision", 6) to fence.copy(revision = 6),
            response().put("execution_generation", 3) to fence.copy(generation = 3),
            response().put("info", obj("archived" to true)) to fence,
            response().put("info", obj("source" to "kanban_task")) to fence,
            response() to fence.copy(revision = 4),
            response() to fence.copy(generation = 1)
        )) for (row in listOf(null, session.rows.first())) {
            assertThrows(GatewayError::class.java) { historyChange(session, latest, HistoryAction.BRANCH, row, request) }
        }
    }

    @Test fun branchReviewBelongsToOneLoadedConversation() {
        val request = BranchReview(session, session.rows.first())
        assertTrue(request.matches(session))
        assertTrue(request.matches(session.copy(sequence = 4)))
        for (updated in listOf(session.copy(revision = 6), session.copy(subscription = "new"),
            session.copy(runtime = "changed"), session.copy(generation = 3),
            session.copy(rows = session.rows.dropLast(1)), session.copy(held = true),
            session.copy(thread = ref.copy(profile = "otto")))) assertFalse(request.matches(updated))
    }

    @Test fun rewindRefusesStaleOrBusyConversation() {
        fun rewind(current: JSONObject) = historyChange(session, current, HistoryAction.REWIND, session.rows[0], fence)
        assertEquals(237, rewind(response()).child("payload").getInt("target_message_id"))
        for (changed in listOf(response().put("revision", 6), response().put("execution_generation", 3),
                response().put("running", true), response().put("queue_held", true), response().put("profile", "wren"),
                response().put("info", obj("source" to "kanban_task")), response().put("session_id", "other"),
                response().put("prompts", JSONArray().put(JSONObject())),
                response().put("pending", JSONArray().put(obj("admission_id" to "a"))))) {
            assertThrows(GatewayError::class.java) { rewind(changed) }
        }
    }
    @Test fun queuedEditsOnlyUseAdvertisedControls() {
        val item = Queued("a", "Original", 2, controls = listOf("steer", "replace"))
        val state = session.copy(queue = listOf(item), running = true)
        val replace = queueChange(state, item, QueueAction.REPLACE, "Edited", "request")
        assertEquals("hq-request", replace.text("submission_id"))
        assertEquals("Edited", replace.text("text"))
        assertEquals("a", replace.text("admission_id"))
        val steer = queueChange(state, item, QueueAction.STEER)
        assertFalse(steer.has("submission_id"))
        assertThrows(GatewayError::class.java) { queueChange(state, item, QueueAction.REPLACE, "Original") }
        assertThrows(GatewayError::class.java) { queueChange(state, item.copy(key = "different"), QueueAction.CANCEL) }
        for (other in listOf(item.copy(automatic = true), item.copy(status = "unknown"), item.copy(key = ""))) {
            assertThrows(GatewayError::class.java) { queueChange(session.copy(queue = listOf(other)), other, QueueAction.CANCEL) }
        }
        val plain = item.copy(controls = emptyList())
        assertThrows(GatewayError::class.java) { queueChange(state.copy(queue = listOf(plain)), plain, QueueAction.STEER) }
    }
}
