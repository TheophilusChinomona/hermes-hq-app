package com.hqbot.android

import com.hqbot.android.cloud.challenge
import kotlinx.coroutines.*
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.net.Socket

@OptIn(ExperimentalCoroutinesApi::class)
class CloudHostTest {
    private class Memory : LocalStore {
        val records = mutableMapOf<String, JSONObject>()
        override fun read(key: String) = records[key]
        override fun write(key: String, data: JSONObject) { records[key] = data }
        override fun remove(key: String) { records.remove(key) }
        override fun removeAccount(account: String) = error("unexpected")
        override fun removeHistory(account: String, legacy: Collection<String>) = error("unexpected")
    }

    @Test fun portalStorageRejectsConcurrentRotationAndLeavesDashboardAndOtherBotsAlone() = runBlocking {
        val store = Memory()
        val login = obj("provider" to "example")
        store.write("fiction/login", login)
        var current = true
        val a = PortalVault(store, "fiction", "a") { current }
        val b = PortalVault(store, "fiction", "b") { current }
        val first = obj("revision" to "first")
        assertTrue(a.replace("a", null, first))
        first.put("revision", "outside")
        a.read("a")?.put("revision", "copy")
        assertEquals("first", a.read("a")?.text("revision"))
        assertNull(b.read("b"))
        assertTrue(runCatching { a.read("b") }.isFailure)
        val writes = List(12) { index -> async(Dispatchers.Default) {
            a.replace("a", "first", obj("revision" to "next-" + index))
        } }.awaitAll()
        assertEquals(1, writes.count { it })
        assertFalse(a.replace("a", "first", null))
        val latest = a.read("a")!!.text("revision")
        current = false
        assertTrue(runCatching { a.replace("a", latest, null) }.isFailure)
        current = true
        assertTrue(a.replace("a", latest, null))
        assertEquals(mapOf("fiction/login" to login), store.records)
    }

    private val base = "https://hq-fictional-atlas.agents.nousresearch.com"
    private val paths = mutableListOf<String>()
    private var launched: HttpUrl? = null
    private val sent = mutableListOf<Request>()
    private var token = JSONObject()

    /** Application interceptor is terminal. The only socket opened is the OS-assigned local callback. */
    private suspend fun connect(me: String, native: Boolean = true): JSONObject {
        val transport = networkClient.newBuilder().addInterceptor { chain ->
            val request = chain.request()
            val path = request.url.encodedPath
            paths.add(path)
            sent.add(request)
            val response = when (path) {
                "/api/status" -> obj("auth_required" to true, "auth_providers" to org.json.JSONArray(listOf("nous")),
                    "auth_flows" to org.json.JSONArray(if (native) listOf("native_pkce") else emptyList()))
                "/auth/native/token" -> {
                    val buffer = Buffer()
                    request.body!!.writeTo(buffer)
                    token = JSONObject(buffer.readUtf8())
                    obj("provider" to "nous", "user_id" to "fiction", "access_token" to "sample-1", "refresh_token" to "sample-2")
                }
                "/api/auth/me" -> JSONObject(me)
                else -> throw java.io.IOException("Unexpected request")
            }
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                .body(response.toString().toResponseBody()).build()
        }.build()
        Dispatchers.setMain(Dispatchers.Default)
        try {
            return withTimeout(8000) {
                GatewayLogin(transport).cloud(base) { url ->
                    val auth = url.toHttpUrl()
                    launched = auth
                    val redirect = auth.queryParameter("redirect_uri")!!.toHttpUrl()
                    check(redirect.host == "127.0.0.1" && redirect.encodedPath == "/callback")
                    val state = auth.queryParameter("state")!!
                    Socket("127.0.0.1", redirect.port).use { socket ->
                        val request = "GET /callback?code=sample-grant&state=$state HTTP/1.1\r\n" +
                            "Host: 127.0.0.1:" + redirect.port + "\r\nConnection: close\r\n\r\n"
                        socket.getOutputStream().write(request.toByteArray())
                    }
                }
            }
        } finally { Dispatchers.resetMain() }
    }

    @Test fun hostedDashboardUsesFreshVerifierAndNeverSharesPortalCredentials() = runBlocking {
        val user = connect("""{"provider":"nous","user_id":"fiction"}""")
        assertEquals("fiction", user.text("user"))
        assertEquals("sample-2", user.text("refresh"))
        assertEquals(listOf("/api/status", "/auth/native/token", "/api/auth/me"), paths)
        assertEquals("nous", launched!!.queryParameter("provider"))
        assertEquals("S256", launched!!.queryParameter("code_challenge_method"))
        assertEquals(challenge(token.text("code_verifier")), launched!!.queryParameter("code_challenge"))
        assertEquals("sample-grant", token.text("code"))
        assertEquals(2, token.length())
        assertTrue(sent.all { it.header("Cookie") == null && it.url.toString().startsWith(base + "/") })
        assertTrue(sent.take(2).all { it.header("Authorization") == null })
        assertEquals("Bearer sample-1", sent.last().header("Authorization"))
    }

    @Test fun aMissingOrMismatchedDashboardUserIsNeverAdopted() = runBlocking {
        for (me in listOf("{}", """{"user_id":"other"}""", """{"user_id":"fiction","provider":"other"}""")) {
            assertTrue(runCatching { connect(me) }.exceptionOrNull() is GatewayError)
        }
    }

    @Test fun cloudWithoutNativeLoginDoesNotLaunchBrowser() = runBlocking {
        assertTrue(runCatching { connect("{}", false) }.exceptionOrNull() is GatewayError)
        assertEquals(listOf("/api/status"), paths)
        assertNull(launched)
    }
}
