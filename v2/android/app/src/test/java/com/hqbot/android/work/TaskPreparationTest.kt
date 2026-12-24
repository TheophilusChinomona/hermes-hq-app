package com.hqbot.android.work

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TaskPreparationTest {
    private val api = RecordingApi()
    private val repo = PlanRepository(WorkClient(api))
    private val settings = obj("quiet_start" to "23:00", "quiet_end" to "07:00", "prep_per_day" to 3)
    private val idea = obj("id" to "press", "title" to "Choose a picture", "who" to "together",
        "bot" to "ivy", "state" to "new")
    private val task = obj("id" to "rail", "title" to "Choose a picture", "who" to "together",
        "bot" to "ivy", "rev" to 4, "status" to "open", "prep" to false)
    private val saved = task.copyJson().put("rev", 5).put("prep", true)
    private fun list(item: JSONObject = task, preferences: JSONObject = settings) =
        obj("tasks" to array(listOf(item)), "settings" to preferences)
    private fun ideaList(row: JSONObject = idea) = obj("ideas" to array(listOf(row)))
    private fun added(start: String) = obj("idea" to idea.copyJson().put("state", "added").put("task_id", "rail"),
        "task" to saved, "start" to start)

    @Test fun immediateStartIsAnExplicitSingleRequestAndNamesTheResult() = runBlocking {
        for ((status, result) in listOf("started: fictional" to IdeaOutcome.STARTED,
            "not started: limit" to IdeaOutcome.DEFERRED, "" to IdeaOutcome.ADDED)) {
            api.calls.clear()
            api.respond = { call -> if (call.method == "GET") ideaList() else added(status) }
            assertEquals(result, repo.startIdea(idea))
            assertEquals(listOf("$TASKS/ideas", "$TASKS/ideas/press/add"), api.calls.map { it.path })
            assertEquals(listOf("GET", "POST"), api.calls.map { it.method })
            assertTrue(sameValue(obj("start" to true), api.calls.last().body))
        }
    }

    @Test fun openTwinNeverClaimsNewPreparation() = runBlocking {
        api.respond = { if (it.method == "GET") ideaList() else added("started: fake")
            .put("task", task.copyJson().put("who", "me")).put("already", true) }
        assertEquals(IdeaOutcome.ALREADY, repo.startIdea(idea))
    }

    @Test fun expiredChangedOrReadOnlyIdeaDoesNotStart() = runBlocking {
        for (changed in listOf(obj("ideas" to array(emptyList<String>())), ideaList(idea.copyJson().put("bot", "ops")),
            ideaList().put("read_only", true))) {
            api.respond = { changed }
            expectFailure<WorkConflict> { repo.startIdea(idea) }
        }
        assertTrue(api.calls.all { it.method == "GET" })
    }

    @Test fun unlinkedOrMisdirectedIdeaReceiptDoesNotClaimSuccessOrRetry() = runBlocking {
        for (reply in listOf(added("started: demo").apply { getJSONObject("idea").remove("task_id") },
            added("").apply { getJSONObject("idea").put("task_id", "another") },
            added("").put("task", saved.copyJson().put("bot", "ops")))) {
            api.calls.clear()
            api.respond = { if (it.method == "GET") ideaList() else reply }
            expectFailure<WorkUnconfirmed> { repo.startIdea(idea) }
            assertEquals(1, api.calls.count { it.method == "POST" })
        }
    }

    @Test fun preparationRechecksTimingAndTaskBeforeEnabling() = runBlocking {
        api.respond = { list(preferences = settings.copyJson().put("prep_per_day", 8)) }
        expectFailure<WorkConflict> { repo.prepareTask(task, settings, true) }
        api.respond = { list(task.copyJson().put("rev", 5)) }
        expectFailure<WorkConflict> { repo.prepareTask(task, settings, true) }
        assertEquals(listOf("GET", "GET"), api.calls.map { it.method })
    }

    @Test fun preparationCannotStartForUnknownOrUnassignedBots() = runBlocking {
        for (row in listOf(task.copyJson().put("bot", "gone"), task.copyJson().put("who", "me"),
            task.copyJson().put("status", "done"), saved)) {
            expectFailure<IllegalArgumentException> { repo.prepareTask(row, settings, true) }
        }
        assertTrue(api.calls.isEmpty())
    }

    @Test fun enablingSavesOnlyTheReviewedPreferenceThenReconcilesAndVerifies() = runBlocking {
        var stored = task
        api.respond = {
            when (it.method) {
                "GET" -> list(stored)
                "PATCH" -> obj("task" to saved.also { stored = it })
                "POST" -> obj("ok" to true)
                else -> error("Unexpected operation")
            }
        }
        assertNull(repo.prepareTask(task, settings, true).warning)
        assertEquals(listOf("GET", "PATCH", "POST", "GET"), api.calls.map { it.method })
        assertEquals(listOf(TASKS, "$TASKS/rail", "$TASKS/prep-job/ivy", TASKS), api.calls.map { it.path })
        assertTrue(sameValue(obj("rev" to 4, "prep" to true), api.calls[1].body))
        assertEquals(0, api.calls[2].body!!.length())
    }

    @Test fun jobFailureKeepsSavedStopAndNeverResubmits() = runBlocking {
        var stored = saved
        val stopped = task.copyJson().put("rev", 6)
        api.respond = {
            when (it.method) {
                "GET" -> list(stored)
                "PATCH" -> obj("task" to stopped.also { stored = it })
                else -> throw IllegalStateException("No response")
            }
        }
        val receipt = repo.prepareTask(saved, settings, false)
        assertNotNull(receipt.warning)
        assertFalse(receipt.item.getBoolean("prep"))
        assertEquals(1, api.calls.count { it.method == "POST" })
        assertEquals(1, api.calls.count { it.method == "PATCH" })
    }

    @Test fun anOlderReadbackCannotConfirmTheNewSetting() = runBlocking {
        api.respond = { when (it.method) {
            "GET" -> list()
            "PATCH" -> saved
            else -> obj("ok" to true)
        } }
        expectFailure<WorkUnconfirmed> { repo.prepareTask(task, settings, true) }
    }

    private val remaining = PlanStep("b", "Approve picture")
    private val parent = task.copyJson().put("steps", array(listOf(PlanStep("a", "Find images", "bot").wire(),
        remaining.wire())))
    private fun child() = task.copyJson().put("id", "image").put("title", "Find images").put("who", "bot")

    @Test fun promoteCreatesAnIdleTaskBeforeDroppingTheExactStep() = runBlocking {
        api.respond = {
            when (it.method) {
                "GET" -> list(parent)
                "POST" -> obj("task" to child())
                "PATCH" -> obj("task" to parent.copyJson().put("rev", 5).put("steps", array(listOf(remaining.wire()))))
                else -> error("Unexpected operation")
            }
        }
        val promotion = repo.promote(parent, "a")
        assertEquals("image", promotion.newTask.id)
        assertEquals("b", promotion.parent!!.rows("steps").single().id)
        assertEquals(listOf("GET", "POST", "PATCH"), api.calls.map { it.method })
        assertFalse(api.calls[1].body!!.getBoolean("prep"))
        assertTrue(sameValue(obj("steps" to array(listOf(remaining.wire())), "rev" to 4), api.calls[2].body))
    }

    @Test fun concurrentChangeOnParentDoesNotReplayChildCreation() = runBlocking {
        api.respond = { when (it.method) {
            "GET" -> list(parent)
            "POST" -> child()
            else -> throw IllegalStateException("Moved")
        } }
        val promotion = repo.promote(parent, "a")
        assertEquals("image", promotion.newTask.id)
        assertNull(promotion.parent)
        assertEquals(1, api.calls.count { it.method == "POST" })
    }

    @Test fun unclearNewTaskNeverRemovesTheStep() = runBlocking {
        api.respond = { if (it.method == "GET") list(parent) else child().put("id", "rail") }
        expectFailure<WorkUnconfirmed> { repo.promote(parent, "a") }
        assertEquals(listOf("GET", "POST"), api.calls.map { it.method })
    }
}
