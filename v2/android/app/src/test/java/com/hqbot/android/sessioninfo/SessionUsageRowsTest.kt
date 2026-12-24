package com.hqbot.android.sessioninfo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneOffset
import java.util.Locale

class SessionUsageRowsTest {
    private fun rows(
        usage: SessionUsage? = null,
        price: String? = null,
        stored: Double? = null,
        actual: Boolean = false,
        nowMillis: Long = 0L,
        locale: Locale = Locale.US,
    ) = SessionInfoRows.usageRows(usage, stored, actual, price, nowMillis, locale, ZoneOffset.UTC)

    @Test fun usageCardIncludesPromptReadsAndReportedPrices() {
        val usage = SessionUsage(
            total = 17_184_800, input = 342_000, output = 84_800, contextUsed = 264_000,
            contextMax = 1_000_000, contextPercent = 26.0, costUsd = 0.037, prompt = 17_100_000,
            reasoning = 12_400, calls = 96, compressions = 2, cacheHitPercent = 98.0,
            tokensPerSecond = 82.4, secondsPerCall = 1.24,
        )
        assertEquals(
            listOf(
                SessionInfoRow("Context", "26%", "264K of 1M · 736K left · compressed 2×", bar = 0.26),
                SessionInfoRow("Tokens", "17.2M", "17.1M in · 84.8K out · 12.4K reasoning"),
                SessionInfoRow("Cache", "98%", "~16.8M from cache · 342K new", bar = 0.98),
                SessionInfoRow("Speed", "82 tokens/s", "1.2 s a call · 96 calls"),
                SessionInfoRow("Cost", "\$0.04", "\$0.15 in · \$0.60 out per 1M"),
            ),
            rows(usage, price = "\$0.15 in · \$0.60 out"),
        )
    }

    @Test fun compactCountsCarryAndCapWithoutOverflow() {
        mapOf(
            -5L to "-5", 0L to "0", 999L to "999", 1_000L to "1K", 15_400L to "15.4K",
            200_000L to "200K", 999_949L to "999.9K", 999_950L to "1M", 999_999L to "1M",
            1_500_000L to "1.5M", 999_960_000L to "1B", 2_500_000_000L to "2.5B",
            3_000_000_000_000L to "3T", 999_900_000_000_000L to "999.9T",
            999_950_000_000_000L to "999T+", Long.MAX_VALUE to "999T+",
        ).forEach { (value, expected) -> assertEquals(expected, SessionInfoRows.count(value, Locale.US)) }
        assertEquals("999T+", rows(SessionUsage(total = Long.MAX_VALUE)).single().value)
        assertEquals("15,4K", SessionInfoRows.count(15_400, Locale.GERMANY))
        assertEquals("7,3 tokens/s", rows(SessionUsage(tokensPerSecond = 7.26), locale = Locale.GERMANY).single().value)
    }

    @Test fun contextIsBoundedAndMissingCountsAreNeverInvented() {
        val base = SessionUsage(contextMax = 200_000, contextUsed = 48_200)
        assertEquals("24%", rows(base).single().value)
        val estimate = rows(base.copy(contextEstimated = true, contextPercent = 33.5)).single()
        assertEquals("~34%", estimate.value)
        assertEquals(0.34, requireNotNull(estimate.bar), 0.0)
        assertEquals(
            SessionInfoRow("Context", "100%", "200K of 200K · 0 left", bar = 1.0),
            rows(base.copy(contextUsed = 900_000)).single(),
        )
        assertEquals("0%", rows(base.copy(contextPercent = -3.0)).single().value)
        assertEquals("24%", rows(base.copy(contextPercent = Double.NaN)).single().value)
        assertEquals("0 of 200K · 200K left", rows(base.copy(contextUsed = 0)).single().note)
        assertNull(rows(base.copy(contextPercent = 10.0, contextUsed = null)).single().note)
        assertTrue(rows(base.copy(contextUsed = null)).isEmpty())
        assertTrue(rows(base.copy(contextMax = 0)).isEmpty())
        assertTrue(rows(base.copy(contextUsed = -1)).isEmpty())
    }

    @Test fun partialTokenAndTimingReportsUseOnlyKnownFacts() {
        assertEquals(SessionInfoRow("Tokens", "999"), rows(SessionUsage(total = 999)).single())
        assertEquals("1.4M in", rows(SessionUsage(total = 1_500_000, input = 1_400_000)).single().note)
        assertEquals("900 in · 0 out", rows(SessionUsage(total = 900, input = 900, output = 0)).single().note)
        assertEquals("50 out", rows(SessionUsage(total = 100, output = 50)).single().note)
        assertTrue(rows(SessionUsage(total = 0, cacheHitPercent = 90.0)).isEmpty())
        assertEquals(SessionInfoRow("Calls", "1"), rows(SessionUsage(calls = 1)).single())
        assertEquals(
            SessionInfoRow("Speed", "7.3 tokens/s", "3 s a call · 1 call"),
            rows(SessionUsage(tokensPerSecond = 7.26, secondsPerCall = 3.0, calls = 1)).single(),
        )
        assertEquals(SessionInfoRow("Calls", "2", "0.8 s a call"), rows(SessionUsage(calls = 2, secondsPerCall = 0.8)).single())
        assertEquals("100%", rows(SessionUsage(prompt = 600, cacheHitPercent = 140.0)).single().value)
        assertTrue(
            rows(
                SessionUsage(
                    total = -1, prompt = -1, cacheHitPercent = Double.POSITIVE_INFINITY, calls = -1,
                    costUsd = Double.NaN, tokensPerSecond = 0.0, secondsPerCall = -2.0,
                    cacheWarmUntil = Double.POSITIVE_INFINITY,
                )
            ).isEmpty()
        )
    }

    @Test fun costPrecedenceHonorsZeroAndDistinguishesActualAndEstimated() {
        assertEquals("\$0.0042", rows(SessionUsage(costUsd = 0.0042)).single().value)
        assertEquals("\$0.01", rows(SessionUsage(costUsd = 0.01)).single().value)
        assertEquals(
            SessionInfoRow("Cost", "\$1.50", "Included in your plan"),
            rows(SessionUsage(costUsd = 1.5), price = "Included", stored = 9.0).single(),
        )
        assertEquals("Free model", rows(SessionUsage(costUsd = 1.0), price = "Free").single().note)
        assertEquals("Estimated · \$3.00 in per 1M", rows(stored = 2.0, price = "\$3.00 in").single().note)
        assertEquals("Estimated", rows(stored = 2.0, price = "No price listed").single().note)
        for (summary in listOf("\$0.20 in · \$1.00 out per 1M tokens · 83% available", "Included in plan", "Price pending")) {
            assertEquals(summary, rows(SessionUsage(costUsd = 1.5), price = summary).single().note)
        }
        assertNull(rows(stored = 2.0, actual = true).single().note)
        assertTrue(rows(SessionUsage(costUsd = 0.0), stored = 2.0).isEmpty())
        assertTrue(rows(stored = -1.0).isEmpty())
        assertTrue(rows(stored = Double.POSITIVE_INFINITY).isEmpty())
        val row = SessionInfoStoredRow(actualCostUsd = 9.0, estimatedCostUsd = 2.0)
        fun cost(actual: Double?) = SessionInfoRows.rows(
            SessionFacts(row = row.copy(actualCostUsd = actual)), locale = Locale.US,
        ).singleOrNull()
        assertEquals(SessionInfoRow("Cost", "\$9.00"), cost(9.0))
        assertEquals(SessionInfoRow("Cost", "\$2.00", "Estimated"), cost(null))
        assertNull(cost(0.0))
    }

    @Test fun promptCacheFollowsTheSuppliedClockDownToExpiry() {
        val usage = SessionUsage(cacheWarmUntil = 3905.0)
        fun after(millis: Long) = rows(usage, nowMillis = millis).single()
        assertEquals("Live · 1h 5m", after(0).value)
        assertEquals("Warm until 1:05 AM", after(0).note)
        assertEquals("Live · 1h", after(305_000).value)
        assertEquals("Live · 4m", after(3_606_000).value)
        assertEquals("Live · 1m", after(3_845_000).value)
        assertEquals("Live · <1m", after(3_845_001).value)
        assertEquals("Live · <1m", after(3_904_999).value)
        assertEquals(SessionInfoRow("Prompt Cache", "Cold", "Next message re-processes the prompt"), after(3_905_000))
        assertEquals("Cold", rows(SessionUsage(cacheWarmUntil = 0.0)).single().value)
        assertTrue(rows(SessionUsage(cacheWarmUntil = Double.NaN)).isEmpty())
    }
}
