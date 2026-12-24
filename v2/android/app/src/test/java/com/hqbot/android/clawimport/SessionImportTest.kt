package com.hqbot.android.clawimport

import java.io.IOException
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SessionImportTest {
    private val first = LocalDate.of(2026, 5, 1)
    private val last = LocalDate.of(2026, 5, 12)

    @Test fun dateChangesClearThePreviewAndOnlyValidRangesReachTheGateway() = runBlocking<Unit> {
        val api = sessionFixture()
        val page = api.page()
        page.destination()
        page.chooseSessions()
        page.reviewSessions()
        assertNull(page.snapshot.review)
        page.dates(Dates(last, first))
        page.preview()
        assertEquals(Problem.Dates, page.snapshot.problem)
        assertTrue(api.names().isEmpty())
        page.dates(Dates(first, last))
        page.preview()
        val params = api.last(PREVIEW)
        assertEquals(setOf("agentId", "from", "to", "limitDays"), params.fields())
        assertEquals("2026-05-01", params.getString("from"))
        assertEquals("2026-05-12", params.getString("to"))
        assertEquals(14, params.getInt("limitDays"))
        val preview = requireNotNull(page.snapshot.preview)
        assertTrue(preview.truncated)
        assertEquals("Mix blue paint", preview.perDay.single().samples.first())
        page.dates(Dates(to = last))
        assertNull(page.snapshot.preview)
        page.reviewSessions()
        assertNull(page.snapshot.review)
        page.preview()
        assertEquals(setOf("agentId", "to", "limitDays"), api.last(PREVIEW).fields())
        page.changeSource()
        assertNull(page.snapshot.preview)
        assertEquals(Dates(), page.snapshot.dates)
        assertTrue(api.writes().isEmpty())
    }

    @Test fun invalidOrEmptyAndMixedPreviewsCannotAuthorizeWrites() = runBlocking<Unit> {
        for (reply in listOf(
            """{"candidates":0}""", """{"candidates":-1}""", """{"candidates":"4"}""",
            """{"candidates":1.5}""", """{"agents":[{"agentId":"ivy","eligible":2}]}""",
            """{"candidates":1,"agents":[{"agentId":"ivy"},{"agentId":"wren"}]}""",
            """{"candidates":2,"perDay":[{"day":"2026-05-03","agentId":"wren"}]}""",
            """{"candidates":2,"perDay":[{"day":"2026-06-03"}]}""",
            """{"candidates":2,"perDay":[{"day":"2026-02-29"}]}""",
            """{"candidates":3,"agentScope":"global"}""",
        )) {
            val api = sessionFixture()
            api.reply(PREVIEW, reply)
            val page = api.page()
            page.destination()
            page.chooseSessions()
            page.dates(Dates(first, last))
            page.preview()
            page.reviewSessions()
            assertNull(page.snapshot.review)
            assertEquals(listOf(PREVIEW), api.names())
        }
    }

    @Test fun changingEvenAnUnshownSampleInvalidatesTheReview() = runBlocking<Unit> {
        val api = sessionFixture()
        val raw = """{"candidates":4,"days":1,"perDay":[{"day":"2026-05-03","sample":["Red","Green","Gold","Blue"]}]}"""
        api.reply(PREVIEW, raw)
        val page = api.page()
        val review = page.sessionReview()
        assertEquals(listOf("Red", "Green", "Gold"), review.preview.perDay.single().samples)
        api.reply(PREVIEW, raw.replace("Blue", "Lime"))
        page.confirm(review)
        assertEquals(Problem.Changed, page.snapshot.problem)
        assertNull(page.snapshot.preview)
        assertNull(page.snapshot.run)
        assertEquals(listOf(PREVIEW, PREVIEW), api.names())
    }

    @Test fun onlyTheServerAdvancesTheCursorAndAllBatchesStayOnTheReviewedAgent() = runBlocking<Unit> {
        val api = sessionFixture(AGENTS)
        val page = api.page()
        val review = page.sessionReview(Dates(from = first), "wren")
        var count = 0
        api.methods[BACKFILL] = { params ->
            assertEquals(setOf("agentId", "from", "limitDays"), params.fields())
            assertEquals("wren", params.getString("agentId"))
            assertEquals("2026-05-01", params.getString("from"))
            assertEquals(14, params.getInt("limitDays"))
            when (++count) {
                1 -> JSONObject("""{"candidates":2,"staged":1,"days":2,
                    "perDay":[{"day":"2026-05-03"},{"day":"2026-05-04"}],
                    "cursor":{"advanced":true,"exhausted":false}}""")
                2 -> JSONObject("""{"candidates":3,"staged":2,
                    "perDay":[{"day":"2026-05-04"},{"day":"2026-05-05"}],
                    "cursor":{"advanced":true,"exhausted":false,"hasMore":false}}""")
                3 -> JSONObject("""{"candidates":0,"staged":0,"days":0,"cursor":{"advanced":false,"exhausted":true}}""")
                else -> throw AssertionError("Unexpected batch")
            }
        }
        page.confirm(review)
        val run = requireNotNull(page.snapshot.run)
        assertEquals(RunStatus.Complete, run.status)
        assertEquals(3, run.progress.batches)
        assertEquals(3L, run.progress.days)
        assertEquals(5L, run.progress.candidates)
        assertEquals(3L, run.progress.staged)
        assertEquals(listOf(AGENTS, PREVIEW, AGENTS, PREVIEW, BACKFILL, AGENTS, BACKFILL, AGENTS, BACKFILL),
            api.names())
        page.recheck()
        assertEquals(PREVIEW, api.names().last())
        assertSame(run, page.snapshot.run)
        assertEquals(3, api.writes().size)
    }

    @Test fun aRemovedDestinationStopsAnAdvancingCursorEvenWhenTheHostRosterIsCached() = runBlocking<Unit> {
        val api = sessionFixture(AGENTS, ROLLBACK, SEARCH)
        val page = api.page()
        val review = page.sessionReview(id = "wren")
        api.methods[BACKFILL] = {
            api.reply(AGENTS, """{"agents":[{"id":"ivy","name":"Ivy"}]}""")
            JSONObject("""{"candidates":2,"staged":1,"cursor":{"advanced":true,"exhausted":false}}""")
        }
        page.confirm(review)
        val run = requireNotNull(page.snapshot.run)
        assertEquals(RunStatus.Stopped, run.status)
        assertEquals(1L, run.progress.staged)
        assertEquals(Problem.Roster, page.snapshot.problem)
        assertNull(page.snapshot.agent)
        page.reviewRollback()
        assertNull(page.snapshot.review)
        page.recheck()
        page.search("paint")
        assertEquals(listOf(AGENTS, PREVIEW, AGENTS, PREVIEW, BACKFILL, AGENTS), api.names())
        page.confirm(review)
        assertEquals(listOf(BACKFILL), api.writes())
    }

    @Test fun stalledCursorOrEmptyNonterminalBatchStopsWithoutReplay() = runBlocking<Unit> {
        for (body in listOf(
            """{"candidates":1,"staged":1,"cursor":{"advanced":false,"exhausted":false}}""",
            """{"candidates":1,"staged":0,"cursor":{"exhausted":true}}""",
            """{"candidates":0,"staged":0,"cursor":{"exhausted":false}}""",
        )) {
            val api = sessionFixture()
            api.reply(BACKFILL, body)
            val page = api.page()
            val review = page.sessionReview()
            page.confirm(review)
            assertEquals(RunStatus.Issues, page.snapshot.run?.status)
            assertNotNull(page.snapshot.run?.message)
            page.confirm(review)
            page.recheck()
            assertEquals(listOf(BACKFILL), api.writes())
        }
    }

    @Test fun capsAnAdvancingButNeverExhaustedCursor() = runBlocking<Unit> {
        val api = sessionFixture()
        api.reply(BACKFILL, """{"candidates":1,"staged":1,"days":1,"cursor":{"advanced":true,"exhausted":false}}""")
        val page = api.page()
        page.confirm(page.sessionReview())
        assertEquals(100, api.writes().size)
        assertEquals(100L, page.snapshot.run?.progress?.staged)
        assertEquals(RunStatus.Stopped, page.snapshot.run?.status)
    }

    @Test fun stopOrPauseKeepsTheAcknowledgedBatchAndDoesNotStartAnother() = runBlocking<Unit> {
        for (pause in listOf(true, false)) {
            val api = sessionFixture()
            val page = api.page()
            val review = page.sessionReview()
            api.methods[BACKFILL] = {
                if (pause) page.foreground(false) else page.stop()
                JSONObject("""{"candidates":2,"staged":1,"days":1,"cursor":{"advanced":true,"exhausted":false}}""")
            }
            page.confirm(review)
            page.foreground(true)
            page.confirm(review)
            assertEquals(RunStatus.Stopped, page.snapshot.run?.status)
            assertEquals(1L, page.snapshot.run?.progress?.staged)
            assertEquals(listOf(BACKFILL), api.writes())
        }
    }

    @Test fun aLostReplyKeepsOnlyConfirmedCountsAndRecoveryCannotResumeTheLoop() = runBlocking<Unit> {
        val api = sessionFixture()
        val page = api.page()
        val review = page.sessionReview()
        var calls = 0
        api.methods[BACKFILL] = {
            if (++calls == 2) throw IOException("unshown-transport-detail")
            JSONObject("""{"candidates":2,"staged":1,"days":1,"cursor":{"advanced":true,"exhausted":false}}""")
        }
        page.confirm(review)
        assertEquals(RunStatus.Unknown, page.snapshot.run?.status)
        assertEquals(1, page.snapshot.run?.progress?.batches)
        assertFalse(page.snapshot.toString().contains("unshown-transport-detail"))
        page.recheck()
        page.confirm(review)
        page.startOver()
        assertEquals(listOf(PREVIEW, PREVIEW, BACKFILL, BACKFILL, PREVIEW), api.names())
    }

    @Test fun revokedAccessStopsAnAdmittedLoop() = runBlocking<Unit> {
        val changes = listOf<(ImportFixture) -> Unit>(
            { it.readOnly = true }, { it.accountId = "other" }, { it.profile = "wren" },
            { it.current = false }, { it.grants.remove(BACKFILL) }, { it.grants.remove(PREVIEW) },
        )
        for (change in changes) {
            val api = sessionFixture()
            val page = api.page()
            val review = page.sessionReview()
            api.methods[BACKFILL] = {
                change(api)
                JSONObject("""{"candidates":1,"staged":1,"cursor":{"advanced":true,"exhausted":false}}""")
            }
            page.confirm(review)
            assertEquals(listOf(BACKFILL), api.writes())
            assertNotEquals(RunStatus.Complete, page.snapshot.run?.status)
        }
    }

    @Test fun rollbackIsSeparatelyConfirmedAgentWideAndNeverReceivesDates() = runBlocking<Unit> {
        val api = sessionFixture(ROLLBACK)
        val page = api.page()
        val preview = page.sessionReview(Dates(first, last), "wren")
        page.dismiss(preview)
        page.reviewRollback()
        val cancelled = page.snapshot.review as Review.Undo
        page.dismiss(cancelled)
        page.reviewRollback()
        page.confirm(cancelled)
        assertTrue(api.writes().isEmpty())
        val active = page.snapshot.review as Review.Undo
        page.confirm(active)
        page.confirm(active)
        assertEquals(listOf(ROLLBACK), api.writes())
        assertEquals(setOf("agentId"), api.last(ROLLBACK).fields())
        assertEquals("wren", api.last(ROLLBACK).getString("agentId"))
        assertEquals(Removal(3, 5), page.snapshot.run?.removal)
        page.recheck()
        assertEquals(setOf("agentId", "limitDays"), api.last(PREVIEW).fields())
        assertEquals(listOf(ROLLBACK), api.writes())
    }

    @Test fun aCompletedBackfillCanBeRolledBackOnlyAfterANewConfirmation() = runBlocking<Unit> {
        val api = sessionFixture(ROLLBACK)
        val page = api.page()
        val original = page.sessionReview(Dates(first, last), "wren")
        page.confirm(original)
        val receipt = requireNotNull(page.snapshot.run)
        assertEquals(RunStatus.Complete, receipt.status)
        page.reviewRollback()
        val cancelled = page.snapshot.review as Review.Undo
        page.dismiss(cancelled)
        assertSame(receipt, page.snapshot.run)
        page.reviewRollback()
        val next = page.snapshot.review as Review.Undo
        assertEquals("wren", next.agent.id)
        page.confirm(original)
        page.confirm(cancelled)
        assertEquals(listOf(BACKFILL), api.writes())
        page.confirm(next)
        assertEquals(setOf("agentId"), api.last(ROLLBACK).fields())
        assertEquals("wren", api.last(ROLLBACK).getString("agentId"))
        assertEquals(Removal(3, 5), page.snapshot.run?.removal)
        page.reviewRollback()
        assertNull(page.snapshot.review)
        assertEquals(listOf(BACKFILL, ROLLBACK), api.writes())
    }

    @Test fun anUnconfirmedBatchCannotAuthorizeImmediateRollback() = runBlocking<Unit> {
        val api = sessionFixture(ROLLBACK)
        api.methods[BACKFILL] = { throw IOException("offline") }
        val page = api.page()
        page.confirm(page.sessionReview())
        page.reviewRollback()
        assertNull(page.snapshot.review)
        assertEquals(RunStatus.Unknown, page.snapshot.run?.status)
        assertEquals(listOf(BACKFILL), api.writes())
    }

    @Test fun malformedRollbackIsNotReportedAsAZeroCountSuccess() = runBlocking<Unit> {
        val api = sessionFixture(ROLLBACK)
        api.reply(ROLLBACK, """{"removedDiaryEntries":0}""")
        val page = api.page()
        page.destination()
        page.chooseSessions()
        page.reviewRollback()
        val review = requireNotNull(page.snapshot.review)
        page.confirm(review)
        assertEquals(RunStatus.Unknown, page.snapshot.run?.status)
        assertNull(page.snapshot.run?.removal)
        page.recheck()
        assertEquals(listOf(ROLLBACK, PREVIEW), api.names())
    }
}
