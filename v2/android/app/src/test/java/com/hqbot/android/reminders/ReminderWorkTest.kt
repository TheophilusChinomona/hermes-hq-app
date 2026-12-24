package com.hqbot.android.reminders

import com.hqbot.android.work.PlanRepository
import com.hqbot.android.work.PlanSnapshot
import com.hqbot.android.work.WorkClient
import com.hqbot.android.work.WorkDemo
import com.hqbot.android.work.array
import com.hqbot.android.work.id
import com.hqbot.android.work.obj
import com.hqbot.android.work.rev
import com.hqbot.android.work.status
import com.hqbot.android.work.str
import com.hqbot.android.work.title
import java.time.ZoneOffset
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The work module's in-memory studio is the only client in these tests. */
internal class ReminderWorkTest {
    @Test fun demoUsesTheSelectedListAndOnlyCopiesReviewedFields() = runBlocking {
        val repository = PlanRepository(WorkClient(WorkDemo.forAccount("fictional-lantern-studio", "default")))
        val before = repository.fetch()
        val calendar = fictionalReminderCalendar()
        var history: String? = null
        val journal = ReminderJournal({ history }, { history = it })
        val preview = ReminderPreview(calendar, before.reminderIndex("launch"), ReminderHistory.load(journal))
        assertEquals(ReminderList("launch", "Open house"), preview.destination)
        assertEquals(listOf(1, 2, 3), preview.available)
        assertTrue(preview.choices.last().blocked!!.contains("Duplicate"))
        assertEquals(before.tasks.size, repository.fetch().tasks.size)
        val review = preview.review(setOf(2, 3))
        val result = importReviewed(review, journal, PlanReminderTasks(repository, review.destination) { true }, { true })
        assertEquals(2, result.imported)
        val after = repository.fetch()
        val existing = before.tasks.map { it.id }.toSet()
        val added = after.tasks.filter { it.id !in existing }
        assertEquals(review.items.map { it.title }, added.map { it.title })
        for (task in added) {
            assertEquals("me", task.str("who"))
            assertEquals("launch", task.str("section"))
            assertEquals("app", task.getJSONObject("source").str("kind"))
            assertFalse(task.getBoolean("prep"))
            for (key in listOf("notes", "bot", "alert", "repeat", "goal", "steps", "start")) {
                assertFalse(key, task.has(key))
            }
            assertFalse(task.toString().contains("lantern-poster"))
        }
        assertEquals("2031-04-17T15:30:00+00:00", added[0].str("due"))
        assertEquals("open", added[0].status)
        assertEquals(1L, added[0].rev)
        assertEquals("done", added[1].status)
        assertEquals(2L, added[1].rev)
        assertTrue(added[1].str("done_at").isNotBlank())
        assertTrue(added[1].isNull("due"))
        assertTrue(before.tasks.all { after.task(it.id)?.rev == it.rev })
        // A second device can match the visible task details even with a new local journal.
        val fresh = ReminderHistory.load(ReminderJournal({ null }, { error("Preview must be read-only") }))
        assertEquals(listOf(1), ReminderPreview(calendar, after.reminderIndex(""), fresh).available)
    }

    @Test fun inboxPreservesOffsetAndSecondsWithoutUsingTheManualEditorsMinuteRounding() = runBlocking {
        val repository = PlanRepository(WorkClient(WorkDemo.forAccount("fictional-paper-studio", "default")))
        val text = """
            BEGIN:VCALENDAR
            VERSION:2.0
            BEGIN:VTODO
            SUMMARY:Arrange the paper models
            DUE;TZID=Asia/Kathmandu:20311212T151137
            END:VTODO
            END:VCALENDAR
        """.trimIndent()
        val calendar = parseReminderCalendar(text.byteInputStream(), ZoneOffset.UTC)
        var record: String? = null
        val journal = ReminderJournal({ record }, { record = it })
        val preview = ReminderPreview(calendar, repository.fetch().reminderIndex(""), ReminderHistory.load(journal))
        val target = preview.destination
        assertEquals(ReminderList("", "Inbox"), target)
        val tasks = PlanReminderTasks(repository, target) { true }
        assertEquals(1, importReviewed(preview.review(setOf(1)), journal, tasks, { true }).imported)
        val saved = repository.fetch().tasks.single { it.title == "Arrange the paper models" }
        assertEquals("2031-12-12T15:11:37+05:45", saved.str("due"))
        assertTrue(saved.isNull("section"))
    }

    @Test fun nativeReminderSourceIsRecognizedEvenIfRenamedAndReadOnlyOrMissingListsAreBlocked() {
        val existing = obj("id" to "paper", "title" to "Renamed", "who" to "me", "status" to "done",
            "source" to obj("kind" to "reminders", "reminder_id" to "lantern-kit"))
        val raw = obj("tasks" to array(listOf(existing)), "sections" to array(emptyList<Any>()))
        val plan = PlanSnapshot(raw)
        assertTrue(reminderUidKey("lantern-kit") in plan.reminderIndex("").known)
        assertNull(plan.reminderList("removed"))
        assertNull(PlanSnapshot(raw.put("read_only", true)).reminderList(""))
        assertNull(PlanSnapshot(raw.put("read_only", false).put("enabled", false)).reminderList(""))
        val missingId = PlanSnapshot(obj("tasks" to array(listOf(obj("title" to "Incomplete")))))
        assertNull(missingId.reminderIndex("").destination)
    }
}
