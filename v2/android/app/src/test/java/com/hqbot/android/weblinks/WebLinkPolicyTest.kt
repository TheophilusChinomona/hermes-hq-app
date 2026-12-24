package com.hqbot.android.weblinks

import java.net.InetAddress
import java.net.Proxy
import okhttp3.Authenticator
import okhttp3.CookieJar
import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class WebLinkPolicyTest {
    private val origin = "https://garden.example.org"
    private val page = "$origin/field/notes".toHttpUrl()

    @Test fun approvedMetadataKeepsThePathStripsAnOrdinarySectionAndNormalizesTheHost() {
        val web = "https://GARDEN.example.org:443/field/notes#spring"
        assertEquals(page, WebLinkPolicy.metadataUrl(web))
        assertEquals("$origin/", WebLinkPolicy.metadataUrl(origin)?.toString())
        assertEquals("$origin/guide.html", WebLinkPolicy.metadataUrl("$origin/guide.html")?.toString())
        assertNull(WebLinkPolicy.metadataUrl(web, setOf("example.org")))
        assertNull(WebLinkPolicy.metadataUrl(web, setOf("garden.example.org")))
        assertEquals(page, WebLinkPolicy.metadataUrl(web, setOf("den.example.org")))
    }

    @Test fun excludesLocalReservedAmbiguousAndNumericHostsBeforeResolution() {
        val blocked = listOf(
            "localhost", "dev.localhost", "printer.local", "printer.local.", "db.internal",
            "service.lan", "display.home.arpa", "gateway.tail1234.ts.net", "gateway.tail1234.ts.net.",
            "host.test", "host.invalid", "host.example", "host.onion", "host.i2p", "host.localdomain",
            "lab.nip.io", "a.sslip.io", "intranet", "127.0.0.1", "127.1", "2130706433",
            "0x7f.1", "0177.0.0.1", "[::1]", "[::ffff:127.0.0.1]", "169.254.169.254",
            "192.0.2.1", "100.64.0.1", "garden..example.org", ".garden.example.org", "garden.example.org.",
            "garden%2eexample.org", "xn--bcher-kva.example.org", "user@garden.example.org",
            "@garden.example.org", "garden.example.org:8080", "garden.example.org:443@localhost",
        )
        blocked.forEach { host ->
            assertNull(host, WebLinkPolicy.metadataUrl("https://$host/notes"))
        }
        assertNull(WebLinkPolicy.metadataUrl("http://garden.example.org/notes"))
        assertNull(WebLinkPolicy.metadataUrl("file:///garden.html"))
    }

    @Test fun privateLinksTrackingAndOneTimeActionsNeverProduceMetadataUrls() {
        val paths = listOf(
            "/?view=sample", "/notes?", "/notes?%74oken=sample", "/news#access_token=sample",
            "/notes#session", "/notes#reset-password", "/ServiceLogin", "/sign-in", "/SIGN_IN",
            "/logout", "/o/oauth2/auth", "/auth/continue", "/callback", "/confirm/item", "/verify",
            "/reset-password/sample", "/activate", "/invite/sample", "/share/sample", "/s/sample",
            "/magic-link/sample", "/token/sample", "/link;session=sample", "/session/sample",
            "/access-key/sample", "/api-key/sample", "/key/sample", "/payment/sample", "/checkoutnow",
            "/activity/approve/sample", "/agreements/approve", "/cgi-bin/webscr", "/webhooks/sample",
            "/nested/%61uth/start", "/nested/%2561uth/start", "/nested%2fprivate", "/%2e%2e/notes",
            "/a/../notes", "/foo%5cbar", "/.%2Fdocs", "/.hidden", "//external", "/a%00b",
            "/mail%40example.org", "/abcdefghijklmnopqrstuvwxy", "/feedfacedeadbeef",
            "/samples/01234567-89ab-cdef-0123-456789abcdef", "/image.png", "/sample.svg", "/tracking.js",
        )
        paths.forEach { assertNull(it, WebLinkPolicy.metadataUrl(origin + it)) }
        listOf(
            "https://accounts.example.org/notes", "https://login.example.org/notes",
            "https://app.link.com/activity/approve/sample", "https://www.paypal.com/checkoutnow",
            "https://github.com/sample/garden/pull/7", "https://linear.app/sample/issue/GD-7",
            "https://docs.google.com/document/d/sample", "https://accounts.google.com/",
        ).forEach { assertNull(it, WebLinkPolicy.metadataUrl(it)) }
    }

    @Test fun titleAndSpokenFallbackOmitProtectedDetails() {
        val protected = checkNotNull(WebLinks.card("$origin/reset-password/sample?key=sample", WebLinkSource.CompletedReply))
        assertEquals("garden.example.org…", protected.fallback)
        assertEquals("Link, garden.example.org…", protected.caption().spoken)
        assertFalse(protected.inlineText.contains("sample"))
        assertTrue(protected.url.endsWith("?key=sample"))
    }

    @Test fun eachRedirectIsAnIndependentlyAdmittedSameOriginAddress() {
        assertEquals("$origin/field/next", WebLinkPolicy.redirect(page, "next")?.toString())
        assertEquals("$origin/notes", WebLinkPolicy.redirect(page, "/notes#part")?.toString())
        assertEquals("$origin/notes", WebLinkPolicy.redirect(page, "$origin/notes")?.toString())
        val blocked = listOf(
            "http://garden.example.org/next", "https://other.example.org/notes", "//other.example.org/notes",
            "https://127.0.0.1/notes", "https://printer.local/notes", "https://garden.example.org:8443/notes",
            "https://user@garden.example.org/notes", "///ambiguous", "javascript:alert(1)", "file:///page",
            "/next?view=sample", "/next#token=sample", "/login", "/verify/sample", "/a/../notes", "../next",
            "/%2fnext", "/%2561uth", "/a\\b", "\n/next", "", "x".repeat(2049),
        )
        blocked.forEach { assertNull(it, WebLinkPolicy.redirect(page, it)) }
        assertNull(WebLinkPolicy.redirect(page, "/notes", setOf(page.host)))
    }

    private fun v4(a: Int, b: Int = 0, c: Int = 0, d: Int = 0): ByteArray =
        byteArrayOf(a.toByte(), b.toByte(), c.toByte(), d.toByte())

    private fun v6(vararg bytes: Int): ByteArray = ByteArray(16) { (bytes.getOrNull(it) ?: 0).toByte() }

    @Test fun specialV4AndV6SpaceIsNeverEligible() {
        listOf(
            v4(0), v4(10), v4(100, 64), v4(100, 127), v4(127), v4(169, 254), v4(172, 16),
            v4(172, 31), v4(192, 0, 0), v4(192, 0, 2), v4(192, 88, 99), v4(192, 168),
            v4(198, 18), v4(198, 19), v4(198, 51, 100), v4(203, 0, 113), v4(224), v4(255),
            v6(), v6(0xfc), v6(0xfd), v6(0xfe, 0x80), v6(0xff), v6(0, 0x64, 0xff, 0x9b),
            v6(0x20, 1, 0), v6(0x20, 1, 0x0d, 0xb8), v6(0x20, 2), v6(0x3f, 0xff, 0x0f),
            v6(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 10, 0, 0, 1),
            v6(0x26, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x5e, 0xfe, 10), ByteArray(5),
        ).forEach { assertFalse(PreviewDns.publicAddress(it)) }
        listOf(v4(100, 63), v4(100, 128), v4(172, 15), v4(172, 32), v6(0x26, 0x10)).forEach {
            assertTrue(PreviewDns.publicAddress(it))
        }
    }

    @Test fun actualResolverRejectsMixedAnswersRebindingAndUnverifiedPeers() {
        val first = InetAddress.getByAddress(v4(100, 63))
        val second = InetAddress.getByAddress(v6(0x26, 0x10))
        val blocked = InetAddress.getByAddress(v4(10))
        var answers = listOf(first, first, second)
        var lookups = 0
        val resolver = PreviewDns(page.host, object : Dns {
            override fun lookup(hostname: String): List<InetAddress> {
                lookups++
                assertEquals("garden.example.org.", hostname)
                return answers
            }
        })
        assertFalse(resolver.accepts(first, first))
        assertEquals(listOf(first, second), resolver.lookup(page.host))
        assertTrue(resolver.accepts(first, first))
        assertFalse(resolver.accepts(first, second))
        assertFalse(resolver.accepts(null, null))
        answers = listOf(second)
        resolver.lookup(page.host)
        assertFalse(resolver.accepts(first, first))
        assertTrue(resolver.accepts(second, second))
        answers = listOf(first, blocked)
        refused { resolver.lookup(page.host) }
        assertFalse(resolver.accepts(second, second))
        answers = emptyList()
        refused { resolver.lookup(page.host) }
        refused { resolver.lookup("other.example.org") }
        assertEquals(4, lookups)
    }

    @Test fun clientAndRequestCannotShareBrowserOrGatewayState() {
        val client = WebLinkTransport.isolatedClient()
        assertSame(CookieJar.NO_COOKIES, client.cookieJar)
        assertSame(Authenticator.NONE, client.authenticator)
        assertSame(Authenticator.NONE, client.proxyAuthenticator)
        assertSame(Proxy.NO_PROXY, client.proxy)
        assertNull(client.cache)
        assertFalse(client.followRedirects)
        assertFalse(client.followSslRedirects)
        assertFalse(client.retryOnConnectionFailure)
        assertEquals(listOf(Protocol.HTTP_1_1), client.protocols)
        assertEquals(5_000, client.callTimeoutMillis)
        assertEquals(3, client.dispatcher.maxRequests)
        assertEquals(2, client.dispatcher.maxRequestsPerHost)
        val request = WebLinkTransport.pageRequest(page)
        assertEquals("GET", request.method)
        assertEquals("identity", request.header("Accept-Encoding"))
        assertEquals("no-store", request.header("Cache-Control"))
        assertEquals("close", request.header("Connection"))
        val bridged = request.newBuilder().header("Host", page.host).build()
        assertTrue(WebLinkTransport.permittedRequest(bridged, page))
        assertTrue(WebLinkTransport.permittedRequest(bridged.newBuilder().header("User-Agent", "okhttp/4.12.0").build(), page))
        assertFalse(WebLinkTransport.permittedRequest(bridged.newBuilder().header("User-Agent", "Sample device").build(), page))
        assertFalse(WebLinkTransport.permittedRequest(bridged.newBuilder().removeHeader("Cache-Control").build(), page))
        for (name in listOf("Cookie", "Authorization", "Proxy-Authorization", "Referer", "Origin", "X-Profile", "X-Session")) {
            assertNull(request.header(name))
            assertFalse(WebLinkTransport.permittedRequest(bridged.newBuilder().addHeader(name, "sample").build(), page))
        }
        assertFalse(WebLinkTransport.permittedRequest(bridged.newBuilder().header("Host", "other.example.org").build(), page))
        assertFalse(WebLinkTransport.permittedRequest(bridged.newBuilder().addHeader("Accept", "image/*").build(), page))
    }

    @Test fun onlyHtmlAndUnambiguousRedirectHeadersAreRead() {
        fun response(code: Int = 200) = Response.Builder()
            .request(WebLinkTransport.pageRequest(page)).code(code).message("Fixture")
            .protocol(Protocol.HTTP_1_1).body("<title>Garden notes</title>".toResponseBody())
        fun read(builder: Response.Builder) = builder.build().use { WebLinkTransport.readResponse(it) }
        val valid = read(response().header("Content-Type", "text/html; charset=utf-8"))
        assertTrue(valid is PreviewResponse.Html)
        assertEquals("/next", (read(response(307).header("Location", "/next")) as PreviewResponse.Redirect).location)
        refused { read(response(302).addHeader("Location", "/first").addHeader("Location", "/second")) }
        refused { read(response(302)) }
        refused { read(response(401).header("Content-Type", "text/html")) }
        refused { read(response().header("Content-Type", "image/png")) }
        refused { read(response().header("Content-Type", "text/html").addHeader("Content-Type", "text/plain")) }
        refused { read(response().header("Content-Type", "text/html").header("Content-Encoding", "gzip")) }
        refused { read(response().header("Content-Type", "text/html").header("Content-Disposition", "attachment")) }
    }

    private fun refused(block: () -> Unit) {
        try {
            block()
            fail("Expected the preview to be refused")
        } catch (_: PreviewRefused) {
            // The policy refuses the operation without including the address in an error.
        }
    }
}
