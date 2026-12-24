package com.hqbot.android

import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

internal enum class AssistQaChild(val key: String, val assignment: String, val output: String) {
    PAPER("paper", "Check paper grain", "Grain runs lengthwise."),
    INK("ink", "Compare the inks", "The ochre sample is dry.");

    fun row() = obj("subagent_id" to key, "goal" to assignment, "status" to "running",
        "child_session_id" to "child-$key", "delegation_id" to "deleg_$key", "accepting_steer" to true)

    fun params() = obj("profile" to "default", "session_id" to "rt", "subagent_id" to key)
}

/** The shared Chat fixture owns the disposable origin, tickets, ready frame, Bot directory,
 * resume log and event sequence. Intercept only the attached activity and tool projections. */
internal class AssistQaGateway {
    @Volatile var children = emptyList<JSONObject>()
    @Volatile var waits = emptyList<JSONObject>()
    @Volatile var sender = "default"
    @Volatile var plan: JSONObject? = null
    @Volatile var tail: (AssistQaChild) -> JSONObject = { child ->
        child.params().put("text", child.output).put("available", true)
    }
    val calls = CopyOnWriteArrayList<String>()
    val pages = AssistQaPages()
    private var maple: WebSocket? = null
    private var failure: Exception? = null
    private var nextRoster: JSONObject? = null
    private var permit: Write? = null

    private data class Write(val method: String, val body: JSONObject, val result: JSONObject, val after: Int)

    @Synchronized fun checkRequests() {
        failure?.let { throw AssertionError("Unexpected activity exchange. Last reads " + calls.takeLast(10), it) }
    }

    @Synchronized fun settled() {
        checkRequests()
        check(permit == null) { "Missing reviewed " + permit?.method }
        check(nextRoster == null) { "The confirmation did not reread the roster" }
    }

    /** Arm only from the visible confirmation. A poll before the tap cannot authorize a write. */
    @Synchronized fun allow(method: String, body: JSONObject, result: JSONObject) {
        settled()
        permit = Write(method, body, result, calls.size)
    }

    @Synchronized fun challenge(roster: JSONObject) {
        settled()
        nextRoster = roster
    }

    fun http(request: RecordedRequest, route: String, signedIn: Boolean, shared: ChatPrefsQaGateway,
             base: WebSocketListener): MockResponse? {
        if (route == "/api/ws") return shared.http(request, route, signedIn) {
            val owner = checkNotNull(request.requestUrl?.queryParameter("profile"))
            socket(owner, shared, base)
        }
        // Completing a turn in the foreground can acknowledge that exact session.
        // Reject every other write, including a read flag on the same ID under Ivy.
        if (route == "/api/sessions/room" && request.method == "PATCH" && signedIn &&
            request.requestUrl?.queryParameter("profile") == "default" &&
            sameJson(JSONObject(request.body.clone().readUtf8()), obj("profile" to "default", "unread" to false))) {
            return MockResponse().setHeader("Content-Type", "application/json")
                .setBody(obj("ok" to true, "profile" to "default", "session_id" to "room", "unread" to false).toString())
        }
        if ("/content" !in route) return null
        return try {
            check(signedIn && request.method == "GET")
            pages.read(checkNotNull(request.requestUrl))
        } catch (e: Exception) {
            synchronized(this) { failure = failure ?: e }
            MockResponse().setResponseCode(409)
        }
    }

    private fun socket(owner: String, shared: ChatPrefsQaGateway, base: WebSocketListener) =
        object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = base.onOpen(webSocket, response)
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) =
                base.onClosing(webSocket, code, reason)

            override fun onMessage(webSocket: WebSocket, text: String) {
                val rpc = JSONObject(text)
                val reply = try {
                    answer(owner, webSocket, shared, rpc.text("method"), rpc.child("params"))
                } catch (e: Exception) {
                    synchronized(this@AssistQaGateway) { failure = failure ?: e }
                    obj("ok" to false)
                }
                if (reply == null) base.onMessage(webSocket, text)
                else webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to reply).toString())
            }
        }

    @Synchronized private fun answer(owner: String, socket: WebSocket, shared: ChatPrefsQaGateway,
                                     method: String, body: JSONObject): JSONObject? {
        if (method == "session.resume") {
            // The outer listener resolves Ivy's identically named room on its own connection.
            check(owner == "default" && sameJson(body, obj("session_id" to "room")))
            maple = socket
            calls += "resume"
            val rows = shared.history.map { row ->
                if (row.optInt("row_id") == 1) row.copyObject().put("admission_id", "proof-run") else row
            }
            return obj("profile" to owner, "session_id" to "rt", "stored_session_id" to "room",
                "subscription_id" to "sub", "execution_generation" to 2, "revision" to 5,
                "display_messages" to JSONArray(rows), "todo_state" to plan)
        }
        if (method == "subagent.list" || method == "bot_delivery.list") {
            val params = obj("profile" to owner)
            if (method == "subagent.list") params.put("session_id", if (owner == "ivy") "rt-ivy-room" else "rt")
            check(sameJson(params, body) && (owner == "ivy" || socket === maple)) { "Misrouted $method" }
            calls += "$owner/$method"
            if (method == "bot_delivery.list") {
                return if (owner == "ivy") obj("sender" to owner, "deliveries" to JSONArray())
                else obj("sender" to sender, "deliveries" to JSONArray(waits))
            }
            if (owner == "ivy") return obj("subagents" to JSONArray())
            nextRoster?.let { nextRoster = null; return it }
            return obj("profile" to owner, "session_id" to "rt", "subagents" to JSONArray(children))
        }
        if (method == "subagent.tail") {
            val child = AssistQaChild.entries.single { it.key == body.text("subagent_id") }
            check(owner == "default" && socket === maple && sameJson(body, child.params()))
            calls += "tail/" + child.key
            return tail(child)
        }
        if (method in setOf("subagent.steer", "subagent.interrupt", "prompt.background")) {
            val expected = checkNotNull(permit) { "Unreviewed or repeated $method" }
            check(socket === maple && owner == "default" && expected.method == method && sameJson(body, expected.body)) {
                "Wrong target or unexpected fields for $method"
            }
            if (method != "prompt.background") {
                check("default/subagent.list" in calls.drop(expected.after)) { "Missing fresh roster for $method" }
            }
            permit = null
            calls += method
            return expected.result
        }
        check(method == "client.capabilities" || GatewayReads.permits(method, body)) { "Unexpected $method" }
        return null
    }
}
