package com.hqbot.android

import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.util.concurrent.TimeUnit

/** A TLS-only, loopback gateway. All users, tokens, profiles, files and requests below are fictional. */
class HermesGatewayTest {
    private lateinit var server: MockWebServer
    private lateinit var client: OkHttpClient
    private lateinit var base: String
    private val fixture = obj("token" to "test-access", "refresh" to "test-refresh", "provider" to "demo", "user" to "fictional")
    private val cookie = obj("cookies" to obj("hermes_session_at" to "demo"))
    private fun reply(body: String = "{}") = MockResponse().setHeader("Content-Type", "application/json").setBody(body)
    private fun recorded() = checkNotNull(server.takeRequest(3, TimeUnit.SECONDS))

    @Before fun setup() {
        val cert = HeldCertificate.Builder().commonName("localhost").addSubjectAlternativeName("localhost").build()
        val identity = HandshakeCertificates.Builder().heldCertificate(cert).build()
        val trust = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
        server = MockWebServer()
        server.useHttps(identity.sslSocketFactory(), false)
        server.start()
        base = server.url("/hq").toString()
        client = networkClient.newBuilder().sslSocketFactory(trust.sslSocketFactory(), trust.trustManager)
            .readTimeout(4, TimeUnit.SECONDS).callTimeout(6, TimeUnit.SECONDS).build()
    }
    @After fun finish() {
        client.dispatcher.cancelAll()
        client.connectionPool.evictAll()
        server.shutdown()
    }

    @Test fun downloadCopiesVerifiedChunksOnlyFromTheBoundConversation() = runBlocking {
        // MockWebServer writes HTTP/1.1 chunk headers verbatim when HTTP/2 is negotiated.
        val chunks = client.newBuilder().protocols(listOf(okhttp3.Protocol.HTTP_1_1)).build()
        val http = GatewayHttp(base, fixture, chunks) {}
        val chat = ThreadRef("ivy", "gallery id", "Gallery")
        val file = ChatMedia("Photo.pdf", "application/pdf", path = "/studio/Print proof.pdf")
        val expected = "fictional document ".repeat(40_000)
        server.enqueue(MockResponse().setChunkedBody(expected, 8129))
        val out = java.io.ByteArrayOutputStream()
        http.saveAttachment(chat, file, FILE_MB, out)
        val sent = recorded()
        assertEquals("/hq/api/fs/download", sent.requestUrl!!.encodedPath)
        assertEquals("ivy", sent.requestUrl!!.queryParameter("profile"))
        assertEquals("gallery id", sent.requestUrl!!.queryParameter("session_id"))
        assertEquals("/studio/Print proof.pdf", sent.requestUrl!!.queryParameter("path"))
        assertEquals("Bearer test-access", sent.getHeader("Authorization"))
        assertEquals(expected, out.toString("UTF-8"))
    }

    @Test fun downloadLimitAppliesToChunkedAsWellAsFixedLengthFiles() = runBlocking {
        // MockWebServer writes HTTP/1.1 chunk headers verbatim when HTTP/2 is negotiated.
        val chunks = client.newBuilder().protocols(listOf(okhttp3.Protocol.HTTP_1_1)).build()
        val http = GatewayHttp(base, fixture, chunks) {}
        for (chunked in listOf(false, true)) {
            val content = "gallery".repeat(2400)
            server.enqueue(if (chunked) MockResponse().setChunkedBody(content, 173) else MockResponse().setBody(content))
            val out = java.io.ByteArrayOutputStream()
            try {
                http.saveAttachment(ThreadRef("ivy", "gallery", "Gallery"),
                    ChatMedia("Art.txt", "text/plain", "/studio/Art.txt"), 512, out)
                fail("Exceeded size")
            } catch (e: GatewayError) { assertEquals(413, e.code) }
            assertTrue(out.size() <= 512)
            recorded()
        }
    }

    @Test fun partialOrRedirectedDownloadsNeverWriteTheirResponse() = runBlocking {
        val http = GatewayHttp(base, cookie, client) {}
        for (status in listOf(206, 302, 404)) {
            server.enqueue(MockResponse().setResponseCode(status).setHeader("Location", "/different").setBody("partial"))
            val out = java.io.ByteArrayOutputStream()
            try {
                http.saveAttachment(ThreadRef("ivy", "gallery", "Gallery"),
                    ChatMedia("Art.txt", "text/plain", "/studio/Art.txt"), 512, out)
                fail("Unexpected response")
            } catch (_: GatewayError) { assertEquals(0, out.size()) }
        }
        assertEquals(3, server.requestCount)
    }

    @Test fun passwordSignInAndCookieRotation() = runBlocking {
        server.enqueue(reply("""{"auth_required":true,"version":"fictional","auth_providers":["demo"]}"""))
        server.enqueue(reply("""{"providers":[{"name":"demo","supports_password":true}]}"""))
        server.enqueue(reply("""{"ok":true}""").addHeader("Set-Cookie", "hermes_session_at=demo; Secure; HttpOnly; Path=/hq")
            .addHeader("Set-Cookie", "unrelated=ignore; Secure; Path=/hq"))
        server.enqueue(reply("""{"user_id":"fictional","provider":"demo"}"""))
        server.enqueue(reply().addHeader("Set-Cookie", "hermes_session_at=updated; Secure; HttpOnly; Path=/hq"))
        server.enqueue(reply())
        val login = GatewayLogin(client)
        val cf = obj("accessClient" to "fixture-client", "accessSecret" to "fixture-access")
        val ways = login.inspect(base, cf)
        val auth = login.password(ways, cf, "fictional", "one-off-demo-password")
        assertFalse(auth.toString().contains("one-off-demo-password"))
        assertEquals("demo", auth.child("cookies").text("hermes_session_at"))
        assertEquals("/hq/api/status", recorded().path)
        assertEquals("/hq/api/auth/providers", recorded().path)
        val exchange = recorded()
        assertEquals("/hq/auth/password-login", exchange.path)
        assertEquals("fixture-client", exchange.getHeader("CF-Access-Client-Id"))
        assertEquals("demo", JSONObject(exchange.body.readUtf8()).text("provider"))
        assertEquals("hermes_session_at=demo", recorded().getHeader("Cookie"))
        var saved = ""
        val app = GatewayHttp(base, auth, client) { saved = it.child("cookies").text("hermes_session_at") }
        app.request("/api/status", profile = "ivy")
        app.request("/api/status", profile = "ivy")
        assertEquals("updated", saved)
        assertEquals("/hq/api/status?profile=ivy", recorded().path)
        assertEquals("hermes_session_at=updated", recorded().getHeader("Cookie"))
    }
    @Test fun redirectsAreNotFollowedAndErrorsRemainGeneric() = runBlocking {
        server.enqueue(reply("""{"error":"do not echo this"}""").setResponseCode(307).setHeader("Location", server.url("/elsewhere")))
        val http = GatewayHttp(base, fixture, client) {}
        val error = runCatching { http.request("/api/status") }.exceptionOrNull()
        assertEquals(307, (error as GatewayError).code)
        assertFalse(error.notice().contains("do not echo"))
        assertEquals(1, server.requestCount)
        http.retire()
        assertTrue(runCatching { http.request("/api/status") }.exceptionOrNull() is CancellationException)
        assertEquals(1, server.requestCount)
    }
    @Test fun accessRedirectsBelongOnlyToTheOriginalAddress() = runBlocking {
        val login = GatewayLogin(client)
        for (location in listOf("https://fictional.cloudflareaccess.com/login", "/cdn-cgi/access/login/fixture")) {
            server.enqueue(reply().setResponseCode(302).setHeader("Location", location))
            val e = runCatching { login.inspect(base, JSONObject()) }.exceptionOrNull() as GatewayError
            assertEquals(base, e.accessAddress)
            assertTrue(isTerminalError(e))
            assertTrue(e.notice().contains("Cloudflare Access"))
            assertFalse(e.notice().contains(location))
            assertEquals("/hq/api/status", recorded().path)
        }
        assertEquals(2, server.requestCount)
    }

    @Test fun unrelatedRedirectsAndPasswordRefusalsDoNotOfferAnAccessToken() = runBlocking {
        val login = GatewayLogin(client)
        server.enqueue(reply().setResponseCode(302).setHeader("Location",
            "https://notcloudflareaccess.com/?to=https://fictional.cloudflareaccess.com/cdn-cgi/access/login"))
        val moved = runCatching { login.inspect(base, JSONObject()) }.exceptionOrNull() as GatewayError
        assertNull(moved.accessAddress)
        assertEquals(302, moved.code)
        server.enqueue(reply().setResponseCode(403).setHeader("cf-ray", "example"))
        val ways = SignInWays(base, "demo", null, "")
        val error = runCatching { login.password(ways, JSONObject(), "test", "example") }.exceptionOrNull() as GatewayError
        assertNull(error.accessAddress)
        assertTrue(error.notice().contains("username and password"))
        assertEquals(2, server.requestCount)
    }

    @Test fun accessRefusalStopsRefreshAndDoesNotReplayChanges() = runBlocking {
        server.enqueue(reply().setResponseCode(401).setHeader("CF-Mitigated", "challenge"))
        val auth = fixture.copyObject().put("accessClient", "test").put("accessSecret", "example-only")
        val http = GatewayHttp(base, auth, client) { error("must not rotate") }
        val e = runCatching { http.request("/api/fixture", "POST", JSONObject()) }.exceptionOrNull() as GatewayError
        assertEquals(base, e.accessAddress)
        assertTrue(e.notice().contains("declined"))
        assertFalse(e.notice().contains("example-only"))
        assertEquals(1, server.requestCount)
    }

    @Test fun oldProvidersApiOffersAnUpdateWithNoLoginAttempt() = runBlocking {
        server.enqueue(reply("""{"auth_required":true,"auth_providers":["demo"]}"""))
        server.enqueue(reply().setResponseCode(404))
        val e = runCatching { GatewayLogin(client).inspect(base, JSONObject()) }.exceptionOrNull() as GatewayError
        assertEquals(404, e.code)
        assertTrue(e.notice().contains("Update this Hermes gateway"))
        assertEquals(2, server.requestCount)
    }

    @Test fun rotatingBearerVerifiesIdentityBeforeRetry() = runBlocking {
        server.enqueue(reply().setResponseCode(401))
        server.enqueue(reply("""{"access_token":"rotated","refresh_token":"rotated-refresh","user_id":"fictional","provider":"demo"}"""))
        server.enqueue(reply("""{"value":"verified"}"""))
        var saved = ""
        val http = GatewayHttp(base, fixture, client) { saved = it.text("token") }
        assertEquals("verified", http.request("/api/status").text("value"))
        assertEquals("rotated", saved)
        assertEquals("Bearer test-access", recorded().getHeader("Authorization"))
        assertEquals("/hq/auth/native/refresh", recorded().path)
        assertEquals("Bearer rotated", recorded().getHeader("Authorization"))
        server.enqueue(reply().setResponseCode(401))
        server.enqueue(reply("""{"access_token":"bad","refresh_token":"test","user_id":"someone-else","provider":"demo"}"""))
        assertTrue(runCatching { http.request("/api/status") }.exceptionOrNull() is GatewayError)
        assertEquals("rotated", saved)
        assertEquals(5, server.requestCount)
    }
    @Test fun rotatedBearerDoesNotResubmitAJobTrigger() = runBlocking {
        server.enqueue(reply().setResponseCode(401))
        server.enqueue(reply("""{"access_token":"rotated","refresh_token":"rotated-refresh","user_id":"fictional","provider":"demo"}"""))
        server.enqueue(reply("""{"items":[]}"""))
        val http = GatewayHttp(base, fixture, client) {}
        val failure = runCatching { http.request("/api/cron/jobs/proof/trigger", "POST", profile = "ivy") }.exceptionOrNull()
        assertEquals(401, (failure as GatewayError).code)
        assertEquals(2, server.requestCount)
        assertEquals("/hq/api/cron/jobs/proof/trigger?profile=ivy", recorded().path)
        assertEquals("/hq/auth/native/refresh", recorded().path)
        assertEquals(0, http.request("/api/cron/jobs", profile = "ivy").getJSONArray("items").length())
        assertEquals("Bearer rotated", recorded().getHeader("Authorization"))
    }
    @Test fun uploadAndDownloadRemainProfileScoped() = runBlocking {
        server.enqueue(reply("""{"saved":true}"""))
        server.enqueue(reply("fictional contents"))
        val http = GatewayHttp(base, cookie, client) {}
        http.upload("/api/upload", "../notes.txt", "hello".toByteArray(), "ivy")
        val req = recorded()
        assertEquals("/hq/api/upload?profile=ivy", req.path)
        val body = req.body.readUtf8()
        assertTrue(body.contains("filename=\"notes.txt\""))
        assertFalse(body.contains("../"))
        assertEquals("fictional contents", http.download("/api/file?path=notes", "ivy").toString(Charsets.UTF_8))
    }
    @Test fun ticketWebSocketHandshakeHistoryPostStreamAndRequest() = runBlocking {
        val calls = Channel<JSONObject>(Channel.UNLIMITED)
        val events = Channel<GatewayEvent>(Channel.UNLIMITED)
        server.enqueue(reply("""{"ticket":"test ticket"}"""))
        server.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                ws.send("""{"method":"event","params":{"type":"gateway.ready","payload":{"session_authority":false}}}""")
            }
            override fun onMessage(ws: WebSocket, text: String) {
                val message = JSONObject(text)
                calls.trySend(message)
                val method = message.text("method")
                if (method.isBlank()) return
                val body = when (method) {
                    "profiles.list" -> obj("profiles" to JSONArray().put(obj("name" to "ivy", "display_name" to "Ivy")))
                    "session.resume" -> obj("session_id" to "runtime", "stored_session_id" to "chat", "profile" to "ivy",
                        "messages" to JSONArray().put(obj("role" to "user", "content" to "Prior note")))
                    "file.attach" -> obj("attached" to true, "ref_text" to "@notes.txt")
                    "image.attach_bytes" -> obj("attached" to true, "path" to "sample.png", "mime" to "image/png")
                    "prompt.submit" -> obj("status" to "streaming")
                    else -> obj("server_requests" to true)
                }
                ws.send(obj("jsonrpc" to "2.0", "id" to message.get("id"), "result" to body).toString())
                if (method == "prompt.submit") {
                    ws.send("""{"method":"event","params":{"session_id":"runtime","seq":1,"type":"message.delta","payload":{"text":"Try "}}}""")
                    ws.send("""{"method":"approval","id":"server-1","params":{"session_id":"runtime","request_id":"review","command":"Open notes","choices":["once","deny"]}}""")
                }
            }
            override fun onClosing(ws: WebSocket, code: Int, reason: String) { ws.close(code, reason) }
        }))
        val gateway = HermesGateway("account", "ivy", GatewayHttp(base, cookie, client) {}, { listOf("ivy") },
            { events.trySend(it) }, {})
        try {
            withTimeout(11000) {
                gateway.connect()
                assertEquals("POST", recorded().method)
                val upgrade = recorded()
                assertEquals("ivy", upgrade.requestUrl!!.queryParameter("profile"))
                assertEquals("test ticket", upgrade.requestUrl!!.queryParameter("ticket"))
                assertNull(upgrade.getHeader("Authorization"))
                assertNull(upgrade.getHeader("Cookie"))
                assertEquals("client.capabilities", calls.receive().text("method"))
                assertEquals("Ivy", gateway.bots().single().name)
                assertEquals("profiles.list", calls.receive().text("method"))
                val chat = gateway.open(ThreadRef("ivy", "chat", "Studio"))
                assertEquals("Prior note", chat.rows.single().text)
                assertEquals("ivy", calls.receive().child("params").text("profile"))
                val files = listOf(FileContent(Picked("f1", "notes.txt", "text/plain", 1), byteArrayOf(1)),
                    FileContent(Picked("f2", "sample.png", "image/png", 1), byteArrayOf(2)))
                val status = gateway.post(chat, Draft("Review"), files, ModelChoice())
                assertEquals("streaming", status.status)
                assertEquals("file.attach", calls.receive().text("method"))
                assertEquals("image.attach_bytes", calls.receive().text("method"))
                val post = calls.receive().child("params")
                assertEquals("@notes.txt\n\nReview", post.text("text"))
                assertEquals("sample.png", post.rows("attachments").single().text("path"))
                val live = chat.consume(events.receive()).consume(events.receive())
                assertTrue(live.questions.single().approval)
                gateway.answer(live, live.questions.single(), "deny")
                val result = calls.receive()
                assertEquals("server-1", result.text("id"))
                assertEquals("deny", result.child("result").text("choice"))
            }
        } finally { gateway.close() }
    }
}

class AddressesTest {
    @Test fun secureHostsAndRoutedPaths() {
        assertEquals("https://hq.example.org/p", gatewayAddress("hq.example.org/p/api/status/"))
        assertEquals("wss://hq.example.org", gatewayAddress("wss://hq.example.org", true))
        listOf("http://example.org", "example.org/p?q=other", "https://user@example.org", "example.org/#route",
            "example.org/../hq", "example.org/%2e%2E", "example.org:").forEach {
            assertThrows(GatewayError::class.java) { gatewayAddress(it) }
        }
        val base = gatewayAddress("hq.example.org/p")
        val url = endpoint(base, "/api/files?path=a%2Fb&profile=other", "ivy")
        assertEquals("a/b", url.queryParameter("path"))
        assertEquals(listOf("ivy"), url.queryParameterValues("profile"))
        listOf("//elsewhere", "/a/../b", "/%2f", "/a\\b", "/a#b").forEach {
            assertThrows(GatewayError::class.java) { endpoint(base, it) }
        }
    }
    @Test fun browserLoginAcceptsOnlyTheExpectedCallback() {
        val host = "127.0.0.1:1234"
        fun callback(path: String, origin: String = host) =
            verifiedCode(listOf("GET $path HTTP/1.1", "Host: $origin"), host, "a")
        assertEquals("complete", callback("/callback?state=a&code=complete"))
        assertNull(callback("/callback?state=a&state=b&code=complete"))
        assertNull(callback("/callback?state=b&code=complete"))
        assertNull(callback("/callback?state=a&code=complete", "example.org"))
        assertNull(callback("/callback?state=a&error=canceled&code=complete"))
    }
}
