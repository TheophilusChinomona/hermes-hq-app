package com.hqbot.android

import com.hqbot.android.work.PlanSnapshot
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

class TaskReminderPlanTest {
    private val central = ZoneId.of("America/Chicago")
    private val west = ZoneId.of("America/Los_Angeles")
    private val now = Instant.parse("2026-12-21T14:00:00Z").toEpochMilli()
    private val day = "2026-12-21"
    private val time = "2026-12-21T11:00:00-06:00"
    private fun task(id: String = "studio", due: String = day, lead: Int? = null): JSONObject =
        obj("id" to id, "due" to due, "title" to "A private sample title", "alert" to lead, "status" to "open", "who" to "me")
    private fun plan(vararg entries: JSONObject, enabled: Boolean = true) =
        PlanSnapshot(obj("tasks" to JSONArray(entries.toList()), "enabled" to enabled))
    private fun schedule(data: PlanSnapshot, previous: ReminderBatch? = null, at: Long = now) =
        TaskReminderPlan.create(data, previous, at, central)

    @Test fun localDayFollowsTimeZoneAndTimedDeadlineKeepsItsInstant() {
        val morning = TaskDeadline.parse(task())!!
        assertEquals(now + 3600000L, morning.at(central))
        assertEquals(now + 10800000L, morning.at(west))
        val timed = TaskDeadline.parse(task(due = time, lead = 30))!!
        assertEquals(timed.at(central), timed.at(west))
        assertEquals(now + 9000000L, timed.at(west))
    }
    @Test fun earlyReminderCanCrossTheSpringTimeChange() {
        val day = TaskDeadline.parse(task(due = "2027-03-14", lead = 1440))!!
        assertEquals(Instant.parse("2027-03-13T14:00:00Z").toEpochMilli(), day.at(central))
    }
    @Test fun rejectsInvalidBotDoneAmbiguousAndOptimisticRows() {
        val invalid = plan(task("local-draft"), task("bot").put("who", "bot"), task("done").put("status", "done"),
            task("never", "invalid"), task("late", lead = -1), task("invalid", lead = 10081),
            task("deleted").put("deleted", true), task("ambiguous"), task("ambiguous", time), task("valid"))
        assertEquals("valid", schedule(invalid).upcoming!!.pending.single().task)
    }
    @Test fun earliestSixtyWinAndTheScheduleOmitsTaskTitles() {
        val many = plan(*(100 downTo 1).map { task("sample-" + it.toString().padStart(3, '0')) }.toTypedArray())
        val next = schedule(many).upcoming!!
        assertEquals(60, next.pending.size)
        assertEquals("sample-001", next.pending.first().task)
        assertEquals("sample-060", next.pending.last().task)
        assertEquals(next, ReminderBatch.restore(next.json()))
        assertFalse(next.json().toString().contains("private"))
        assertSame(next, schedule(many, next).upcoming)
    }
    @Test fun neverBackfillsAnUnknownOrAnOldDeadline() {
        val list = plan(task())
        val pending = schedule(list).upcoming!!
        val at = pending.next(central)!!
        assertTrue(schedule(list, null, at).ring.isEmpty())
        assertEquals("studio", schedule(list, pending, at + 90_000).ring.single().source.task)
        assertTrue(schedule(list, pending, at + 3600_001).ring.isEmpty())
    }
    @Test fun completedOrChangedOnAnotherClientNeverFires() {
        val list = plan(task())
        val pending = schedule(list).upcoming!!
        val at = pending.next(central)!!
        val changed = schedule(plan(task(due = time)), pending, at)
        assertTrue(changed.ring.isEmpty())
        assertNotEquals(pending.ticket, changed.upcoming!!.ticket)
        assertTrue(schedule(plan(task().put("status", "done")), pending, at).ring.isEmpty())
        assertTrue(schedule(plan(task(), enabled = false), pending, at).ring.isEmpty())
        assertTrue(schedule(plan(task()), null, at + 20_000).ring.isEmpty())
    }
    @Test fun withdrawOnlyTheMatchingTaskAlertWhenStatusChanges() {
        val at = now + 3600_000
        val item = AlertTarget("account", "default", "studio", at, id(), AlertKind.TASK, proof = at.toString())
        val task = task()
        assertFalse(schedule(plan(task), at = at).withdraw(item))
        val done = schedule(plan(task.put("status", "done")), at = at)
        assertTrue(done.withdraw(item))
        assertFalse(done.withdraw(item.copy(kind = AlertKind.REPLY)))
    }
    @Test fun remindersRequireOptInAndVisibleTasks() {
        val prefs = obj("notifications" to true)
        assertFalse(prefs.taskRemindersEnabled())
        assertTrue(prefs.put("notify-task", true).taskRemindersEnabled())
        assertFalse(prefs.put("showTasks", false).taskRemindersEnabled())
        assertFalse(prefs.put("showTasks", true).put("notifications", false).taskRemindersEnabled())
    }
}
