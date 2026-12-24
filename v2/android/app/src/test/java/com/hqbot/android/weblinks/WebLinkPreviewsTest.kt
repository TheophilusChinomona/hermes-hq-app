package com.hqbot.android.weblinks

import java.net.SocketTimeoutException
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every live-mode test uses an injected in-memory transport, never an HTTP server or the system resolver. */
class WebLinkPreviewsTest {
    private val root = "https://garden.example.org"
    private val url = "$root/notes"
    private val reviewed = WebLinkPreferences.ReviewedTitles
    private val reply = WebLinkSource.CompletedReply
    private fun card(address: String = url) = checkNotNull(WebLinks.card(address, reply))
    private fun found(title: String = "Garden notes") =
        PreviewResponse.Html("text/html", "<title>$title</title>".toByteArray())

    private fun owner(
        now: () -> Long = { 0L },
        reader: PreviewTransport,
    ) = WebLinkPreviews.withTransport(reviewed, reader, nowMillis = now, dispatcher = Dispatchers.Unconfined)

    @Test fun parsingLocalCardsHiddenRowsAndUnknownPreferencesNeverCallTheReader() = runBlocking {
        var reads = 0
        val reader = PreviewTransport { reads++; found() }
        val link = card()
        WebLinkPreviews.forDevice().use { local ->
            assertEquals(WebLinkPreferences.LocalCards, local.preferences)
            assertNull(local.title(link, visible = true))
        }
        for (choice in listOf(WebLinkPreferences.LocalCards, WebLinkPreferences.InlineOnly)) {
            WebLinkPreviews.withTransport(choice, reader).use { cache ->
                assertNull(cache.known(link))
                assertNull(cache.title(link, visible = true))
            }
        }
        owner(reader = reader).use { cache ->
            assertNull(cache.known(link))
            assertNull(cache.title(link, visible = false))
        }
        assertEquals(0, reads)
    }

    @Test fun theSameReviewedPreferenceCannotAuthorizeUserProseLabeledStreamingOrRestrictedLinks() = runBlocking {
        var reads = 0
        val examples = listOf(
            WebLinks.parse(url, WebLinkSource.UserMessage, reviewed).single(),
            WebLinks.parse(url, WebLinkSource.StreamingReply, reviewed).single(),
            WebLinks.parse("See $url now.", reply, reviewed).single(),
            WebLinks.parse("[See notes]($url)", reply, reviewed).single(),
            WebLinks.parse("[Notes]($url)", reply, reviewed, WebLinkLabels.CardWhenAlone).single(),
            WebLinks.parse(url, reply, WebLinkPreferences.InlineOnly).single(),
            WebLinks.parse("http://garden.example.org/", reply, reviewed).single(),
            WebLinks.parse("https://device.local/notes", reply, reviewed).single(),
            card("$url?ticket=sample"), card("$root/verify/sample"), card("$root/image.png"),
            card("https://app.link.com/activity/approve/sample"), card(WebLinkDemoData.guide),
        )
        owner { reads++; found() }.use { cache ->
            for (link in examples) assertNull(cache.title(link, visible = true))
            assertEquals(0, reads)
            assertEquals("Garden notes", cache.title(card(), visible = true))
        }
        assertEquals(1, reads)
    }

    @Test fun gatewayAndItsSubdomainsAreProtectedEvenIfTheyLookPublic() = runBlocking {
        val requests = mutableListOf<String>()
        val reader = PreviewTransport { requests.add(it.host); found() }
        WebLinkPreviews.withTransport(reviewed, reader, setOf("GARDEN.example.org.")).use { cache ->
            assertNull(cache.title(card(), true))
            assertNull(cache.title(card("https://sub.garden.example.org/page"), true))
            assertEquals("Garden notes", cache.title(card("https://newgarden.example.org/page"), true))
        }
        assertEquals(listOf("newgarden.example.org"), requests)
    }

    @Test fun demoIsAFixedOfflineTableIncludingAFailureAndNoCatchAll() = runBlocking {
        WebLinkPreviews.offlineDemo().use { demo ->
            assertTrue(demo.isDemo)
            assertEquals(WebLinkPreferences.LocalCards, demo.preferences)
            assertNull(demo.title(card(WebLinkDemoData.guide), false))
            assertNull(demo.known(card(WebLinkDemoData.guide)))
            assertEquals(WebLinkDemoData.title, demo.title(card(WebLinkDemoData.guide), true))
            assertEquals(WebLinkDemoData.title, demo.known(card(WebLinkDemoData.guide)))
            assertNull(demo.title(card(WebLinkDemoData.unavailable), true))
            assertNull(demo.title(card(), true))
            val links = WebLinks.parse(WebLinkDemoData.message, reply)
            assertEquals(2, links.count { it.isCard })
            assertEquals("Planting calendar", links.single { !it.isCard }.label)
        }
    }

    @Test fun fragmentsShareOneReadAndASecondReaderSurvivesTheFirstLeaving() = runBlocking {
        withTimeout(3_000L) {
            val started = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            val asked = mutableListOf<String>()
            owner { address ->
                asked.add(address.toString())
                started.complete(Unit)
                release.await()
                found()
            }.use { cache ->
                val first = async(start = CoroutineStart.UNDISPATCHED) { cache.title(card("$url#one"), true) }
                started.await()
                val second = async(start = CoroutineStart.UNDISPATCHED) { cache.title(card("$url#two"), true) }
                assertNull(cache.known(card()))
                first.cancelAndJoin()
                assertTrue(first.isCancelled)
                assertFalse(second.isCompleted)
                release.complete(Unit)
                assertEquals("Garden notes", second.await())
                assertEquals("Garden notes", cache.known(card()))
                assertEquals("Garden notes", cache.title(card("$url#three"), true))
                assertEquals(listOf(url), asked)
            }
        }
    }

    @Test fun cancellationOfTheLastRowAbortsWorkWithoutCachingARefusal() = runBlocking {
        withTimeout(3_000L) {
            val started = CompletableDeferred<Unit>()
            val stopped = CompletableDeferred<Unit>()
            var reads = 0
            owner {
                reads++
                if (reads == 1) {
                    started.complete(Unit)
                    try {
                        awaitCancellation()
                    } finally {
                        stopped.complete(Unit)
                    }
                }
                found()
            }.use { cache ->
                val row = async { cache.title(card(), true) }
                started.await()
                row.cancelAndJoin()
                stopped.await()
                assertNull(cache.known(card()))
                assertEquals("Garden notes", cache.title(card(), true))
                assertEquals(2, reads)
            }
        }
    }

    @Test fun revocationCancelsReadersDropsCachedTitlesAndPreventsLaterRequests() = runBlocking {
        withTimeout(3_000L) {
            val started = CompletableDeferred<Unit>()
            val stopped = CompletableDeferred<Unit>()
            var reads = 0
            val cache = owner { address ->
                reads++
                if (address.encodedPath == "/notes") found()
                else try {
                    started.complete(Unit)
                    awaitCancellation()
                } finally {
                    stopped.complete(Unit)
                }
            }
            cache.use {
                assertEquals("Garden notes", cache.title(card(), true))
                assertEquals("Garden notes", cache.known(card()))
                val row = async { cache.title(card("$root/other"), true) }
                started.await()
                cache.close()
                stopped.await()
                assertNull(row.await())
                assertNull(cache.known(card()))
                assertNull(cache.title(card(), true))
                assertEquals(2, reads)
            }
        }
    }

    @Test fun atMostThreeDifferentPageReadsRunAtOnce() = runBlocking {
        withTimeout(3_000L) {
            val active = AtomicInteger()
            val peak = AtomicInteger()
            val reads = AtomicInteger()
            val full = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            owner {
                reads.incrementAndGet()
                val count = active.incrementAndGet()
                peak.updateAndGet { previous -> maxOf(previous, count) }
                if (count == 3) full.complete(Unit)
                try {
                    release.await()
                    found()
                } finally {
                    active.decrementAndGet()
                }
            }.use { cache ->
                val rows = (1..12).map { index ->
                    async(start = CoroutineStart.UNDISPATCHED) { cache.title(card("$url/page-$index"), true) }
                }
                full.await()
                assertEquals(3, active.get())
                assertEquals(3, reads.get())
                release.complete(Unit)
                assertTrue(rows.awaitAll().all { it == "Garden notes" })
                assertEquals(3, peak.get())
                assertEquals(12, reads.get())
                assertEquals(0, active.get())
            }
        }
    }

    @Test fun queuedRowsThatLeaveBeforeAPermitNeverSendARequest() = runBlocking {
        withTimeout(3_000L) {
            val hold = CompletableDeferred<Unit>()
            val full = CompletableDeferred<Unit>()
            val asked = mutableListOf<String>()
            owner {
                asked.add(it.encodedPath)
                if (asked.size == 3) full.complete(Unit)
                hold.await()
                found()
            }.use { cache ->
                val jobs = (1..4).map { index ->
                    async(start = CoroutineStart.UNDISPATCHED) { cache.title(card("$root/part-$index"), true) }
                }
                full.await()
                assertEquals(3, asked.size)
                jobs.last().cancelAndJoin()
                hold.complete(Unit)
                jobs.take(3).awaitAll()
                assertFalse("/part-4" in asked)
            }
        }
    }

    @Test fun successCacheIsAccessOrderedBoundedAndNeverSharedWithAnotherOwner() = runBlocking {
        var reads = 0
        owner { reads++; found() }.use { cache ->
            for (index in 0 until 64) cache.title(card("$url/$index"), true)
            assertEquals("Garden notes", cache.title(card("$url/0"), true))
            assertEquals("Garden notes", cache.title(card("$url/64"), true))
            assertEquals("Garden notes", cache.known(card("$url/0")))
            assertNull(cache.known(card("$url/1")))
            assertEquals(65, reads)
        }
        owner { found("Another account") }.use { other ->
            assertNull(other.known(card("$url/0")))
            assertEquals("Another account", other.title(card("$url/0"), true))
        }
    }

    @Test fun retryOnlyOnNextVisibleRequestAfterSixtySecondsAndNeverForARefusal() = runBlocking {
        var now = 100L
        var networkReads = 0
        var refusals = 0
        owner(now = { now }) { address ->
            if (address.encodedPath == "/blocked") {
                refusals++
                throw PreviewRefused()
            }
            networkReads++
            if (networkReads == 1) throw SocketTimeoutException()
            found()
        }.use { cache ->
            val blocked = card("$root/blocked")
            assertNull(cache.title(blocked, true))
            assertNull(cache.title(card(), true))
            now += 59_999L
            assertNull(cache.title(card(), true))
            assertEquals(1, networkReads)
            now++
            assertNull(cache.title(card(), false))
            assertEquals(1, networkReads)
            assertEquals("Garden notes", cache.title(card(), true))
            assertEquals(2, networkReads)
            now += 600_000L
            assertNull(cache.title(blocked, true))
            assertEquals(1, refusals)
        }
    }
}
