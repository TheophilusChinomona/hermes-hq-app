package com.hqbot.android.tileschedule

import com.hqbot.android.HqApi
import com.hqbot.android.library.LibraryDemo
import com.hqbot.android.library.PINS_KEY
import com.hqbot.android.library.TileBoard
import com.hqbot.android.library.cloneObject
import com.hqbot.android.library.items
import com.hqbot.android.library.json
import com.hqbot.android.library.text
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

private fun fixture(): TileScheduleDemo = TileScheduleDemo.wrap(
    LibraryDemo.forAccount("fictional-" + UUID.randomUUID(), "default", listOf("default", "Ivy"))
)

private data class Call(val path: String, val method: String, val owner: String, val body: JSONObject?)

/** Delegate exclusively to the in-process fixture. Exercise real-mode guards and interrupted responses. */
private class RecordingGateway(private val local: TileScheduleDemo = fixture()) : HqApi by local {
    override val demo = false
    override var accountId = local.accountId
    override var profile = local.profile
    override var profiles = local.profiles
    override var readOnly = false
    val calls = mutableListOf<Call>()
    val writes get() = calls.filter { it.method != "GET" }
    var before: (Call) -> Unit = {}
    var after: (Call, JSONObject) -> JSONObject = { _, json -> json }
    var profilesReply: (JSONObject) -> Unit = {}
    var configureReply: ((JSONObject) -> JSONObject)? = null

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        val call = Call(path, method, profile, body?.cloneObject())
        calls.add(call)
        before(call)
        return after(call, local.request(path, method, body, profile))
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        require(method in setOf("profiles.list", "profiles.configure"))
        if (method == "profiles.configure") {
            val call = Call(method, "RPC", params.text("name"), params.cloneObject())
            calls.add(call)
            before(call)
            return after(call, configureReply?.invoke(params) ?: local.rpc(method, params))
        }
        return local.rpc(method, params).also(profilesReply)
    }
}

private suspend fun HqApi.boardForTest(): TileBoard =
    TileBoard.parse(rpc("profiles.list", json("include_sessions" to false)), profiles)

private suspend fun expectBlock(block: suspend () -> Unit) {
    try {
        block()
        fail("Expected a blocked request")
    } catch (_: ScheduleProblem) {
        // A raw implementation or gateway error must not escape.
    }
}

private class Scenario {
    val gateway = RecordingGateway()
    val receipts = ScheduleWrites.memory()
    var clock = 120_000L
    val scheduler = TileScheduler(gateway, receipts, now = { clock })
    lateinit var board: TileBoard
    val unlinked get() = board.pins.single { it.value.endsWith("/Leads.tile.json") }
    val linked get() = board.pins.single { it.jobId == "weekly" && it.profile == "default" }
    suspend fun createPlan(): ScheduleReview =
        scheduler.review(scheduler.load(board, unlinked, "main"), ScheduleAction.Create, frequency = Frequency.Daily)
    suspend fun retryPlan(): ScheduleReview {
        val view = scheduler.load(board, linked, "main")
        val run = scheduler.inspectFailure(view, view.rows.single())
        return scheduler.review(view, ScheduleAction.Retry, failure = run)
    }
}

private fun scenario(block: suspend Scenario.() -> Unit) {
    runBlocking {
        val state = Scenario()
        state.board = state.gateway.boardForTest()
        state.block()
    }
}

class TileSchedulerTest {
    @Test fun offlineWorkflowCreatesLinksPausesResumesFailsAndRecovers() {
        runBlocking {
            val api = fixture()
            assertSame(api, tileScheduleApi(api))
            val scheduler = TileScheduler(api, api.writes)
            val board = api.boardForTest()
            val pin = board.pins.single { it.value.endsWith("/Leads.tile.json") }
            val original = scheduler.load(board, pin, pin.page)
            val plan = scheduler.review(original, ScheduleAction.Create, frequency = Frequency.Hourly)
            val created = requireNotNull(scheduler.apply(plan).board)
            val scheduled = created.find(pin.id)
            assertTrue(scheduled.jobId.isNotBlank())
            assertEquals(pin.copy(jobId = scheduled.jobId), scheduled)
            assertEquals(board.pins.filter { it.id != pin.id }, created.pins.filter { it.id != pin.id })
            assertTrue(requireNotNull(created.revision) > requireNotNull(board.revision))
            val page = scheduler.load(created, null, "main")
            assertEquals(2, page.targets(ScheduleAction.Pause).size)
            val pause = scheduler.review(page, ScheduleAction.Pause)
            val partial = api.applyWithOneSkippedCheck { scheduler.apply(pause) }
            assertEquals(listOf(Effect.Skipped, Effect.Confirmed), partial.results.map { it.effect })
            val after = scheduler.load(created, null, "main")
            val retry = partial.retryRows(after)
            assertEquals(1, retry.size)
            assertEquals(partial.results.first().row.key, retry.single().key)
            assertFalse(scheduler.apply(scheduler.review(after, ScheduleAction.Pause, retry)).partial)
            val paused = scheduler.load(created, null, "main")
            assertEquals(2, paused.targets(ScheduleAction.Resume).size)
            assertTrue(paused.targets(ScheduleAction.Run).isEmpty())
            assertEquals(2, scheduler.apply(scheduler.review(paused, ScheduleAction.Resume)).affected.size)
            val ready = scheduler.load(created, scheduled, "main")
            assertEquals(Frequency.Hourly, ready.rows.single().job?.frequency)
            val run = scheduler.review(ready, ScheduleAction.Run)
            assertEquals(Effect.RunFailed, scheduler.apply(run).results.single().effect)
            expectBlock { scheduler.apply(run) }
            val failed = scheduler.load(created, scheduled, "main")
            val detail = scheduler.inspectFailure(failed, failed.rows.single())
            assertEquals(FailureKind.Timeout, detail.kind)
            assertTrue(detail.recorded)
            val retryRun = scheduler.review(failed, ScheduleAction.Retry, failure = detail)
            assertFalse(scheduler.apply(retryRun).partial)
            val success = scheduler.load(created, scheduled, "main")
            assertTrue(success.rows.single().supports(ScheduleAction.Run))
            assertNull(success.rows.single().job?.failure)
            val edit = scheduler.review(success, ScheduleAction.Change, frequency = Frequency.Weekly)
            assertFalse(scheduler.apply(edit).partial)
            val reopened = TileScheduleDemo.wrap(LibraryDemo.forAccount(api.accountId, "default", api.profiles))
            val jobs = reopened.request(JOBS, profile = scheduled.profile).items("jobs")
            assertEquals(Frequency.Weekly.cron, jobs.single { it.text("id") == scheduled.jobId }.expression())
        }
    }

    @Test fun creationIsExplicitUsesExpectedRevisionAndSendsNoOtherFields() = scenario {
        val plan = createPlan()
        assertTrue(gateway.writes.isEmpty())
        assertTrue(gateway.calls.all { it.path == JOBS || it.path.startsWith("/api/fs/stat?") })
        val result = scheduler.apply(plan)
        assertEquals(Effect.Confirmed, result.results.single().effect)
        assertEquals(listOf(JOBS, "profiles.configure"), gateway.writes.map { it.path })
        val post = gateway.writes.first()
        assertEquals("POST", post.method)
        assertEquals(unlinked.profile, post.owner)
        assertEquals(wireStamp(unlinked.createBody(Frequency.Daily)), wireStamp(requireNotNull(post.body)))
        val link = requireNotNull(gateway.writes.last().body)
        assertEquals(board.owner, link.text("name"))
        assertEquals(board.revision, link.getJSONObject("ui_meta_expected_revisions").getLong(PINS_KEY))
        expectBlock { scheduler.apply(plan) }
        assertEquals(2, gateway.writes.size)
    }

    @Test fun lostCreateResponseOffersOnlyReviewedLinkToTheExistingJob() = scenario {
        val plan = createPlan()
        gateway.after = { call, response ->
            if (call.method == "POST" && call.path == JOBS) throw IOException("private trace")
            response
        }
        val unknown = scheduler.apply(plan)
        assertEquals(Effect.Unknown, unknown.results.single().effect)
        assertFalse(unknown.results.single().message.contains("trace"))
        assertEquals(1, gateway.writes.size)
        val reopened = TileScheduler(gateway, receipts)
        val refreshed = reopened.load(board, unlinked, "main")
        assertTrue(refreshed.targets(ScheduleAction.Create).isEmpty())
        assertEquals(1, refreshed.targets(ScheduleAction.Link).size)
        val link = reopened.review(refreshed, ScheduleAction.Link)
        assertNotNull(reopened.apply(link).board)
        assertEquals(listOf(JOBS, "profiles.configure"), gateway.writes.map { it.path })
    }

    @Test fun uncertainTriggerOrLostAcknowledgmentIsNeverRetriedOnRefresh() = scenario {
        val plan = retryPlan()
        gateway.before = { if (it.path.endsWith("/trigger")) throw IOException("response lost") }
        val report = scheduler.apply(plan)
        assertEquals(Effect.Unknown, report.results.single().effect)
        val reopened = TileScheduler(gateway, receipts)
        repeat(2) {
            val current = reopened.load(board, linked, "main")
            assertTrue(current.rows.single().waiting)
            assertTrue(report.retryRows(current).isEmpty())
            expectBlock { reopened.review(current, ScheduleAction.Retry, failure = plan.failure) }
        }
        assertEquals(1, gateway.writes.size)
        assertEquals("$JOBS/weekly/trigger", gateway.writes.single().path)
        assertNull(gateway.writes.single().body)
        assertFalse(gateway.calls.any { "/messages" in it.path || "/download" in it.path || "/read-text" in it.path })
    }

    @Test fun cancellationLeavesAReceiptEvenWithoutAResponse() = scenario {
        val plan = createPlan()
        gateway.before = { if (it.method == "POST") throw CancellationException("cancelled") }
        try {
            scheduler.apply(plan)
            fail("Cancellation was swallowed")
        } catch (_: CancellationException) { }
        val refreshed = TileScheduler(gateway, receipts).load(board, unlinked, "main")
        assertTrue(refreshed.rows.single().waiting)
        assertTrue(refreshed.targets(ScheduleAction.Create).isEmpty())
        assertEquals(1, gateway.writes.size)
    }

    @Test fun readOnlyAndExpiredOrBackgroundReviewsSendNothing() = scenario {
        val before = createPlan()
        gateway.readOnly = true
        expectBlock { scheduler.apply(before) }
        val readOnly = scheduler.load(board, linked, "main")
        assertTrue(readOnly.targets(ScheduleAction.Pause).isEmpty())
        assertEquals(FailureKind.Timeout, scheduler.inspectFailure(readOnly, readOnly.rows.single()).kind)
        gateway.readOnly = false
        val backgrounded = createPlan()
        scheduler.foreground(false)
        scheduler.foreground(true)
        expectBlock { scheduler.apply(backgrounded) }
        val expired = createPlan()
        clock += 300_001
        expectBlock { scheduler.apply(expired) }
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun freshFileAndBoardAreRequiredEvenForAlreadyReviewedCreation() = scenario {
        val file = createPlan()
        gateway.after = { call, response ->
            if (call.path.startsWith("/api/fs/stat")) response.put("stamp", "changed") else response
        }
        assertEquals(Effect.Skipped, scheduler.apply(file).results.single().effect)
        gateway.after = { _, response -> response }
        val revision = createPlan()
        gateway.profilesReply = {
            it.items("profiles").single { profile -> profile.text("name") == "default" }
                .getJSONObject("ui_meta_revisions").put(PINS_KEY, 150)
        }
        assertEquals(Effect.Skipped, scheduler.apply(revision).results.single().effect)
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun aNewerRunOrJobRevisionInvalidatesRetryWithoutTriggering() = scenario {
        val retry = retryPlan()
        gateway.after = { call, response ->
            if ("/runs?" in call.path) response.items("runs").first().put("id", "new-attempt")
            response
        }
        assertEquals(Effect.Skipped, scheduler.apply(retry).results.single().effect)
        gateway.after = { _, response -> response }
        val stale = retryPlan()
        gateway.after = { call, response ->
            if (call.path == JOBS) response.items("jobs").single { it.text("id") == "weekly" }.put("revision", 77)
            response
        }
        assertEquals(Effect.Skipped, scheduler.apply(stale).results.single().effect)
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun pageMembershipUsesOwnerPlusIdAndOmitsUnavailableProfiles() = scenario {
        gateway.profilesReply = { reply ->
            val main = reply.items("profiles").single { it.text("name") == "default" }
            val pins = main.getJSONObject("ui_meta").getJSONObject(PINS_KEY).getJSONObject("data").getJSONArray("pins")
            val weekly = pins.getJSONObject(1)
            pins.put(weekly.cloneObject().put("id", "duplicate"))
            pins.put(weekly.cloneObject().put("id", "second").put("profile", "Ivy"))
            pins.put(weekly.cloneObject().put("id", "away").put("profile", "Other"))
            pins.put(weekly.cloneObject().put("id", "elsewhere").put("page", "files"))
        }
        val original = gateway.boardForTest()
        val page = scheduler.load(original, null, "main")
        assertEquals(3, page.rows.size)
        assertEquals(2, page.targets(ScheduleAction.Pause).size)
        assertEquals(2, page.rows.single { it.pin.profile == "default" }.linkCount)
        assertEquals(2, scheduler.apply(scheduler.review(page, ScheduleAction.Pause)).affected.size)
        assertEquals(listOf("default", "Ivy"), gateway.writes.map { it.owner })
        assertTrue(gateway.writes.all { it.path == "$JOBS/weekly/pause" && it.body == null })
        assertTrue(gateway.calls.none { it.owner == "Other" })
    }

    @Test fun switchingAccountOrLosingTheOwnerNeverUsesAnotherBot() = scenario {
        val review = retryPlan()
        gateway.accountId = "another-demo"
        expectBlock { scheduler.apply(review) }
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun unconfirmedLinkNeverReplaysTheCreateOrBoardWrite() = scenario {
        gateway.configureReply = { json("ok" to true) } // No applied revision, no board change.
        val outcome = scheduler.apply(createPlan())
        assertEquals(Effect.Unknown, outcome.results.single().effect)
        val current = TileScheduler(gateway, receipts).load(board, unlinked, "main")
        assertTrue(current.targets(ScheduleAction.Link).isEmpty())
        assertTrue(current.targets(ScheduleAction.Create).isEmpty())
        assertEquals(2, gateway.writes.size)
    }

    @Test fun knownRevisionConflictAllowsOnlyAReviewedLinkAndPreservesANewerBoard() = scenario {
        val expected = requireNotNull(board.revision)
        gateway.configureReply = {
            json("ok" to false, "applied" to json("ui_meta" to false, "ui_meta_conflicts" to
                json(PINS_KEY to json("expected" to expected, "actual" to expected + 1))))
        }
        val result = scheduler.apply(createPlan())
        assertEquals(Effect.Skipped, result.results.single().effect)
        assertTrue(result.retryRows(scheduler.load(board, unlinked, "main")).isEmpty())
        gateway.configureReply = null
        val envelope = board.envelope.cloneObject().put("future", "kept")
        gateway.rpc("profiles.configure", json("name" to board.owner, "ui_meta" to json(PINS_KEY to envelope),
            "ui_meta_expected_revisions" to json(PINS_KEY to expected)))
        expectBlock { scheduler.load(board, unlinked, "main") }
        val latest = scheduler.refreshBoard(board, unlinked, "main")
        val view = scheduler.load(latest, latest.find(unlinked.id), "main")
        assertTrue(view.targets(ScheduleAction.Create).isEmpty())
        val linked = requireNotNull(scheduler.apply(scheduler.review(view, ScheduleAction.Link)).board)
        assertEquals("kept", linked.envelope.text("future"))
        assertEquals(1, gateway.writes.count { it.path == JOBS })
    }

    @Test fun refreshCannotFollowAReplacedFileWithTheSamePinId() = scenario {
        gateway.profilesReply = { reply ->
            reply.items("profiles").single { it.text("name") == "default" }.getJSONObject("ui_meta")
                .getJSONObject(PINS_KEY).getJSONObject("data").getJSONArray("pins")
                .getJSONObject(0).put("value", "/Studio/Reports/summary.tile.json")
        }
        expectBlock { scheduler.refreshBoard(board, unlinked, "main") }
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun partialPageOutcomeDoesNotRepeatASuccessOrAnUncertainWrite() = scenario {
        val updated = requireNotNull(scheduler.apply(createPlan()).board)
        val page = scheduler.load(updated, null, "main")
        gateway.before = { call -> if (call.path == "$JOBS/weekly/pause") throw IOException("connection lost") }
        val result = scheduler.apply(scheduler.review(page, ScheduleAction.Pause))
        assertEquals(listOf(Effect.Confirmed, Effect.Unknown), result.results.map { it.effect })
        val fresh = TileScheduler(gateway, receipts).load(updated, null, "main")
        assertTrue(result.retryRows(fresh).isEmpty())
        assertTrue(fresh.targets(ScheduleAction.Pause).isEmpty())
        assertEquals(1, fresh.targets(ScheduleAction.Resume).size)
        assertEquals(2, gateway.writes.count { it.path.endsWith("/pause") })
    }

    @Test fun aLostTriggerResponseIsReconciledByReadingHistoryWithoutAnExtraRun() = scenario {
        val plan = retryPlan()
        gateway.after = { call, response ->
            if (call.path.endsWith("/trigger")) throw IOException("lost acknowledgement")
            response
        }
        val report = scheduler.apply(plan)
        assertEquals(Effect.Unknown, report.results.single().effect)
        val refreshed = TileScheduler(gateway, receipts).load(board, linked, "main")
        assertTrue(refreshed.targets(ScheduleAction.Retry).isEmpty())
        assertEquals(1, refreshed.targets(ScheduleAction.Run).size)
        assertEquals(Effect.Confirmed, report.reconciled(refreshed).results.single().effect)
        assertEquals(1, gateway.writes.size)
    }

    @Test fun ownershipAndReadinessChangesAreCheckedAgainAtConfirmation() = scenario {
        val plan = retryPlan()
        gateway.after = { call, response ->
            if (call.path == JOBS) response.put("can_write", false)
            response
        }
        assertEquals(Effect.Skipped, scheduler.apply(plan).results.single().effect)
        gateway.after = { _, response -> response }
        val create = createPlan()
        gateway.profilesReply = { it.items("profiles").first { p -> p.text("name") == "default" }.put("ready", false) }
        assertEquals(Effect.Skipped, scheduler.apply(create).results.single().effect)
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun failedLocalReceiptPreventsTheRequestAndNoPlaintextIsPersisted() = scenario {
        val persisted = mutableListOf<String>()
        val storage = ScheduleWrites({ null }) { key, value ->
            persisted.add(key + value.orEmpty())
            false
        }
        val service = TileScheduler(gateway, storage)
        val view = service.load(board, unlinked, "main")
        val request = service.review(view, ScheduleAction.Create, frequency = Frequency.Daily)
        assertEquals(Effect.Skipped, service.apply(request).results.single().effect)
        assertTrue(persisted.single().let { unlinked.value !in it && it.contains(gateway.accountId).not() })
        assertTrue(gateway.writes.isEmpty())
    }
}
