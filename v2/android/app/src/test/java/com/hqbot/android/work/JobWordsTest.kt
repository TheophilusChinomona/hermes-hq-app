package com.hqbot.android.work

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.TextStyle
import java.util.Locale
import org.junit.Assert.*
import org.junit.Test

class JobWordsTest {
    private val zone = ZoneOffset.UTC
    private val now = Instant.parse("2026-12-21T06:40:00Z")
    private fun time(h: Int, m: Int) = clockLabel(LocalTime.of(h, m))
    private fun day(day: DayOfWeek) = day.getDisplayName(TextStyle.FULL, Locale.getDefault())

    @Test fun ordinarySchedulesUseSpeechFriendlyWords() {
        assertEquals("Every day at " + time(9, 0), scheduleWords("0 9 * * *"))
        assertEquals("Weekdays at " + time(8, 5), scheduleWords("5 8 * * 1-5"))
        assertEquals("Weekends at " + time(8, 0), scheduleWords("0 8 * * 0,6"))
        assertEquals("Every " + day(DayOfWeek.MONDAY) + " at " + time(7, 0), scheduleWords("0 7 * * 1"))
        assertEquals("Every " + day(DayOfWeek.SUNDAY) + " at " + time(7, 0), scheduleWords("0 7 * * 7"))
        assertEquals("Monthly on day 12 at " + time(17, 0), scheduleWords("0 17 12 * *"))
    }

    @Test fun repeatedIntervalsAreDifferentFromOneShotDelays() {
        assertEquals("Every 30 minutes", scheduleWords("every 30m"))
        assertEquals("Every day", scheduleWords("every 24h"))
        assertEquals("Every 2 days", scheduleWords("every 48h"))
        assertEquals("Every hour", scheduleWords("every 60m"))
        assertEquals("Once, 30m after it was set", scheduleWords("once in 30m"))
        assertEquals("Once, 1h after it was set", scheduleWords("1h"))
        assertEquals("Every 30 minutes", scheduleWords("*/30 * * * *"))
        assertEquals("Every 3 hours at :05", scheduleWords("5 */3 * * *"))
        assertEquals("Every day at " + time(9, 30) + " and " + time(16, 30), scheduleWords("30 9,16 * * *"))
        assertEquals("Every 15 minutes, " + time(8, 0) + "–" + time(16, 59) + " (weekdays)",
            scheduleWords("*/15 8-16 * * 1-5"))
    }

    @Test fun singleRunsUseTheDevicesCalendarAndTheExactStoredDate() {
        val row = obj("schedule" to obj("run_at" to "2027-01-01T02:00:00+02:00"), "schedule_display" to "one time")
        val result = row.jobWords(now, zone)
        assertTrue(result.startsWith("Once on "))
        assertTrue("2027" in result)
        assertTrue(result.endsWith(time(0, 0)))
        assertEquals(result, scheduleWords("once at 2027-01-01 0:00", now, zone))
        assertNull(scheduleWords("once at 2027-02-29 12:00", now, zone))
    }

    @Test fun weeklyRunsCanMoveToThePreviousLocalDay() {
        val row = obj("schedule" to obj("expr" to "0 1 * * 1"), "next_run_at" to "2026-12-21T01:00:00+02:00")
        val stored = row.toString()
        assertEquals("Every " + day(DayOfWeek.SUNDAY) + " at " + time(23, 0), row.jobWords(now, zone))
        assertEquals(stored, row.toString())
        assertEquals("0 1 * * 1", JobForm.read(row).schedule)
        assertEquals("Weekdays at " + time(1, 0) + " UTC+02:00", row.put("schedule", "0 1 * * 1-5").jobWords(now, zone))
    }

    @Test fun aReceiptInAnUnrelatedZoneCannotChangeTheEnteredTime() {
        val row = obj("schedule" to "30 10 * * *", "next_run_at" to "2026-12-21T15:30:00Z")
        assertEquals("Every day at " + time(10, 30), row.jobWords(now, ZoneId.of("Asia/Tokyo")))
        row.put("next_run_at", "2026-12-21T10:30:00Z")
        assertEquals("Every day at " + time(19, 30), row.jobWords(now, ZoneId.of("Asia/Tokyo")))
        row.remove("next_run_at")
        assertEquals("Every day at " + time(10, 30), row.jobWords(now, ZoneId.of("Asia/Tokyo")))
    }

    @Test fun ambiguousExpressionsKeepTheServerDescription() {
        for (value in listOf("0 9 * 2 *", "0 25 * * *", "*/0 * * * *", "0 0 30 * 1",
            "0 0 * * 8", "0 0 * * 1,3,", "0 0 * * 1-7-2", "5-8 * * * *", "every 0m",
            "*/5 */2 * * *", "*/2 22-6 * * *", "every " + "9".repeat(50) + "h")) {
            assertNull(value, scheduleWords(value, now, zone))
            assertEquals("Studio schedule", obj("schedule" to obj("expr" to value, "display" to "Studio schedule")).jobWords(now, zone))
        }
    }
}
