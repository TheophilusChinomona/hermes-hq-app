package com.hqbot.android.quota

import java.time.ZoneId
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class QuotaReadingsTest {
    private val now = 1_800_000_000_000L
    private fun block(name: String, vararg gauges: Gauge, current: Boolean = false) =
        QuotaBlock(name, "custom", name, current, gauges.toList())

    @Test fun singleSlotAlwaysHasTheFirstProviderAndOverflowUsesTheLastSlot() {
        val blocks = (1..5).map { block("Sample $it", Gauge("Day", .5)) }
        assertTrue(toolbarMarks(emptyList(), 1).isEmpty())
        assertEquals(blocks.first(), toolbarMarks(blocks, 0).single().block)
        assertEquals(blocks.first(), toolbarMarks(blocks, 1).single().block)
        assertEquals(listOf(0, 4), toolbarMarks(blocks, 2).map { it.overflow })
        assertEquals(listOf(0, 0, 3), toolbarMarks(blocks, 20).map { it.overflow })
        assertEquals(blocks.take(3), toolbarMarks(blocks.take(3), 3).map { it.block })
        assertEquals(1, toolbarMarks(blocks.take(1), 3).size)
    }

    @Test fun twoTightestPlanWindowsKeepCatalogOrderWithTheSecondOnTheOutside() {
        val session = Gauge("Session", .18)
        val week = Gauge("Weekly", .69)
        val month = Gauge("Monthly", .42)
        val model = Gauge("Cedar", 0.0, modelOnly = true)
        val item = block("Orchard", session, week, month, model)
        assertEquals(listOf(month, session), item.rings())
        assertEquals(.18, item.lowest, .0001)
        assertEquals(listOf(model), block("Garden", model).rings())
        assertTrue(block("Pond").rings().isEmpty())
        assertTrue(item.summary().contains("Cedar · Model limit 0% left"))
        val tied = listOf("One", "Two", "Three").map { Gauge(it, .5) }
        assertEquals(tied.take(2).reversed(), block("Pine", *tied.toTypedArray()).rings())
    }

    @Test fun sortIsStableWithCurrentFirstByDefaultAndNotesLastForLowestFirst() {
        val groups = listOf(
            block("Birch", Gauge("Week", .2)),
            block("Pine", Gauge("Day", .7), current = true),
            block("Bay"),
            block("Elm", Gauge("Week", .2)),
        )
        val ordered = orderedBlocks(groups, false)
        assertEquals(listOf("Pine", "Birch", "Bay", "Elm"), ordered.map { it.name })
        assertEquals(listOf("Birch", "Elm", "Pine", "Bay"), orderedBlocks(ordered, true).map { it.name })
        assertEquals("Pine", ordered.first().name)
    }

    @Test fun providerPrecisionAndThresholdsHandleTinyReadingsAndBoundaries() {
        assertEquals("0%", percentage(0.0, 0))
        assertEquals("0.0%", percentage(0.0, 1))
        assertEquals("100.0%", percentage(1.0, 1))
        assertEquals("100%", percentage(2.0, 0))
        assertEquals("<0.1%", percentage(.00001, 1))
        assertEquals(">99.9%", percentage(.99999, 1))
        assertEquals("31.3%", percentage(.3126, 1))
        assertEquals(Level.Normal, MeterStyle().level(.251))
        assertEquals(Level.Warning, MeterStyle().level(.25))
        assertEquals(Level.Low, MeterStyle().level(.1))
        assertEquals(Level.Warning, MeterStyle(1, 42.0, 60.0).level(.58))
        assertEquals(Level.Low, MeterStyle(1, 42.0, 60.0).level(.4))
    }

    @Test fun nextResetIgnoresExpiredAndUndatedValuesAndIncludesTheLogin() {
        val first = block("Pine", Gauge("Daily", .9, now), Gauge("Week", .7, now + 3 * MINUTE))
        val other = block("Birch · Garden", Gauge("Long", .8), Gauge("Cedar", .4, now + MINUTE, true))
        assertEquals(NextReset("Birch · Garden · Cedar · Model limit", now + MINUTE),
            nextReset(listOf(first, other), now))
        assertEquals("Pine · Week", nextReset(listOf(first, other), now + MINUTE)?.name)
        assertNull(nextReset(listOf(first, other), now + 3 * MINUTE))
        assertFalse(Gauge("Gone", .8, now + MINUTE, expiresAt = now).live(now))
    }

    @Test fun clockAndFreshnessAdvanceLocally() {
        assertEquals("soon", untilReset(now, now))
        assertEquals("in 1m", untilReset(now + 1, now))
        assertEquals("in 2h 14m", untilReset(now + 134 * MINUTE, now))
        assertEquals("in 6d 3h", untilReset(now + (6 * 1440 + 180) * MINUTE, now))
        assertEquals("in 1d", untilReset(now + 1440 * MINUTE, now))
        assertNull(freshness(null, now))
        assertEquals("Updated just now", freshness(now + MINUTE, now))
        assertEquals("Updated 11 min ago", freshness(now - 11 * MINUTE, now))
        val local = quotaClock(now, now, true, Locale.US, ZoneId.of("UTC"))
        assertTrue(local.contains("2027"))
        assertTrue(quotaClock(now, now, true, Locale.US, ZoneId.of("UTC"), true).endsWith("08:00"))
        assertTrue(quotaClock(now, now, true, Locale.US, ZoneId.of("UTC"), false).endsWith("8:00 AM"))
        assertFalse(local == quotaClock(now, now, true, Locale.US, ZoneId.of("America/Chicago")))
        val snapshot = QuotaSnapshot(checkedAt = now)
        assertFalse(snapshot.due(now + MINUTE - 1))
        assertTrue(snapshot.due(now + MINUTE))
        assertTrue(snapshot.due(now - 1))
    }

    @Test fun exactTimeDisclosureFollowsTheNamedWindowAcrossReorders() {
        val session = Gauge("Session", .7)
        val week = Gauge("Weekly", .8)
        assertEquals(listOf("Session#0", "Weekly#0", "Weekly#1"), windowKeys(listOf(session, week, week)))
        assertEquals(listOf("Weekly#0", "Weekly#1", "Session#0"),
            windowKeys(listOf(week, week.copy(left = .3), session)))
    }
}
