package com.hqbot.android

import com.hqbot.android.MailCardsQaData.EPOCH
import com.hqbot.android.MailCardsQaData.GENERATION
import com.hqbot.android.MailCardsQaData.PROFILE_ID
import com.hqbot.android.MailCardsQaData.RUNTIME
import com.hqbot.android.MailCardsQaResult.*
import okhttp3.HttpUrl
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList

/** Wrap only this method's disposable TLS gateway. Login and the canonical ready frame stay
 * with GatewayDeviceTest. No card decision falls through to its ordinary composer responder. */
internal class MailCardsQaGateway(
    private val port: Int, private val maple: JSONObject, private val room: JSONObject, first: JSONObject,
) {
    private val history = mutableListOf(first.copyObject())
    private val tickets = mutableSetOf<String>()
    private var failure: Exception? = null
    private var socket: WebSocket? = null
    @Volatile var sequence = 0L
        private set
    private var serial = 0
    private var queued: JSONObject? = null
    private var delayed: JSONObject? = null
    private var checkNext: MailCardsQaResult? = null
    private var expected: MailCardsQaAnswer? = null
    private var checked = false
    private val admitted = mutableSetOf<String>()
    val attempts = CopyOnWriteArrayList<MailCardsQaAnswer>()
    @Volatile var subscription = ""
        private set
    @Volatile var checks = 0
        private set
    @Volatile var supportReads = 0
        private set

    @Synchronized fun checkRequests() {
        failure?.let { throw AssertionError("Unexpected mail card exchange", it) }
    }

    @Synchronized fun settled() {
        checkRequests()
        check(checkNext == null && expected == null && !checked) { "Incomplete card review" }
    }

    @Synchronized fun verify() {
        settled()
        check(queued == null && delayed == null) { "A simulated delivery was left unresolved" }
        check(admitted == attempts.map { it.inputId }.toSet()) { "A reviewed delivery never succeeded" }
    }

    @Synchronized fun expect(answer: MailCardsQaAnswer?, result: MailCardsQaResult) {
        settled()
        check((answer == null) == (result == CHECK_ONLY || result == READ_FAILED))
        check(queued == null && delayed == null)
        expected = answer
        checkNext = result
    }

    @Synchronized fun requireLoopback(url: HttpUrl) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port) {
            val error = IOException("Mail card request left its isolated origin")
            failure = error
            throw error
        }
    }

    private fun json(value: JSONObject) = MockResponse().setHeader("Content-Type", "application/json")
        .setBody(value.toString())

    @Synchronized fun http(request: RecordedRequest, route: String, signedIn: Boolean, base: WebSocketListener): MockResponse? {
        try {
            val url = checkNotNull(request.requestUrl)
            if (route == "/auth/password-login" && request.method == "POST") return null
            if (route == "/api/auth/ws-ticket") {
                check(signedIn && request.method == "POST")
                val ticket = "print-" + (++serial)
                tickets += ticket
                return json(obj("ticket" to ticket))
            }
            if (route == "/api/ws") {
                val profile = checkNotNull(url.queryParameter("profile"))
                check(request.method == "GET" && !signedIn && request.getHeader("Cookie") == null &&
                    request.getHeader("Authorization") == null && profile in setOf("default", "ivy") &&
                    tickets.remove(url.queryParameter("ticket").orEmpty()))
                return MockResponse().withWebSocketUpgrade(listener(profile, base))
            }
            check(request.method == "GET" || request.method == "HEAD") { "Unexpected HTTP change on $route" }
            if (route == "/api/plugins/hermes-hq-push/status") {
                check(signedIn && request.method == "GET" && url.queryParameter("profile") == "default")
                supportReads++
                return json(obj("draftCards" to true, "actCards" to true, "alertCards" to true))
            }
            if (route == "/api/profiles/sessions/sidebar") {
                check(signedIn)
                val rows = JSONArray().put(room)
                    .put(obj("id" to "side", "profile" to "default", "title" to MailCardsQaData.SIDECAR, "pinned" to true))
                    .put(obj("id" to "room", "profile" to "ivy", "title" to MailCardsQaData.OTHER_BOT))
                return json(obj("recents" to obj("sessions" to rows)))
            }
            return null
        } catch (e: Exception) {
            failure = failure ?: e
            return MockResponse().setResponseCode(409)
        }
    }

    private fun listener(profile: String, base: WebSocketListener) = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) = base.onOpen(webSocket, response)
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = base.onClosing(webSocket, code, reason)
        override fun onMessage(webSocket: WebSocket, text: String) {
            if (!respond(webSocket, profile, JSONObject(text))) base.onMessage(webSocket, text)
        }
    }

    @Synchronized private fun respond(ws: WebSocket, profile: String, rpc: JSONObject): Boolean {
        val method = rpc.text("method")
        val input = rpc.child("params")
        val reply = obj("jsonrpc" to "2.0", "id" to rpc.opt("id"))
        try {
            val result = when (method) {
                "profiles.list" -> obj("profiles" to JSONArray().put(maple).put(obj("name" to "ivy",
                    "display_name" to "Ivy", "canonical_session" to obj("id" to "room"), "ui_meta_revisions" to obj())))
                "projects.list", "projects.tree" -> obj("projects" to JSONArray())
                "session.resume" -> resume(ws, profile, input)
                "session.transcript" -> latest(ws, profile, input)
                "prompt.submit" -> submit(ws, profile, input)
                else -> {
                    check(method == "client.capabilities" || GatewayReads.permits(method, input)) { "Unexpected RPC $method" }
                    return false
                }
            }
            if (result == null) reply.put("error", obj("code" to 503))
            else reply.put("result", result)
        } catch (e: Exception) {
            failure = failure ?: e
            reply.put("error", obj("code" to 409))
        }
        ws.send(reply.toString())
        return true
    }

    private fun resume(ws: WebSocket, profile: String, input: JSONObject): JSONObject {
        check(checkNext == null) { "Review changed subscriptions" }
        val sid = input.getString("session_id")
        val main = profile == "default" && sid == "room"
        check(main || profile == "default" && sid == "side" || profile == "ivy" && sid == "room")
        val owner = profile.takeUnless { it == "default" }
        check(sameJson(input, obj("session_id" to sid, "profile" to owner)))
        val sub = "print-sub-" + (++serial)
        if (main) {
            subscription = sub
            socket = ws
        }
        // In the scope case the other two chats intentionally repeat all call and message IDs.
        val pending = JSONArray()
        if (main) queued?.let { pending.put(it) }
        return obj("profile" to profile, "profile_id" to if (profile == "ivy") "profile-ivy" else PROFILE_ID,
            "stored_session_id" to sid, "session_id" to if (main) RUNTIME else "rt-$profile-$sid",
            "execution_generation" to GENERATION, "authority_epoch" to EPOCH, "subscription_id" to sub,
            "last_sequence" to sequence, "revision" to history.size, "pending" to pending,
            "messages" to JSONArray(history))
    }

    private fun latest(ws: WebSocket, profile: String, input: JSONObject): JSONObject? {
        val result = checkNotNull(checkNext) { "History checked without explicit confirmation" }
        check(!checked && ws === socket && profile == "default")
        check(sameJson(input, obj("session_id" to RUNTIME, "order" to "latest", "limit" to 90)))
        checks++
        if (expected == null) checkNext = null else checked = true
        if (result == READ_FAILED) return null
        return obj("session_id" to RUNTIME, "stored_session_id" to "room", "profile" to profile,
            "execution_generation" to GENERATION, "reset" to true, "rows" to JSONArray(history))
    }

    private fun submit(ws: WebSocket, profile: String, input: JSONObject): JSONObject {
        val answer = checkNotNull(expected) { "Duplicate or unreviewed submission" }
        val result = checkNotNull(checkNext)
        check(checked && ws === socket && profile == "default") { "Missing fresh history or wrong owner" }
        check(sameJson(input, obj("session_id" to RUNTIME, "input_id" to answer.inputId, "text" to answer.text))) {
            "Wrong destination, admission key, reviewed words or extra parameters"
        }
        checked = false
        expected = null
        checkNext = null
        attempts += MailCardsQaAnswer(input.getString("text"), input.getString("input_id"))
        val id = "print-admission-" + attempts.size
        if (result != REJECTED) check(admitted.add(answer.inputId)) { "Already admitted" }
        val status = when (result) {
            QUEUED -> "queued"
            STARTED, WRONG_EPOCH -> "started"
            else -> "terminal"
        }
        val receipt = obj("ref" to obj("session_id" to RUNTIME, "profile_id" to PROFILE_ID),
            "admission_id" to id, "sequence" to attempts.size, "input_id" to answer.inputId,
            "authority_epoch" to if (result == WRONG_EPOCH) EPOCH - 1 else EPOCH,
            "execution_generation" to GENERATION, "status" to status)
        val user = obj("role" to "user", "content" to answer.text, "admission_id" to id, "input_id" to answer.inputId)
        when (result) {
            REJECTED -> receipt.put("outcome", "rejected")
            WRONG_EPOCH -> delayed = user
            QUEUED -> {
                queued = receipt.copyObject().put("text", answer.text).put("controls", JSONArray().put("cancel"))
                delayed = user
            }
            STARTED, COMPLETED -> {
                if (result == COMPLETED) receipt.put("outcome", "completed")
                append(user)
            }
            else -> error("A read-only check cannot submit")
        }
        return receipt
    }

    private fun append(row: JSONObject): Int {
        val index = history.size + 1
        history += row.put("row_id", index)
        return index
    }

    @Synchronized fun deliver() {
        append(checkNotNull(delayed))
        delayed = null
        queued = null
    }

    @Synchronized fun message(role: String, text: String) = append(obj("role" to role, "content" to text))

    /** One assistant turn owns all its calls. Results contain no arguments of their own. */
    @Synchronized fun turn(vararg calls: MailCardsQaCall) {
        val admission = calls.first().admission
        append(obj("role" to "assistant", "admission_id" to admission,
            "tool_calls" to JSONArray(calls.map { it.invocation() })))
        for (call in calls) append(obj("role" to "tool", "admission_id" to admission, "tool_call_id" to call.call,
            "name" to call.tool, "content" to call.result().toString()))
    }

    @Synchronized fun amend(call: MailCardsQaCall) {
        val target = history.flatMap { it.rows("tool_calls") }.single { it.text("id") == call.call }
        target.getJSONObject("function").put("arguments", call.args.toString())
    }

    private fun event(type: String, admission: String, data: JSONObject) {
        val params = obj("type" to type, "session_id" to RUNTIME, "subscription_id" to subscription,
            "seq" to ++sequence, "execution_generation" to GENERATION, "authority_epoch" to EPOCH,
            "admission_id" to admission, "payload" to data)
        check(checkNotNull(socket).send(obj("method" to "event", "params" to params).toString()))
    }

    private fun start(admission: String, input: String? = null) {
        event("turn.started", admission, obj("input_id" to input))
        event("message.start", admission, obj("run_id" to "run-$admission", "input_id" to input))
    }

    @Synchronized fun startQueued() {
        val pending = checkNotNull(queued)
        deliver()
        start(pending.getString("admission_id"), pending.getString("input_id"))
    }

    @Synchronized fun begin(call: MailCardsQaCall) {
        start(call.admission)
        event("tool.start", call.admission, obj("tool_id" to call.call, "name" to call.tool, "args_text" to call.args.toString()))
    }

    @Synchronized fun completeTool(call: MailCardsQaCall) {
        event("tool.complete", call.admission, obj("tool_id" to call.call, "result" to call.result()))
    }

    @Synchronized fun finish(call: MailCardsQaCall) {
        turn(call)
        finishTurn(call.admission)
    }

    @Synchronized fun finishTurn(admission: String) {
        event("message.complete", admission, obj("run_id" to "run-$admission", "text" to ""))
    }
}
