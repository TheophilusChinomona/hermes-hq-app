package com.hqbot.android.work

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class JobContinuationTest {
    private val api = RecordingApi()
    private val repo = JobRepository(WorkClient(api))
    private fun delivered() = obj("profile" to "ivy", "job_id" to "register", "session_id" to "letter", "running" to false)
    private fun inbox(vararg rows: JSONObject) = obj("profile" to "ivy", "items" to array(rows.toList()))
    private suspend fun openInbox() = repo.confirmConversation("ivy", "letter", "register", inbox = true)

    @Test fun onlyFinishedSessionRowsAreChats() {
        val row = delivered()
        assertTrue(row.canContinue("letter"))
        assertFalse(row.canContinue("letter2"))
        for (value in listOf("running" to true, "is_active" to true, "status" to "running", "status" to "claimed",
            "read_only" to true, "can_write" to false, "archived" to true, "source" to "cron_output")) {
            assertFalse(value.first, delivered().put(value.first, value.second).canContinue("letter"))
        }
        for (id in listOf("", "../letter", "cron_output:register:fixture", "draft-new"))
            assertFalse(obj("id" to id).canContinue(id))
    }

    @Test fun deliveryHandoffChecksTheExactProfileAndLeavesReadStateToTheInbox() = runBlocking {
        api.respond = { call ->
            assertEquals("inbox.list", call.path)
            assertEquals("ivy", call.body?.str("profile"))
            inbox(delivered(), delivered().put("profile", "default"))
        }
        openInbox()
        assertEquals(1, api.calls.size)
    }

    @Test fun replacedOrAmbiguousDeliveryCannotOpenAConversation() = runBlocking {
        for (response in listOf(inbox(), inbox(delivered(), delivered()), inbox(delivered().put("profile", "default")),
            inbox(delivered().put("running", true)), inbox(delivered().put("job_id", "elsewhere")),
            inbox(delivered()).put("read_only", true), inbox(delivered()).put("profile", "default"))) {
            api.respond = { response }
            assertTrue(runCatching { openInbox() }.isFailure)
        }
        assertTrue(api.calls.all { it.path == "inbox.list" })
    }

    @Test fun runReopensByOwnerAndJobAndNeverByOutputFile() = runBlocking {
        api.respond = { call ->
            assertEquals("ivy", call.profile)
            assertEquals("GET", call.method)
            when (call.path) {
                JOBS -> obj("jobs" to array(listOf(obj("profile" to "ivy", "id" to "register"))))
                JOBS + "/register/runs?limit=100" -> obj("runs" to array(listOf(delivered())))
                else -> error("Unexpected path")
            }
        }
        repo.confirmConversation("ivy", "letter", "register", inbox = false)
        assertTrue(runCatching {
            repo.confirmConversation("ivy", "cron_output:register:fixture", "register", inbox = false)
        }.isFailure)
        assertEquals(2, api.calls.size)
    }
}
