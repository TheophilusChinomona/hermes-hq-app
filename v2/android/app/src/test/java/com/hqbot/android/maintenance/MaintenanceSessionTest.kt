package com.hqbot.android.maintenance

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MaintenanceSessionTest {
    private class Fixture {
        val target = MaintenanceTarget("sample", "ivy", listOf("default", "herald", "ivy", "wren", "juno"), true)
        val demo = MaintenanceDemo()
        val calls = mutableListOf<Pair<MaintenanceRoute, String>>()
        val posts get() = calls.filter { it.first.method == "POST" }
        var current = true
        var busy = false
        var readOnly = false
        var now = 1_000L
        var before: suspend (MaintenanceRoute) -> Unit = {}
        var change: (MaintenanceRoute, JSONObject) -> JSONObject = { _, answer -> answer }
        val session = MaintenanceSession(
            target,
            MaintenanceGateway { route, profile, id ->
                calls += route to profile
                before(route)
                change(route, demo.request(route, profile, id))
            },
            current = { current }, busy = { busy }, readOnly = { readOnly }, now = { now },
        )
        val state get() = session.state.value

        suspend fun review(action: MaintenanceAction): MaintenanceReview {
            if (action == MaintenanceAction.Update) session.check()
            session.review(action)
            return checkNotNull(state.review)
        }
    }

    @Test fun updateNeedsExplicitCheckAndFreshConfirmationForAllBots() = runBlocking {
        val f = Fixture()
        assertTrue(f.calls.isEmpty())
        f.session.review(MaintenanceAction.Update)
        assertNull(f.state.review)
        assertTrue(f.calls.isEmpty())
        val first = f.review(MaintenanceAction.Update)
        f.session.dismiss(first)
        f.session.confirm(first)
        assertTrue(f.posts.isEmpty())
        f.session.review(MaintenanceAction.Update)
        val second = checkNotNull(f.state.review)
        f.session.confirm(first)
        assertTrue(f.posts.isEmpty())
        f.session.confirm(second)
        f.session.confirm(second)
        assertEquals(2, f.calls.count { it.first == MaintenanceRoute.Check })
        assertEquals(listOf(MaintenanceRoute.Update to "default"), f.posts)
        assertEquals(MaintenanceRoute.ActiveWork, f.calls[f.calls.lastIndex - 1].first)
        assertNull(f.state.review)
        assertNull(f.state.check)
        repeat(3) { f.session.poll() }
        assertEquals(RunPhase.Updated, f.state.progress?.phase)
        assertEquals("0.23.0", f.state.progress?.version)
        f.session.check()
        assertEquals(false, f.state.check?.available)
        f.session.review(MaintenanceAction.Update)
        assertNull(f.state.review)
        assertEquals(1, f.posts.size)
    }

    @Test fun restartIsForTheSelectedBotAndNeverStartsAnUpdateCheck() = runBlocking {
        val f = Fixture()
        f.session.confirm(f.review(MaintenanceAction.Restart))
        repeat(3) { f.session.poll() }
        assertEquals(listOf(MaintenanceRoute.Restart to "ivy"), f.posts)
        assertEquals(RunPhase.Restarted, f.state.progress?.phase)
        assertFalse(f.calls.any { it.first == MaintenanceRoute.Check })
        assertTrue(f.calls.filter { it.first == MaintenanceRoute.RestartStatus }.all { it.second == "ivy" })
        assertEquals(MaintenanceRoute.ProfileStatus to "ivy", f.calls.last())
        f.session.latest(MaintenanceAction.Restart)
        assertEquals(RunPhase.Restarted, f.state.progress?.phase)
        assertEquals(1, f.posts.size)
    }

    @Test fun preflightRequiresAnIdleReportAndAnUnchangedReview() = runBlocking {
        for (change in listOf("target", "channel", "work", "missing", "unsupported", "running", "unknown")) {
            val f = Fixture()
            val review = f.review(MaintenanceAction.Update)
            f.change = { route, json ->
                when (change to route) {
                    "target" to MaintenanceRoute.Check -> json.put("source_version", "0.24.0")
                    "channel" to MaintenanceRoute.Check -> json.put("channel", "main")
                    "work" to MaintenanceRoute.ActiveWork -> json.put("active_work", JSONArray().put(JSONObject()))
                    "missing" to MaintenanceRoute.ActiveWork -> JSONObject()
                    "unsupported" to MaintenanceRoute.Version -> json.put("can_update_hermes", false)
                    "running" to MaintenanceRoute.RestartStatus -> json.put("running", true)
                    "unknown" to MaintenanceRoute.UpdateStatus -> JSONObject()
                    else -> json
                }
            }
            f.session.confirm(review)
            assertTrue(change, f.posts.isEmpty())
            assertNull(f.state.review)
            assertNull(f.state.check)
            assertTrue(change, f.state.notice != null)
        }
    }

    @Test fun changingAccessWhileAwaitingTheFinalReadConsumesTheApproval() = runBlocking {
        for (change in listOf("account", "busy", "locked", "expired", "paused", "closed")) {
            val f = Fixture()
            val review = f.review(MaintenanceAction.Restart)
            f.before = { route ->
                if (route == MaintenanceRoute.ActiveWork) when (change) {
                    "account" -> f.current = false
                    "busy" -> f.busy = true
                    "locked" -> f.readOnly = true
                    "expired" -> f.now += 120_001
                    "paused" -> f.session.foreground(false)
                    "closed" -> f.session.close()
                    else -> Unit
                }
            }
            f.session.confirm(review)
            assertNull(f.state.review)
            assertNull(f.state.progress)
            f.current = true
            f.busy = false
            f.readOnly = false
            f.session.foreground(true)
            f.session.confirm(review)
            assertTrue(change, f.posts.isEmpty())
        }
    }

    @Test fun duplicateConfirmAndOtherActionsAreIgnoredEvenWhileSending() = runBlocking {
        val f = Fixture()
        val review = f.review(MaintenanceAction.Restart)
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        f.before = {
            if (it == MaintenanceRoute.Restart) {
                started.complete(Unit)
                release.await()
            }
        }
        val submit = launch(start = CoroutineStart.UNDISPATCHED) { f.session.confirm(review) }
        try {
            assertTrue(started.isCompleted)
            f.session.confirm(review)
            f.session.review(MaintenanceAction.Update)
            f.session.check()
            f.session.poll(manual = true)
        } finally {
            release.complete(Unit)
        }
        submit.join()
        assertEquals(1, f.posts.size)
        assertEquals(RunPhase.Looking, f.state.progress?.phase)
    }

    @Test fun lostAcknowledgementRecoversByReadingOnlyAndPollingIsBounded() = runBlocking {
        for (action in MaintenanceAction.entries) {
            val f = Fixture()
            f.demo.reset(DemoScenario.Disconnect)
            f.session.confirm(f.review(action))
            assertEquals(RunPhase.Interrupted, f.state.progress?.phase)
            repeat(4) { f.session.poll() }
            val before = f.calls.size
            f.session.poll()
            f.session.review(action)
            assertEquals(before, f.calls.size)
            assertEquals(false, f.state.progress?.automatic)
            f.demo.reconnect()
            f.session.poll(manual = true)
            assertEquals(RunPhase.Running, f.state.progress?.phase)
            repeat(2) { f.session.poll() }
            assertEquals(if (action == MaintenanceAction.Update) RunPhase.Updated else RunPhase.Restarted, f.state.progress?.phase)
            assertEquals(1, f.posts.size)
        }
    }

    @Test fun failuresAndPendingWorkStayLocalToOneDemo() = runBlocking {
        assertEquals(5, MaintenanceDemo.bots.distinct().size)
        for (action in MaintenanceAction.entries) {
            val f = Fixture()
            f.demo.reset(DemoScenario.Working)
            if (action == MaintenanceAction.Update) f.session.check()
            f.session.review(action)
            assertEquals(MaintenanceNotice.NotIdle, f.state.notice)
            assertTrue(f.posts.isEmpty())
            f.demo.reset(DemoScenario.Failure)
            f.session.confirm(f.review(action))
            repeat(3) { f.session.poll() }
            assertEquals(RunPhase.Failed, f.state.progress?.phase)
            f.session.diagnostics()
            assertEquals(1, f.state.logs?.errors)
            assertEquals(1, f.posts.size)
            val other = Fixture()
            other.session.latest(action)
            assertEquals(RunPhase.NoRecord, other.state.progress?.phase)
        }
    }

    @Test fun readOnlyCanInspectButCannotRequestOrApproveChanges() = runBlocking {
        val f = Fixture()
        f.readOnly = true
        f.session.check()
        assertEquals(true, f.state.check?.reviewable)
        f.session.review(MaintenanceAction.Update)
        assertNull(f.state.review)
        f.session.review(MaintenanceAction.Restart)
        assertNull(f.state.review)
        f.session.latest(MaintenanceAction.Update)
        f.session.diagnostics()
        assertEquals(13, f.state.logs?.sampled)
        assertTrue(f.calls.contains(MaintenanceRoute.Logs to "ivy"))
        assertTrue(f.calls.contains(MaintenanceRoute.Receipt to "default"))
        assertTrue(f.posts.isEmpty())
    }

    @Test fun refusalAndTransportErrorsCannotReachTheScreenAsText() = runBlocking {
        val f = Fixture()
        f.change = { route, answer ->
            if (route == MaintenanceRoute.Restart) JSONObject().put("ok", false).put("message", "fictional-private")
            else answer
        }
        f.session.confirm(f.review(MaintenanceAction.Restart))
        assertEquals(RunPhase.Declined, f.state.progress?.phase)
        assertFalse(f.state.toString().contains("fictional-private"))
        f.before = { error("fictional-private") }
        f.session.check()
        assertEquals(MaintenanceNotice.Unavailable, f.state.notice)
        assertFalse(f.state.toString().contains("fictional-private"))
        assertEquals(1, f.posts.size)
    }
}
