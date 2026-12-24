package com.hqbot.android.clawcron

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CronQuickAddTest {
    @Test fun onlyCompleteTrailingRecurrencesBecomeEditableSuggestions() {
        val examples = mapOf(
            "every morning at 8" to "0 8 * * *",
            "weekdays at 10:20pm" to "20 22 * * 1-5",
            "every weekday at 9" to "0 9 * * 1-5",
            "every weekend at 9" to "0 9 * * 0,6",
            "EVERY SUNDAY AT 8:30 AM" to "30 8 * * 0",
            "every Thursday at 5 P.M." to "0 17 * * 4",
            "daily at 12 am" to "0 0 * * *",
            "every day at 12pm" to "0 12 * * *",
            "every evening at 6" to "0 18 * * *",
            "every evening at 19:40" to "40 19 * * *",
            "monthly" to "0 9 1 * *",
            "weekly" to "0 9 * * 1",
            "every hour" to "0 * * * *",
            "every 15 minutes!" to "*/15 * * * *",
            "hourly" to "0 * * * *",
        )
        examples.forEach { (words, expression) ->
            val quick = QuickDraft("Review 🍀, $words")
            assertEquals("Review 🍀", quick.prompt)
            assertEquals(expression, quick.preset?.expression)
            assertEquals(expression, quick.initial().timing.expression)
            assertFalse(quick.initial().enabled)
        }
        listOf("Check daily at 24:00", "Check weekdays at 8:99", "Check weekly at 18 pm",
            "Check every hour at 8", "every morning", "Check everyday notes", "Review every day at",
            "Schedule every other day").forEach {
            val draft = QuickDraft(it)
            assertNull(draft.preset)
            assertEquals(it, draft.prompt)
        }
    }

    @Test fun anOverrideSurvivesPromptEditsAndResetsWhenTheScheduleChanges() {
        val initial = QuickDraft("Review drafts every morning at 8")
        val changed = initial.choose(Frequency.Weekdays).update("Review proofs every morning at 8")
        assertEquals("0 8 * * 1-5", changed.preset?.expression)
        val reset = changed.update("Review proofs every morning at 9")
        assertEquals("0 9 * * *", reset.preset?.expression)
        val keep = reset.choose(null)
        assertNull(keep.preset)
        assertEquals(keep.text, keep.prompt)
        assertEquals(QuickDraft(), keep.update(""))
    }

    @Test fun quickAddOpensTheEditorAndUndoRestoresTheLocalDraftOnlyAfterConfirmation() = runBlocking<Unit> {
        val demo = CronDemo(clock = { FIXED_NOW })
        val session = ReviewedCron.Session(demo.link, { 1L }, { FIXED_NOW })
        session.resume()
        session.refresh()
        val draft = QuickDraft("Review page colors weekdays at 8")
        session.quick(true, draft)
        assertTrue(session.back())
        assertEquals(draft, session.display.quick)
        assertFalse(session.display.quickOpen)
        session.quick(true)
        session.edit(CronAction.Create, null, fromQuick = true)
        assertEquals("Review page colors", session.display.form?.draft?.prompt)
        assertEquals("0 8 * * 1-5", session.display.form?.draft?.timing?.expression)
        assertFalse(session.display.dirty)
        session.back()
        assertTrue(session.display.quickOpen)
        session.edit(CronAction.Create, null, fromQuick = true)
        session.approve(CronAction.Create)
        val receipt = checkNotNull(session.display.recent)
        assertEquals(QuickDraft(), session.display.quick)
        assertEquals(5, session.display.directory?.jobs?.size)
        val undo = session.prepare(CronAction.Undo)
        assertSame(receipt.job, undo.job)
        session.confirm(undo)
        assertEquals(5, session.display.directory?.jobs?.size)
        session.acknowledge(undo, true)
        session.confirm(undo)
        assertEquals(4, session.display.directory?.jobs?.size)
        assertTrue(session.display.quickOpen)
        assertEquals(draft, session.display.quick)
        assertNull(session.display.recent)
    }

    @Test fun undoRefusesAnEditedRunningOrAlreadyRunJob() = runBlocking<Unit> {
        for (change in listOf<(JSONObject) -> Unit>(
            { it.put("name", "Changed") },
            { it.getJSONObject("state").put("runningAtMs", FIXED_NOW) },
            { it.getJSONObject("state").put("lastRunAtMs", FIXED_NOW) },
            { it.getJSONObject("state").put("lastRunAtMs", "unknown") },
            { it.getJSONObject("state").put("status", "running") },
            { it.getJSONObject("state").put("status", "queued") },
        )) {
            val g = CronFixture()
            val session = g.session(open = false)
            session.edit(CronAction.Create, null)
            session.changeDraft { copy(prompt = "Review sample") }
            g.respond = { _, body ->
                g.jobs.add(body.cloneJson().put("id", "made").put("state", JSONObject()))
                JSONObject().put("id", "made")
            }
            session.approve(CronAction.Create)
            change(g.jobs.last())
            session.approve(CronAction.Undo)
            assertTrue(session.display.stale)
            assertEquals("cron.add", g.writes.single().first)
        }
    }
}
