package com.hqbot.android

import com.hqbot.android.browserprefs.*
import com.hqbot.android.devpreview.PreviewAddress
import com.hqbot.android.devpreview.PreviewFailure
import com.hqbot.android.devpreview.PreviewOwner
import com.hqbot.android.devpreview.PreviewVisit
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import org.junit.Assert.*

private fun PreviewVisit.loadTarget() = complete(binding.load(target.address))

/** The mock supplies only static documents. Exercise the same owner, history and reader as the dialog. */
internal fun MobileBrowserLoopback.previewRecovery() {
    val paths = CopyOnWriteArrayList<String>()
    val original = AtomicBoolean(true)
    val index = "/walks/index"
    val detail = "/walks/grove?view=woods"
    preview = { path ->
        paths.add(path)
        when (path) {
            index -> {
                // The first owner expires while its back-navigation read is in flight.
                if (paths.size > 1) original.set(false)
                MockResponse().setHeader("Content-Type", "text/html")
                    .setBody("""<h1>Short walks</h1><a href="grove?view=woods">Fernbell Grove</a>""")
            }
            detail -> if (paths.count { it == detail } == 1) MockResponse().setResponseCode(503)
                else MockResponse().setHeader("Content-Type", "text/plain").setBody("Follow the soft green trail.")
            else -> error("Unexpected preview path")
        }
    }
    var opens = 0
    var closes = 0
    val start = checkNotNull(PreviewAddress.parse("localhost:$port$index"))
    val owner = PreviewOwner(demo = false, available = true, open = { requested ->
        check(requested == port)
        opens++
        source { closes++ }
    }, current = original::get, releaseOn = Executor { it.run() })

    owner.use {
        val first = checkNotNull(owner.begin(start, available = true)).loadTarget()
        val document = checkNotNull(first.document)
        val html = Base64.getDecoder().decode(document.base64).decodeToString()
        val link = html.substringAfter("href=\"").substringBefore('"')
        val next = checkNotNull(document.destination(link, mainFrame = true, gesture = true, redirect = false, method = "GET"))
        assertEquals(detail, next.pathAndQuery)
        val failed = first.follow(document, next).loadTarget()
        assertEquals(PreviewFailure.Read, failed.failure)
        assertSame(document, failed.document)
        assertEquals(index, failed.history.address.pathAndQuery)
        assertEquals(detail, failed.target.address.pathAndQuery)
        assertEquals(1, closes)

        val recovered = failed.request(failed.target).loadTarget()
        assertEquals(detail, recovered.history.address.pathAndQuery)
        val content = Base64.getDecoder().decode(checkNotNull(recovered.document).base64).decodeToString()
        assertTrue(content.contains("Follow the soft green trail."))
        assertEquals(2, opens)
        val back = recovered.request(checkNotNull(recovered.history.back()))
        assertNull(back.binding.load(back.target.address))
        assertFalse(owner.valid(available = true) { true })
        assertNull(owner.begin(start, available = true))
        assertNull(back.binding.load(start))
    }
    checkRequests()
    assertEquals(2, closes)
    assertEquals(listOf(index, detail, detail, index), paths.toList())
}

internal fun MobileBrowserLoopback.changedProfileReview() {
    val gateway = settings()
    val change = Restriction.STOP_REAL_PROFILE
    runBlocking {
        val review = gateway.read("ivy")
        assertEquals(listOf(BrowserConflict.HQ_ADDRESS, BrowserConflict.BROWSER_EXCEPTION), review.conflicts())
        assertTrue(review.permits(change))
        privateUrls = false
        val stale = gateway.save(review, change)
        assertEquals(SaveStatus.CHANGED, stale.status)
        verifyWrites()
        verifyReads("ivy", "ivy")
        val latest = checkNotNull(stale.report)
        assertEquals(listOf(BrowserConflict.HQ_ADDRESS), latest.conflicts())
        assertEquals(false, latest.policy?.privateUrls)

        val saved = gateway.save(latest, change)
        assertEquals(SaveStatus.VERIFIED, saved.status)
        val fresh = checkNotNull(saved.report)
        assertEquals("ivy", fresh.bot)
        assertEquals(checkNotNull(latest.policy).copy(realProfile = false), fresh.policy)
        assertEquals(latest.choice, fresh.choice)
        assertTrue(fresh.conflicts().isEmpty())
    }
    verifyWrites("ivy")
    verifyReads("ivy", "ivy", "ivy", "ivy")
}

internal fun MobileBrowserLoopback.cloudScope() {
    cloudReport = true
    val gateway = settings()
    runBlocking {
        for ((bot, selection) in listOf("default" to "Selected", "ivy" to "Separate choice", "herald" to "Unavailable")) {
            val report = gateway.read(bot)
            assertEquals(bot, report.bot)
            assertFalse(report.wrongBot)
            assertEquals(CloudReport(true, true, listOf("herald"), otherSkipped = 1), report.cloud)
            val rows = report.sections(demo = false).single { it.group == BrowserGroup.CLOUD }.rows
            assertEquals(selection, rows.single { it.title == "For this Bot" }.value)
            assertEquals("@herald, 1 more", rows.single { it.title == "Skipped Bots" }.detail)
        }
    }
    verifyWrites()
    verifyReads("default", "ivy", "herald")
}
