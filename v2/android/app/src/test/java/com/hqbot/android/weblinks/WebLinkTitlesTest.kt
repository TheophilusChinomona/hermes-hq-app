package com.hqbot.android.weblinks

import java.io.ByteArrayInputStream
import java.io.InputStream
import java.net.SocketTimeoutException
import javax.net.ssl.SSLHandshakeException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class WebLinkTitlesTest {
    private val start = "https://garden.example.org/notes".toHttpUrl()

    private fun html(text: String) = PreviewResponse.Html("text/html; charset=UTF-8", text.toByteArray())
    private fun title(text: String) = WebLinkTitles.parse(html(text))

    @Test fun nativeTitlePrecedenceAndEntities() {
        assertEquals("Garden & seeds — 🌱", title(
            """<meta property="og:title" content="Wrong"><title> Garden &amp; seeds &#8212; &#x1F331; </title>""",
        ))
        assertEquals("From the garden", title(
            """<title> </title><META content='From the garden' PROPERTY='og:title'>""",
        ))
        assertEquals("Spring calendar", title("<meta name=twitter:title content='Spring calendar'>"))
        assertEquals("First title", title("<title>First title</title><title>Another title</title>"))
        assertEquals("Café & nursery", title("<title>Caf&eacute; &amp; nursery</title>"))
    }

    @Test fun titlesArePlainBoundedAndCannotReorderTheHost() {
        assertEquals("First second", title("<title> \n First\t \u00a0second   </title>"))
        assertEquals("abcgnp.exe", title("<title>a\u200bbc\u202Egnp.exe\u2069</title>"))
        assertEquals("Garden", title("<meta property='og:title' content='&lt;b&gt;Garden&lt;/b&gt;'>"))
        assertEquals("t".repeat(240), title("<title>" + "t".repeat(600) + "</title>"))
        val emoji = checkNotNull(title("<title>" + "🌱".repeat(241) + "</title>"))
        assertEquals(240, emoji.codePointCount(0, emoji.length))
        assertTrue(emoji.endsWith("🌱"))
    }

    @Test fun noScriptBodyCommentTemplateOrErrorPageCanNameACard() {
        val untrusted = """
            <html><head>
            <!-- <title>Comment</title> -->
            <script>let t = '<title>Script</title>'</script>
            <style>/* <title>Style</title> */</style>
            <template><title>Template</title></template>
            <title>Rooftop guide</title>
            </head><body><title>Body</title></body></html>
        """.trimIndent()
        assertEquals("Rooftop guide", title(untrusted))
        assertNull(title("<body><meta property='og:title' content='Not the head'></body>"))
        for (blocked in listOf(
            "Sign in", "Log-in to continue", "Just a moment…", "Attention required", "Access denied",
            "CAPTCHA", "Error", "403 Forbidden", "404", "Page not found", "Too many requests",
            "Request blocked", "Session expired", "  ",
        )) assertNull(blocked, title("<title>$blocked</title>"))
        assertNull(title("<title>Sign in</title><meta name='twitter:title' content='Private notes'>"))
        assertNull(title(""))
        assertNull(WebLinkTitles.parse(PreviewResponse.Html("application/json", "<title>No</title>".toByteArray())))
    }

    @Test fun charsetHeaderWinsThenMetaAndUtf8WithALatinFallback() {
        fun parse(type: String, source: String, charset: java.nio.charset.Charset) =
            WebLinkTitles.parse(PreviewResponse.Html(type, source.toByteArray(charset)))
        assertEquals("Café", parse("text/html; charset=\"ISO-8859-1\"",
            "<meta charset=UTF-8><title>Café</title>", Charsets.ISO_8859_1))
        assertEquals("Café", parse("text/html", "<meta charset='ISO-8859-1'><title>Café</title>", Charsets.ISO_8859_1))
        assertEquals("Café", parse("text/html", "<title>Café</title>", Charsets.ISO_8859_1))
        assertEquals("芽", parse("application/xhtml+xml; charset=unknown", "<title>芽</title>", Charsets.UTF_8))
    }

    @Test fun actualReadStopsAtTheLimitEvenWhenTheStreamHasMore() {
        val limit = WebLinkTitles.maxBytes
        val input = object : InputStream() {
            var bytesRead = 0
            override fun read(): Int = error("Expected bounded block reads")
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                check(bytesRead < limit)
                val count = minOf(len, 257)
                b.fill(32.toByte(), off, off + count)
                bytesRead += count
                return count
            }
        }
        assertEquals(262_144, WebLinkTitles.readPrefix(input).size)
        assertEquals(limit, input.bytesRead)
        assertEquals(3, WebLinkTitles.readPrefix(ByteArrayInputStream(byteArrayOf(1, 2, 3))).size)
        val padding = " ".repeat(limit)
        assertEquals("Kept", title("<title>Kept</title>" + padding + "<title>Too late</title>"))
        assertNull(title(padding + "<title>Too late</title>"))
    }

    @Test fun onlyTheDocumentIsRequestedEvenWhenItDeclaresTrackingResources() = runBlocking {
        val requested = mutableListOf<String>()
        val result = WebLinkTitles.fetch(start, emptySet()) { url ->
            requested.add(url.toString())
            html("""
                <head>
                <base href="https://assets.example.org/">
                <link rel="icon" href="icon.png">
                <link rel="preload" href="/beacon">
                <meta property="og:image" content="https://assets.example.org/banner">
                <meta http-equiv="refresh" content="0; url=/next">
                <script src="/script"></script><title>Window box</title>
                </head><body><img src="/track"></body>
            """.trimIndent())
        }
        assertEquals("Window box", (result as TitleResult.Found).title)
        assertEquals(listOf(start.toString()), requested)
    }

    @Test fun onlyReadmittedHopsAreFollowedAndTheOriginalTargetIsPreserved() = runBlocking {
        val requested = mutableListOf<String>()
        val original = start.newBuilder().fragment("spring").build()
        val result = WebLinkTitles.fetch(original, emptySet()) { url ->
            requested.add(url.toString())
            if (requested.size == 1) PreviewResponse.Redirect("/chapter#part") else html("<title>Chapter</title>")
        }
        assertEquals("Chapter", (result as TitleResult.Found).title)
        assertEquals(listOf(start.toString(), "https://garden.example.org/chapter"), requested)
        assertEquals("spring", original.fragment)
        for (bad in listOf(
            "/login", "/next?state=sample", "http://garden.example.org/", "//other.example.org/",
            "https://gateway.local/notes", "https://127.0.0.1/", "/notes", "/%2fprivate",
        )) {
            var reads = 0
            val refused = WebLinkTitles.fetch(start, emptySet()) {
                reads++
                PreviewResponse.Redirect(bad)
            }
            assertSame(bad, TitleResult.Refused, refused)
            assertEquals(bad, 1, reads)
        }
    }

    @Test fun redirectLimitAndCyclesAreBounded() = runBlocking {
        var reads = 0
        val refused = WebLinkTitles.fetch(start, emptySet()) {
            reads++
            PreviewResponse.Redirect("/part-$reads")
        }
        assertSame(TitleResult.Refused, refused)
        assertEquals(6, reads)
        val visited = mutableSetOf<String>()
        val loop = WebLinkTitles.fetch(start, emptySet()) { url ->
            assertTrue(visited.add(url.encodedPath))
            PreviewResponse.Redirect(if (url == start) "/other" else "/notes")
        }
        assertSame(TitleResult.Refused, loop)
        assertEquals(2, visited.size)
    }

    @Test fun transientConnectivityDiffersFromPolicyTlsAndCancellation() = runBlocking {
        assertSame(TitleResult.Transient, WebLinkTitles.fetch(start, emptySet()) { throw SocketTimeoutException() })
        assertSame(TitleResult.Refused, WebLinkTitles.fetch(start, emptySet()) { throw SSLHandshakeException("Fixture") })
        assertSame(TitleResult.Refused, WebLinkTitles.fetch(start, emptySet()) { throw PreviewRefused() })
        var called = false
        assertSame(TitleResult.Refused, WebLinkTitles.fetch(start, setOf(start.host)) {
            called = true
            html("<title>Fixture</title>")
        })
        assertFalse(called)
        try {
            WebLinkTitles.fetch(start, emptySet()) { throw CancellationException("Row disposed") }
            fail("Cancellation must reach the visible row")
        } catch (_: CancellationException) {
            Unit
        }
    }
}
