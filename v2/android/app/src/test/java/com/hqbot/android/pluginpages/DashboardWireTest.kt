package com.hqbot.android.pluginpages

import com.hqbot.android.HqApi
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DashboardWireTest {
    private val catalog = """[{"name":"folio-console","label":"Folio","entry":"dist/index.js",
        "css":"dist/main.css","version":"2","has_api":true,"tab":{"path":"/folio"}}]"""
    private val path = "/api/plugins/folio-console"
    private var roster = catalog
    private var reply = """{"profile":"ivy","rows":[]}"""
    private var live = true
    private var stopAfterCatalog = false
    private var locked = false
    private val requests = mutableListOf<String>()
    private val api = object : HqApi {
        override val demo = false
        override val profile = "default"
        override val profiles = listOf("default", "ivy")
        override val accountId = "fictional"
        override val readOnly get() = locked

        override suspend fun download(path: String, profile: String): ByteArray {
            assertEquals("ivy", profile)
            requests.add(path)
            if (path == DIRECTORY_PATH && stopAfterCatalog) live = false
            return when (path) {
                DIRECTORY_PATH -> roster
                "/dashboard-plugins/@ivy/folio-console/dist/index.js" -> "/* folio */"
                "/dashboard-plugins/@ivy/folio-console/dist/main.css" -> "/* styles */"
                else -> reply
            }.toByteArray()
        }
        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
            assertEquals("ivy", profile)
            assertEquals("print", body?.getString("name"))
            requests.add("$method $path")
            return JSONObject(reply)
        }
        override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String) = error("upload")
        override suspend fun rpc(method: String, params: JSONObject) = error("rpc")
    }
    private val page = readManifest(catalog.toByteArray(), api.pageScope(), "ivy").single()
    private val session = DashboardSession(api, page) { live }

    private fun envelope(method: String, target: String, body: String? = null) =
        JSONObject().put("kind", "fetch").put("path", target).put("method", method).put("body", body)

    private fun write() = checkNotNull(DashboardRequest.parse(page,
        envelope("PUT", "$path/name", """{"name":"print"}"""), false))

    private fun refused(call: suspend () -> Any) = runBlocking {
        try {
            call()
            fail("Expected refusal")
        } catch (_: PageProblem) { }
    }

    @Test fun theGatewaySuppliesTheOnlyProfileQuery() {
        assertEquals("$path/items?q=ink%20sample&limit=2",
            page.apiTarget("$path/items?pro%66ile=maple&q=ink%20sample&PROFILE=other&limit=2"))
        assertNull(page.apiTarget("$path/items?profile_id=maple"))
        assertNull(page.apiTarget("$path/items?accountId=maple"))
        assertNull(page.copy(hasApi = false).apiTarget(path))
    }

    @Test fun routesAreRelativeToOnePlugin() {
        for (target in listOf("https://example.org$path", "$path-other", "/api/plugins/other",
            "$path/../other", "$path/folder/%2E%2e/read", "$path/%2Fother", "$path/%252e", "$path?x=%0A",
            "$path/read#fragment", "$path//x", "//test.invalid$path", "$path/notes\\private")) {
            assertNull(target, page.apiTarget(target))
        }
        assertEquals("$path/items/1", page.apiTarget("$path/items/1"))
    }

    @Test fun writesAreObjectOnlyAndDoNotOverrideOwnership() {
        for (raw in listOf("[]", """{"details":[{"profile_id":"maple"}]}""", """{"botId":"maple"}""",
            "{}{}", "x".repeat(25_000), "[".repeat(50) + "]".repeat(50))) {
            assertNull(DashboardRequest.parse(page, envelope("POST", path, raw), false))
        }
        assertNull(DashboardRequest.parse(page, envelope("GET", path, "{}"), false))
        assertNull(DashboardRequest.parse(page, envelope("TRACE", path), false))
        assertNull(DashboardRequest.parse(page, envelope("DELETE", path), true))
    }

    @Test fun scopeIsCheckedBeforeBothAssets() = runBlocking {
        val bundle = session.load()
        assertEquals("/* folio */", bundle.code.decodeToString())
        assertEquals("/* styles */", bundle.stylesheet?.decodeToString())
        assertEquals(listOf(DIRECTORY_PATH, page.folder + page.entry, page.folder + page.css), requests)
    }

    @Test fun pageUpdateInvalidatesAnOpenReview() {
        roster = roster.replace("dist/main.css", "dist/two.css")
        refused { session.answer(write(), confirmed = true) }
        refused { session.load() }
        assertEquals(listOf(DIRECTORY_PATH, DIRECTORY_PATH), requests)
    }

    @Test fun accountSwitchWhileCheckingInstallPreventsSubmission() {
        stopAfterCatalog = true
        refused { session.answer(write(), true) }
        assertEquals(listOf(DIRECTORY_PATH), requests)
    }

    @Test fun permissionLossAndUnconfirmedWritesHaveNoPreflight() {
        refused { session.answer(write()) }
        locked = true
        refused { session.answer(write(), true) }
        assertTrue(requests.isEmpty())
    }

    @Test fun aReviewedRequestSurvivesExactlyOneActivation() {
        val change = write()
        assertEquals("ivy", JSONObject(runBlocking { session.answer(change, true) }).getString("profile"))
        refused { session.answer(change, true) }
        assertEquals(listOf(DIRECTORY_PATH, "PUT $path/name"), requests)
    }

    @Test fun wrongOwnerRepliesCannotPopulateThePage() {
        for (value in listOf("""{"profile":"maple"}""", """[{"profile":"maple"}]""", """{"plugin":"other"}""")) {
            reply = value
            refused { session.answer(checkNotNull(DashboardRequest.parse(page, envelope("GET", path), false))) }
        }
    }

    @Test fun bundledScriptsAreOnlyServedToTheirOwnDocument() = runBlocking {
        val bundle = session.load()
        fun build() = DashboardDocument(bundle, false, "") { it.toByteArray() }
        val first = build()
        val second = build()
        assertNotEquals(first.origin, second.origin)
        assertNotEquals(first.html, second.html)
        assertFalse(first.html.contains("/* folio */"))
        assertFalse(first.html.contains("/* styles */"))
        assertTrue(first.html.contains("script-src 'nonce-"))
        assertTrue(first.html.contains("data:application/javascript;base64,"))
        assertTrue(first.html.contains("connect-src 'none'"))
        assertTrue(first.html.contains("frame-src 'none'"))
        assertTrue(first.html.contains("data-hermes-profile=\"ivy\""))
    }

    @Test fun dashboardReviewRequiresNativeConfirmationAndRetiresWithItsHost() = runBlocking {
        val bridge = DashboardBridge(session, this) { live }
        val decisions = mutableListOf<Int>()
        fun ask(id: Int) {
            val post = envelope("PUT", "$path/name", """{"name":"print"}""")
            bridge.receive(JSONObject().put("id", id).put("message", post).toString()) {
                decisions.add(JSONObject(it).getJSONObject("response").getInt("status"))
            }
        }
        bridge.receive("""{"state":"ready"}""") { fail() }
        ask(1)
        ask(2)
        val pending = checkNotNull(bridge.review)
        bridge.resolve(pending, false)
        bridge.resolve(pending, true)
        assertEquals(listOf(409, 403), decisions)
        assertTrue(requests.isEmpty())
        ask(3)
        val last = checkNotNull(bridge.review)
        bridge.close()
        bridge.resolve(last, true)
        assertNull(bridge.review)
        assertTrue(requests.isEmpty())
    }
}
