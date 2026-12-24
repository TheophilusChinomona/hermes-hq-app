package com.hqbot.android.clawmcp

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ReviewedMcpTest {
    private class Gateway {
        val owner = McpOwner("sample", "wren", listOf("wren"), false, false, setOf("config.get", "config.patch"))
        var time = 0L
        var current = true
        var revision = "r1"
        var route = "calendar"
        var enabled = true
        var reads = 0
        var writes = 0
        var beforeRead: () -> Unit = {}
        var response: (ReviewedMcp) -> JSONObject = { request ->
            request.consume()
            enabled = false
            revision = "r2"
            JSONObject("""{"ok":true,"hash":"r2","baseHash":"r1"}""")
        }
        val session = ReviewedMcp.Session(
            McpLink(
                owner, { current },
                read = { method, params ->
                    assertEquals(McpRead.Config, method)
                    assertEquals(0, params.length())
                    reads++
                    beforeRead()
                    JSONObject("""{"hash":"$revision","sourceConfig":{"mcp":{"servers":{"calendar":{
                        "url":"https://$route.example.com/mcp","transport":"sse","enabled":$enabled
                    }}}}}""")
                },
                submit = { request -> writes++; response(request) },
            ),
            now = { time },
        )
        val view get() = session.state.value

        suspend fun start(): McpReview {
            session.resume()
            session.refresh()
            session.select(view, McpTarget.Server("calendar"))
            session.review(view, McpEdit.ServerState)
            return requireNotNull(view.review)
        }

        suspend fun save() {
            val review = start()
            session.acknowledge(review, true)
            session.confirm(review)
        }
    }

    @Test fun explicitAcknowledgmentOneUseAndIndependentReadback() = runBlocking {
        val gate = Gateway()
        val session = gate.session
        val review = gate.start()
        session.confirm(review)
        assertEquals(0, gate.writes)
        assertEquals(1, gate.reads)
        assertSame(review, gate.view.review)
        val usual = gate.response
        var retained: ReviewedMcp? = null
        gate.response = { request ->
            assertEquals(McpWork.Sending, gate.view.work)
            assertEquals(2, gate.reads)
            assertEquals("config.patch", request.method)
            retained = request
            usual(request).also { assertTrue(runCatching { request.consume() }.isFailure) }
        }
        session.acknowledge(review, true)
        session.confirm(review)
        session.confirm(review)
        assertEquals(McpNotice.Saved, gate.view.notice)
        assertEquals(3, gate.reads)
        assertEquals(1, gate.writes)
        assertFalse(gate.view.config!!.server("calendar")!!.enabled)
        assertNull(gate.view.review)
        assertNull(gate.view.pending)
        assertTrue(runCatching { requireNotNull(retained).consume() }.isFailure)
    }

    @Test fun handoffContainsOnlyOneLeafAndNoSnapshot() = runBlocking {
        val gate = Gateway()
        gate.response = { request ->
            val payload = request.consume()
            assertEquals(setOf("baseHash", "note", "raw"), payload.keys().asSequence().toSet())
            assertEquals("r1", payload.getString("baseHash"))
            assertEquals("""{"mcp":{"servers":{"calendar":{"enabled":false}}}}""", payload.getString("raw"))
            assertFalse(payload.toString().contains("example.com"))
            gate.enabled = false
            gate.revision = "r2"
            JSONObject("""{"applied":true}""")
        }
        gate.save()
        assertEquals(McpNotice.Saved, gate.view.notice)
    }

    @Test fun cancelledExpiredPausedAndReplacedReviewsLoseAuthority() = runBlocking {
        for (reason in listOf("cancel", "expired", "pause", "close", "replacement", "access")) {
            val gate = Gateway()
            val session = gate.session
            val review = gate.start()
            session.acknowledge(review, true)
            when (reason) {
                "cancel" -> session.back()
                "expired" -> gate.time = ReviewedMcp.Session.REVIEW_MS
                "pause" -> { session.pause(); session.resume() }
                "close" -> session.close()
                "replacement" -> {
                    session.back()
                    session.review(gate.view, McpEdit.Transport)
                    session.acknowledge(requireNotNull(gate.view.review), true)
                }
                "access" -> gate.current = false
            }
            session.confirm(review)
            assertEquals(reason, 0, gate.writes)
            if (reason == "expired") assertEquals(McpNotice.Expired, gate.view.notice)
            if (reason == "access") assertNull(gate.view.config)
        }
    }

    @Test fun preflightRejectsChangedRevisionSameHashDriftAndLostCapabilities() = runBlocking {
        for (reason in listOf("hash", "state", "destination", "access", "slow", "unavailable", "back")) {
            val gate = Gateway()
            gate.beforeRead = {
                if (gate.reads == 2) {
                    when (reason) {
                        "hash" -> gate.revision = "new"
                        "state" -> gate.enabled = false
                        "destination" -> gate.route = "replacement"
                        "access" -> gate.current = false
                        "slow" -> gate.time = ReviewedMcp.Session.CHECK_MS + 1
                        "unavailable" -> error("Unlisted gateway text")
                        "back" -> gate.session.back()
                    }
                }
            }
            gate.save()
            assertEquals(reason, 0, gate.writes)
            assertFalse(gate.view.busy)
            assertNull(gate.view.review)
            assertFalse(gate.view.toString().contains("Unlisted"))
            if (reason != "back") assertTrue(gate.view.stale)
        }
    }

    @Test fun retainedOrLateHandoffsCannotBeConsumed() = runBlocking {
        for (reason in listOf("unused", "access", "slow", "pause", "back", "close")) {
            val gate = Gateway()
            var retained: ReviewedMcp? = null
            gate.response = { action ->
                retained = action
                when (reason) {
                    "access" -> gate.current = false
                    "slow" -> gate.time = ReviewedMcp.Session.CHECK_MS + 1
                    "pause" -> gate.session.pause()
                    "back" -> gate.session.back()
                    "close" -> gate.session.close()
                }
                if (reason != "unused") assertTrue(runCatching { action.consume() }.isFailure)
                JSONObject("""{"ok":true}""")
            }
            gate.save()
            assertEquals(1, gate.writes)
            assertTrue(runCatching { requireNotNull(retained).consume() }.isFailure)
            assertNotEquals(McpNotice.Saved, gate.view.notice)
        }
    }

    @Test fun rejectedAmbiguousOrMismatchedAcknowledgementsNeverReportSuccess() = runBlocking {
        for (ack in listOf("{}", """{"ok":false}""", """{"ok":true,"hash":"r1"}""",
            """{"ok":true,"hash":"different"}""", """{"ok":true,"baseHash":"other"}""",
            """{"ok":true,"error":"Unlisted"}""", """{"ok":true,"pending":true}""",
            """{"ok":true,"accountId":"other"}""")) {
            val gate = Gateway()
            gate.response = {
                it.consume()
                gate.revision = "r2"
                gate.enabled = false
                JSONObject(ack)
            }
            gate.save()
            assertEquals(1, gate.writes)
            assertTrue(gate.view.stale)
            assertFalse(gate.view.busy)
            assertNotEquals(McpNotice.Saved, gate.view.notice)
            assertFalse(gate.view.toString().contains("Unlisted"))
            if (ack.contains("different")) {
                gate.session.refresh()
                assertEquals(McpNotice.Rechecked, gate.view.notice)
                assertEquals(1, gate.writes)
            }
        }
    }

    @Test fun readbackMustConfirmRevisionAndValueAndCannotReplay() = runBlocking {
        for (reason in listOf("no change", "wrong value", "read failed", "interrupted")) {
            val gate = Gateway()
            gate.response = { request ->
                request.consume()
                if (reason != "no change") gate.revision = "r2"
                if (reason != "wrong value") gate.enabled = false
                JSONObject("""{"ok":true}""")
            }
            gate.beforeRead = {
                if (gate.reads == 3) {
                    if (reason == "read failed") error("Unlisted")
                    if (reason == "interrupted") { gate.session.pause(); gate.session.resume() }
                }
            }
            gate.save()
            assertEquals(reason, McpNotice.Unknown, gate.view.notice)
            assertTrue(gate.view.stale)
            assertNotNull(gate.view.pending)
            assertNull(gate.view.offer(gate.owner, McpEdit.ServerState))
            gate.session.refresh()
            assertEquals(1, gate.writes)
            assertNull(gate.view.pending)
            assertFalse(gate.view.stale)
            assertEquals(if (reason == "wrong value" || reason == "no change") McpNotice.Rechecked
                else McpNotice.Saved, gate.view.notice)
        }
    }

    @Test fun lostReplyRequiresManualReadAndNeverAutomaticResubmission() = runBlocking {
        val gate = Gateway()
        gate.response = { request ->
            request.consume()
            gate.revision = "r2"
            gate.enabled = false
            error("Unlisted")
        }
        gate.save()
        assertEquals(McpNotice.Unknown, gate.view.notice)
        assertEquals(2, gate.reads)
        gate.session.refresh()
        assertEquals(3, gate.reads)
        assertEquals(1, gate.writes)
        assertEquals(McpNotice.Saved, gate.view.notice)
    }
}
