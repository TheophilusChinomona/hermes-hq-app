package com.hqbot.android.stepshots

import java.io.FileNotFoundException
import java.io.IOException
import java.util.Base64
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class StepReadTest {
    private val api = ShotApi()
    private val parser = StepImageParser(api, CHAT, LIVE)
    private val png = Base64.getDecoder().decode(PNG.substringAfter(','))
    private var decoded = 0

    private suspend fun show(
        item: StepImage,
        current: () -> Boolean = { true },
        decode: (ByteArray, String) -> String? = { _, mime -> decoded++; mime },
    ) = item.read(api, CHAT, LIVE, current, decode, { it.name })

    @Test fun explicitReadUsesOneFixedRouteAndTheStoredSessionEvenOnReadOnlyAccounts() = runBlocking {
        val item = checkNotNull(parser.history(historyRow()))
        api.file = { png }
        assertTrue(api.reads.isEmpty())
        assertSame(StepRead.Stale, show(item, current = { false }))
        assertTrue(api.reads.isEmpty())
        val result = show(item)
        assertEquals("image/png", (result as StepRead.Shown).picture)
        assertEquals(1, decoded)
        assertEquals(listOf(("/api/fs/download?path=%2Fhome%2Ffixture%2F.hermes%2Fprofiles%2Fivy" +
            "%2Fcache%2Fimages%2Fcomputer_use_123.png&session_id=studio%2B3") to "ivy"), api.reads)
    }

    @Test fun inlinePicturesAreLocalAndCannotLieAboutTheirFormat() = runBlocking {
        val first = checkNotNull(parser.event("tool.complete", liveRow()))
        assertEquals("image/png", (show(first) as StepRead.Shown).picture)
        val wrong = checkNotNull(parser.history(historyRow("jpeg",
            imageResult(PNG.replace("image/png", "image/jpeg")))))
        assertSame(StepRead.Unreadable, show(wrong))
        val invalid = checkNotNull(parser.history(historyRow("invalid", imageResult("data:image/png;base64,AAAA"))))
        assertSame(StepRead.Unreadable, show(invalid))
        assertEquals(1, decoded)
        assertTrue(api.reads.isEmpty())
    }

    @Test fun onlyExplicitMissingFileResponsesExpireAndTheyDoNotRetry() = runBlocking {
        for ((index, error) in listOf(FileNotFoundException(), IOException("HTTP 404 Not Found"),
            IOException("HTTP/2 410 Gone"), IOException("404"), IOException("410: unavailable")).withIndex()) {
            val item = checkNotNull(parser.history(historyRow("call-$index")))
            api.file = { throw error }
            assertSame(StepRead.Expired, show(item))
            assertTrue(item.expired)
            assertSame(StepRead.Expired, show(item))
            assertEquals(index + 1, api.reads.size)
        }
        assertEquals(0, decoded)
    }

    @Test fun transientFailuresRequireExplicitRetryAndNeverExposeTheirMessage() = runBlocking {
        val item = checkNotNull(parser.history(historyRow()))
        for (text in listOf("HTTP 403", "HTTP 500", "HTTP 4040", "timeout loading shot-404", "offline")) {
            api.file = { throw IOException(text) }
            assertSame(StepRead.Failed, show(item))
            assertFalse(item.expired)
        }
        assertEquals(5, api.reads.size)
        assertEquals(0, decoded)
        api.file = { png }
        assertTrue(show(item) is StepRead.Shown)
        assertEquals(6, api.reads.size)
    }

    @Test fun ownerIsCheckedBeforeAndAfterHandoffAndAgainAfterDecoding() = runBlocking {
        val item = checkNotNull(parser.history(historyRow()))
        api.file = { png }
        assertSame(StepRead.Stale, item.read(ShotApi(), CHAT, LIVE, { true }, { _, _ -> "bad" }, { it.name }))
        assertSame(StepRead.Stale, item.read(api, "different", LIVE, { true }, { _, _ -> "bad" }, { it.name }))
        assertSame(StepRead.Stale, item.read(api, CHAT, "other", { true }, { _, _ -> "bad" }, { it.name }))
        api.profiles = listOf("wren")
        assertSame(StepRead.Stale, show(item))
        api.profiles = listOf("ivy")
        api.readOnly = false
        assertSame(StepRead.Stale, show(item))
        api.readOnly = true
        assertTrue(api.reads.isEmpty())

        api.file = { api.accountId = "another-account"; png }
        assertSame(StepRead.Stale, show(item))
        assertEquals(0, decoded)
        api.accountId = "studio-account"
        api.file = { api.profile = "wren"; throw IOException("HTTP 410") }
        assertSame(StepRead.Stale, show(item))
        assertFalse(item.expired)
        api.profile = "ivy"
        api.file = { png }
        var visible = true
        val after = show(item, current = { visible }) { _, _ -> visible = false; "late picture" }
        assertSame(StepRead.Stale, after)
    }

    @Test(timeout = 10_000) fun replacementWhileDownloadingDiscardsLateBytesBeforeDecoding() = runBlocking {
        val item = checkNotNull(parser.history(historyRow()))
        val started = CompletableDeferred<Unit>()
        val data = CompletableDeferred<ByteArray>()
        api.file = { started.complete(Unit); data.await() }
        val job = async { show(item) }
        started.await()
        val next = checkNotNull(parser.history(historyRow(result = "Screenshot path: $SCREEN")))
        assertNotSame(item, next)
        data.complete(png)
        assertSame(StepRead.Stale, job.await())
        assertEquals(0, decoded)
        assertEquals(1, api.reads.size)
    }

    @Test(timeout = 10_000) fun backgroundCancellationReleasesTheReadSlotAndDoesNotRetry() = runBlocking {
        val item = checkNotNull(parser.history(historyRow()))
        val started = CompletableDeferred<Unit>()
        val never = CompletableDeferred<ByteArray>()
        api.file = { started.complete(Unit); never.await() }
        val job = async { show(item) }
        started.await()
        job.cancelAndJoin()
        assertTrue(job.isCancelled)
        assertEquals(1, api.reads.size)
        assertEquals(0, decoded)
        api.file = { png }
        assertTrue(show(item) is StepRead.Shown)
        assertEquals(2, api.reads.size)
    }

    @Test fun badOrOversizedResponsesDoNotReachANativeDecoder() = runBlocking {
        val item = checkNotNull(parser.history(historyRow()))
        for (body in listOf(ByteArray(0), "<html>not a screenshot</html>".toByteArray(),
            ByteArray(48), png.copyOf(MAX_BYTES + 1))) {
            api.file = { body }
            assertSame(StepRead.Unreadable, show(item))
            assertFalse(item.expired)
        }
        assertEquals(0, decoded)
        api.file = { png }
        assertSame(StepRead.Unreadable, show(item) { _, _ -> null })
        assertSame(StepRead.Unreadable, show(item) { _, _ -> throw IllegalArgumentException() })
        assertSame(StepRead.Unreadable, show(item) { _, _ -> throw OutOfMemoryError() })
    }

    @Test fun offlineDemoUsesOnlyFictionalPicturesAndAnExpiredItem() = runBlocking {
        api.demo = true
        val demo = StepImageParser(api, CHAT, LIVE)
        assertNull(demo.history(historyRow()))
        assertNull(demo.event("tool.complete", liveRow()))
        val steps = demo.steps
        assertEquals(3, steps.size)
        assertEquals("Guide", (show(steps.first()) as StepRead.Shown).picture)
        assertEquals("Checklist", (show(steps[1]) as StepRead.Shown).picture)
        assertSame(StepRead.Expired, show(steps.last()))
        assertTrue(steps.last().expired)
        api.demo = false
        assertSame(StepRead.Stale, show(steps.first()))
        assertTrue(api.reads.isEmpty())
        assertEquals(0, decoded)
    }
}
