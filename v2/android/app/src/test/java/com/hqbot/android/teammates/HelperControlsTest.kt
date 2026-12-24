package com.hqbot.android.teammates

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

class HelperControlsTest {
    @Test fun steerFirstStopSecondLeaveMainUntouched(): Unit = runBlocking {
        val f = TeamFixture()
        val c = f.controller
        val first = f.prepare()
        assertTrue(f.api.changes().isEmpty())
        assertTrue(c.refreshOutput("map"))
        assertEquals("Reading the map.", f.helper("map").output)
        assertFalse(c.refreshOutput("proof"))
        assertTrue(c.confirm(first))
        assertFalse(c.confirm(first))
        assertFalse("map" in c.navigation.value.drafts)
        assertTrue(f.state.feedback["map"].orEmpty().contains("queued"))
        c.back()
        val second = f.prepare("proof", HelperAction.Stop)
        assertTrue(c.confirm(second))
        assertFalse(c.review("proof", HelperAction.Stop))
        assertTrue(f.event("subagent.complete", obj("subagent_id" to "proof", "status" to "interrupted",
            "summary" to "Kept the first proof.")))
        assertEquals(HelperStatus.Stopped, f.helper("proof").status)
        assertEquals(HelperStatus.Running, f.helper("map").status)
        assertEquals(listOf("subagent.steer", "subagent.interrupt"), f.api.changes().map { it.first })
        val steer = f.api.changes()[0].second
        assertEquals(setOf("profile", "session_id", "subagent_id", "text"), steer.keys().asSequence().toSet())
        assertEquals("Start by the window", steer.getString("text"))
        assertEquals("map", steer.getString("subagent_id"))
        val stop = f.api.changes()[1].second
        assertEquals("proof", stop.getString("subagent_id"))
        assertEquals(setOf("profile", "session_id", "subagent_id"), stop.keys().asSequence().toSet())
        for ((method, args) in f.api.calls) {
            assertTrue(method.startsWith("subagent."))
            assertEquals("runtime", args.getString("session_id"))
            assertEquals("otto", args.getString("profile"))
        }
        for (index in f.api.calls.indices.filter { f.api.calls[it] in f.api.changes() }) {
            assertEquals("subagent.list", f.api.calls[index - 1].first)
        }
    }

    @Test fun absentDuplicatedReplacedFinishedAndUnwillingChildrenCannotReceiveGuidance(): Unit = runBlocking {
        val stale = listOf(
            array(child("proof")), array(child("map"), child("map")),
            array(child("map").put("started_at", TEST_NOW / 1000)),
            array(child("map").put("child_session_id", "replacement")),
            array(child("map", "Changed assignment")), array(child("map", steer = false)),
            array(child("map").put("accepting_steer", "true")),
            array(child("map").put("status", "completed")), array(child("map").put("status", "other")),
            array(child("map").put("session_id", "foreign")),
        )
        for (roster in stale) {
            val f = TeamFixture()
            val review = f.prepare()
            f.api.roster = roster
            assertFalse(f.controller.confirm(review))
            assertFalse(f.controller.confirm(review))
            assertTrue(f.api.changes().isEmpty())
            assertEquals("  Start by the window  ", f.controller.navigation.value.drafts["map"])
        }
    }

    @Test fun everyScopeFieldAndWritePermissionAreCheckedAgainAfterSuspension(): Unit = runBlocking {
        val sample = TeamFixture().scope
        val variants = listOf(
            sample.copy(accountId = "new"), sample.copy(profile = "ivy"), sample.copy(sessionId = "other"),
            sample.copy(runtimeId = "rebound"), sample.copy(connectionKey = "new"), sample.copy(generation = 9),
            sample.copy(group = true), sample.copy(mainChat = false), sample.copy(demo = true),
            sample.copy(gateway = TeammateGateway.OpenClaw),
        )
        val edits: List<(TeammateAccess) -> TeammateAccess> = listOf(
            { it.copy(api = TestApi()) }, { it.copy(authenticated = false) }, { it.copy(connected = false) },
            { it.copy(readOnly = true) }, { it.copy(foreground = false) }, { it.copy(methods = emptySet()) },
        )
        for (change in edits + variants.map { next -> { current: TeammateAccess -> current.copy(scope = next) } }) {
            val f = TeamFixture()
            val review = f.prepare(action = HelperAction.Stop)
            f.api.handler = { method, args ->
                f.access = change(f.access)
                f.api.reply(method, args)
            }
            assertFalse(f.controller.confirm(review))
            assertTrue(f.api.changes().isEmpty())
            assertNull(f.state.busyChild)
        }
    }

    @Test fun doubleTapsAndAChangeDuringPreflightNeverSendTwice(): Unit = runBlocking {
        val f = TeamFixture()
        val review = f.prepare()
        val started = CompletableDeferred<Unit>()
        val finish = CompletableDeferred<Unit>()
        f.api.handler = { method, args ->
            started.complete(Unit)
            finish.await()
            f.api.reply(method, args)
        }
        val first = async { f.controller.confirm(review) }
        withTimeout(3000L) { started.await() }
        assertFalse(f.controller.confirm(review))
        f.event("subagent.complete", obj("subagent_id" to "map", "status" to "completed"))
        finish.complete(Unit)
        assertFalse(first.await())
        assertTrue(f.api.changes().isEmpty())
        assertEquals(HelperStatus.Done, f.helper("map").status)
    }

    @Test fun rejectionKeepsTheDraftAndUncertainOutcomesAreLocked(): Unit = runBlocking {
        for (scenario in listOf("rejected", "wrong-id", "broken", "unknown")) {
            val f = TeamFixture()
            val review = f.prepare()
            f.api.handler = { method, args ->
                when {
                    method == "subagent.list" -> f.api.reply(method, args)
                    scenario == "rejected" -> obj("status" to "rejected")
                    scenario == "wrong-id" -> obj("status" to "queued", "subagent_id" to "proof")
                    scenario == "broken" -> throw IOException("Do not display this transport text")
                    else -> obj("status" to "delivered")
                }
            }
            assertFalse(f.controller.confirm(review))
            assertFalse(f.controller.confirm(review))
            assertEquals(1, f.api.changes().size)
            assertNotNull(f.controller.navigation.value.drafts["map"])
            assertEquals(scenario != "rejected", "map" in f.state.blockedChildren)
            assertFalse(f.state.feedback.toString().contains("transport text"))
        }
    }

    @Test fun cancellationAfterDispatchIsNeverReplayed(): Unit = runBlocking {
        val f = TeamFixture()
        val review = f.prepare()
        val started = CompletableDeferred<Unit>()
        f.api.handler = { method, args ->
            if (method == "subagent.steer") {
                started.complete(Unit)
                CompletableDeferred<Unit>().await()
            }
            f.api.reply(method, args)
        }
        val job = async { f.controller.confirm(review) }
        withTimeout(3000L) { started.await() }
        job.cancelAndJoin()
        assertNull(f.state.busyChild)
        assertTrue("map" in f.state.blockedChildren)
        assertFalse(f.controller.review("map", HelperAction.Steer))
        assertEquals(1, f.api.changes().size)
    }

    @Test fun cancellingOrChangingSelectionRetainsSeparateDrafts(): Unit = runBlocking {
        val f = TeamFixture()
        val old = f.prepare()
        val c = f.controller
        c.back()
        assertFalse(c.confirm(old))
        c.back()
        assertTrue(c.open(TeamPage.Child("proof")))
        c.draft("proof", "Review the trim")
        assertEquals("  Start by the window  ", c.navigation.value.drafts["map"])
        assertEquals("Review the trim", c.navigation.value.drafts["proof"])
        assertFalse(c.review("map", HelperAction.Stop))
        c.draft("proof", " ")
        assertFalse(c.review("proof", HelperAction.Steer))
        c.draft("proof", "password = fictional")
        assertFalse(c.review("proof", HelperAction.Steer))
        c.close()
        assertTrue(c.navigation.value.drafts.isEmpty())
        assertFalse(c.refreshHelpers())
        assertTrue(f.api.changes().isEmpty())
    }

    @Test fun readOnlyAndUnsupportedMethodsNeverFallBackToChatOrCommands(): Unit = runBlocking {
        val f = TeamFixture()
        f.access = f.access.copy(readOnly = true)
        assertTrue(f.controller.refreshHelpers())
        assertTrue(f.controller.open(TeamPage.Child("map")))
        assertTrue(f.controller.refreshOutput("map"))
        assertFalse(f.controller.review("map", HelperAction.Stop))
        f.api.handler = { _, _ -> obj("error" to obj("code" to -32601)) }
        assertFalse(f.controller.refreshHelpers())
        val before = f.api.calls.size
        assertFalse(f.controller.refreshHelpers())
        assertEquals(before, f.api.calls.size)
        assertTrue(f.api.changes().isEmpty())
    }
}
