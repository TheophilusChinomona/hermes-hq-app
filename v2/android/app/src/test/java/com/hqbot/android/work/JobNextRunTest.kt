package com.hqbot.android.work

import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Test

class JobNextRunTest {
    private val chicago = ZoneId.of("America/Chicago")
    private val utc = ZoneId.of("UTC")

    private fun checkNext(expr: String, now: String, expected: String, zone: ZoneId = utc) {
        assertEquals(Instant.parse(expected), readSchedule(expr).nextOccurrence(Instant.parse(now), zone))
    }

    @Test fun quarterAndHourlyRunsAreStrictlyAfterTheCurrentTime() {
        checkNext("*/15 * * * *", "2026-12-31T23:45:00Z", "2027-01-01T00:00:00Z")
        checkNext("57 * * * *", "2026-09-22T20:57:01Z", "2026-09-22T21:57:00Z")
    }

    @Test fun skipMissingDaysAndWeekends() {
        checkNext("20 19 31 * *", "2026-01-31T19:20:02Z", "2026-03-31T19:20:00Z")
        checkNext("0 8 * * 1-5", "2026-10-02T09:00:00Z", "2026-10-05T08:00:00Z")
        checkNext("0 8 * * 3,7", "2026-10-02T09:00:00Z", "2026-10-04T08:00:00Z")
    }

    @Test fun nonexistentClockMinuteIsSkippedInSpring() {
        checkNext("30 2 * * *", "2026-03-08T05:59:00Z", "2026-03-09T07:30:00Z", chicago)
        checkNext("30 2 * * 0", "2026-03-08T05:59:00Z", "2026-03-15T07:30:00Z", chicago)
    }

    @Test fun repeatedClockHourChoosesTheEarliestRemainingInstant() {
        checkNext("30 1 * * *", "2026-11-01T06:30:00Z", "2026-11-01T07:30:00Z", chicago)
        checkNext("*/15 * * * *", "2026-11-01T06:44:00Z", "2026-11-01T06:45:00Z", chicago)
        checkNext("*/15 * * * *", "2026-11-01T06:46:00Z", "2026-11-01T07:00:00Z", chicago)
    }

    @Test fun unknownScheduleIsLeftForTheGateway() {
        assertNull(readSchedule("every market close").nextOccurrence(Instant.EPOCH, utc))
        assertNull(readSchedule("3 12 8 2 *").nextRunLabel(false, utc, Instant.EPOCH, utc))
    }

    @Test fun neverInferTheGatewayZoneFromAnotherBotOrAnUnrelatedInstant() {
        val other = obj("profile" to "default", "timezone" to "America/Denver")
        val bot = obj("profile" to "ivy", "schedule" to obj("expr" to "0 9 * * *"),
            "next_run_at" to "2026-11-01T15:00:00Z")
        assertNull(jobClock("ivy", null, listOf(other, bot)))
        bot.put("timezone", "America/Chicago")
        assertEquals(chicago, jobClock("ivy", null, listOf(other, bot)))
        assertEquals(utc, jobClock("ivy", obj("timezone" to "UTC"), listOf(other, bot)))
    }

    @Test fun userSeesDeviceDayAndAnExplicitLocalClockCaveat() {
        val now = Instant.parse("2026-11-02T12:00:00Z")
        val schedule = readSchedule("0 23 * * *")
        assertTrue(schedule.nextRunLabel(true, chicago, now, utc)!!.startsWith("Next run · Tomorrow"))
        assertTrue(schedule.nextRunLabel(false, null, now, utc)!!.endsWith("if the gateway uses this time zone"))
    }
}
