package com.hqbot.android

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class QueueRecoveryTest {
    private val thread = ThreadRef("ivy", "saved", "Lunch")
    private val pending = obj("admission_id" to "ticket", "status" to "unknown", "execution_generation" to 7,
        "input_id" to "user-id", "text" to "never restore this")
    private fun chat(row: org.json.JSONObject = pending) = snapshot(thread,
        obj("session_id" to "active", "stored_session_id" to "saved", "execution_generation" to 8,
            "queue_held" to true, "pending" to JSONArray().put(row)))
    private val ref = obj("session_id" to "active", "profile_id" to "ivy")

    @Test fun checkIsInspectionOnlyAndDoesNotResolveEvenOnDeath() {
        val detached = chat(pending.copyObject().put("detached_hold", obj()))
        val check = QueueRecovery.from(detached)!!
        assertEquals(Recovery.CHECK, check.action)
        assertEquals("", check.item!!.text)
        val body = check.request(detached, detached)
        assertEquals(3, body.length())
        assertEquals(7, body.getInt("execution_generation"))
        assertEquals("active", body.text("session_id"))
        assertEquals(body.toString(), scopedParams("ivy", check.action.method, body).toString())
        assertTrue(check.confirm(detached, obj("status" to "alive")).contains("running"))
        assertTrue(check.confirm(detached, obj("status" to "dead")).contains("Review"))
        assertTrue(check.confirm(detached, obj("status" to "unverified")).contains("later"))
        assertThrows(GatewayError::class.java) { check.request(detached, chat()) }
    }

    @Test fun reviewIsBoundToTheOriginalInterruptedReply() {
        val origin = chat()
        val review = QueueRecovery.from(origin)!!
        assertEquals(Recovery.END, review.action)
        for (changed in listOf(chat(pending.copyObject().put("execution_generation", 8)),
            chat(pending.copyObject().put("admission_id", "stale")), origin.copy(runtime = "next"),
            origin.copy(queue = emptyList()), origin.copy(queue = origin.queue + origin.queue))) {
            assertThrows(GatewayError::class.java) { review.request(origin, changed) }
        }
        val result = obj("status" to "terminal", "ref" to ref, "admission_id" to "ticket")
        assertTrue(review.confirm(origin, result).contains("ended"))
        for (changed in listOf(result.copyObject().put("status", "started"), result.copyObject().put("admission_id", "other"),
            result.copyObject().put("ref", ref.copyObject().put("profile_id", "juno")))) {
            assertThrows(GatewayError::class.java) { review.confirm(origin, changed) }
        }
    }

    @Test fun malformedRecoveryCannotFallThroughToResume() {
        assertNull(QueueRecovery.from(chat(pending.copyObject().apply { remove("execution_generation") })))
        assertNull(QueueRecovery.from(chat(pending.copyObject().put("admission_id", ""))))
        val held = chat().copy(queue = emptyList())
        val resume = QueueRecovery.from(held)!!
        assertTrue(held.holdSupported)
        assertEquals(Recovery.RESUME, resume.action)
        assertEquals(1, resume.request(held, held).length())
        assertThrows(GatewayError::class.java) { resume.request(held, chat()) }
        assertThrows(GatewayError::class.java) { resume.request(held, held.copy(queue = listOf(Queued("q", "New", 8)))) }
        assertNull(QueueRecovery.from(held.copy(held = false)))
        assertTrue(resume.confirm(held, obj("ref" to ref)).contains("resumed"))
    }
}
