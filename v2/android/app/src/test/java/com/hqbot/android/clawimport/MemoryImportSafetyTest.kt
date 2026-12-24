package com.hqbot.android.clawimport

import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class MemoryImportSafetyTest {
    @Test fun noPreviewOrReviewWithInvalidOwnerOrNoSourceGrant() = runBlocking<Unit> {
        val cases = listOf<(ImportFixture) -> Unit>(
            { it.accountId = "" }, { it.profile = "" }, { it.profiles = listOf("wren") },
            { it.current = false }, { it.grants.remove(PLAN) },
        )
        for (change in cases) {
            val api = migrationFixture(AGENTS).also(change)
            val page = api.page()
            page.loadAgents()
            assertFalse(page.available())
            assertNull(page.snapshot.agents)
            assertTrue(api.calls.isEmpty())
        }
    }

    @Test fun readOnlyAndMissingApplyKeepPreviewsWithoutAnyMutation() = runBlocking<Unit> {
        for (readOnly in listOf(true, false)) {
            val api = migrationFixture(PREVIEW, ROLLBACK, BACKFILL)
            api.readOnly = readOnly
            if (!readOnly) api.grants.removeAll(importMutations)
            api.reply(PREVIEW, SESSIONS)
            val page = api.page()
            page.chooseFiles()
            assertNotNull(page.snapshot.provider)
            page.reviewFiles()
            assertNull(page.snapshot.review)
            page.chooseSessions()
            page.preview()
            assertNotNull(page.snapshot.preview)
            page.reviewSessions()
            page.reviewRollback()
            assertNull(page.snapshot.review)
            assertEquals(listOf(PLAN, PREVIEW), api.names())
        }
    }

    @Test fun aConfirmationCannotBeFabricatedReplayedOrCarriedAcrossPause() = runBlocking<Unit> {
        val api = migrationFixture()
        val page = api.page()
        val original = page.fileReview()
        val forged = Review.Files(original.agent, original.plan, original.provider, original.files)
        page.confirm(forged)
        assertSame(original, page.snapshot.review)
        page.dismiss(original)
        page.reviewFiles()
        val second = requireNotNull(page.snapshot.review)
        page.confirm(original)
        assertSame(second, page.snapshot.review)
        page.foreground(false)
        page.foreground(true)
        page.confirm(second)
        assertNull(page.snapshot.review)
        page.reviewFiles()
        val fresh = requireNotNull(page.snapshot.review)
        page.close()
        page.confirm(fresh)
        assertEquals(listOf(PLAN), api.names())
        assertEquals(ImportState(), page.snapshot)
    }

    @Test fun everyWriteRechecksTheCurrentOwnerGrantAndReadOnlyMode() = runBlocking<Unit> {
        val changes = listOf<(ImportFixture) -> Unit>(
            { it.current = false }, { it.profile = "wren" }, { it.profiles = listOf("ivy") },
            { it.accountId = "other" }, { it.demo = false }, { it.readOnly = true },
            { it.grants.remove(PLAN) }, { it.grants.remove(IMPORT) }, { it.grants.remove(AGENTS) },
        )
        for (change in changes) {
            val api = migrationFixture(AGENTS)
            val page = api.page()
            val review = page.fileReview("wren")
            change(api)
            page.confirm(review)
            assertNull(page.snapshot.review)
            assertTrue(api.writes().isEmpty())
        }
    }

    @Test fun destinationMustRemainInTheLiveRosterAndKeepItsIdentity() = runBlocking<Unit> {
        val api = migrationFixture(AGENTS)
        val page = api.page()
        val review = page.fileReview("wren")
        api.reply(AGENTS, """{"defaultId":"ivy","agents":[{"id":"ivy","name":"Ivy"}]}""")
        page.confirm(review)
        assertNull(page.snapshot.agent)
        assertEquals(Problem.Roster, page.snapshot.problem)
        assertEquals(listOf(AGENTS, PLAN, AGENTS), api.names())
    }

    @Test fun stalePlanOrSelectedItemMetadataNeverReachesApply() = runBlocking<Unit> {
        val changes = listOf<(JSONObject) -> Unit>(
            { it.firstProvider().put("planFingerprint", "two") },
            { it.firstProvider().put("providerId", "replacement") },
            { it.firstProvider().put("source", "/export/other") },
            { it.firstProvider().put("found", false) },
            { it.firstFile().put("target", "memory/changed.md") },
            { it.firstFile().put("status", "conflict") },
            { it.firstFile().put("id", "different") },
            { it.firstFile().getJSONObject("details").put("revision", 2) },
        )
        for (change in changes) {
            val api = migrationFixture()
            val page = api.page()
            val review = page.fileReview()
            api.methods[PLAN] = { filePlan().also(change) }
            page.confirm(review)
            assertEquals(Problem.Changed, page.snapshot.problem)
            assertNull(page.snapshot.review)
            assertNull(page.snapshot.plan)
            assertTrue(page.snapshot.chosen.isEmpty())
            assertEquals(listOf(PLAN, PLAN), api.names())
        }
    }

    @Test fun changingAccessOrLeavingDuringThePreflightPreventsTheWrite() = runBlocking<Unit> {
        val changes = listOf<(ImportFixture, ImportWorkflow) -> Unit>(
            { api, _ -> api.current = false },
            { api, _ -> api.accountId = "other" },
            { api, _ -> api.profile = "wren" },
            { api, _ -> api.readOnly = true },
            { api, _ -> api.grants.remove(IMPORT) },
            { api, _ -> api.grants.remove(PLAN) },
            { _, page -> page.close() },
            { _, page -> page.foreground(false); page.foreground(true) },
        )
        for (change in changes) {
            val api = migrationFixture()
            val page = api.page()
            val review = page.fileReview()
            api.methods[PLAN] = {
                change(api, page)
                filePlan()
            }
            page.confirm(review)
            assertNull(page.snapshot.review)
            assertNull(page.snapshot.run)
            assertEquals(listOf(PLAN, PLAN), api.names())
        }
    }

    @Test fun repeatedTapsCannotStartTwoRequestsOrRetargetAWrite() = runBlocking<Unit> {
        val api = migrationFixture()
        val page = api.page()
        val review = page.fileReview()
        val started = CompletableDeferred<Unit>()
        val finish = CompletableDeferred<Unit>()
        api.methods[IMPORT] = {
            started.complete(Unit)
            finish.await()
            JSONObject("""{"summary":{"migrated":2}}""")
        }
        val first = async { page.confirm(review) }
        withTimeout(10_000) { started.await() }
        assertEquals(RunStatus.Sending, page.snapshot.run?.status)
        page.confirm(review)
        page.chooseAgent(requireNotNull(page.snapshot.agents).last())
        page.refreshPlan(true)
        page.startOver()
        page.recheck()
        page.loadAgents()
        assertEquals("ivy", page.snapshot.agent?.id)
        finish.complete(Unit)
        first.await()
        assertEquals(RunStatus.Complete, page.snapshot.run?.status)
        assertEquals(listOf(PLAN, PLAN, IMPORT), api.names())
    }

    @Test fun cancellationAndLateRepliesNeverPublishToAnotherOwner() = runBlocking<Unit> {
        val api = migrationFixture()
        val page = api.page()
        val review = page.fileReview()
        val started = CompletableDeferred<Unit>()
        api.methods[IMPORT] = {
            started.complete(Unit)
            CompletableDeferred<JSONObject>().await()
        }
        val running = async { page.confirm(review) }
        withTimeout(10_000) { started.await() }
        running.cancelAndJoin()
        assertTrue(running.isCancelled)
        assertEquals(RunStatus.Unknown, page.snapshot.run?.status)
        page.confirm(review)
        assertEquals(listOf(IMPORT), api.writes())

        val late = api.page()
        val next = late.fileReview()
        api.methods[IMPORT] = {
            api.accountId = "another-window"
            JSONObject("""{"summary":{"migrated":2},"reportDir":"other-folder"}""")
        }
        late.confirm(next)
        assertNull(late.snapshot.run)
        assertNull(late.snapshot.agent)
        assertEquals(Problem.Access, late.snapshot.problem)
    }

    @Test fun deliveryUncertaintyKeepsAReceiptAndOffersOnlyReads() = runBlocking<Unit> {
        val failures = listOf<() -> JSONObject>(
            { throw IOException("fictional-private-detail") },
            { JSONObject("""{"ok":false,"error":{"message":"fictional-private-detail"}}""") },
            { JSONObject("""{"accepted":true}""") },
            { JSONObject("""{"status":"running","summary":{"migrated":2}}""") },
            { JSONObject("""{"providerId":"paper","summary":{"migrated":2}}""") },
            { JSONObject("""{"overwrite":true,"summary":{"migrated":2}}""") },
            { JSONObject("""{"summary":{"migrated":2},"items":[{"id":"unselected","status":"migrated"}]}""") },
            { JSONObject("""{"summary":{"migrated":-1}}""") },
        )
        for (failure in failures) {
            val api = migrationFixture()
            val page = api.page()
            val review = page.fileReview()
            api.methods[IMPORT] = { failure() }
            page.confirm(review)
            val run = requireNotNull(page.snapshot.run)
            assertEquals(RunStatus.Unknown, run.status)
            assertFalse(page.snapshot.toString().contains("fictional-private-detail"))
            page.startOver()
            page.recheck()
            page.confirm(review)
            page.reviewFiles()
            assertSame(run, page.snapshot.run)
            assertNotNull(page.snapshot.checked)
            assertNull(page.snapshot.review)
            assertEquals(listOf(PLAN, PLAN, IMPORT, PLAN), api.names())
        }
    }
}
