package com.hqbot.android

import okhttp3.HttpUrl
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

/** One sign-in, two Bot sockets. Both Bots have a room and a side chat with the same stored IDs. */
internal class ChatPrefsQaGateway(
    private val port: Int,
    private val maple: JSONObject,
    private val room: JSONObject,
    val history: CopyOnWriteArrayList<JSONObject>,
) {
    private val tickets = ConcurrentHashMap.newKeySet<String>()
    private val failures = ConcurrentLinkedQueue<String>()
    private val sequence = AtomicInteger()
    @Volatile private var live: WebSocket? = null
    @Volatile var ivyAvailable = true
    @Volatile var ivyProject = true
    @Volatile var projectReadFails = false
    @Volatile var wrongOutputOwner = true
    val resumes = CopyOnWriteArrayList<String>()
    val projects = CopyOnWriteArrayList<String>()
    val previews = CopyOnWriteArrayList<Int>()
    val proofUrl get() = "https://127.0.0.1:$port/proof"

    // Each reviewed action consumes a single expectation. A missing, extra or reordered call
    // fails even if a later read happens to display the right state.
    private data class Write(val method: String, val body: JSONObject, val result: JSONObject?, val auto: Boolean)
    private val expected = ConcurrentLinkedQueue<Write>()
    fun expect(method: String, body: JSONObject, result: JSONObject? = null, auto: Boolean = false) {
        expected.add(Write(method, body, result, auto))
    }

    fun checkRequests() {
        assertTrue("Unexpected Chat request(s) $failures", failures.isEmpty())
    }

    fun settled() {
        checkRequests()
        assertTrue("Missing Chat requests " + expected.map { it.method }, expected.isEmpty())
    }

    fun requireLoopback(url: HttpUrl, offline: Boolean) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port) {
            failures.add("Unexpected origin")
            throw java.io.IOException("Unexpected Chat fixture origin")
        }
        // The base dispatcher returns 503 before invoking fixtures during an offline launch.
        if (offline && "/content" in url.encodedPath) failures.add("Offline output request")
    }

    fun event(type: String, vararg fields: Pair<String, Any?>) {
        val envelope = obj("type" to type, "session_id" to "rt", "subscription_id" to "sub",
            "seq" to sequence.incrementAndGet(), "payload" to obj(*fields))
        assertTrue(checkNotNull(live).send(obj("method" to "event", "params" to envelope).toString()))
    }

    private fun json(body: JSONObject) = MockResponse().setHeader("Content-Type", "application/json").setBody(body.toString())
    private fun reject(description: String): MockResponse {
        failures.add(description)
        return MockResponse().setResponseCode(409)
    }

    fun http(request: RecordedRequest, route: String, signedIn: Boolean, common: () -> WebSocketListener): MockResponse? {
        val url = request.requestUrl ?: return reject("Missing request URL")
        val owner = url.queryParameter("profile")
        if (route == "/api/auth/ws-ticket") {
            if (!signedIn || request.method != "POST") return reject("Unauthenticated ticket")
            val ticket = id()
            tickets.add(ticket)
            return json(obj("ticket" to ticket))
        }
        if (route == "/api/ws") {
            if (signedIn || request.method != "GET" || owner !in listOf("default", "ivy") ||
                !tickets.remove(url.queryParameter("ticket").orEmpty())) return reject("Unexpected socket")
            return MockResponse().withWebSocketUpgrade(socket(checkNotNull(owner), common()))
        }
        if (request.method == "POST" && route == "/auth/password-login") return null
        if (request.method != "GET") return reject("Unexpected change " + request.method + " " + route)
        if (!signedIn) return null // Let the shared login and authentication checks handle these.
        return when (route) {
            "/api/profiles/sessions/sidebar" -> {
                val list = JSONArray().put(room)
                    .put(obj("profile" to "default", "id" to "side", "title" to "Blue prints", "pinned" to true))
                if (ivyAvailable) {
                    list.put(obj("profile" to "ivy", "id" to "room", "title" to "Fern plans"))
                    list.put(obj("profile" to "ivy", "id" to "side", "title" to "Fern prints"))
                }
                json(obj("recents" to obj("sessions" to list)))
            }
            "/api/profiles/sessions" -> json(obj("sessions" to JSONArray()))
            "/api/sessions/side/messages" -> {
                if (owner != "default") return reject("Wrong Bot for blank chat")
                json(obj("profile" to owner, "session_id" to "side", "messages" to JSONArray()))
            }
            "/api/plugins/hermes-hq-performance/sessions/room/messages/17/content/preview" -> {
                val offset = url.queryParameter("offset")?.toIntOrNull() ?: return reject("Missing page offset")
                if (owner != "default" || offset !in setOf(0, 10) ||
                    url.queryParameter("max_chars") != "20000") return reject("Misrouted output page")
                previews += offset
                val wrong = wrongOutputOwner
                // The emoji occupies a surrogate pair, but the next offset counts code points.
                val content = if (wrong) "Fern-only proof" else if (offset == 0) "Blue ink 🎨" else " verified."
                json(obj("schema" to "tool.preview.v1", "profile" to if (wrong) "ivy" else "default",
                    "session_id" to "room", "row_id" to 17, "offset" to offset,
                    "total_chars" to if (wrong) content.length else 20,
                    "next_offset" to 10.takeIf { !wrong && offset == 0 }, "content" to content))
            }
            else -> if ("/content" in route || route == "/proof" || route == "/guide") reject("Unreviewed content read") else null
        }
    }

    /** Keep the existing readiness handshake, auth flow, command catalog and reaction storage. */
    private fun socket(owner: String, common: WebSocketListener) = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) = common.onOpen(webSocket, response)
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = common.onClosing(webSocket, code, reason)
        override fun onMessage(webSocket: WebSocket, text: String) {
            val rpc = JSONObject(text)
            val method = rpc.text("method")
            val body = rpc.child("params")
            val result = try {
                respond(webSocket, owner, method, body)
            } catch (e: IllegalStateException) {
                failures.add("$owner $method " + e.message)
                obj("ok" to false, "status" to "rejected")
            }
            if (result == null) common.onMessage(webSocket, text)
            else webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to result).toString())
        }
    }

    private fun respond(socket: WebSocket, owner: String, method: String, body: JSONObject): JSONObject? {
        when (method) {
            "profiles.list" -> {
                val roster = JSONArray().put(maple)
                if (ivyAvailable) roster.put(obj("name" to "ivy", "display_name" to "Ivy",
                    "canonical_session" to obj("id" to "room"), "ui_meta_revisions" to obj()))
                return obj("profiles" to roster)
            }
            "session.resume" -> {
                val sid = body.text("session_id")
                check(body.text("profile").ifEmpty { "default" } == owner && sid in setOf("room", "side")) {
                    "Invalid session scope"
                }
                resumes += "$owner/$sid"
                if (owner == "default" && sid == "room") {
                    live = socket
                    return null
                }
                val notes = JSONArray()
                if (owner == "ivy") notes.put(obj("row_id" to 1, "role" to "user",
                    "content" to if (sid == "side") "Ivy fern sizes" else "Ivy fern plans"))
                return obj("session_id" to "rt-$owner-$sid", "stored_session_id" to sid, "profile" to owner,
                    "execution_generation" to 2, "subscription_id" to "sub-$owner-$sid",
                    "messages" to notes)
            }
            "projects.list", "projects.tree" -> {
                check(body.text("profile").ifEmpty { "default" } == owner) { "Wrong project socket" }
                projects += "$owner/$method"
                if (owner == "ivy" && projectReadFails) return obj("ok" to false)
                val rows = JSONArray().put(obj("id" to "retired", "name" to "Retired proofs",
                    "primary_path" to "/proofs/retired", "archived" to true))
                if (owner == "default" || ivyProject) rows.put(obj("id" to "proofs",
                    "name" to if (owner == "ivy") "Fern proofs" else "Blue proofs",
                    "primary_path" to "/proofs/$owner"))
                return obj("projects" to rows)
            }
            "prompt.submit", "session.redirect", "session.steer", "config.set", "message.react" -> {
                val next = expected.poll()
                check(owner == "default" && next != null && next.method == method) { "Unexpected write" }
                val actual = body.copyObject()
                if (next.auto) {
                    val guide = actual.remove("api_text") as? String
                    check(guide != null && guide.startsWith(GUIDE_TAG + "\n") &&
                        guide.endsWith("\n\n" + next.body.getString("text"))) { "Missing private Auto guidance" }
                }
                check(sameJson(next.body, actual)) { "Unexpected fields or values" }
                if (method == "prompt.submit" && next.result?.text("status") == "started") {
                    history += obj("row_id" to 10, "role" to "user", "content" to body.text("text"),
                        "submission_id" to body.text("submission_id"), "admission_id" to "first")
                }
                return next.result
            }
            "profiles.configure", "session.create", "session.mutate", "session.interrupt", "slash.exec",
            "file.attach", "image.attach_bytes", "approval.respond", "clarify.respond", "prompt.cancel",
            "prompt.resolve_unknown", "prompt.recheck_detached_hold" -> error("Unreviewed action")
        }
        check(!method.startsWith("projects.")) { "Project edit" }
        return null
    }
}
