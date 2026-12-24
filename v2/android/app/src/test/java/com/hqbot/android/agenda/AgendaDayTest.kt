package com.hqbot.android.agenda

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AgendaDayTest {
    private val day = AgendaStudio.today
    private fun ms(stamp: String) = Instant.parse(stamp).toEpochMilli()

    @Test fun studioUsesFiveFictionalBotsAndHasOvernightAndEmptyDays() {
        val rows = AgendaStudio.events(day)
        assertEquals(listOf("Scout", "Jasper", "Atlas", "Tulip", "Orbit"),
            rows.map { it.title?.substringBefore(" · ") })
        val tomorrow = AgendaStudio.events(day.shift(1))
        assertEquals(2, tomorrow.size)
        assertEquals(rows.last().draft(true, true), tomorrow.first().draft(true, true))
        assertTrue(AgendaStudio.events(day.shift(2)).isEmpty())
        assertTrue(AgendaStudio.events(day.shift(-1)).isEmpty())
    }

    @Test fun onlyExplicitlyIncludedFieldsEnterTheExactText() {
        val event = AgendaStudio.events(day)[1]
        val start = "\nStarts · Mon, 14 Jun 2032 · 09:30 UTC"
        val end = "\nEnds · Mon, 14 Jun 2032 · 10:00 UTC"
        val title = " · Jasper · Compare brass finishes"
        assertEquals("Calendar event" + start, event.draft(false, false))
        assertEquals("Calendar event" + title + start, event.draft(true, false))
        assertEquals("Calendar event" + start + end, event.draft(false, true))
        assertEquals("Calendar event" + title + start + end, event.draft(true, true))
    }

    @Test fun utcAllDayDatesDoNotMoveWithTheLocalOffsetOrIncludeTheExclusiveEnd() {
        for (zone in listOf(ZoneOffset.ofHours(-11), ZoneOffset.ofHours(14))) {
            val local = day.copy(zone = zone)
            val one = checkNotNull(local.event(day.start, day.end, true, null))
            assertTrue(one.allDay)
            assertEquals("Calendar event\nAll day · Mon, 14 Jun 2032", one.draft(true, true))
            assertNull(one.endLine)
            assertNull(local.shift(-1).event(day.start, day.end, true, "Workshop"))
            assertNull(local.shift(1).event(day.start, day.end, true, "Workshop"))
            val long = checkNotNull(local.event(day.shift(-1).start, day.shift(2).start, true, "Exhibit"))
            assertEquals("All day · Sun, 13 Jun 2032", long.startLine)
            assertEquals("Through · Tue, 15 Jun 2032", long.endLine)
            assertFalse(long.draft(false, false).contains("Through"))
        }
    }

    @Test fun localDaysUseCivilMidnightsAndRepeatedHoursKeepTheirOffsets() {
        val zone = ZoneId.of("America/New_York")
        val spring = AgendaDay(LocalDate.of(2026, 3, 8), zone)
        val autumn = AgendaDay(LocalDate.of(2026, 11, 1), zone)
        assertEquals(23 * 3_600_000L, spring.end - spring.start)
        assertEquals(25 * 3_600_000L, autumn.end - autumn.start)
        assertEquals(24 * 3_600_000L, autumn.utcEnd - autumn.utcStart)
        val repeated = checkNotNull(autumn.event(
            ms("2026-11-01T05:30:00Z"), ms("2026-11-01T06:30:00Z"), false, "Second take",
        ))
        assertTrue(repeated.startLine.endsWith("01:30 UTC-04:00"))
        assertTrue(repeated.endLine!!.endsWith("01:30 UTC-05:00"))
        assertFalse(repeated.draft(true, true).contains(zone.id))
    }

    @Test fun midnightAndMalformedRowsAreHandledWithoutSpillingIntoTheNextDay() {
        assertNull(day.event(day.start - 1, day.start, false, "Previous"))
        assertNull(day.event(day.end, day.end + 1, false, "Next"))
        assertNull(day.event(day.start + 1, day.start, false, "Backwards"))
        assertNull(day.event(day.start + 1, day.end, true, "Not midnight"))
        assertNull(day.event(day.start, day.start, true, "No dates"))
        assertNull(day.event(Long.MIN_VALUE, Long.MAX_VALUE, false, "Out of range"))
        assertNotNull(day.event(day.start - 1, day.start + 1, false, "Crosses midnight"))
        assertNotNull(day.event(day.end - 1, day.end + 1, false, "Late"))
        assertNull(day.event(day.start, day.start, false, "Instant")!!.endLine)
        assertNull(day.event(day.end, day.end, false, "Next instant"))
    }

    @Test fun unsafeOrMissingTitlesLeaveAUsableTimeOnlyPreview() {
        val expected = "Calendar event\nStarts · Mon, 14 Jun 2032 · 00:00 UTC"
        listOf(null, "", "   ", "x".repeat(161), "A\nB", "A\rB", "A\u0000B", "A\u2028B",
            "A\u2029B", "A\u202EB", "A\u2066B", "A\u200BB", "A\uD800B").forEach { title ->
            val event = checkNotNull(day.event(day.start, day.end, false, title))
            assertNull(event.title)
            assertEquals(expected, event.draft(true, false))
        }
        assertEquals("Studio 🎨", day.event(day.start, day.end, false, " Studio 🎨 ")!!.title)
        assertEquals(160, day.event(day.start, day.end, false, "x".repeat(160))!!.title!!.length)
    }
}
