package com.hqbot.android

import okhttp3.HttpUrl
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.util.IdentityHashMap

internal enum class InsightsQaCase(val owner: String = "default") {
    LIVE, RUNS, RUN_RETRY("ivy"), RESTART("ivy"), RESTART_RECOVERY, UPDATE("ivy"),
    USAGE, PARTIAL("ivy"), STARS, STAR_RETRY("ivy"), CLAUDE, CODEX("ivy"), IMPORT_RECOVERY("ivy")
}

/**
 * One instance per GatewayDeviceTest. The ordinary fixture owns sign-in and issues the
 * cookie. Bind each WS listener to its own authenticated upgrade, even when both Bots
 * are connected. RecordedRequest only supplies the path and query, never the origin.
 */
internal class InsightsQaGateway(
    val scenario: InsightsQaCase,
    private val port: Int,
    private val maple: JSONObject,
    private val room: JSONObject,
) {
    val owner = scenario.owner
    private val tree = scenario in setOf(InsightsQaCase.LIVE, InsightsQaCase.RUNS, InsightsQaCase.RUN_RETRY)
    private val visits = mutableMapOf<String, Int>()
    @Volatile var complete = false
    @Synchronized fun reads() = visits.toMap()
    private fun helpers(profile: String, input: JSONObject): JSONObject {
        require(input.keys().asSequence().all { it == "profile" })
        visits[profile] = visits.getOrDefault(profile, 0) + 1
        val active = JSONArray()
        fun record(id: String, parent: String?, sid: String, goal: String, tools: Int) =
            obj("subagent_id" to id, "parent_id" to parent, "owner_agent_session_id" to sid,
                "model" to "paper", "started_at" to 1800000000, "goal" to goal,
                "status" to if (complete) "done" else "running", "tool_count" to tools)
        // Some gateways report the same worker through several profiles.
        active.put(record("printed", "booklet", "ivy-room", "Print the covers", 2))
        if (profile == "ivy") active.put(record("booklet", null, "ivy-room", "Review the booklet", 3))
        else active.put(record("cotton", null, "room", "Select the paper", 1))
        return obj("active" to active, "paused" to false)
    }
    val home = if (owner == "ivy") "ivy-room" else "room"
    val name = if (owner == "ivy") "Ivy" else "Maple"
    val note = if (owner == "ivy") "Saved folding instructions" else "Saved studio note"
    private val tickets = mutableSetOf<String>()
    private val sockets = IdentityHashMap<WebSocketListener, String>()
    private val ivy = obj("name" to "ivy", "display_name" to "Ivy", "canonical_session" to obj("id" to "ivy-room"))
    private val ivyRoom = obj("id" to "ivy-room", "title" to "Paper models", "profile" to "ivy")
    private val ivyHistory = JSONArray().put(obj("row_id" to 1, "role" to "user", "content" to "Saved folding instructions"))
    @Volatile var rosters = 0
        private set
    @Volatile var homeReads = 0
        private set
    @Volatile var archiveReads = 0
        private set
    @Volatile var archiveOpens = 0
        private set
    val source = when (scenario) {
        InsightsQaCase.CLAUDE -> InsightsQaSource.CLAUDE
        InsightsQaCase.CODEX, InsightsQaCase.IMPORT_RECOVERY -> InsightsQaSource.CODEX
        else -> null
    }
    private var imported: InsightsQaSource? = null

    private data class Call(val method: String, val path: String, val owner: String, val args: Map<String, Any>)
    private data class Expected(val call: Call, val answer: () -> JSONObject?)
    private val expected = mutableListOf<Expected>()
    private var failure: String? = null

    @Synchronized fun checkOrigin(url: HttpUrl) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port) {
            failure = "A gateway call escaped the insights fixture"
            throw java.io.IOException("Unexpected gateway origin")
        }
    }

    @Synchronized fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun settled() {
        checkRequests()
        check(expected.isEmpty()) { "Missing " + expected.first().call.path + " in " + scenario }
    }

    @Synchronized fun get(path: String, profile: String = owner, vararg args: Pair<String, String>, answer: () -> JSONObject?) {
        expected += Expected(Call("GET", path, profile, args.toMap()), answer)
    }

    @Synchronized fun post(path: String, profile: String, answer: () -> JSONObject?) {
        expected += Expected(Call("POST", path, profile, emptyMap()), answer)
    }

    @Synchronized fun call(method: String, vararg args: Pair<String, Any>, answer: () -> JSONObject?) {
        expected += Expected(Call("RPC", method, owner, args.toMap()), answer)
    }

    // Only the parallel per-Bot usage reads may arrive out of order. The Jobs badge
    // and roster never consume a step in the review, write or readback sequence.
    private fun reply(call: Call): JSONObject? {
        val index = if (call.path == "/api/analytics/usage") expected.indexOfFirst { it.call == call } else 0
        val next = expected.getOrNull(index)
        if (next != null && next.call == call) return expected.removeAt(index).answer()
        if (call.method == "GET" && call.path in progressPaths) {
            return maintenance.read(call.path, call.owner, call.args)
        }
        error("Unexpected feature request")
    }

    val maintenance = InsightsQaMaintenance(this)
    private val progressPaths = setOf("/api/status", "/api/actions/hermes-update/status", "/api/actions/gateway-restart/status")

    private fun reject(e: Exception) {
        val line = e.stackTrace.firstOrNull { it.fileName?.startsWith("InsightsQa") == true }
        if (failure == null) failure = "Rejected " + scenario + " request at " + line?.fileName + ":" +
            line?.lineNumber + ", expected " + (expected.firstOrNull()?.call?.path ?: "no further action")
    }

    private fun json(value: JSONObject) = MockResponse().setHeader("Content-Type", "application/json").setBody(value.toString())

    @Synchronized fun http(
        request: RecordedRequest, path: String, signedIn: Boolean, listener: () -> WebSocketListener,
    ): MockResponse? {
        val maintenanceRoute = path.startsWith("/api/actions/") || path.startsWith("/api/hermes/update") ||
            path.startsWith("/api/gateway/restart") || path == "/api/logs"
        if (!maintenanceRoute && !path.startsWith("/api/learning/") && !path.startsWith("/api/analytics/") &&
            path !in setOf("/api/status", "/api/ws", "/api/auth/ws-ticket", "/api/cron/jobs",
                "/api/profiles/sessions/sidebar")) return null
        return try {
            val url = checkNotNull(request.requestUrl)
            val verb = checkNotNull(request.method)
            val scope = url.queryParameter("profile")
            // Only the pre-transport status probe belongs to the normal login screen.
            if (path == "/api/status" && sockets.isEmpty() && verb == "GET" && request.bodySize == 0L) return null
            require((verb == "GET" && request.bodySize == 0L) ||
                (verb == "POST" && (request.bodySize == 0L || request.body.clone().readUtf8().trim() == "{}")))
            require(url.querySize == url.queryParameterNames.size)
            if (path == "/api/ws") {
                require(verb == "GET" && request.getHeader("Cookie") == null)
                require(tickets.remove(checkNotNull(url.queryParameter("ticket"))))
                val profile = scope ?: "default"
                require(profile == "default" || profile == owner || tree && profile == "ivy")
                val connection = listener()
                sockets[connection] = profile
                return MockResponse().withWebSocketUpgrade(connection)
            }
            require(signedIn)
            // Opening Settings on the way to Import Sessions fetches
            // the account's version if the login response omitted it.
            if (path == "/api/status" && source != null && scope == null) {
                require(verb == "GET" && url.querySize == 0)
                return json(obj("version" to "0.21.5"))
            }
            when (path) {
                "/api/auth/ws-ticket" -> {
                    require(verb == "POST")
                    val ticket = id()
                    tickets.add(ticket)
                    json(obj("ticket" to ticket))
                }
                "/api/cron/jobs" -> {
                    require(verb == "GET" && url.querySize == 1 && scope == "all")
                    json(obj("jobs" to JSONArray()))
                }
                "/api/profiles/sessions/sidebar" -> {
                    require(verb == "GET" && (scope == null || scope == "all" || scope == "default"))
                    val rows = JSONArray().put(room).put(ivyRoom)
                    // An unrelated chat already uses this stored ID under the other Bot.
                    source?.let {
                        rows.put(obj("profile" to if (owner == "ivy") "default" else "ivy",
                            "id" to it.sid, "title" to "Earlier paper study", "cwd" to "/paper/other"))
                    }
                    imported?.let {
                        rows.put(it.thread(owner))
                        archiveReads++
                    }
                    rosters++
                    json(obj("recents" to obj("sessions" to rows)))
                }
                else -> {
                    val args = (url.queryParameterNames - "profile").associateWith { checkNotNull(url.queryParameter(it)) }
                    val result = reply(Call(verb, path, checkNotNull(scope), args))
                    if (result == null) MockResponse().setResponseCode(503) else json(result)
                }
            }
        } catch (e: Exception) {
            reject(e)
            MockResponse().setResponseCode(400)
        }
    }

    @Synchronized fun save(source: InsightsQaSource) {
        check(source == this.source && imported == null)
        imported = source
    }

    private fun chat(profile: String, method: String, input: JSONObject): JSONObject? {
        val resume = method == "session.resume"
        val sid = input.getString("session_id")
        if (resume) require(input.keys().asSequence().all { it == "session_id" || it == "profile" })
        if (profile == "default" && sid == (if (resume) "room" else "rt")) {
            if (resume && owner == "default") homeReads++
            return null // Keep the original Maple conversation and transcript.
        }
        require(profile == owner || tree && profile == "ivy")
        val archive = imported
        val stored = if (resume) sid else sid.removePrefix("run-")
        val history = when {
            profile == "ivy" && stored == "ivy-room" -> {
                if (resume) homeReads++
                ivyHistory
            }
            archive != null && stored == archive.sid -> {
                if (resume) archiveOpens++
                archive.history()
            }
            else -> error("Unknown conversation or wrong Bot")
        }
        val runtime = "run-" + stored
        if (!resume) require(sid == runtime)
        val result = obj("profile" to profile, "session_id" to runtime, "execution_generation" to 2)
        if (resume) result.put("stored_session_id", stored).put("revision", 5).put("subscription_id", "sub-" + stored)
            .put("messages", history).put("prompts", JSONArray())
        else result.put("rows", history)
        return obj("result" to result)
    }

    @Synchronized fun rpc(socket: WebSocketListener, method: String, input: JSONObject): JSONObject? {
        val feature = method.startsWith("session.foreign.") || method.startsWith("spawn_tree.") ||
            method.startsWith("learning.") || method == "delegation.status"
        if (!feature && method !in setOf("profiles.list", "session.resume", "session.transcript")) return null
        return try {
            val profile = checkNotNull(sockets[socket])
            if (input.has("profile")) require(input.opt("profile") == profile)
            if (tree && method == "delegation.status") return obj("result" to helpers(profile, input))
            when (method) {
                "profiles.list" -> obj("result" to obj("profiles" to JSONArray().put(maple).put(ivy)))
                "session.resume", "session.transcript" -> chat(profile, method, input)
                else -> {
                    val args = input.keys().asSequence().filter { it != "profile" }.associateWith { input.get(it) }
                    val value = reply(Call("RPC", method, profile, args))
                    if (value == null) obj("error" to obj("code" to -32601, "message" to "Unavailable in this fixture"))
                    else obj("result" to value)
                }
            }
        } catch (e: Exception) {
            reject(e)
            obj("error" to obj("code" to 4000, "message" to "Unexpected fixture request"))
        }
    }
}
