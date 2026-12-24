package com.hqbot.android.devpreview

import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PreviewDocumentTest {
    private val start = requireNotNull(PreviewAddress.parse("localhost:5173/site/home?day=1"))
    private fun html(value: String) = PreviewFile("text/html; charset=utf-8", value.toByteArray())
    private fun PreviewDocument.markup() = Base64.getDecoder().decode(base64).decodeToString()
    private fun page(value: String): PreviewDocument =
        requireNotNull(buildPreviewDocument(start) { if (it === start) html(value) else null })

    @Test fun linksAreOnlyNumbersAndRequireAnExplicitTopLevelGesture() {
        val document = page(
            """<a href="./item?color=blue&amp;size=m" target="_blank" ping="/track">Detail</a>
            <a href="?day=2">Tomorrow</a><a href="/catalog/">Catalog</a>""",
        )
        val raw = document.markup()
        assertFalse(raw.contains("color=blue"))
        assertFalse(raw.contains("localhost"))
        assertFalse(raw.contains("target="))
        assertFalse(raw.contains("ping="))
        val action = "hqpreview:page/0"
        assertTrue(raw.contains("href=\"$action\""))
        val destination = requireNotNull(document.destination(action, true, true, false, "GET"))
        assertEquals(start.port, destination.port)
        assertEquals("/site/item?color=blue&size=m", destination.pathAndQuery)
        assertEquals("/site/home?day=2", document.destination("hqpreview:page/1", true, true, false, "GET")?.pathAndQuery)
        assertNull(document.destination(action, false, true, false, "GET"))
        assertNull(document.destination(action, true, false, false, "GET"))
        assertNull(document.destination(action, true, true, true, "GET"))
        assertNull(document.destination(action, true, true, false, "POST"))
        for (other in listOf(action + "#again", "hqpreview:page/99", "https://example.org", "/catalog/")) {
            assertNull(document.destination(other, true, true, false, "GET"))
        }
    }

    @Test fun activeContentAndDeliveredAddressesAreExcludedBeforeRendering() {
        val document = page(
            """<base href="https://example.org/">
            <meta http-equiv="refresh" content="0;url=/silent">
            <script src="/bundle.js">window.open('/elsewhere')</script>
            <style>@import "https://example.org/style.css";</style>
            <div contenteditable="true" onclick="run()" style="background:url(/asset.png)">Hello</div>
            <form action="/submit"><input type="password" value="fixture"><textarea>hidden</textarea></form>
            <iframe srcdoc="ignored">frame</iframe><object data="file:///example"></object>
            <svg><a href="/silently">Bad</a></svg><template><img src="/hidden.jpg"></template>
            <a href="javascript:alert(1)">Bad</a><a href="//example.org/">External</a>
            <a href="https://example.org/">Other</a><a href="http://localhost:5173/">Absolute</a>
            <a href="file:///sample.html">File</a><a href="intent:example">App</a>
            <a href="/?token=fictional">Blocked</a><a href="hqpreview:page/0">Forged</a>
            <a href="/allowed" download="ignored">Continue</a>""",
        )
        val raw = document.markup()
        assertTrue(raw.contains("Content-Security-Policy"))
        assertTrue(raw.contains("default-src 'none'"))
        assertTrue(raw.contains("form-action 'none'"))
        assertTrue(raw.contains("<div>Hello</div>"))
        assertTrue(document.limited)
        listOf(
            "<base", "http-equiv=\"refresh\"", "<script", "window.open", "@import", "url(",
            "contenteditable", "onclick", "<form", "<input", "fixture", "<textarea", "<iframe", "<object",
            "<svg", "<template", "javascript:", "example.org", "file://", "intent:", "token=", "download=",
        ).forEach { assertFalse(it, raw.contains(it, ignoreCase = true)) }
        assertEquals("/allowed", document.destination("hqpreview:page/0", true, true, false, "GET")?.pathAndQuery)
        assertNull(document.destination("hqpreview:page/1", true, true, false, "GET"))
    }

    @Test fun theReaderOnlySeesBoundedLocalDisplayAssetsAndNeverPrefetchesLinks() {
        val reads = mutableListOf<String>()
        val png = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        )
        val document = requireNotNull(buildPreviewDocument(start) { address ->
            reads.add(address.pathAndQuery)
            when (address.pathAndQuery) {
                start.pathAndQuery -> html(
                    """<link rel=stylesheet href="theme.css?v=4"><link rel="prefetch" href="/unused.css">
                    <link rel=stylesheet href="https://example.org/main.css"><link rel=stylesheet href="/call">
                    <img src="/icon.png"><img src="/icon.png" srcset="/missing.png 2x" onerror="run()">
                    <img src="/fake.jpg"><img src="/auth/icon.png"><img src="file:///tmp/image.jpg">
                    <img src="//example.org/external.png"><img src="/action"><img src="/shape.svg">
                    <a href="/detail">Open</a><script src="/script.js"></script>""",
                )
                "/site/theme.css?v=4" -> PreviewFile("text/css", "p{color:green}".toByteArray())
                "/icon.png" -> PreviewFile("image/png", png)
                "/fake.jpg" -> PreviewFile("image/jpeg", "<html>wrong type</html>".toByteArray())
                else -> null
            }
        })
        assertEquals(listOf(start.pathAndQuery, "/site/theme.css?v=4", "/icon.png", "/fake.jpg"), reads)
        val raw = document.markup()
        assertTrue(raw.contains("<style>p{color:green}</style>"))
        assertTrue(raw.contains("data:image/png;base64,"))
        assertFalse(raw.contains("image/jpeg"))
        assertFalse(raw.contains("srcset"))
        assertFalse(raw.contains("onerror"))
        assertFalse(raw.contains("example.org"))
    }

    @Test fun repeatedMissingAssetsAndLargePagesStayBounded() {
        val reads = mutableListOf<String>()
        val document = buildPreviewDocument(start) { address ->
            reads.add(address.pathAndQuery)
            if (address === start) html(
                """<img src="/warn.png"><img src="/warn.png">""" +
                    (1..40).joinToString("") { """<img src="/pic$it.png">""" },
            ) else null
        }
        assertNotNull(document)
        assertEquals(17, reads.size)
        assertEquals(1, reads.count { it == "/warn.png" })
        assertNull(buildPreviewDocument(start) { html("a".repeat(512 * 1024 + 1)) })
        assertNull(buildPreviewDocument(start) { html("<script>unfinished") })
        assertNull(buildPreviewDocument(start) { html("<div class=\"unfinished>") })
        assertNull(buildPreviewDocument(start) { html("<p>\u0000</p>") })
        assertNull(buildPreviewDocument(start) { PreviewFile("text/html", byteArrayOf(0xff.toByte())) })
        assertNull(buildPreviewDocument(start) { PreviewFile("application/json", "{}".toByteArray()) })
        assertNull(buildPreviewDocument(start) { null })
    }

    @Test fun escapingAndPlainTextCannotInventTags() {
        val document = page(
            """<p class='label" onclick="ignored' style='color:green'>2 < 4 &amp; 8</p>
            <style>p{color:blue}</style><details open><summary>Info</summary>More</details>""",
        )
        val raw = document.markup()
        assertTrue(raw.contains("label&quot; onclick=&quot;ignored"))
        assertTrue(raw.contains("2 &lt; 4 &amp; 8"))
        assertTrue(raw.contains("<details open><summary>Info</summary>"))
        val text = requireNotNull(buildPreviewDocument(start) {
            PreviewFile("text/plain", """<img src="/a.png">""".toByteArray())
        })
        assertTrue(text.markup().contains("&lt;img"))
        assertFalse(text.markup().contains("<img"))
        assertTrue(text.hasContent)
    }

    @Test fun scriptOnlyPagesReportThatThereIsNoStaticContent() {
        val shell = page(
            """<html><head><title>App</title><style>body{margin:0}</style></head>
                <body><div id="app"></div><script src="/app.js"></script></body></html>""",
        )
        assertFalse(shell.hasContent)
        assertTrue(shell.limited)
        assertFalse(shell.markup().contains("app.js"))
        assertTrue(page("<article>Ready</article>").hasContent)
    }

    @Test fun sampleHasResponsiveStylesAndInteractiveFilterDetailAndReturn() {
        SamplePreviewSource().use { source ->
            fun load(address: PreviewAddress) = requireNotNull(buildPreviewDocument(address) {
                source.get(it.pathAndQuery)
            })
            val home = load(PreviewAddress.sample)
            val raw = home.markup()
            assertTrue(raw.contains("@media(min-width:520px)"))
            assertTrue(raw.contains("prefers-color-scheme:dark"))
            assertTrue(raw.contains("Pebbleglass Cove"))
            assertFalse(raw.contains("<script"))
            assertFalse(home.limited)
            val woods = load(requireNotNull(home.destination("hqpreview:page/1", true, true, false, "GET")))
            assertFalse(woods.markup().contains("Pebbleglass Cove"))
            assertTrue(woods.markup().contains("Fernbell Grove"))
            val detail = load(requireNotNull(woods.destination("hqpreview:page/3", true, true, false, "GET")))
            assertTrue(detail.markup().contains("<details><summary>What to bring</summary>"))
            val back = requireNotNull(detail.destination("hqpreview:page/0", true, true, false, "GET"))
            assertEquals("/", back.pathAndQuery)
            assertNull(back.port)
        }
    }
}
