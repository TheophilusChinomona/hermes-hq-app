package com.hqbot.android

import com.hqbot.android.browserprefs.BrowserGateway
import com.hqbot.android.browserprefs.BrowserScope
import com.hqbot.android.devpreview.PreviewFile
import com.hqbot.android.devpreview.PreviewSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*

/** Installed for a single case on GatewayDeviceTest's existing HTTPS server. No fallback routes. */
internal class MobileBrowserLoopback(private val client: OkHttpClient, val port: Int) {
    private val base = "https://127.0.0.1:$port"
    private val plugin = "/api/plugins/hermes-hq-browser"
    private val scope = BrowserScope("studio", "default", listOf("default", "ivy", "herald"), demo = false)
    private var failure: Throwable? = null
    private val reads = mutableListOf<Pair<String, String>>()
    private val writes = mutableListOf<String>()
    private var realProfile = true
    @Volatile var privateUrls = true
    @Volatile var cloudReport = false
    @Volatile var preview: ((String) -> MockResponse)? = null

    @Synchronized fun dispatch(request: RecordedRequest): MockResponse = try {
        val url = checkNotNull(request.requestUrl)
        val path = url.encodedPath
        val serve = preview
        if (serve != null) {
            check(request.method == "GET" && request.bodySize == 0L)
            serve(request.path.orEmpty())
        } else {
            val bot = checkNotNull(url.queryParameter("profile"))
            check(url.querySize == 1 && bot in scope.bots)
            val record = when (request.method) {
                "GET" -> {
                    check(request.bodySize == 0L)
                    reads.add(path to bot)
                    report(path, bot)
                }
                "PUT" -> {
                    check(!cloudReport && path == "/api/config" && bot == "ivy")
                    val body = JSONObject(request.body.clone().readUtf8())
                    val config = body.getJSONObject("config")
                    val change = config.getJSONObject("browser")
                    check(body.length() == 1 && config.length() == 1 && change.length() == 1)
                    check(change.opt("use_real_profile") == false)
                    writes.add(bot)
                    realProfile = false
                    obj("ok" to true, "profile" to bot)
                }
                else -> error("Unexpected browser method")
            }
            MockResponse().setHeader("Content-Type", "application/json").setBody(record.toString())
        }
    } catch (error: Throwable) {
        if (failure == null) failure = error
        MockResponse().setResponseCode(400)
    }

    private fun report(path: String, bot: String): JSONObject = when (path) {
        "$plugin/health" -> {
            check(bot == "default")
            obj("installed" to true, "protocol" to 3, "features" to obj("control" to true,
                "choice" to true, "cloud" to cloudReport, "cloud_all" to cloudReport))
        }
        "$plugin/cloud" -> {
            check(cloudReport && bot == "default")
            obj("schema" to "hermes-hq-browser.cloud.v1", "key_set" to true, "all" to true,
                "skipped" to JSONArray(listOf("herald", "herald", "unlisted")))
        }
        "$plugin/choice" -> obj("schema" to "hermes-hq-browser.choice.v1", "profile" to bot,
            "mode" to if (cloudReport && bot == "default") "cloud" else "own",
            "changeable" to (bot == "ivy"), "blocked" to "no_browser".takeIf { bot == "herald" })
        "/api/config" -> obj("profile" to bot, "security" to obj("allow_private_urls" to false),
            "browser" to obj("use_real_profile" to (!cloudReport && realProfile),
                "allow_private_urls" to privateUrls, "auto_local_for_private_urls" to true,
                "cdp_url" to if (bot == "ivy") "http://localhost:$port" else ""))
        "/api/config/schema" -> obj("profile" to bot, "fields" to obj(
            "browser.use_real_profile" to obj("type" to "boolean"),
            "browser.allow_private_urls" to obj("type" to "boolean")))
        "/api/status" -> obj("profile" to bot)
        else -> error("Unexpected browser route")
    }

    private fun fetch(path: String, method: String, body: JSONObject?, bot: String? = null): PreviewFile? {
        val url = endpoint(base, path, bot)
        check(url.isHttps && url.host == "127.0.0.1" && url.port == port && !client.followRedirects)
        val payload = body?.toString()?.toRequestBody("application/json".toMediaType())
        val request = Request.Builder().url(url).method(method, payload).build()
        return client.newCall(request).execute().use { response ->
            if (response.code != 200) return@use null
            PreviewFile(checkNotNull(response.header("Content-Type")), checkNotNull(response.body).bytes())
        }
    }

    fun source(onClose: () -> Unit) = object : PreviewSource {
        private var closed = false
        override fun get(pathAndQuery: String): PreviewFile? {
            check(!closed && preview != null)
            return fetch(pathAndQuery, "GET", null)
        }
        override fun close() {
            check(!closed)
            closed = true
            onClose()
        }
    }

    fun settings() = BrowserGateway(scope, { scope }) { path, method, body, owner ->
        withContext(Dispatchers.IO) {
            val file = checkNotNull(fetch(path, method, body, owner))
            JSONObject(file.bytes.decodeToString())
        }
    }

    @Synchronized fun verifyReads(vararg owners: String) {
        checkRequests()
        val expected = owners.flatMap { owner ->
            val perBot = listOf("/api/config", "/api/config/schema", "/api/status", "$plugin/choice")
            perBot.map { it to owner } + listOf("$plugin/health" to "default") +
                if (cloudReport) listOf("$plugin/cloud" to "default") else emptyList()
        }
        assertEquals(expected.groupingBy { it }.eachCount(), reads.groupingBy { it }.eachCount())
    }

    @Synchronized fun verifyWrites(vararg owners: String) {
        checkRequests()
        assertEquals(owners.toList(), writes)
    }

    @Synchronized fun checkRequests() {
        failure?.let { throw AssertionError("Unexpected browser fixture request", it) }
    }
}
