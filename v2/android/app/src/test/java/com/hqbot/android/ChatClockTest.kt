package com.hqbot.android

import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import org.junit.Assert.*
import org.junit.Test

class ChatClockTest {
    private val zone = ZoneId.of("America/Chicago")
    private val today = LocalDate.of(2026, 3, 8)
    private val start = today.atStartOfDay(zone).toInstant().toEpochMilli()
    private val hour = 3_600_000L
    private fun stamp(previous: Long?, current: Long) = transcriptStamp(previous, current, today, zone, Locale.US) { "time" }

    @Test fun previousLocalDateTakesPrecedenceOverTheElapsedTime() {
        assertNull(stamp(null, 0))
        assertEquals("Today time", stamp(start - 1, start))
        assertEquals("Today time", stamp(0, start))
        assertEquals("Yesterday time", stamp(null, start - 1))
        assertEquals("Mar 6 time", stamp(null, start - 25 * hour))
        assertEquals("Mar 8, 2025 time", stamp(null, today.minusYears(1).atStartOfDay(zone).toInstant().toEpochMilli()))
    }

    @Test fun timeBreakCountsElapsedMinutesEvenThroughTheSpringClockChange() {
        val before = start + hour + 45 * 60_000
        assertNull(stamp(before, before + 1_799_999))
        assertEquals("time", stamp(before, before + 1_800_000))
        assertNull(stamp(before + 1, before))
    }

    @Test fun shortRunsBreakAtTheNextDayAfterAReactionOrWhenTheSpeakerChanges() {
        val first = Bubble("one", "assistant", "One", start)
        val next = Bubble("two", "assistant", "Two", start + 300_000L)
        assertTrue(joinReplies(first, next, zone))
        assertFalse(joinReplies(first, next.copy(time = next.time + 1L), zone))
        assertFalse(joinReplies(first.copy(time = start - 1), next.copy(time = start), zone))
        assertFalse(joinReplies(first.copy(reaction = "+1"), next, zone))
        assertFalse(joinReplies(first, next.copy(role = "user"), zone))
        assertFalse(joinReplies(first.copy(role = "system"), next.copy(role = "system"), zone))
        assertFalse(joinReplies(next, first, zone))
    }
}
