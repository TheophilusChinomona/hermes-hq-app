package com.hqbot.android

import okhttp3.HttpUrl
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

/** Maple and Ivy deliberately reuse stored, runtime and prompt IDs on separate sockets. */
internal class DeliverQaRoom(val profile: String) {
    var subscription = ""
    var sequence = 0
    var generation = 2
    var held = false
    var active = ""
    var prompt: JSONObject? = null
    val queue = mutableListOf<DeliverQaItem>()
    val rows = mutableListOf(obj("row_id" to 1, "role" to "user", "input_id" to "paper-previous",
        "content" to if (profile == "default") "Saved studio note" else "Ivy paper sizes"))

    fun record(item: DeliverQaItem): Int {
        val row = rows.size + 1
        rows += obj("row_id" to row, "role" to "user", "content" to item.words,
            "submission_id" to item.input, "admission_id" to item.key)
        return row
    }

    fun receipt(key: String, status: String, row: Int? = null) = obj("admission_id" to key,
        "status" to status, "execution_generation" to generation, "user_row_id" to row,
        "ref" to obj("profile_id" to profile, "session_id" to "rt"))

    fun info(): JSONObject {
        val pending = JSONArray()
        if (active.isNotEmpty()) pending.put(obj("admission_id" to active, "status" to "started"))
        queue.forEach { pending.put(it.json()) }
        return obj("running" to (active.isNotEmpty() || prompt != null), "queue_held" to held,
            "execution_generation" to generation, "pending" to pending)
    }

    fun snapshot(review: Boolean) = info().apply {
        put("session_id", "rt")
        put("stored_session_id", "room")
        put("profile", profile)
        put("info", obj("desktop_protocol" to "hermes-gateway-v1", "profile_name" to profile))
        put("subscription_id", subscription)
        put("last_sequence", sequence)
        put("prompts", JSONArray(listOfNotNull(prompt)))
        if (!review) put("messages", JSONArray(rows))
    }
}

internal data class DeliverQaItem(val key: String, val input: String, val words: String) {
    fun json() = obj("admission_id" to key, "input_id" to input, "text" to words, "status" to "queued",
        "controls" to JSONArray(listOf("replace", "steer")))
}

/** The host owns sign-in, its TLS listener and teardown. Only a test tap may authorize a write.
 * Never log request bodies, protected answers or the sign-in exchange. */
internal class DeliverQaGateway(private val port: Int, private val maple: JSONObject, private val room: JSONObject) {
    private val rooms = listOf("default", "ivy").associateWith(::DeliverQaRoom)
    private val sockets = mutableMapOf<String, WebSocket>()
    private val tickets = mutableSetOf<String>()
    private var serial = 0
    private var offline = false
    private var failure: Exception? = null
    private data class Step(val method: String, val owner: String, val body: JSONObject,
        val respond: DeliverQaRoom.(JSONObject) -> JSONObject?)
    private val expected = ArrayDeque<Step>()

    @Synchronized fun checkRequests() {
        failure?.let { throw AssertionError("Unexpected delivery fixture exchange", it) }
    }

    @Synchronized fun settled(): Boolean {
        checkRequests()
        return expected.isEmpty()
    }

    @Synchronized fun subscription(owner: String) = rooms.getValue(owner).subscription

    @Synchronized fun outstanding() = expected.map { it.method }

    @Synchronized fun requireLoopback(url: HttpUrl) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port) {
            val error = IOException("Delivery fixture left its loopback origin")
            failure = error
            throw error
        }
    }

    @Synchronized fun expect(method: String, body: JSONObject, owner: String = "default",
                             respond: DeliverQaRoom.(JSONObject) -> JSONObject?) {
        val scoped = body.copyObject()
        if (owner != "default") scoped.put("profile", owner)
        expected.addLast(Step(method, owner, scoped, respond))
    }

    fun review(owner: String = "default") {
        expect("session.resume", obj("session_id" to "room", "omit_messages" to true), owner) { snapshot(true) }
    }

    @Synchronized fun change(owner: String = "default", edit: DeliverQaRoom.() -> Unit) {
        rooms.getValue(owner).edit()
    }

    @Synchronized fun disconnect() {
        offline = true
        check(sockets.getValue("default").close(1011, "Fictional interruption"))
    }

    @Synchronized fun reconnect() { offline = false }

    @Synchronized fun event(name: String, payload: JSONObject, owner: String = "default") {
        val chat = rooms.getValue(owner)
        val params = obj("type" to name, "session_id" to "rt", "subscription_id" to chat.subscription,
            "seq" to ++chat.sequence, "payload" to payload)
        check(sockets.getValue(owner).send(obj("method" to "event", "params" to params).toString()))
    }

    @Synchronized fun publishQueue() = event("session.info", rooms.getValue("default").info())

    @Synchronized fun offer(prompt: JSONObject, owner: String = "default") {
        rooms.getValue(owner).prompt = prompt.copyObject()
        event(prompt.getString("kind") + ".request", prompt, owner)
    }

    @Synchronized fun request(id: String, kind: String, fields: JSONObject) {
        val frame = obj("jsonrpc" to "2.0", "id" to id, "method" to "$kind.request",
            "params" to fields.copyObject().put("session_id", "rt"))
        check(sockets.getValue("default").send(frame.toString()))
    }

    private fun json(data: JSONObject) =
        MockResponse().setHeader("Content-Type", "application/json").setBody(data.toString())

    @Synchronized fun http(request: RecordedRequest, route: String, signedIn: Boolean,
                           base: WebSocketListener): MockResponse? {
        try {
            val url = checkNotNull(request.requestUrl)
            val verb = request.method
            if (route == "/auth/password-login" && verb == "POST") return null
            if (route == "/api/auth/ws-ticket") {
                check(signedIn && verb == "POST")
                if (offline) return MockResponse().setResponseCode(503)
                val ticket = "proof-" + (++serial)
                tickets += ticket
                return json(obj("ticket" to ticket))
            }
            check(verb == "GET" || verb == "HEAD") { "Unexpected HTTP change" }
            if (route == "/api/ws") {
                val owner = checkNotNull(url.queryParameter("profile"))
                check(verb == "GET" && !signedIn && owner in rooms && request.getHeader("Cookie") == null &&
                    request.getHeader("Authorization") == null && tickets.remove(url.queryParameter("ticket").orEmpty()))
                return MockResponse().withWebSocketUpgrade(listener(owner, base))
            }
            if (route == "/api/profiles/sessions/sidebar") {
                check(signedIn && verb == "GET")
                val list = JSONArray().put(room)
                    .put(obj("profile" to "ivy", "id" to "room", "title" to "Ivy prints"))
                    .put(obj("profile" to "default", "id" to "side", "title" to "Pinned proofs", "pinned" to true))
                    .put(obj("profile" to "ivy", "id" to "side", "title" to "Ivy proofs"))
                return json(obj("recents" to obj("sessions" to list)))
            }
            return null
        } catch (e: Exception) {
            failure = failure ?: e
            return MockResponse().setResponseCode(409)
        }
    }

    private fun listener(owner: String, base: WebSocketListener) = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            synchronized(this@DeliverQaGateway) {
                sockets[owner] = webSocket
                rooms.getValue(owner).subscription = "review-" + (++serial)
            }
            base.onOpen(webSocket, response)
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            if (!handle(webSocket, owner, JSONObject(text))) base.onMessage(webSocket, text)
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) =
            base.onClosing(webSocket, code, reason)
    }

    @Synchronized private fun handle(socket: WebSocket, owner: String, frame: JSONObject): Boolean {
        val chat = rooms.getValue(owner)
        val method = frame.text("method")
        val body = frame.child("params")
        val response = obj("jsonrpc" to "2.0", "id" to frame.opt("id"))
        try {
            val result = when {
                method == "profiles.list" -> obj("profiles" to JSONArray().put(maple).put(obj(
                    "name" to "ivy", "display_name" to "Ivy", "canonical_session" to obj("id" to "room"),
                    "ui_meta_revisions" to obj())))
                method == "session.resume" && !body.has("omit_messages") -> {
                    check(sockets[owner] === socket && body.text("session_id") == "room" &&
                        body.text("profile").ifEmpty { "default" } == owner && GatewayReads.permits(method, body))
                    chat.snapshot(false)
                }
                method == "client.capabilities" -> return false
                method !in setOf("session.resume", "prompt.receipt", "session.transcript") &&
                    GatewayReads.permits(method, body) -> return false
                else -> {
                    val name = method.ifEmpty { "reply/" + frame.text("id") }
                    val step = expected.removeFirstOrNull()
                    check(step != null && step.method == name && step.owner == owner && sockets[owner] === socket) {
                        "Unexpected $name from $owner, expected " + step?.method
                    }
                    val supplied = if (method.isEmpty()) frame.getJSONObject("result") else body
                    val comparable = supplied.copyObject()
                    if (method == "clarify.respond" && step.body.opt("answer") is JSONObject) {
                        // The protocol wraps a multi-question object in a string. Field order is immaterial.
                        comparable.put("answer", JSONObject(comparable.get("answer") as String))
                    }
                    if (method == "prompt.replace_queued") {
                        val fresh = comparable.remove("submission_id") as? String
                        check(fresh != null && fresh.startsWith("hq-") && fresh.length > 3 &&
                            chat.queue.none { it.input == fresh } && chat.rows.none { it.text("submission_id") == fresh })
                    }
                    check(sameJson(step.body, comparable)) { "Wrong fields or owner for $name" }
                    val reply = step.respond(chat, supplied)
                    if (method.isEmpty()) return true
                    if (reply == null) {
                        check(method == "prompt.submit")
                        disconnect()
                        return true
                    }
                    reply
                }
            }
            response.put("result", result)
        } catch (e: Exception) {
            failure = failure ?: e
            response.put("error", obj("code" to 409))
        }
        socket.send(response.toString())
        return true
    }
}
