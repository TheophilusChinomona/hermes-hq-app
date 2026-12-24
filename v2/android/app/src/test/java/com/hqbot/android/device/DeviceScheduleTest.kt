package com.hqbot.android.device

import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceScheduleTest {
    private val clock = DeviceSamples.clock
    private val form = DeviceSamples.schedule()

    private fun ScheduleForm.event(at: Clock = clock): EventDraft =
        (review(at) as DraftCheck.Ready).draft as EventDraft

    @Test fun fictionalEditorUsesAFixedFutureTimeAndReviewableReminder() {
        val event = form.event()
        assertEquals("Community garden workshop", event.title)
        assertEquals(Instant.parse("2032-06-14T15:00:00Z"), event.start.toInstant())
        assertEquals(Instant.parse("2032-06-14T16:00:00Z"), event.end.toInstant())
        assertEquals(Instant.parse("2032-06-14T14:45:00Z"), event.reminder?.start?.toInstant())
        assertEquals("Requested reminder · 15 minutes before", event.description)
        assertTrue(event.text.contains(event.title))
        assertTrue(event.text.contains(event.place))
        assertTrue(event.text.contains(event.description))
        assertTrue(event.text.contains("14:45 +00:00"))
        assertTrue(event.text.contains("16:00 +00:00"))
    }

    @Test fun companionReminderHasItsOwnMinimalPreview() {
        val event = form.copy(notes = "Bring seedlings", place = "Room B").event()
        val companion = checkNotNull(event.reminder)
        assertEquals(event.title, companion.title)
        assertEquals("", companion.description)
        assertFalse(companion.text.contains("Room B"))
        assertFalse(companion.text.contains("Bring seedlings"))
        assertFalse(companion.text.contains("15:00"))
        assertTrue(companion.text.contains("14:45"))
        assertTrue(event.text.contains("Bring seedlings"))
        assertTrue(event.text.contains("Room B"))
    }

    @Test fun noReminderDoesNotCreateAnAlertRequest() {
        val event = form.copy(lead = null, duration = 45, notes = "  Arrival  ").event()
        assertNull(event.reminder)
        assertEquals("Arrival", event.description)
        assertFalse(event.text.contains("reminder", ignoreCase = true))
        assertEquals(45L, Duration.between(event.start, event.end).toMinutes())
    }

    @Test fun reminderOnlyDoesNotLeakEventFieldsAndHasAnExplicitCalendarAlternative() {
        val standalone = form.copy(
            reminderOnly = true, place = "Ignore this place", notes = "Bring a notebook", lead = 1440
        )
        val reminder = (standalone.review(clock) as DraftCheck.Ready).draft as ReminderDraft
        assertEquals(Instant.parse("2032-06-14T15:00:00Z"), reminder.start.toInstant())
        assertFalse(reminder.text.contains("Ignore this place"))
        assertTrue(reminder.text.contains("Bring a notebook"))
        val fallback = reminder.calendarAlternative()
        assertEquals(reminder.start, fallback.start)
        assertEquals(15L, Duration.between(fallback.start, fallback.end).toMinutes())
        assertTrue(fallback.text.contains("At the start"))
        assertTrue(fallback.text.contains("Bring a notebook"))
        assertNull(fallback.reminder)
    }

    @Test fun rejectInvalidCalendarFieldsBeforeAnyHandoff() {
        listOf(
            form.copy(title = "  "),
            form.copy(title = "Two\nlines"),
            form.copy(title = "A".repeat(201)),
            form.copy(date = "2033-02-29"),
            form.copy(date = "2032-06-31"),
            form.copy(time = "24:00"),
            form.copy(time = "13:60"),
            form.copy(duration = 0),
            form.copy(lead = -15),
            form.copy(notes = "Hello\u0000World"),
            form.copy(place = "Room\nB"),
            form.copy(time = "13:19"),
            form.copy(time = "13:20", lead = null),
            form.copy(time = "13:30", lead = 15),
        ).forEach { assertTrue(it.review(clock) is DraftCheck.Invalid) }
    }

    @Test fun recheckTimeAtHandoffIncludingTheCompanionReminder() {
        val event = form.event()
        val trigger = checkNotNull(event.reminder).start.toInstant()
        assertFalse(event.expired(trigger.minusMillis(1)))
        assertTrue(event.expired(trigger))
        assertFalse(form.copy(lead = null).event().expired(trigger))
        assertTrue(form.copy(lead = null).event().expired(event.start.toInstant()))
        assertEquals(event.start, form.copy(lead = 0).event().reminder?.start)
    }

    @Test fun midnightAndLeapDayKeepTheCorrectDateAndDuration() {
        val event = form.copy(date = "2036-02-29", time = "23:45", duration = 30, lead = 1440).event()
        assertEquals("2036-03-01", event.end.toLocalDate().toString())
        assertEquals("2036-02-28", event.reminder?.start?.toLocalDate().toString())
        assertTrue(event.text.contains("29 Feb 2036"))
        assertTrue(event.text.contains("1 Mar 2036"))
    }

    @Test fun clockChangesDoNotSilentlyMoveTheChosenTime() {
        val chicago = Clock.fixed(Instant.parse("2025-01-01T00:00:00Z"), ZoneId.of("America/Chicago"))
        val spring = form.copy(date = "2025-03-09", time = "02:30")
        val fall = form.copy(date = "2025-11-02", time = "01:30")
        assertTrue(spring.review(chicago) is DraftCheck.Invalid)
        assertTrue(fall.review(chicago) is DraftCheck.Invalid)
        val across = spring.copy(time = "01:30", duration = 60).event(chicago)
        assertEquals(60L, Duration.between(across.start, across.end).toMinutes())
        assertTrue(across.text.contains("01:30 -06:00"))
        assertTrue(across.text.contains("03:30 -05:00"))
        assertTrue(across.text.contains("America/Chicago"))
    }
}
