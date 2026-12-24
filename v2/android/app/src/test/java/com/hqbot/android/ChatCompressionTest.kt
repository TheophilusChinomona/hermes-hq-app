package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ChatCompressionTest {
    private val room = ThreadRef("garden", "stored", "Garden plan")
    private val chat = ChatSnapshot(room, "owner", revision = 42, generation = 3)
    private val plan get() = checkNotNull(CompressReview.create(chat, "input", "here 3 --preview", true))
    private fun resumed() = obj("profile" to "garden", "session_id" to "owner", "stored_session_id" to "stored",
        "execution_generation" to 3, "revision" to 42)
    @Test fun ownerReceivesRawOptionsWithReviewedFences() {
        val p = plan.params(room, resumed())
        assertEquals("owner", p.text("session_id"))
        assertEquals("compress", p.text("operation"))
        assertEquals("here 3 --preview", p.child("payload").text("focus"))
        assertEquals(42, p.getInt("expected_revision"))
        assertEquals(3, p.getInt("expected_generation"))
        assertEquals(plan.requestId, p.text("request_id"))
        assertNotEquals(plan.requestId, CompressReview.create(chat, "input", "here 3", true)!!.requestId)
    }
    @Test fun canonicalSnapshotsMustBeReadyAndUnchanged() {
        for (next in listOf(chat.copy(runtime = ""), chat.copy(thread = room.copy(protected = true)),
            chat.copy(revision = -1), chat.copy(generation = -1), chat.copy(running = true),
            chat.copy(activeAdmission = "later"), chat.copy(queue = listOf(Queued("queued", "another", 3))))) {
            assertNull(CompressReview.create(next, "input", "", true))
        }
        for ((key, value) in listOf("revision" to 43, "execution_generation" to 4, "profile" to "neighbor",
            "session_id" to "other", "stored_session_id" to "new", "running" to true, "archived" to true, "readonly" to true)) {
            assertThrows(GatewayError::class.java) { plan.params(room, resumed().put(key, value)) }
        }
    }
    @Test fun legacyFocusAndEmptyTopicUseTheirOwnApi() {
        val old = chat.copy(revision = -1, generation = -1)
        fun request(focus: String) = CompressReview.create(old, "old", focus, false)!!.params(room,
            obj("session_id" to "owner", "stored_session_id" to "stored"))
        assertEquals("herbs", request("herbs").text("focus_topic"))
        assertEquals(1, request("").length())
        assertFalse(request("herbs").has("operation"))
    }
    @Test fun aMismatchedReceiptCannotAdvanceTheConversation() {
        plan.validate(obj("session_id" to "owner", "target_session_id" to "tip"))
        for (key in listOf("session_id", "operation", "profile", "request_id"))
            assertThrows(GatewayError::class.java) { plan.validate(obj(key to "wrong")) }
    }
    @Test fun displaySummaryUsesTheAnswerType() {
        assertEquals("Notes\n10 messages", compressionSummary(obj("status" to "preview",
            "lines" to JSONArray(listOf("Notes", "10 messages")))))
        assertEquals("Shortened\nSaved 120 tokens\nVerified", compressionSummary(obj("summary" to obj("headline" to "Shortened",
            "token_line" to "Saved 120 tokens", "note" to "Verified"))))
        assertTrue(compressionSummary(obj("status" to "pending")).contains("still running"))
        assertTrue(compressionSummary(obj("lock_held" to true)).contains("already running"))
        assertEquals("Compressed 1 message.", compressionSummary(obj("removed" to 1)))
        assertEquals("Nothing to compress.", compressionSummary(obj("removed" to 0)))
        assertTrue(compressionSummary(JSONObject()).contains("confirm"))
    }
}
