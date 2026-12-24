package com.hqbot.android.work

import org.junit.Assert.*
import org.junit.Test

class PlanTrailTest {
    private fun item(id: String = "case", rev: Int = 4) = obj("id" to id, "title" to "Display cards", "rev" to rev,
        "status" to "open", "who" to "me")
    private fun snapshot(enabled: Boolean = true, writable: Boolean = true, taskRevision: Int = 4,
                         showGoal: Boolean = true): PlanSnapshot {
        val raw = obj("tasks" to array(listOf(item(rev = taskRevision))), "enabled" to enabled)
        if (!writable) raw.put("read_only", true)
        if (showGoal) raw.put("goals", array(listOf(item("studio", 5))))
        return PlanSnapshot(raw)
    }

    @Test fun savedItemsUseExactIdsAndRequireEnabledLists() {
        val trail = PlanTrail(false)
        val task = PlanPlace.Task("case")
        assertTrue(trail.available(task, snapshot(writable = false)))
        assertFalse(trail.available(task, snapshot(enabled = false)))
        assertFalse(trail.available(PlanPlace.Task("other"), snapshot()))
        assertFalse(trail.available(PlanPlace.Goal("studio"), snapshot(showGoal = false)))
        assertTrue(trail.available(PlanPlace.Goal("studio"), snapshot()))
    }

    @Test fun editedFieldsNeverRebaseOnAChangedRevision() {
        val before = item()
        val editor = PlanPlace.EditTask(before, TaskForm.read(before), null)
        editor.draft = editor.draft.copy(title = "Old venue")
        val trail = PlanTrail(false)
        assertTrue(trail.available(editor, snapshot()))
        assertNull(editor.conflict)
        assertTrue(trail.available(editor, snapshot(taskRevision = 7)))
        assertEquals(7L, editor.conflict!!.rev)
        assertEquals(4L, editor.base!!.rev)
        assertEquals("Old venue", editor.draft.title)
        assertFalse(trail.available(editor, snapshot(taskRevision = 3)))
        assertFalse(trail.available(editor, snapshot(writable = false)))
    }

    @Test fun goalEditsRequireTheSameGoalAndKeepNewerConflicts() {
        val editor = PlanPlace.EditGoal(item("studio", 3))
        val trail = PlanTrail(true)
        assertTrue(trail.available(editor, snapshot()))
        assertEquals(5L, editor.conflict!!.rev)
        assertFalse(trail.available(editor, snapshot(showGoal = false)))
        assertFalse(trail.available(PlanPlace.EditGoal(item("missing")), snapshot()))
        assertTrue(trail.available(PlanPlace.EditGoal(null), snapshot()))
    }

    @Test fun oneUnfinishedDraftSurvivesTwoShortcutsAndStaysLocal() {
        val store = WorkDrafts()
        val tasks = store.position(false)
        val first = PlanPlace.EditTask(null, TaskForm(title = "First"), null)
        tasks.park(first)
        assertFalse(store.hasPlanDraft)
        first.draft = first.draft.copy(title = "Second")
        tasks.park(first)
        tasks.park(first)
        assertTrue(store.hasPlanDraft)
        assertSame(first, store.position(false).parked.single())
        assertTrue(store.position(true).parked.isEmpty())
        assertFalse(WorkDrafts().hasPlanDraft)
        tasks.parked.clear()
        assertFalse(store.hasPlanDraft)
    }
}
