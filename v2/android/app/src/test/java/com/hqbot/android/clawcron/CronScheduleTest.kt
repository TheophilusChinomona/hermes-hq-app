package com.hqbot.android.clawcron

import java.time.Instant
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CronScheduleTest {
    @Test fun intervalPrecisionAndAnchorRoundTripWithoutMinutesRounding() {
        val examples = mapOf(
            "every 2 days" to 172_800_000L, "every 1.5h" to 5_400_000L, "every 5 minutes" to 300_000L,
            "every 1.7s" to 1700L, "every 1.2345 seconds" to 1235L, "EVERY 0.5 minutes" to 30_000L,
        )
        examples.forEach { (input, millis) ->
            val rule = Timing(input, anchor = "127").parse()
            assertEquals(Rule.Interval(millis, 127), rule)
            assertEquals(rule, storedRule(rule.wire()))
            assertEquals(rule, rule.timing.parse())
            assertEquals(setOf("kind", "everyMs", "anchorMs"), rule.wire().fields())
        }
        assertEquals(2100L, Timing("every 1s", anchor = "100").parse().estimate(1100))
        assertNull(Timing("every 2h").parse().estimate(FIXED_NOW))
        assertEquals(0L, Timing("every 2h", anchor = "0").parse().wire().getLong("anchorMs"))
    }

    @Test fun zonesAndZeroStaggerStayExplicitWhileGatewayDefaultsStayAbsent() {
        val zoned = Timing("0 9 * * MON-FRI", "America/Chicago", "0").parse()
        assertEquals(Rule.Cron("0 9 * * MON-FRI", "America/Chicago", 0), zoned)
        assertEquals(zoned, storedRule(zoned.wire()))
        assertTrue(zoned.wire().has("staggerMs"))
        assertEquals(setOf("kind", "expr"), Timing().parse().wire().fields())
        assertNull(Timing().parse().estimate(FIXED_NOW))
        assertEquals(Rule.Cron("0 0 9 ? JAN,MAR MON#2", "UTC", 86400000),
            Timing("0 0 9 ? JAN,MAR MON#2", "UTC", "86400000").parse())
        val once = Timing("2032-06-04T09:15:03.123+02:00").parse()
        assertEquals(Instant.parse("2032-06-04T07:15:03.123Z").toEpochMilli(), (once as Rule.Once).ms)
        assertEquals(once, storedRule(once.wire()))
        assertEquals(setOf("kind", "at"), once.wire().fields())
    }

    @Test fun badDatesOptionsUnitsRangesAndUnsafeNumbersCannotBeReviewed() {
        listOf(
            "every 0s", "every -4m", "every 0.5s", "every 5x", "every 2", "every 99999999999999 days",
            "2032-02-31T12:00:00Z", "2032-01-01T12:00", "2032-01-01T12:00+99:00", "tomorrow",
            "* * *", "0 24 * * *", "60 2 * * *", "0 9 32 * *", "0 9 * 13 *", "0 9 * * 8",
            "0 9 * * MON#6", "0 9 * * 1,,3", "*/0 * * * *", "0 9 * * FOO", "0 9 * * MON\nFRI",
            "0 9 * * 3-1", "0 9 * JAN MON-FRI extra", "0 9 * * */2/3",
        ).forEach { blocked { Timing(it).parse() } }
        listOf(
            Timing(zone = "Not/AZone"), Timing(zone = "+09:00"), Timing(stagger = "-1"),
            Timing(stagger = "86400001"), Timing(anchor = "1"), Timing("every 1h", zone = "UTC"),
            Timing("every 1h", stagger = "1"), Timing("every 1s", anchor = "8640000000000001"),
            Timing("2032-01-01T12:00Z", anchor = "0"),
        ).forEach { blocked { it.parse() } }
        assertNull(storedRule(JSONObject().put("kind", "at").put("at", "0 9 * * *")))
        assertNull(storedRule(Timing().parse().wire().put("extra", true)))
        assertNull(storedRule(JSONObject().put("kind", "every").put("everyMs", 1000.5)))
    }

    @Test fun presetsKeepMinutesAndMultipleWeekdaysAndNeverSimplifyCustomCron() {
        listOf("5 14 * * *", "42 2 * * 1-5", "7 6 * * 1,3,5", "32 18 31 * *", "17 * * * *", "*/15 * * * *")
            .forEach { expression -> assertEquals(expression, Preset.read(expression)?.expression) }
        assertEquals(setOf(0, 1, 3), Preset.read("0 9 * * 7,0,1,3,3")?.weekdays)
        listOf("0 25 * * *", "0 9 * * 1-3", "0 9 0 * *", "0 9 * JAN 1", "0 0 9 * * *")
            .forEach { assertNull(Preset.read(it)) }
    }

    @Test fun estimatesRespectSkippedDaysGapsAndBothOffsetsInARepeatedHour() {
        fun next(expr: String, current: String, expected: String, zone: String = "America/New_York") {
            val rule = Timing(expr, zone).parse()
            assertEquals(Instant.parse(expected).toEpochMilli(), rule.estimate(Instant.parse(current).toEpochMilli()))
        }
        next("30 2 * * *", "2024-03-10T06:00:00Z", "2024-03-11T06:30:00Z")
        next("30 1 * * *", "2024-11-03T05:31:00Z", "2024-11-03T06:30:00Z")
        next("0 9 31 * *", "2031-01-31T09:01:00Z", "2031-03-31T09:00:00Z", "UTC")
        next("0 9 * * 1-5", "2024-03-08T15:00:00Z", "2024-03-11T13:00:00Z")
    }

    @Test fun isolatedAndMainPayloadsNeverShareIncompatibleFields() {
        val draft = CronDraft(prompt = "Review the sample", model = "sample/iris", thinking = "high", timeout = "45")
        val created = draft.validate(true, null, FIXED_NOW)
        assertEquals("Review the sample", created.name)
        assertFalse(created.enabled)
        assertEquals(setOf("kind", "model", "thinking", "message", "timeoutSeconds"),
            created.changes(null).getJSONObject("payload").fields())
        blocked { draft.copy(target = "main").validate(true, null, FIXED_NOW) }
        blocked { draft.copy(target = "current").validate(true, null, FIXED_NOW) }
        blocked { draft.copy(timeout = "0").validate(true, null, FIXED_NOW) }
        blocked { draft.copy(timeout = "2147483648").validate(true, null, FIXED_NOW) }
        blocked { draft.copy(thinking = "unknown").validate(true, null, FIXED_NOW) }
        blocked { draft.copy(timing = Timing("2020-01-01T12:00Z")).validate(true, null, FIXED_NOW) }
        blocked { draft.copy(prompt = " ").validate(true, null, FIXED_NOW) }
        blocked { draft.copy(model = "sample/iris?key=fiction").validate(true, null, FIXED_NOW) }
        val main = CronDraft(prompt = "Post a reminder", target = "main").validate(true, null, FIXED_NOW)
        val event = main.changes(null).getJSONObject("payload")
        assertEquals("systemEvent", event.getString("kind"))
        assertEquals(setOf("kind", "text"), event.fields())
        val isolated = created.changes(main)
        assertEquals("agentTurn", isolated.getJSONObject("payload").getString("kind"))
        assertEquals("isolated", isolated.getString("sessionTarget"))
    }
}
