package com.hqbot.android.support

import com.hqbot.android.GatewayError
import java.io.IOException
import java.net.SocketTimeoutException
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class InteractionLogTest {
    @Test fun exceptionsAreNeverFormattedOrRetained() {
        val log = InteractionLog()
        val detail = "private.example.invalid/never-include"
        val error = object : IOException(detail) {
            override fun toString(): String = throw AssertionError("No formatting")
        }
        log.failure(error)
        log.failure(SocketTimeoutException(detail))
        log.failure(GatewayError(detail, 401))
        log.failure(GatewayError(detail, 409))
        log.failure(GatewayError(detail, 502))
        log.failure(error, reconnecting = true)
        log.failure(CancellationException(detail))
        log.mark()
        val report = SupportReport.snapshot("2.0", 7, "Hermes", true, 35)
        val rendered = requireNotNull(report.preview(emptySet(), events = log.snapshot()))
        assertFalse(rendered.contains(detail))
        val json = JSONObject(rendered)
        assertEquals(1, json.length())
        val events = json.getJSONArray("events")
        assertEquals(listOf("unreachable", "timeout", "authentication", "changed", "unavailable", "connection_lost", "flag"),
            (0 until events.length()).map { events.getString(it) })
        assertNull(report.preview(emptySet()))
    }

    @Test fun timingIsOptInThrottledAndScopedToOneObserver() {
        val log = InteractionLog()
        val initial = log.observe()
        initial(2_000_000_000, 0)
        log.measure(true)
        initial(2_000_000_000, 1)
        val first = log.observe()
        first(249_999_999, 2)
        assertEquals(0, log.size)
        first(250_000_000, 100)
        first(999_999_999, 2099)
        first(1_000_000_000, 2100)
        log.detach()
        first(1_000_000_000, 4100)
        val second = log.observe()
        log.measure(false)
        second(1_000_000_000, 5100)
        assertEquals(listOf(LocalEvent.Slow, LocalEvent.Stall), log.snapshot())
    }

    @Test fun retentionIsBoundedAndReviewedSnapshotStaysFrozen() {
        val log = InteractionLog()
        log.failure(IOException())
        val before = log.snapshot()
        repeat(50) { log.mark() }
        assertEquals(List(20) { LocalEvent.Flag }, log.snapshot())
        log.measure(true)
        val observer = log.observe()
        log.clear()
        observer(1_000_000_000, 10)
        assertFalse(log.measuring)
        assertEquals(0, log.size)
        assertEquals(listOf(LocalEvent.Offline), before)
    }

    @Test fun copiedValuesAreFictionalInDemoOnly() {
        val demo = InteractionLog(true)
        demo.failure(GatewayError("sample", 401))
        demo.exampleFailure()
        demo.measure(true)
        assertEquals(listOf(LocalEvent.Timeout, LocalEvent.Slow), demo.snapshot())
        val normal = InteractionLog()
        normal.exampleFailure()
        assertEquals(0, normal.size)
    }
}
