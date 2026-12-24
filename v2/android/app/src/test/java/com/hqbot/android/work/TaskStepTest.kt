package com.hqbot.android.work

import java.time.LocalDate
import org.junit.Assert.*
import org.junit.Test

class TaskStepTest {
    private val photo = PlanStep("picture", "Choose picture", "bot")
    private val review = PlanStep("review", "Check caption")
    private val final = PlanStep("send", "Post print")
    private val printed = PlanStep("print", "Print", done = true)
    private val steps = listOf(printed, photo, review, final)
    private val parent = TaskForm(title = "Exhibit", notes = "Private details", who = "together",
        bot = "ivy", section = "studio", day = LocalDate.of(2026, 10, 1), alert = 60,
        priority = 2, tags = "press,art", steps = steps, goal = "show", milestone = "press")

    @Test fun orderOnlyChangesWithinOpenStepsAndKeepsIdentityAndCompletion() {
        assertEquals(listOf(review, photo, final, printed), stepOrder(steps, review.id, -1))
        assertEquals(listOf(photo, final, review, printed), stepOrder(steps, review.id, 1))
        assertEquals(listOf(printed, photo, review, final), steps)
    }

    @Test fun unknownDoneDuplicateAndOutOfRangeMovesAreRejected() {
        for ((id, step) in listOf("missing" to 1, "print" to -1, "picture" to -1, "send" to 1, "review" to 2)) {
            assertTrue(runCatching { stepOrder(steps, id, step) }.isFailure)
        }
        assertTrue(runCatching { stepOrder(steps + review, review.id, -1) }.isFailure)
    }

    @Test fun promoteOnlyInheritsListTagsGoalAndApplicableBot() {
        val expected = TaskForm(title = photo.title, who = "bot", bot = "ivy", section = "studio",
            tags = "press,art", goal = "show", milestone = "press")
        assertEquals(expected, promotedForm(parent, photo.id))
        assertEquals(expected.copy(title = review.title, who = "me", bot = ""), promotedForm(parent, review.id))
        assertEquals("me", promotedForm(parent.copy(who = "me"), photo.id).who)
        assertEquals("", promotedForm(parent.copy(bot = ""), photo.id).bot)
    }

    @Test fun promotionCannotSelectACompletedOrAmbiguousStep() {
        assertTrue(runCatching { promotedForm(parent, printed.id) }.isFailure)
        assertTrue(runCatching { promotedForm(parent.copy(steps = steps + photo), photo.id) }.isFailure)
        assertTrue(runCatching { promotedForm(parent, "deleted") }.isFailure)
    }

    @Test fun timingUsesTheRemoteClockAndNamesTheCrossBotLimit() {
        val settings = obj("quiet_start" to "22:00", "quiet_end" to "08:00", "prep_per_day" to 4)
        assertEquals("Quiet hours are 22:00–08:00 in the gateway’s time zone. The daily limit across all Bots is 4.",
            settings.preparationSchedule())
        assertEquals("Quiet hours are off. The daily limit is zero.",
            settings.put("quiet_end", "22:00").put("prep_per_day", 0).preparationSchedule())
        assertEquals("The gateway sets quiet hours.", obj("quiet_start" to "25:00").preparationSchedule())
    }
}
