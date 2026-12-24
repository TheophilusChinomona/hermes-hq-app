package com.hqbot.android.devpreview

import java.util.concurrent.Executor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PreviewBindingTest {
    private val direct = Executor { it.run() }
    private val start = requireNotNull(PreviewAddress.parse("http://localhost:5173/start?view=one"))
    private val page = PreviewFile("text/html", "<p>Sample</p>".toByteArray())

    private class FictionalSource(val read: (String) -> PreviewFile?) : PreviewSource {
        val reads = mutableListOf<String>()
        var closes = 0

        override fun get(pathAndQuery: String): PreviewFile? {
            check(closes == 0)
            reads.add(pathAndQuery)
            return read(pathAndQuery)
        }

        override fun close() {
            closes++
        }
    }

    @Test fun onlyExplicitLiveOpenCanUseTheFactoryAndItIsPinnedToOnePort() {
        val ports = mutableListOf<Int>()
        val source = FictionalSource { page }
        val owner = PreviewOwner(false, true, { ports.add(it); source }, { true }, direct)
        assertTrue(owner.valid(true))
        assertTrue(ports.isEmpty())
        val binding = requireNotNull(owner.begin(start, true)).binding
        assertTrue(ports.isEmpty())
        assertNull(binding.load(requireNotNull(PreviewAddress.parse("localhost:3100"))))
        assertNull(binding.load(PreviewAddress.sample))
        assertTrue(ports.isEmpty())
        assertNotNull(binding.load(start))
        assertNotNull(binding.load(requireNotNull(start.resolve("/next"))))
        assertEquals(listOf(5173), ports)
        assertEquals(listOf("/start?view=one", "/next"), source.reads)
        owner.close()
        owner.close()
        assertEquals(1, source.closes)
        assertNull(binding.load(start))
        assertNull(owner.begin(start, true))
    }

    @Test fun demoAndDisconnectedSampleNeverBorrowALiveReader() {
        for ((demo, available) in listOf(true to true, true to false, false to false)) {
            val owner = PreviewOwner(demo, available, { error("Unexpected live open") }, { false }, direct)
            assertNull(owner.begin(start, available))
            val sample = requireNotNull(owner.begin(PreviewAddress.sample, available))
            val home = requireNotNull(sample.binding.load(sample.history.address))
            val woods = requireNotNull(home.destination("hqpreview:page/1", true, true, false, "GET"))
            assertNull(woods.port)
            assertEquals("/?view=woods", woods.pathAndQuery)
            assertNotNull(sample.binding.load(woods))
            assertNull(sample.binding.load(start))
            owner.close()
            assertFalse(sample.binding.active())
        }
    }

    @Test fun expiryBeforeOpenAndDuringOpenBothFailClosed() {
        var current = false
        val never = PreviewBinding(start, { error("Opened after expiry") }, { current }, direct)
        assertNull(never.load(start))
        current = true
        assertNull(never.load(start))
        val lost = FictionalSource { page }
        val pending = PreviewBinding(start, { current = false; lost }, { current }, direct)
        assertNull(pending.load(start))
        assertTrue(lost.reads.isEmpty())
        assertEquals(1, lost.closes)
        current = true
        assertFalse(pending.active())
    }

    @Test fun closingWhileTheFactoryRunsReleasesTheLateReaderExactlyOnce() {
        val late = FictionalSource { page }
        lateinit var binding: PreviewBinding
        binding = PreviewBinding(start, { binding.close(); late }, { true }, direct)
        assertNull(binding.load(start))
        binding.close()
        assertEquals(1, late.closes)
        assertTrue(late.reads.isEmpty())
    }

    @Test fun accountChangesDuringAnAssetReadDiscardTheWholePageAndBlockRemainingAssets() {
        var account = "fiction-a"
        val source = FictionalSource { path ->
            when (path) {
                start.pathAndQuery -> PreviewFile(
                    "text/html",
                    """<link rel="stylesheet" href="/theme.css"><img src="/next.png">""".toByteArray(),
                )
                "/theme.css" -> {
                    account = "fiction-b"
                    PreviewFile("text/css", "p{color:green}".toByteArray())
                }
                else -> error("Read past a revoked binding")
            }
        }
        val owner = PreviewOwner(false, true, { source }, { account == "fiction-a" }, direct)
        val binding = requireNotNull(owner.begin(start, true)).binding
        assertNull(binding.load(start))
        account = "fiction-a"
        assertFalse(owner.valid(true))
        assertNull(owner.begin(start, true))
        assertEquals(listOf(start.pathAndQuery, "/theme.css"), source.reads)
        assertEquals(1, source.closes)
    }

    @Test fun ownerSwitchOrLossOfAvailabilityCannotReviveHistoryOnAnotherAccount() {
        for (loseAccount in listOf(true, false)) {
            var ownerId = "fiction-a"
            val old = FictionalSource { page }
            val owner = PreviewOwner(false, true, { old }, { ownerId == "fiction-a" }, direct)
            val visit = requireNotNull(owner.begin(start, true))
            assertNotNull(visit.binding.load(start))
            if (loseAccount) ownerId = "fiction-b"
            assertFalse(owner.valid(available = loseAccount))
            ownerId = "fiction-a"
            assertFalse(owner.valid(true))
            assertNull(visit.binding.load(start))
            assertEquals(1, old.closes)

            val fresh = FictionalSource { page }
            val other = PreviewOwner(false, true, { fresh }, { true }, direct)
            val next = requireNotNull(other.begin(start, true))
            assertFalse(next.history.canGoBack)
            assertNotNull(next.binding.load(start))
            assertEquals(1, old.reads.size)
            assertEquals(1, fresh.reads.size)
            other.close()
        }
    }

    @Test fun deferredCloseBlocksFurtherReadsBeforeTheCleanupRuns() {
        val releases = mutableListOf<Runnable>()
        val source = FictionalSource { page }
        val owner = PreviewOwner(false, true, { source }, { true }, Executor { releases.add(it) })
        val binding = requireNotNull(owner.begin(start, true)).binding
        assertNotNull(binding.load(start))
        owner.reset()
        owner.close()
        assertNull(binding.load(start))
        assertEquals(0, source.closes)
        releases.single().run()
        assertEquals(1, source.closes)
        assertEquals(1, source.reads.size)
    }

    @Test fun failureRetiresReaderAndAnExplicitRetryGetsAFreshOne() {
        var attempts = 0
        val broken = FictionalSource { throw IllegalStateException("Fixture failed") }
        val working = FictionalSource { page }
        val binding = PreviewBinding(start, { if (++attempts == 1) broken else working }, { true }, direct)
        assertNull(binding.load(start))
        assertEquals(1, attempts)
        assertEquals(1, broken.closes)
        assertNotNull(binding.load(start))
        assertEquals(2, attempts)
        binding.close()
        assertEquals(1, working.closes)
    }

    @Test fun aThrowingOwnerPredicateExpiresTheBinding() {
        val source = FictionalSource { page }
        var fail = false
        val binding = PreviewBinding(start, { source }, { if (fail) error("No owner") else true }, direct)
        assertNotNull(binding.load(start))
        fail = true
        assertFalse(binding.active())
        fail = false
        assertNull(binding.load(start))
        assertEquals(1, source.closes)
    }

    @Test fun neitherAnOldNorAReplacementCheckCanOverrideAccountLoss() {
        for (oldIsValid in listOf(false, true)) {
            var original = true
            val source = FictionalSource { page }
            val owner = PreviewOwner(false, true, { source }, { original }, direct)
            val binding = requireNotNull(owner.begin(start, true)).binding
            assertNotNull(binding.load(start))
            original = oldIsValid
            assertFalse(owner.valid(true) { !oldIsValid })
            original = true
            assertFalse(owner.valid(true) { true })
            assertNull(binding.load(start))
            assertEquals(1, source.closes)
        }
    }

    @Test fun nullAndThrowingReadsCannotKeepAnExpiredBindingAliveForRetry() {
        for (throwing in listOf(false, true)) {
            var current = true
            val source = FictionalSource {
                current = false
                if (throwing) error("Disconnected") else null
            }
            val binding = PreviewBinding(start, { source }, { current }, direct)
            assertNull(binding.load(start))
            current = true
            assertFalse(binding.active())
            assertNull(binding.load(start))
            assertEquals(1, source.closes)
            assertEquals(1, source.reads.size)
        }
    }
}
