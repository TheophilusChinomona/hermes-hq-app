package com.hqbot.android.work

import com.hqbot.android.prices.PriceKey
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

class JobLaunchTest {
    private val api = RecordingApi()
    private val client = WorkClient(api)
    private val repo = JobRepository(client)
    private val form = JobForm(prompt = "Check the proof")
    private val created = form.fields(null).put("profile", "ivy").put("id", "fresh").put("enabled", true)

    private fun serve(
        previous: List<JSONObject> = emptyList(),
        create: () -> JSONObject = { created },
        trigger: () -> JSONObject = { created },
        read: (Int) -> JSONObject = { created },
    ) {
        var gets = 0
        api.respond = { call ->
            assertEquals("ivy", call.profile)
            when {
                call.method == "GET" && call.path == JOBS ->
                    obj("jobs" to array(if (gets++ == 0) previous else listOf(read(gets - 1))))
                call.method == "POST" && call.path == JOBS -> {
                    assertEquals("Check the proof", call.body?.str("prompt"))
                    obj("job" to create())
                }
                call.path == JOBS + "/fresh/trigger" && call.method == "POST" -> {
                    assertNull(call.body)
                    obj("job" to trigger())
                }
                else -> error("Unexpected request")
            }
        }
    }
    private fun writes() = api.calls.filter { it.method == "POST" }.map { it.path }

    @Test fun immediateFirstRunHasExactlyOneCreationAndOneOwnerCheckedTrigger() = runBlocking {
        serve()
        val result = repo.createAndRun("ivy", form)
        assertEquals(created.id, result.job.id)
        assertEquals("Schedule saved. First run requested.", result.firstRun)
        assertEquals(listOf("GET", "POST", "GET", "GET", "POST"), api.calls.map { it.method })
        assertEquals(listOf(JOBS, JOBS + "/fresh/trigger"), writes())
    }

    @Test fun existingIdIsNeverTriggeredAsNew() = runBlocking {
        serve(previous = listOf(created))
        val result = repo.createAndRun("ivy", form)
        assertTrue(result.firstRun!!.contains("Check"))
        assertEquals(listOf(JOBS), writes())
    }

    @Test fun changedPromptOrUnresolvedOwnerOrUnsafeStateStopsBeforeTrigger() = runBlocking {
        val changes = listOf("prompt" to "Different", "profile" to "default", "script" to "configured",
            "enabled" to false, "state" to "running", "last_run_at" to "2026-02-01T05:31:00Z",
            "last_run_id" to "run2", "latest_execution" to obj("status" to "finished"))
        for ((field, value) in changes) {
            api.calls.clear()
            serve { created.copyJson().put(field, value) }
            assertTrue(repo.createAndRun("ivy", form).firstRun!!.contains("Check"))
            assertEquals(field, listOf(JOBS), writes())
        }
    }

    @Test fun runBetweenReadbacksCannotStartAnotherTurn() = runBlocking {
        serve { if (it < 2) created else created.copyJson().put("last_run_id", "already-ran") }
        assertTrue(repo.createAndRun("ivy", form).firstRun!!.contains("Check run history"))
        assertEquals(listOf(JOBS), writes())
    }

    @Test fun refusedOrUnconfirmedTriggerDoesNotRecreateTheSchedule() = runBlocking {
        serve(trigger = { throw IOException() })
        val result = repo.createAndRun("ivy", form)
        assertTrue(result.firstRun!!.contains("Check run history"))
        assertEquals("fresh", result.job.id)
        assertEquals(listOf(JOBS, JOBS + "/fresh/trigger"), writes())
    }

    @Test fun lostCreationReceiptMeansNoTriggerAndNoRetry() = runBlocking {
        serve(create = { throw IOException() })
        assertTrue(runCatching { repo.createAndRun("ivy", form) }.exceptionOrNull() is WorkUnconfirmed)
        assertEquals(listOf(JOBS), writes())
    }

    @Test fun pickerRequestsConfiguredModelsForTheSelectedBotOnly() = runBlocking {
        api.respond = { call ->
            assertEquals("model.options", call.path)
            assertEquals("ops", call.profile)
            assertTrue(call.body!!.getBoolean("explicit_only"))
            assertFalse(call.body.getBoolean("include_unconfigured"))
            assertFalse(call.body.getBoolean("picker_usage"))
            obj("profile" to "ops", "providers" to array(listOf(obj("slug" to "studio",
                "models" to array(listOf("paper-2"))))))
        }
        val catalog = client.jobModels("ops")
        assertNotNull(catalog.entry(PriceKey("paper-2", "studio")))
        assertEquals(1, api.calls.size)
    }

    @Test fun pickerRejectsUnknownOrMismatchedBot() = runBlocking {
        api.respond = { obj("profile" to "ivy", "providers" to array(emptyList<String>())) }
        assertTrue(runCatching { client.jobModels("unknown") }.isFailure)
        assertTrue(api.calls.isEmpty())
        assertTrue(runCatching { client.jobModels("ops") }.isFailure)
        assertEquals(1, api.calls.size)
    }
}
