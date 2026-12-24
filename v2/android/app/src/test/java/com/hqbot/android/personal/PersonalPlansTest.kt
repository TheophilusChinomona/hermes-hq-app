package com.hqbot.android.personal

import java.time.DayOfWeek
import java.time.LocalTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PersonalPlansTest {
    @Test fun alarmTimeMatchesTheMobileTwentyFourHourFormat() {
        assertEquals(LocalTime.MIDNIGHT, alarmTime("00:00"))
        assertEquals(LocalTime.of(7, 5), alarmTime("7:5"))
        assertEquals(LocalTime.of(23, 59), alarmTime("23:59"))
        for (bad in listOf("", ":", "730", "0730", "07:", "24:00", "12:60", "1:2:3", "-1:20", "7:5\n")) {
            assertNull(bad, alarmTime(bad))
            assertTrue(ClockForm(ClockKind.ALARM, bad).review() is Review.Invalid)
        }
    }

    @Test fun alarmReviewFreezesOnlySelectedDaysAndTheOptionalLabel() {
        val days = mutableSetOf(DayOfWeek.SUNDAY, DayOfWeek.MONDAY, DayOfWeek.FRIDAY)
        val form = ClockForm(ClockKind.ALARM, "7:5", "  Morning sketch  ", days)
        val request = (form.review() as Review.Ready).request as AlarmRequest
        days.clear()
        assertEquals(listOf(2, 6, 1), request.calendarDays)
        assertEquals("Alarm request · 07:05 local time\nRepeat · Mon, Fri, Sun\nLabel · Morning sketch", request.text)
        assertEquals("Morning sketch", request.label)
    }

    @Test fun sundayMapsToOneAndAnEmptySelectionDoesNotRepeat() {
        val form = ClockForm(ClockKind.ALARM)
        val once = (form.review() as Review.Ready).request as AlarmRequest
        assertTrue(once.calendarDays.isEmpty())
        assertEquals("Alarm request · 07:30 local time\nRepeat · Once", once.text)
        val daily = form.copy(days = DayOfWeek.values().toSet())
        val request = (daily.review() as Review.Ready).request as AlarmRequest
        assertEquals(listOf(2, 3, 4, 5, 6, 7, 1), request.calendarDays)
        assertTrue(request.text.endsWith("Every day"))
    }

    @Test fun timersAcceptSecondsAndUnambiguousDurationsThroughTwentyFourHours() {
        val cases = mapOf(
            "1" to 1, "0:01" to 1, "1:30" to 90, "90" to 90, "10:00" to 600,
            "1:01:01" to 3661, "23:59:59" to 86399, "1440:00" to 86400,
            "24:00:00" to 86400, "86400" to 86400,
        )
        for ((input, expected) in cases) {
            assertEquals(input, expected, timerSeconds(input))
            val form = ClockForm(ClockKind.TIMER, input)
            assertEquals(Review.Ready(TimerRequest(expected, "")), form.review())
        }
    }

    @Test fun invalidTimersNeverRollOverOrBecomeAnAlarm() {
        for (bad in listOf(
            "", "0", "0:00", "00:00:00", "1:2", "0:60", "1:60:00", "1:00:60",
            "24:00:01", "1440:01", "86401", "-5", "+7", "1.5", "1:2:3:4", "1:\t2", "9".repeat(120),
        )) {
            assertNull(bad, timerSeconds(bad))
            assertTrue(ClockForm(ClockKind.TIMER, bad).review() is Review.Invalid)
        }
    }

    @Test fun timerReviewUsesExactSecondsAndLeavesAlarmDaysOut() {
        val form = ClockForm(ClockKind.TIMER, "1:02:01", "  Tea  ", setOf(DayOfWeek.FRIDAY))
        val request = (form.review() as Review.Ready).request as TimerRequest
        assertEquals(3721, request.seconds)
        assertEquals("Timer request · 1 hour 2 minutes 1 second\nLabel · Tea", request.text)
        assertEquals("24 hours", durationWords(86400))
        assertEquals("1 second", durationWords(1))
    }

    @Test fun optingOutDropsAnExistingQueryEverywhere() {
        val search = MusicForm(includeSearch = true, query = "  Paper Lanterns  ")
        val request = (search.review() as Review.Ready).request as MusicRequest
        assertEquals("Paper Lanterns", request.query)
        assertEquals("Music search · Paper Lanterns", request.text)
        val excluded = search.copy(includeSearch = false).review()
        assertEquals(MusicForm().review(), excluded)
        val app = (excluded as Review.Ready).request as MusicRequest
        assertNull(app.query)
        assertFalse(app.text.contains("Paper"))
        assertEquals("Open a music app without a search.", app.text)
    }

    @Test fun optionalLabelsAndExplicitSearchRejectAmbiguousOrOverlongText() {
        val form = ClockForm(ClockKind.ALARM)
        assertTrue(form.copy(label = "A".repeat(60)).review() is Review.Ready)
        assertTrue(form.copy(label = "A".repeat(61)).review() is Review.Invalid)
        assertTrue(MusicForm(true, "Q".repeat(120)).review() is Review.Ready)
        assertTrue(MusicForm(true, "Q".repeat(121)).review() is Review.Invalid)
        assertTrue(MusicForm(true, "   ").review() is Review.Invalid)
        for (hidden in listOf("\r", "\n", "\u0000", "\u200b", "\u202e", "\u2028", "\u2066")) {
            assertTrue(form.copy(label = "Note" + hidden).review() is Review.Invalid)
            assertTrue(MusicForm(true, "Song" + hidden).review() is Review.Invalid)
        }
    }
}
