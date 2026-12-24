package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

class ListClockTest {
    private val clock = ListClock(LocalDate.parse("2026-12-22"), ZoneId.of("America/Chicago"))
    private fun day(offset: Long) = clock.today.plusDays(offset).atTime(20, 33).atZone(clock.zone)
        .toInstant().toEpochMilli()

    @Test fun recentHeadersAndRowsUseTheSameLocalCalendarDay() {
        assertEquals("Today", clock.group(day(0)))
        assertEquals("8:33 PM", clock.label(day(0)))
        assertEquals("Yesterday", clock.group(day(-1)))
        assertEquals("Yesterday", clock.label(day(-1)))
        assertEquals("8:33 PM", clock.label(day(-1), underYesterday = true))
        assertEquals("20:33", clock.copy(use24Hour = true).label(day(-1), underYesterday = true))
    }

    @Test fun pinnedAndSearchRowsAreMeaningfulWithoutAHeading() {
        assertEquals("Yesterday", clock.label(day(-1)))
        assertEquals("Sun", clock.label(day(-2)))
        assertEquals("Wed", clock.label(day(-6)))
        assertEquals("Dec 15", clock.label(day(-7)))
        assertEquals("Dec 22, 2025", clock.label(day(-365)))
        assertEquals("This Week", clock.group(day(-2)))
        assertEquals("This Week", clock.group(day(-6)))
        assertEquals("Older", clock.group(day(-7)))
        assertEquals("Today", clock.group(day(1)))
        assertEquals("Older", clock.group(0))
        assertEquals("", clock.label(0))
    }

    @Test fun daylightSavingChangesDoNotMoveAChatToTheWrongDay() {
        val spring = clock.copy(today = LocalDate.parse("2026-03-09"))
        val fall = clock.copy(today = LocalDate.parse("2026-11-02"))
        assertEquals("Yesterday", spring.group(Instant.parse("2026-03-09T04:59:00Z").toEpochMilli()))
        assertEquals("Today", spring.group(Instant.parse("2026-03-09T05:00:00Z").toEpochMilli()))
        assertEquals("Yesterday", fall.group(Instant.parse("2026-11-01T05:01:00Z").toEpochMilli()))
        assertEquals("Yesterday", fall.group(Instant.parse("2026-11-02T05:59:00Z").toEpochMilli()))
        assertEquals("Today", fall.group(Instant.parse("2026-11-02T06:00:00Z").toEpochMilli()))
    }
}
