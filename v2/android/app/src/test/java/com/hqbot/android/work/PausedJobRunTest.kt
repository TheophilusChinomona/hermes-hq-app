package com.hqbot.android.work

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PausedJobRunTest {
    private val base = obj("id" to "gallery", "profile" to "ivy", "name" to "Studio report",
        "schedule" to "0 9 * * 1", "prompt" to "List new pictures", "state" to "paused",
        "enabled" to false, "revision" to 3, "created_at" to 1, "deliver" to "local",
        "repeat" to obj("times" to 4, "completed" to 1))
    private val running = base.copyJson().apply {
        put("state", "scheduled").put("enabled", true).put("revision", 4)
        getJSONObject("repeat").put("completed", 2)
    }
    private val api = RecordingApi()
    private val repo = JobRepository(WorkClient(api))
    private var stored = base
    private val writes get() = api.calls.filter { it.method == "POST" }.map { it.path }
    private fun gateway(onRun: () -> JSONObject = { running }, onPause: () -> JSONObject = { base }) {
        api.respond = {
            check(it.profile == "ivy")
            when (it.path) {
                JOBS -> obj("items" to array(listOf(stored)))
                "$JOBS/gallery/trigger" -> onRun().also { stored = it }
                "$JOBS/gallery/pause" -> onPause().also { stored = it }
                else -> error("Unexpected job operation")
            }
        }
    }

    @Test fun pausedRunVerifiesAChangedRepeatCountAndLeavesTheJobPaused() = runBlocking {
        gateway()
        repo.runPausedOnce(base)
        assertEquals(listOf("$JOBS/gallery/trigger", "$JOBS/gallery/pause"), writes)
        assertTrue(stored.isPaused)
        assertEquals(JOBS, api.calls.last().path)
        assertEquals("GET", api.calls.last().method)
    }

    @Test fun lostTriggerReceiptStillRestoresThePauseOnlyOnce() = runBlocking {
        gateway(onRun = { stored = running; error("Lost receipt") })
        expectFailure<WorkUnconfirmed> { repo.runPausedOnce(base) }
        assertEquals(listOf("$JOBS/gallery/trigger", "$JOBS/gallery/pause"), writes)
        assertTrue(stored.isPaused)
    }

    @Test fun lostPauseReceiptUsesReadbackInsteadOfRepeating() = runBlocking {
        gateway(onPause = { stored = base; error("Lost receipt") })
        repo.runPausedOnce(base)
        assertTrue(stored.isPaused)
        assertEquals(2, writes.size)
    }

    @Test fun failedPauseWarnsWithoutAnotherTrigger() = runBlocking {
        gateway(onPause = { error("No response") })
        val failure = runCatching { repo.runPausedOnce(base) }.exceptionOrNull()
        assertTrue(failure is WorkUnconfirmed && "verify the pause" in failure.message.orEmpty())
        assertEquals(2, writes.size)
    }

    @Test fun finishedJobAndAlreadyPausedReadbacksDoNotNeedAnExtraWrite() = runBlocking {
        for (state in listOf("paused", "expired", "completed")) {
            stored = base
            api.calls.clear()
            gateway(onRun = { base.copyJson().put("state", state) })
            repo.runPausedOnce(base)
            assertEquals(listOf("$JOBS/gallery/trigger"), writes)
        }
    }

    @Test fun replacementOrChangedDefinitionIsNeverPaused() = runBlocking {
        for ((key, value) in listOf("created_at" to 9, "prompt" to "New prompt", "profile" to "ops",
            "model" to "Another", "deliver" to "inbox", "repeat" to obj("times" to 5))) {
            stored = base
            api.calls.clear()
            gateway(onRun = { running.copyJson().put(key, value) })
            expectFailure<WorkUnconfirmed> { repo.runPausedOnce(base) }
            assertEquals(listOf("$JOBS/gallery/trigger"), writes)
        }
    }

    @Test fun concurrentResumeOrChangedJobCannotBeTriggered() = runBlocking {
        for (other in listOf(running, base.copyJson().put("prompt", "Changed"), base.copyJson().put("revision", 5))) {
            stored = other
            gateway()
            expectFailure<WorkConflict> { repo.runPausedOnce(base) }
        }
        assertTrue(writes.isEmpty())
    }

    @Test fun activeOrExpiredSchedulesDoNotUseThePausedRunPath() = runBlocking {
        for (job in listOf(running, base.copyJson().put("state", "expired"),
            base.copyJson().put("manual_run_at", "2026-10-03"))) {
            expectFailure<IllegalArgumentException> { repo.runPausedOnce(job) }
        }
        assertTrue(api.calls.isEmpty())
    }

    @Test fun longTriggerRestoresPauseWhileTheFirstRequestIsStillPending() = runBlocking {
        val resumed = CompletableDeferred<Unit>()
        val paused = CompletableDeferred<Unit>()
        var restores = 0
        val run = PausedJobRun(read = { stored }, trigger = {
            stored = running
            resumed.complete(Unit)
            paused.await()
        }, pause = {
            restores++
            stored = base
            paused.complete(Unit)
        })
        withTimeout(5000) { run.start(1) }
        assertTrue(resumed.isCompleted)
        assertEquals(1, restores)
        expectFailure<IllegalStateException> { run.start(1) }
    }

    @Test fun cancellationAfterSubmissionDoesNotLeaveTheJobEnabled() = runBlocking {
        val resumed = CompletableDeferred<Unit>()
        var restores = 0
        val run = PausedJobRun(read = { stored }, trigger = {
            stored = running
            resumed.complete(Unit)
            awaitCancellation()
        }, pause = { restores++; stored = base })
        val task = async { run.start(60_000) }
        withTimeout(5000) {
            resumed.await()
            task.cancelAndJoin()
        }
        assertTrue(stored.isPaused)
        assertEquals(1, restores)
    }
}
