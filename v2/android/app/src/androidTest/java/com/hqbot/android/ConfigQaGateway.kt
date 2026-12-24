package com.hqbot.android

import com.hqbot.android.work.TASKS
import okhttp3.HttpUrl
import okhttp3.WebSocket
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject

private const val CONFIG_QA_CONFIG = "/api/config"
private const val CONFIG_QA_FOLDERS = "/api/fs/list"
private const val CONFIG_QA_TASK_SETTINGS = "$TASKS/settings"

internal enum class ConfigQaResult { SAVED, CONFLICT, REFUSED, NOT_APPLIED }

/** One dispatcher per test. Mutations are armed at the final confirmation, never at edit
 * time. A failed, duplicate, out-of-order or wrong-Bot request fails the test even if
 * the UI treats the response as an optional read or recovers at the next refresh. */
internal class ConfigQaGateway(private val port: Int) {
    private val records = mapOf("default" to configQaRecord(false), "ivy" to configQaRecord(true))
    private val schema = configQaSchema()
    private val defaults = obj("agent" to obj("clarify_timeout" to 60))
    private val issues = obj("issues" to JSONArray().put(obj("message" to "Review studio defaults",
        "hint" to "New chats use these settings.", "severity" to "info")))
    private val turns = ConfigQaTurns()
    private val observations = ConfigQaReadbacks()
    private data class Call(val method: String, val route: String, val bot: String,
                            val respond: (RecordedRequest) -> MockResponse)
    private val pending = ArrayDeque<Call>()
    private var failure: String? = null
    private var taskChange: Pair<Boolean, Boolean>? = null
    private val tasks = obj("enabled" to true, "capture" to "ask", "quiet_start" to "21:30", "prep_per_day" to 0)
    private var disconnected = false
    private var listReads = 0
    private var archiveRows = false
    private var archived = false

    private fun json(body: JSONObject) = MockResponse().setHeader("Content-Type", "application/json").setBody(body.toString())
    private fun refused(code: Int) = MockResponse().setResponseCode(code)

    @Synchronized fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun settled(): Boolean {
        checkRequests()
        return pending.isEmpty() && taskChange == null && turns.idle
    }

    @Synchronized fun verify() {
        check(settled()) { "Missing reviewed operation: ${expected()}" }
        observations.verify()
    }

    @Synchronized fun requireLoopback(url: HttpUrl) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port) {
            failure = "Unexpected destination in the configuration fixture"
            error("Blocked a non-fixture request")
        }
    }

    private fun read(bot: String, tail: String = "", response: () -> MockResponse) {
        pending.addLast(Call("GET", CONFIG_QA_CONFIG + tail, bot) { response() })
    }

    private fun book(bot: String) {
        read(bot) { json(records.getValue(bot)) }
        read(bot, "/schema") { json(schema) }
        read(bot, "/defaults") { json(defaults) }
        read(bot, "/issues") { json(issues) }
    }

    @Synchronized fun load(bot: String = "default", offline: Boolean = false) {
        verify()
        if (offline) read(bot) { refused(503) } else book(bot)
    }

    @Synchronized fun disconnect() {
        verify()
        disconnected = true
    }

    @Synchronized fun reconnect() {
        check(disconnected)
        load()
        disconnected = false
    }

    @Synchronized fun changeElsewhere(bot: String, delta: JSONObject) {
        verify()
        configQaMerge(records.getValue(bot), delta)
    }

    @Synchronized fun saving(bot: String, changes: List<ConfigQaEdit>, result: ConfigQaResult) {
        verify()
        book(bot) // Re-read the schema and the original leaves after review.
        if (result == ConfigQaResult.CONFLICT) return
        write(bot, configQaPatch(changes), result)
        if (result != ConfigQaResult.REFUSED) read(bot) { json(records.getValue(bot)) }
        if (result == ConfigQaResult.SAVED) book(bot) // A separate reload follows verification.
    }

    private fun write(bot: String, patch: JSONObject, result: ConfigQaResult) {
        pending.addLast(Call("PUT", CONFIG_QA_CONFIG, bot) { request ->
            val actual = JSONObject(request.body.clone().readUtf8())
            configQaExact(actual, obj("config" to patch))
            if (result == ConfigQaResult.SAVED) configQaMerge(records.getValue(bot), actual.getJSONObject("config"))
            if (result == ConfigQaResult.REFUSED) refused(503) else json(obj("ok" to true))
        })
    }

    @Synchronized fun loadArchive() {
        verify()
        read("default") { json(records.getValue("default")) }
    }

    @Synchronized fun archive(on: Boolean, days: Int, stale: Boolean = false) {
        loadArchive()
        if (stale) return
        write("default", obj("sessions" to obj("auto_archive" to on, "auto_archive_days" to days)), ConfigQaResult.SAVED)
        read("default") { json(records.getValue("default")) }
    }

    @Synchronized fun readbacks(history: Boolean) {
        verify()
        val record = records.getValue("default")
        if (history) observations.history(record) else observations.projects(record)
    }

    @Synchronized fun seedSessionPair() {
        verify()
        check(!records.getValue("default").getJSONObject("sessions").getBoolean("auto_archive"))
        archiveRows = true
    }

    @Synchronized fun showAgedSessions() {
        verify()
        check(archiveRows)
        val policy = records.getValue("default").getJSONObject("sessions")
        check(policy.getBoolean("auto_archive") && policy.getInt("auto_archive_days") == 14)
        archived = true
    }

    // Supply the same two rows on either side of the fictional gateway's archive run.
    // The device is responsible for displaying the correct lists, not aging the records.
    private fun sessions(request: RecordedRequest, route: String): MockResponse? {
        val url = checkNotNull(request.requestUrl)
        val active = if (archived) 1600000000L else timeNow() / 1000
        val loose = obj("id" to "shelved", "profile" to "default", "title" to "Paper palette",
            "last_active" to active, "archived" to archived, "pinned" to false)
        if (route == "/api/profiles/sessions/sidebar") {
            val rows = JSONArray().put(obj("id" to "room", "profile" to "default", "title" to "Gallery plans"))
                .put(obj("id" to "kept", "title" to "Pinned palette", "profile" to "default",
                    "last_active" to active, "pinned" to true))
            if (!archived) rows.put(loose)
            return json(obj("recents" to obj("sessions" to rows)))
        }
        if (url.queryParameter("archived") != "only") return null
        require(url.queryParameter("profile") == "all")
        return json(obj("sessions" to JSONArray().apply { if (archived) put(loose) }))
    }

    @Synchronized fun folder(path: String, exists: Boolean) {
        verify()
        pending.addLast(Call("GET", CONFIG_QA_FOLDERS, "default") { request ->
            val url = checkNotNull(request.requestUrl)
            require(url.querySize == 2 && url.queryParameter("path") == path)
            if (exists) json(obj("path" to path, "entries" to JSONArray())) else refused(404)
        })
    }

    @Synchronized fun newChat(words: String, input: String, cwd: String?, picture: ByteArray?): String {
        verify()
        if (cwd != null) folder(cwd, true)
        if (picture != null) {
            val agent = records.getValue("default").getJSONObject("agent")
            check(agent.getString("image_input_mode") == "native" && agent.getInt("clarify_timeout") == 0)
        }
        val usual = records.getValue("default").getJSONObject("terminal").getString("cwd")
        return turns.expect(words, input, cwd, picture, usual)
    }

    @Synchronized fun expectTasks(enabled: Boolean, refused: Boolean = false) {
        verify()
        check(tasks.getBoolean("enabled") != enabled)
        taskChange = enabled to refused
    }

    @Synchronized fun taskReads() = listReads

    private fun tasks(request: RecordedRequest, route: String): MockResponse {
        require(request.requestUrl?.encodedQuery == "profile=default")
        if (route == TASKS) {
            require(request.method == "GET")
            listReads++
            return json(obj("tasks" to JSONArray().put(obj("id" to "mount", "rev" to 7, "who" to "me",
                "title" to "Mount the paper swatches", "section" to "gallery", "status" to "open")),
                "settings" to tasks, "sections" to JSONArray().put(obj("id" to "gallery", "name" to "Print room"))))
        }
        if (request.method == "GET") return json(tasks)
        require(request.method == "PUT")
        val (enabled, reject) = checkNotNull(taskChange)
        val body = JSONObject(request.body.clone().readUtf8())
        require(body.opt("enabled") == enabled)
        // A shared switch may patch only enabled or send the current settings with
        // that one change. Never accept a reset of another field or an unknown key.
        if (body.length() != 1) configQaExact(body, tasks.copyObject().put("enabled", enabled))
        taskChange = null
        if (reject) return refused(503)
        tasks.put("enabled", enabled)
        return json(tasks)
    }

    private fun expected() = pending.firstOrNull()?.let { "${it.method} ${it.route} @${it.bot}" }
        ?: if (taskChange != null) "reviewed Tasks change" else turns.waiting

    private fun reject(what: String, cause: Exception) {
        val where = cause.stackTrace.firstOrNull { it.fileName?.startsWith("ConfigQa") == true }
        failure = failure ?: "Rejected $what at ${where?.fileName}:${where?.lineNumber}, " +
            "expected ${expected()}"
    }

    @Synchronized fun http(request: RecordedRequest, route: String, signedIn: Boolean): MockResponse? {
        // A cold launch cannot establish a session. Keep all attempted settings
        // operations subject to the normal request checks, including unexpected PUTs.
        if (disconnected && (route == "/api/auth/ws-ticket" || route == "/api/ws" ||
                request.method == "GET" && !route.startsWith(CONFIG_QA_CONFIG))) return refused(503)
        val archive = archiveRows && route in setOf("/api/profiles/sessions/sidebar", "/api/profiles/sessions")
        val config = route == CONFIG_QA_CONFIG || route.startsWith("$CONFIG_QA_CONFIG/")
        val task = route == TASKS || route == CONFIG_QA_TASK_SETTINGS
        val readback = observations.handles(route)
        if (!archive && !config && !task && !readback && route != CONFIG_QA_FOLDERS) {
            if (request.method == "GET" || route in setOf("/auth/password-login", "/api/auth/ws-ticket")) return null
        }
        return try {
            require(signedIn)
            if (request.method == "GET") require(request.bodySize == 0L)
            when {
                readback -> {
                    require(request.method == "GET")
                    json(observations.read(checkNotNull(request.requestUrl)))
                }
                archive -> {
                    require(request.method == "GET")
                    sessions(request, route)
                }
                task -> tasks(request, route)
                else -> {
                    val call = pending.first()
                    val url = checkNotNull(request.requestUrl)
                    require(call.method == request.method && call.route == route)
                    require(url.queryParameterValues("profile") == listOf(call.bot))
                    require(route == CONFIG_QA_FOLDERS || url.querySize == 1)
                    call.respond(request).also { pending.removeFirst() }
                }
            }
        } catch (e: Exception) {
            reject("${request.method} $route", e)
            refused(409)
        }
    }

    @Synchronized fun rpc(socket: WebSocket, rpc: JSONObject): Boolean {
        val method = rpc.text("method")
        val answer = try {
            require(pending.isEmpty() || method !in setOf("session.create", "image.attach_bytes", "prompt.submit"))
            val params = rpc.child("params")
            observations.rpc(method, params) ?: turns.respond(method, params) ?: return false
        } catch (e: Exception) {
            reject(method, e)
            socket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "error" to obj("code" to 409)).toString())
            return true
        }
        socket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to answer).toString())
        return true
    }
}
