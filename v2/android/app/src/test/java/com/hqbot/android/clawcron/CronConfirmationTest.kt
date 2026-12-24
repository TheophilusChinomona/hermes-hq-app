package com.hqbot.android.clawcron

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CronConfirmationTest {
    @Test fun timezoneOnlyConflictDoesNotUndoOtherScheduleEdits() = runBlocking<Unit> {
        val g = CronFixture()
        val session = g.session()
        session.edit(CronAction.Edit, session.display.selected)
        session.changeDraft { copy(timing = timing.copy(zone = "Europe/Lisbon")) }
        g.job.getJSONObject("schedule").put("expr", "30 12 * * 1,3").put("staggerMs", 6000)
        g.job.put("configRevision", "13")
        session.approve(CronAction.Edit)
        assertTrue(session.display.stale)
        assertTrue(g.writes.isEmpty())
        session.refresh()
        assertEquals(Timing("30 12 * * 1,3", "Europe/Lisbon", "6000"), session.display.form?.draft?.timing)
        assertEquals(listOf("Schedule"), session.prepare(CronAction.Edit).fields.map { it.name })
        assertTrue(g.writes.isEmpty())
    }

    @Test fun revisionScheduleOwnerDeliveryAndExecutionDriftAllInvalidateReview() = runBlocking<Unit> {
        val changes = listOf<(JSONObject) -> Unit>(
            { it.put("configRevision", "13") },
            { it.put("agentId", "otto") },
            { it.put("effectiveAgentId", "otto") },
            { it.put("sessionKey", "agent:otto:main") },
            { it.getJSONObject("schedule").put("tz", "Europe/Lisbon") },
            { it.getJSONObject("schedule").put("staggerMs", 60_000) },
            { it.getJSONObject("payload").put("message", "Different instructions") },
            { it.getJSONObject("delivery").put("mode", "announce") },
            { it.put("failureAlert", true) },
            { it.getJSONObject("state").put("runningAtMs", FIXED_NOW) },
            { it.put("createdAtMs", FIXED_NOW) },
        )
        for (change in changes) {
            val g = CronFixture()
            val session = g.session()
            val review = session.prepare(CronAction.Run)
            session.acknowledge(review, true)
            change(g.job)
            session.confirm(review)
            assertTrue(session.display.stale)
            assertNull(session.display.review)
            assertNull(g.last)
            assertTrue(g.writes.isEmpty())
            session.confirm(review)
            assertTrue(g.writes.isEmpty())
        }
    }

    @Test fun conflictReloadRebasesOnlyLocalChangesAndForcesAnotherReview() = runBlocking<Unit> {
        val g = CronFixture()
        val session = g.session()
        session.edit(CronAction.Edit, session.display.selected)
        session.changeDraft { copy(name = "My paper") }
        val review = session.prepare(CronAction.Edit)
        session.acknowledge(review, true)
        g.job.put("configRevision", "13").put("description", "Updated elsewhere")
        session.confirm(review)
        assertTrue(session.display.stale)
        assertEquals("My paper", session.display.form?.draft?.name)
        session.refresh()
        assertEquals("Updated elsewhere", session.display.form?.draft?.description)
        assertEquals("My paper", session.display.form?.draft?.name)
        assertFalse(session.display.stale)
        assertNull(session.display.review)
        session.confirm(review)
        assertTrue(g.writes.isEmpty())
        val next = session.prepare(CronAction.Edit)
        assertEquals(listOf("Name"), next.fields.map { it.name })
        assertEquals("13", next.job?.revision)
    }

    @Test fun readOnlyMissingMethodsAndUnverifiedProfilesNeverAcquireTickets() = runBlocking<Unit> {
        for (owner in listOf<(CronOwner) -> CronOwner>(
            { it.copy(readOnly = true) }, { it.copy(grants = cronReadScopes.keys) }, { it.copy(profiles = emptySet()) },
        )) {
            val g = CronFixture()
            g.owner = owner(g.owner)
            val session = g.session()
            session.edit(CronAction.Edit, session.display.selected)
            assertNull(session.display.form)
            CronAction.entries.forEach {
                session.review(it, session.display)
                assertNull(session.display.review)
            }
            assertNull(g.last)
        }
        val g = CronFixture()
        g.owner = g.owner.copy(grants = setOf("cron.list", "cron.update", "cron.runs"))
        val session = g.session()
        assertFalse(session.display.allows(g.owner, CronAction.Delete))
        assertTrue(session.display.allows(g.owner, CronAction.Pause))
        session.approve(CronAction.Pause)
        assertEquals("cron.update", g.writes.single().first)
        assertTrue(g.reads.all { it.first == "cron.list" })
        assertTrue(session.display.uncertain)
    }

    @Test fun approvalExpiresOnPauseTimeTravelAndReviewTimeout() = runBlocking<Unit> {
        for (case in 0..3) {
            val g = CronFixture()
            val session = g.session()
            val request = session.prepare(CronAction.Delete)
            session.acknowledge(request, true)
            when (case) {
                0 -> g.clock += CronSession.REVIEW_MS + 1
                1 -> g.clock--
                2 -> { session.pause(); session.resume() }
                else -> { session.close(); session.resume() }
            }
            session.confirm(request)
            assertNull(session.display.review)
            assertFalse(session.display.acknowledged)
            assertNull(g.last)
            assertTrue(g.writes.isEmpty())
        }
    }

    @Test fun consumeChecksLatestAccountAgentRosterReadOnlyAndGrantsAndBurnsFailedTicket() = runBlocking<Unit> {
        val changes = listOf<(CronFixture) -> Unit>(
            { it.current = false },
            { it.owner = it.owner.copy(account = "other") },
            { it.owner = it.owner.copy(profile = "otto") },
            { it.owner = it.owner.copy(profiles = setOf("otto")) },
            { it.owner = it.owner.copy(readOnly = true) },
            { it.owner = it.owner.copy(grants = it.owner.grants - "cron.run") },
            { it.owner = it.owner.copy(demo = true) },
            { it.clock += 10_001 },
        )
        for (change in changes) {
            val g = CronFixture()
            val initial = g.owner
            val session = g.session()
            g.beforeConsume = { change(g) }
            session.approve(CronAction.Run)
            val request = checkNotNull(g.last)
            assertTrue(g.writes.isEmpty())
            g.current = true
            g.owner = initial
            g.clock = 500L
            cannotConsume(request)
        }
    }

    @Test fun hostCannotDeferAnUnusedReviewUntilAfterCallbackReturn() = runBlocking<Unit> {
        val g = CronFixture()
        g.consume = false
        val session = g.session()
        session.approve(CronAction.Run)
        cannotConsume(checkNotNull(g.last))
        assertTrue(session.display.error)
        assertTrue(g.writes.isEmpty())
    }

    @Test fun doubleTapDuringFreshReadSendsAtMostOnce() = runBlocking<Unit> {
        val g = CronFixture()
        val session = g.session()
        val review = session.prepare(CronAction.Run)
        session.acknowledge(review, true)
        val entered = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        g.beforeRead = { read, _ ->
            if (read == CronRead.Job) {
                entered.complete(Unit)
                release.await()
            }
        }
        g.respond = { _, _ -> JSONObject().put("ran", true) }
        withTimeout(5_000L) {
            val first = launch { session.confirm(review) }
            entered.await()
            session.confirm(review)
            assertTrue(g.writes.isEmpty())
            release.complete(Unit)
            first.join()
        }
        assertEquals(1, g.writes.size)
        cannotConsume(checkNotNull(g.last))
        session.confirm(review)
        assertEquals(1, g.writes.size)
    }

    @Test fun canceledChecksAndBackgroundedCallbacksCannotCommit() = runBlocking<Unit> {
        val g = CronFixture()
        val session = g.session()
        g.beforeRead = { read, _ -> if (read == CronRead.Job) session.back() }
        session.approve(CronAction.Run)
        assertTrue(g.writes.isEmpty())
        assertNull(g.last)
        g.beforeRead = { _, _ -> }
        g.beforeConsume = { session.pause() }
        session.approve(CronAction.Run)
        session.resume()
        cannotConsume(checkNotNull(g.last))
        assertTrue(g.writes.isEmpty())
        assertTrue(session.display.uncertain)
    }

    @Test fun negativeAmbiguousAndTimedOutOutcomesNeverRetryOrClaimSuccess() = runBlocking<Unit> {
        for (reply in listOf(
            JSONObject().put("ran", false), JSONObject().put("queued", false).put("ran", true),
            JSONObject().put("ran", "true"), JSONObject().put("ok", true),
            JSONObject().put("jobId", "other").put("ran", true), JSONObject().put("ran", true).put("agentId", "otto"),
            JSONObject().put("ran", true).put("ok", false), null,
        )) {
            val g = CronFixture()
            val session = g.session()
            g.respond = { _, _ -> reply ?: error("Private gateway error") }
            val review = session.prepare(CronAction.Run)
            session.acknowledge(review, true)
            session.confirm(review)
            assertEquals(UNCERTAIN, session.display.notice)
            assertTrue(session.display.uncertain)
            assertNull(session.display.review)
            session.confirm(review)
            session.review(CronAction.Run, session.display)
            assertNull(session.display.review)
            assertEquals(1, g.writes.size)
            cannotConsume(checkNotNull(g.last))
        }
    }

    @Test fun deniedReadAndRevokedAccessAreNeverShownAsLocalData() = runBlocking<Unit> {
        val g = CronFixture()
        val session = g.session()
        g.beforeRead = { read, _ -> if (read == CronRead.Runs) error("Private gateway error") }
        session.runs()
        assertTrue(session.display.error)
        assertFalse(session.display.notice.orEmpty().contains("Private gateway error"))
        g.beforeRead = { read, _ -> if (read == CronRead.Job) g.current = false }
        session.refresh()
        assertNull(session.display.selected)
        assertNull(session.display.directory)
        assertEquals(ACCESS_CHANGED, session.display.notice)
        assertTrue(g.writes.isEmpty())
    }
}
