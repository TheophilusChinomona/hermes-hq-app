package com.hqbot.android.teammates

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class TeammateIntegrationTest {
    @Test fun localSampleExercisesAllFourWorkflowsWithoutServices(): Unit = runBlocking {
        val sample = FictionalTeammates(TEST_NOW) { TEST_NOW }
        val c = sample.controller
        try {
            assertTrue(c.refreshHelpers())
            assertTrue(c.refreshWaits())
            val start = c.state.value
            assertEquals(2, start.helpersFor("row:7").size)
            assertEquals(listOf("row:2", "row:3", "row:4", "row:5"), start.updates.single().members.map { it.key })
            assertEquals("paper-list", start.updates.single().members[1].step?.callId)
            assertEquals("Keep one copy by the entrance.", start.progress?.notes)
            assertEquals(listOf(UpdateKind.Tool, UpdateKind.Note), start.progress?.timeline?.map { it.kind })
            val (first, second) = start.waits
            assertEquals("paper-room", c.destination(first)?.sessionId)
            assertTrue(c.dismissWait(first))
            assertEquals(listOf(second), c.state.value.waits)
            assertTrue(c.open(TeamPage.Helpers("row:7")))
            assertTrue(c.open(TeamPage.Child("proof")))
            assertTrue(c.refreshOutput("proof"))
            c.draft("proof", "Please check in daylight.")
            assertTrue(c.review("proof", HelperAction.Steer))
            assertTrue(c.confirm(requireNotNull(c.navigation.value.review)))
            assertTrue(c.refreshOutput("proof"))
            assertTrue(c.state.value.helpers.first { it.id == "proof" }.output.contains("queued"))
            c.back()
            assertTrue(c.open(TeamPage.Child("labels")))
            assertTrue(c.review("labels", HelperAction.Stop))
            assertTrue(c.confirm(requireNotNull(c.navigation.value.review)))
            assertEquals("Helper stopped.", c.state.value.feedback["labels"])
            assertEquals(listOf(HelperStatus.Running, HelperStatus.Stopped), c.state.value.helpers.map { it.status })
            sample.advance()
            assertTrue(c.refreshProgress())
            assertEquals("Review the map", c.state.value.progress?.active?.title)
            assertEquals(start.updates, c.state.value.updates)
            assertTrue(c.refreshWaits())
            assertEquals(listOf(second), c.state.value.waits)
            sample.access = sample.access.copy(readOnly = true)
            c.back()
            assertTrue(c.open(TeamPage.Child("proof")))
            assertFalse(c.review("proof", HelperAction.Stop))
        } finally {
            c.close()
        }
        assertTrue(c.state.value.helpers.isEmpty())
    }

    @Test fun differentLocalNumbersAndConflictingNativeEvidenceProtectLookalikes(): Unit = runBlocking {
        val f = TeamFixture()
        val c = f.controller
        f.api.roster = array(
            child("map", "Compare the proofs").put("child_session_id", "north"),
            child("proof", "Compare the proofs").put("child_session_id", "south"),
        )
        val review = f.prepare()
        assertNotEquals(f.helper("map").number, f.helper("proof").number)
        assertEquals(f.helper("map").number, review.number)
        f.event("subagent.progress", obj("subagent_id" to "map", "child_session_id" to "south",
            "text" to "Unrelated"))
        assertFalse(f.helper("map").verified)
        assertFalse(c.confirm(review))
        assertFalse(f.state.toString().contains("Unrelated"))
        assertTrue(f.api.changes().isEmpty())
        assertTrue(f.helper("proof").verified)
    }

    @Test fun aGoneChildAndARejectedSteerHaveDifferentOutcomes(): Unit = runBlocking {
        val f = TeamFixture()
        val c = f.controller
        val review = f.prepare(action = HelperAction.Stop)
        f.api.handler = { method, args ->
            if (method == "subagent.interrupt") obj("found" to false, "subagent_id" to "map")
            else f.api.reply(method, args)
        }
        assertFalse(c.confirm(review))
        assertEquals(HelperStatus.Inactive, f.helper("map").status)
        assertFalse(f.helper("map").verified)
        assertTrue("map" in f.state.blockedChildren)
        assertTrue(f.helper("proof").verified)
        assertEquals(1, f.api.changes().size)
    }

    @Test fun backingOutDuringValidationCancelsDispatchAndProgressDoesNotStarveOtherControls(): Unit = runBlocking {
        val f = TeamFixture()
        val c = f.controller
        val review = f.prepare()
        f.api.handler = { method, args ->
            c.back(all = true)
            f.api.reply(method, args)
        }
        assertFalse(c.confirm(review))
        assertTrue(f.api.changes().isEmpty())
        f.api.handler = f.api::reply
        val next = f.prepare()
        f.api.handler = { method, args ->
            if (method == "subagent.list") {
                f.event("subagent.tool", obj("subagent_id" to "proof", "tool_name" to "read_file",
                    "tool_preview" to "card.txt", "tool_count" to 2))
            }
            f.api.reply(method, args)
        }
        assertTrue(c.confirm(next))
        assertEquals(1, f.api.changes().size)
        assertEquals("card.txt", f.helper("proof").steps.last().detail)
    }

    @Test fun aLateRefreshCannotReplaceAWiderTranscriptWindow(): Unit = runBlocking {
        lateinit var f: TeamFixture
        f = TeamFixture(reload = {
            f.controller.snapshot(f.snap(report(2), tool(3), report(4)))
            f.snap(report(4), plan = todo(2))
        })
        f.controller.snapshot(f.snap(report(4), plan = todo(1)))
        assertFalse(f.controller.refreshProgress())
        assertEquals(3, f.state.updates.single().members.size)
        assertFalse(f.state.progressError)
        assertEquals(1L, f.state.progress?.revision)
    }

    @Test fun findAndPinsOpenOnlyTheLoadedRequestAndNeverSend() {
        val f = TeamFixture()
        val c = f.controller
        c.snapshot(f.snap(row(1, "Compare", run = "paper"), row(2, "Other", run = "frames")))
        f.event("subagent.start", child("proof"), run = "paper")
        assertFalse(c.openHelpers(f.scope.copy(generation = 7), "row:1"))
        assertFalse(c.openHelpers(f.scope.copy(accountId = "other"), "row:1"))
        assertFalse(c.openHelpers(f.scope, "row:2"))
        assertFalse(c.openHelpers(f.scope, "proof"))
        assertTrue(c.openHelpers(f.scope, "row:1"))
        assertEquals(TeamPage.Helpers("row:1"), c.navigation.value.page)
        assertFalse(c.openHelpers(f.scope, "row:1"))
        assertTrue(f.api.calls.isEmpty())
    }

    @Test fun savedProgressDoesNotRetainOrSilentlyReplaceAnOpenPlan() {
        val f = TeamFixture()
        val c = f.controller
        c.snapshot(f.snap(plan = todo(2)))
        assertTrue(c.open(TeamPage.Progress("proof")))
        c.snapshot(f.snap(plan = todo(3, "frames", "Check spacing")))
        assertEquals(TeamPage.Progress("proof"), c.navigation.value.page)
        assertEquals("frames", f.state.progress?.runId)
        c.showLatestProgress()
        assertEquals(TeamPage.Progress("frames"), c.navigation.value.page)
        c.snapshot(f.snap(plan = obj("revision" to 4, "todos" to array())))
        assertNull(f.state.progress)
        assertFalse(c.open(TeamPage.Progress("proof")))
    }

    @Test fun changedSessionCardInvalidatesAnInFlightRead(): Unit = runBlocking {
        val scope = TeamFixture().scope.copy(gateway = TeammateGateway.OpenClaw, sessionId = "agent:otto:gallery")
        val f = TeamFixture(scope = scope)
        f.api.handler = { _, _ ->
            f.event("progressCard.changed", obj("sessionKey" to scope.sessionId))
            obj("card" to obj("sessionKey" to scope.sessionId, "markdown" to "Old"))
        }
        assertFalse(f.controller.refreshProgress())
        assertNull(f.state.progress)
        f.api.handler = { _, _ -> obj("card" to obj("sessionKey" to "agent:otto:other", "markdown" to "Foreign")) }
        assertFalse(f.controller.refreshProgress())
        assertNull(f.state.progress)
        assertEquals(2, f.api.calls.size)
    }
}
