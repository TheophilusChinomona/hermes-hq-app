package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DeliveryReviewTest {
    private val ref = ThreadRef("ivy", "plan", "Studio plan", preview = "Not part of a draft")
    private val draft = Draft("Please review", input = "fixture-id", uncertain = true)
    private val item = PendingSend(ref, draft, 1_800_000_000_000, "a1", 42)
    private fun row() = obj("role" to "user", "row_id" to 55, "input_id" to "hq-fixture-id", "admission_id" to "a1")
    private fun receipt() = obj("admission_id" to "a1", "status" to "terminal", "outcome" to "ok",
        "ref" to obj("session_id" to "plan", "profile_id" to "ivy"))
    @Test fun noTextOnlyMatchOrStaleIdentity() {
        assertTrue(item.matches(row()))
        assertTrue(item.matches(row().also { it.remove("input_id") }))
        assertFalse(item.matches(row().put("admission_id", "a2")))
        assertFalse(item.matches(row().put("input_id", "other")))
        assertFalse(item.matches(obj("role" to "user", "row_id" to 99, "text" to draft.text)))
        assertFalse(item.matches(row().put("archived", true)))
        assertFalse(item.matches(row().put("display_metadata", obj("model_only" to true))))
        assertFalse(item.matches(row().put("display_kind", "internal")))
        assertFalse(item.matches(row().put("truncated", true)))
        assertFalse(item.matches(row().put("row_kind", "compaction")))
        assertTrue(item.matchesReceipt(receipt()))
        assertFalse(item.matchesReceipt(receipt().put("status", "unknown")))
        assertFalse(item.matchesReceipt(receipt().put("outcome", "cancelled")))
        assertFalse(item.matchesReceipt(receipt().put("ref", obj("session_id" to "other"))))
        assertFalse(item.matchesReceipt(receipt().put("ref", obj("session_id" to "plan", "profile_id" to "other"))))
    }
    @Test fun findsTheSendIdInDisplayMetadata() {
        fun stored(vararg meta: Pair<String, Any>) = obj("role" to "user", "row_id" to 55, "text" to draft.text,
            "display_metadata" to obj(*meta))
        assertTrue(item.matches(stored("submission_id" to "hq-fixture-id")))
        assertTrue(item.matches(stored("input_id" to "fixture-id")))
        assertTrue(item.matches(stored("submission_ids" to JSONArray(listOf("other", "hq-fixture-id")))))
        assertFalse(item.matches(stored("submission_ids" to JSONArray(listOf("other", "another")))))
        assertFalse(item.matches(stored("submission_id" to "other").put("admission_id", "a1")))
        assertFalse(item.matches(stored("submission_id" to "hq-fixture-id").put("admission_id", "a2")))
        assertEquals("hq-fixture-id", Bubble.parse(stored("submission_id" to "hq-fixture-id"), 0)?.inputId)
        assertEquals("", Bubble.parse(stored("submission_ids" to JSONArray(listOf("one", "two"))), 0)?.inputId)
    }
    @Test fun recoveryRecordOmitsPreviewsAndDeduplicates() {
        val body = PendingSend.record(listOf(item, item))
        assertFalse(body.toString().contains("Not part of a draft"))
        val restored = PendingSend.list(JSONObject(body.toString())).single()
        assertEquals(draft, restored.draft)
        assertEquals(ref.key, restored.thread.key)
        assertEquals(item.created, restored.created)
        assertEquals(item.admission, restored.admission)
    }
    @Test fun deliveryCheckUsesOnlyBoundedReadMethods() = runTest {
        val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
        val calls = mutableListOf<String>()
        val remote = object : HqApi by demo {
            override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                calls.add(method)
                assertEquals(ref.sid, params.text("session_id"))
                return when (method) {
                    "prompt.receipt" -> throw statusError(404)
                    "session.transcript" -> if (!params.has("cursor"))
                        obj("session_id" to "plan", "next_cursor" to "next", "reset" to true,
                            "rows" to JSONArray().put(row().put("input_id", "different")))
                    else obj("session_id" to "plan", "rows" to JSONArray().put(row()))
                    else -> error("Unexpected method")
                }
            }
        }
        assertTrue(remote.checkDelivery(item))
        assertEquals(listOf("prompt.receipt", "session.transcript", "session.transcript"), calls)
        assertTrue(runCatching { remote.checkDelivery(item.copy(thread = ref.copy(profile = "other"))) }.isFailure)
        assertEquals(3, calls.size)
    }

    @Test fun envelopeGenerationReplayAndQueueAreBoundToTheOriginalTurn() {
        val pending = Queued("q", "Queued words", 5, inputId = "hq-q")
        val live = ChatSnapshot(ref, "runtime", queue = listOf(pending), generation = 5, subscription = "one",
            activeAdmission = "original", running = true, replayEpoch = "epoch", sequence = 4)
        fun event(type: String, seq: Int, id: String = "q", payload: JSONObject = obj()) =
            obj("type" to type, "session_id" to "runtime", "admission_id" to id, "seq" to seq, "payload" to payload,
                "replay_epoch" to "epoch", "subscription_id" to "one")
        val stale = gatewayFrame(event("message.start", 5).put("execution_generation", 2))!!
        assertSame(live, live.consume(stale))
        assertSame(live, live.consume(gatewayFrame(event("message.start", 3))!!))
        assertSame(live, live.consume(gatewayFrame(event("message.start", 5).put("subscription_id", "other"))!!))
        assertNull(gatewayFrame(event("message.start", 5, payload = obj("admission_id" to "someone-else"))))
        val steered = live.consume(gatewayFrame(event("message.complete", 6, payload = obj("outcome" to "steered")))!!)
        assertTrue(steered.queue.isEmpty())
        assertTrue(steered.running)
        assertTrue(steered.rows.isEmpty())
        val next = live.consume(gatewayFrame(event("message.start", 7).put("execution_generation", 6))!!)
        assertEquals("Queued words", next.rows.single().text)
        assertEquals("q", next.rows.single().admission)
        assertTrue(next.queue.isEmpty())
        assertEquals(6L, next.generation)
        assertTrue("q" in next.transitioned)
        assertSame(next, next.consume(gatewayFrame(event("message.start", 7))!!))
    }
}
