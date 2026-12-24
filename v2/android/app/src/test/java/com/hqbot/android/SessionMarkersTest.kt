package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SessionMarkersTest {
    private val thread = ThreadRef("ivy", "same", "Sketch", updated = 10)
    private class Writes(private val api: DemoGateway) : HqApi by api {
        val calls = mutableListOf<Triple<String, String, JSONObject?>>()
        var ack = obj("ok" to true)
        var snapshot = obj("exists" to true, "runtime_revision" to 75, "runtime_generation" to 4)
        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
            calls += Triple(path, profile, body)
            return if (path.endsWith("mutation-snapshot")) snapshot else ack
        }
    }

    @Test fun readThroughAndManualUnreadSurviveAListingRefresh() {
        val seen = obj(thread.key to 10L)
        assertFalse(thread.copy(unread = true).withReadState(seen).unread)
        assertTrue(thread.copy(unread = true, updated = 11).withReadState(seen).unread)
        val manual = obj(thread.key to -1L)
        assertTrue(thread.withReadState(manual).unread)
        assertFalse(thread.copy(profile = "ivy2").withReadState(manual).unread)
    }

    @Test fun flagsUseTheRightProfileAndTheFreshRevision() = runTest {
        val gateway = Writes(DemoGateway("default", SampleWorkspace(), this) {})
        gateway.flagSession(thread, SessionFlag.PIN, true)
        assertEquals(listOf("/api/sessions/same/mutation-snapshot", "/api/sessions/same"), gateway.calls.map { it.first })
        assertTrue(gateway.calls.all { it.second == "ivy" })
        val body = gateway.calls.last().third!!
        assertEquals("ivy", body.text("profile"))
        assertEquals(true, body.get("pinned"))
        assertFalse(body.has("unread"))
        assertEquals(75L, body.getLong("expected_revision"))
        assertEquals(4L, body.getLong("expected_generation"))
        assertTrue(body.text("request_id").isNotEmpty())
    }

    @Test fun rejectChangedOwnershipOrReadOnlyAndDoNotReplayUnconfirmedWrites() = runTest {
        val gateway = Writes(DemoGateway("default", SampleWorkspace(), this) {})
        for (row in listOf(thread.copy(profile = "missing"), thread.copy(archived = true), thread.copy(protected = true))) {
            assertTrue(runCatching { gateway.flagSession(row, SessionFlag.UNREAD, true) }.isFailure)
        }
        assertTrue(gateway.calls.isEmpty())
        assertTrue(runCatching { gateway.flagSession(thread, SessionFlag.UNREAD, true) { gateway.calls.isEmpty() } }.isFailure)
        assertEquals(1, gateway.calls.size)
        gateway.snapshot.put("profile", "default")
        assertTrue(runCatching { gateway.flagSession(thread, SessionFlag.UNREAD, true) }.isFailure)
        assertEquals(2, gateway.calls.size)
        gateway.snapshot.put("profile", "ivy")
        gateway.ack = obj("ok" to true, "unread" to false)
        assertTrue(runCatching { gateway.flagSession(thread, SessionFlag.UNREAD, true) }.isFailure)
        assertEquals(1, gateway.calls.count { it.third != null })
    }

    @Test fun allProfilesArchiveRejectsMissingOrForeignOwnersAndDistinguishesMatchingIds() = runTest {
        val gateway = Writes(DemoGateway("default", SampleWorkspace(), this) {})
        val page = JSONArray().put(thread.json().put("archived", true))
            .put(thread.json().put("profile", "default").put("archived", true))
            .put(thread.json().put("profile", "other").put("archived", true))
            .put(thread.json()).put(obj("id" to "outside"))
        gateway.ack = obj("sessions" to page, "has_more" to true, "next_offset" to 5)
        val (rows, next) = gateway.hermesArchived()
        assertEquals(setOf("ivy", "default"), rows.map { it.profile }.toSet())
        assertEquals(2, rows.size)
        assertEquals(mapOf("all" to 5), next)
        assertEquals("all", gateway.calls.single().second)
        assertTrue(gateway.calls.single().first.contains("archived=only"))
    }
}
