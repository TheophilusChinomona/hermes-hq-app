package com.hqbot.android

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class WorkShortcutTest {
    private val salt = id()
    private val prefs = obj(WORK_SALT to salt)
    private val owner = "studio-gateway"
    private val roster = listOf("default", "ivy", "herald")
    private fun resolve(link: String) = WorkShortcut.resolve(link, owner, prefs, roster)
    private val task = WorkShortcut.create(owner, salt, "tasks", "", "entrance-sign")!!
    private val goal = WorkShortcut.create(owner, salt, "goals", "", "opening-day")!!
    private val job = WorkShortcut.create(owner, salt, "jobs", "ivy", "studio-brief")!!

    @Test fun intentContainsNoReadableGatewayItemOrBotName() {
        listOf(task, job, goal).forEach {
            assertTrue(WorkShortcut.wellFormed(it))
            listOf("entrance-sign", "opening-day", "studio-brief", "ivy", owner, salt)
                .forEach { word -> assertFalse(it.contains(word)) }
            assertFalse(exportPreferences(prefs).toString().contains(salt))
        }
    }
    @Test fun accountsHaveSeparateLinksAndResetInvalidatesOldOnes() {
        assertNull(WorkShortcut.resolve(task, "elsewhere", prefs, roster))
        assertNull(WorkShortcut.resolve(job, owner, JSONObject(), roster))
        assertNull(WorkShortcut.resolve(goal, owner, obj(WORK_SALT to id()), roster))
        assertFalse(resolve(job)!!.stillValid(owner, JSONObject()))
        assertFalse(resolve(goal)!!.stillValid("other", prefs))
        assertTrue(resolve(goal)!!.stillValid(owner, prefs))
    }
    @Test fun requiresExactJobAndOriginalOwnerEvenIfItemIdsMatch() {
        assertEquals("ivy", resolve(job)!!.owner)
        assertTrue(resolve(job)!!.matches("studio-brief"))
        assertFalse(resolve(job)!!.matches("Studio-Brief"))
        assertNull(WorkShortcut.resolve(job, owner, prefs, listOf("herald")))
        assertNull(WorkShortcut.resolve(job, owner, prefs, roster + "ivy"))
        val other = WorkShortcut.create(owner, salt, "jobs", "herald", "studio-brief")!!
        assertNull(WorkShortcut.resolve(other, owner, prefs, listOf("ivy")))
        assertNotEquals(other, job)
    }
    @Test fun neverFallsBackToAnotherTaskOrList() {
        val open = resolve(task)!!
        assertTrue(open.matches("entrance-sign"))
        assertFalse(open.matches("back-door"))
        assertTrue(resolve(goal)!!.matches("opening-day"))
        assertNull(resolve(task.replace("tasks.", "goals.")))
        assertFalse(open.addTask)
        assertNull(listOf("back-door", "unrelated").singleOrNull(open::matches))
        assertNull(listOf("entrance-sign", "entrance-sign").singleOrNull(open::matches))
    }
    @Test fun refusesHiddenTasksAndRechecksVisibilityAfterLaunch() {
        val open = resolve(task)!!
        prefs.put("showTasks", false)
        assertNull(resolve(task))
        assertFalse(open.stillValid(owner, prefs))
        assertFalse(WorkShortcut.newTask(owner).stillValid(owner, prefs))
        prefs.put("showTasks", true).put(GATEWAY_TASKS, false)
        assertNull(resolve(task))
    }
    @Test fun rejectsMalformedOrUnexpectedKindsAndOwnerIds() {
        listOf("tasks", "$task?run", "$job#open", task.drop(1), task + "/", task + "\n",
            "approve." + job.substringAfter('.'), "A".repeat(4096)).forEach {
            assertFalse(WorkShortcut.wellFormed(it))
            assertNull(resolve(it))
        }
        assertNull(WorkShortcut.create(owner, salt, "delete", "", "item"))
        assertNull(WorkShortcut.create(owner, salt, "goals", "ivy", "item"))
        assertNull(WorkShortcut.create(owner, salt, "jobs", "all", "item"))
        assertNull(WorkShortcut.create(owner, salt, "jobs", "ivy", "one/two"))
        assertNull(WorkShortcut.create(owner, "bad", "tasks", "", "item"))
    }
}
