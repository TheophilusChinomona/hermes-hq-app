package com.hqbot.android

import com.hqbot.android.SessionsQaData.ANCHOR
import com.hqbot.android.SessionsQaData.ANSWER
import com.hqbot.android.SessionsQaData.EDITED
import com.hqbot.android.SessionsQaData.FINISHED
import com.hqbot.android.SessionsQaData.FIRST
import com.hqbot.android.SessionsQaData.FOLLOW_REPLY
import com.hqbot.android.SessionsQaData.FOLLOW_UP
import com.hqbot.android.SessionsQaData.PROMPT
import com.hqbot.android.SessionsQaData.QUOTED
import com.hqbot.android.SessionsQaData.RENAMED
import com.hqbot.android.SessionsQaData.THREAD_ASK
import com.hqbot.android.SessionsQaData.THREAD_REPLY
import com.hqbot.android.SessionsQaData.reply
import com.hqbot.android.SessionsQaData.user
import okhttp3.HttpUrl
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

/** A fresh directory per method. Keep the existing TLS server, login, ready frame and connection
 * counters. Bind each upgrade to its own Bot, even if another socket opens before the next call. */
internal class SessionsQaGateway(
    val scenario: SessionsQaCase, private val port: Int, private val maple: JSONObject,
) {
    private val chats = SessionsQaData.seed(scenario).associateByTo(linkedMapOf()) { it.key }
    private val tickets = mutableSetOf<String>()
    private val sockets = mutableMapOf<String, WebSocket>()
    private val snapshots = mutableMapOf<String, Int>()
    private val requestIds = mutableSetOf<String>()
    private val submissions = mutableSetOf<String>()
    private val permitted = ArrayDeque<String>()
    private var failure: Throwable? = null
    private var serial = 0
    private var sequence = 0
    private var createId: String? = null
    private var offline = false
    private var archiveReads = 0
    val destinations = SessionsQaDestinations()
    val calls = CopyOnWriteArrayList<String>()
    val offsets = CopyOnWriteArrayList<Int>()
    val exports = CopyOnWriteArrayList<String>()
    val prompts = CopyOnWriteArrayList<JSONObject>()

    @Synchronized fun checkRequests() {
        failure?.let { throw AssertionError("Unexpected $scenario exchange. Last steps " + calls.takeLast(10), it) }
    }

    @Synchronized fun verify() {
        checkRequests()
        check(permitted.isEmpty()) { "Missing $scenario operation " + permitted.firstOrNull() }
    }

    /** Open a one-use gate only at the control that authorizes each operation. */
    @Synchronized fun expect(vararg steps: String) {
        verify()
        permitted.addAll(steps.toList())
    }

    private fun consume(step: String) {
        check(permitted.removeFirstOrNull() == step) { "Unreviewed or out-of-order $step" }
        calls += step
    }

    @Synchronized fun requireLoopback(url: HttpUrl) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port) {
            val error = IllegalStateException("Session fixture left its disposable origin")
            failure = error
            throw error
        }
    }

    private fun ok(data: JSONObject) = MockResponse().setHeader("Content-Type", "application/json")
        .setBody(data.toString())

    @Synchronized fun http(request: RecordedRequest, route: String, signedIn: Boolean, base: WebSocketListener): MockResponse? {
        try {
            val url = checkNotNull(request.requestUrl)
            val verb = request.method
            if (route == "/auth/password-login" && verb == "POST") return null
            if (route == "/api/auth/ws-ticket") {
                check(signedIn && verb == "POST")
                if (offline) return MockResponse().setResponseCode(503)
                val ticket = "paper-" + (++serial)
                tickets += ticket
                return ok(obj("ticket" to ticket))
            }
            if (route == "/api/ws") {
                val owner = url.queryParameter("profile")
                check(verb == "GET" && !signedIn && request.getHeader("Cookie") == null &&
                    request.getHeader("Authorization") == null && owner in listOf("default", "ivy") &&
                    tickets.remove(url.queryParameter("ticket").orEmpty()))
                return MockResponse().withWebSocketUpgrade(socket(checkNotNull(owner), base))
            }
            if (!route.startsWith("/api/sessions/") && !route.startsWith("/api/profiles/sessions")) {
                check(verb == "GET" || verb == "HEAD") { "Unexpected HTTP $verb" }
                return null
            }
            check(signedIn)
            if (route == "/api/profiles/sessions/sidebar") {
                check(verb == "GET" && url.queryParameter("limit") == "200")
                calls += "sidebar"
                val rows = chats.values.filterNot { it.archived }.map { it.summary() }
                return ok(obj("recents" to obj("sessions" to JSONArray(rows))))
            }
            val profile = checkNotNull(url.queryParameter("profile"))
            if (route == "/api/profiles/sessions") {
                check(verb == "GET")
                val archived = url.queryParameter("archived") == "only"
                if (archived) {
                    check(profile == "all" && url.queryParameter("offset") == "0" &&
                        url.queryParameter("min_messages") == "0" && url.queryParameter("order") == "recent")
                    calls += "archive"
                    archiveReads++
                }
                val rows = chats.values.filter { it.archived == archived && (profile == "all" || it.profile == profile) }
                return ok(obj("sessions" to JSONArray(rows.map { it.summary() }), "has_more" to false))
            }
            val sid = route.removePrefix("/api/sessions/").substringBefore('/')
            val chat = chats.getValue("$profile/$sid")
            val path = "/api/sessions/$sid"
            return when {
                verb == "GET" && route == "$path/messages" -> page(chat, url)
                verb == "GET" && route == path -> ok(chat.summary())
                verb == "GET" && route == "$path/mutation-snapshot" -> {
                    snapshots[chat.key] = chat.revision
                    calls += "snapshot " + chat.key
                    ok(obj("profile" to profile, "stored_session_id" to sid, "exists" to true,
                        "runtime_generation" to chat.generation, "runtime_revision" to chat.revision))
                }
                verb == "PATCH" && route == path -> patch(chat, JSONObject(request.body.clone().readUtf8()))
                verb == "DELETE" && route == path -> remove(chat, url)
                else -> error("Unexpected session route")
            }
        } catch (e: Exception) {
            failure = failure ?: e
            return MockResponse().setResponseCode(409)
        }
    }

    private fun page(chat: SessionsQaChat, url: HttpUrl): MockResponse {
        check(chat.key == "default/folio" && url.queryParameter("limit") == "100" &&
            url.queryParameter("order") == "latest")
        val offset = checkNotNull(url.queryParameter("offset")).toInt()
        offsets += offset
        // The middle page overlaps a boundary. The first delivery even names the other owner.
        val (rows, next) = when (scenario) {
            SessionsQaCase.FIND -> when (offset) {
                0 -> chat.rows.takeLast(2) to 7
                7 -> chat.rows.takeLast(3).take(2) to 19
                19 -> chat.rows.dropLast(3) to null
                else -> error("Ignored the opaque next offset")
            }
            SessionsQaCase.EXPORT -> when (offset) {
                0 -> chat.rows.takeLast(100) to 100
                100 -> chat.rows.dropLast(100) to null
                else -> error("Unexpected export page")
            }
            else -> error("Unexpected history page")
        }
        val foreign = offset == 7 && offsets.count { it == 7 } == 1
        return ok(obj("session_id" to chat.sid, "profile" to if (foreign) "ivy" else chat.profile,
            "messages" to JSONArray(if (foreign) listOf(user(45, "Foreign copper proof.")) else rows),
            "pagination" to obj("has_more" to (next != null), "next_offset" to next)))
    }

    private fun fence(chat: SessionsQaChat, body: JSONObject) {
        check(body.getInt("expected_revision") == chat.revision && body.getInt("expected_generation") == chat.generation)
        check(body.text("request_id").isNotEmpty() && requestIds.add(body.getString("request_id")))
    }

    private fun patch(chat: SessionsQaChat, body: JSONObject): MockResponse {
        val field = listOf("title", "pinned", "unread", "archived").single { body.has(it) }
        check(body.keys().asSequence().all { it in setOf(field, "request_id", "profile", "expected_revision", "expected_generation") })
        check(body.text("profile").ifEmpty { "default" } == chat.profile)
        check(snapshots.remove(chat.key) == chat.revision)
        fence(chat, body)
        if (field == "title") {
            check(body.getString(field) == RENAMED)
            consume("rename " + chat.key)
            // Simulate a competing writer after the first snapshot, before the PATCH.
            if (calls.count { it == "rename " + chat.key } == 1) {
                chat.revision++
                return MockResponse().setResponseCode(409)
            }
            chat.title = RENAMED
        } else {
            val value = body.get(field) as Boolean
            consume("$field $value " + chat.key)
            when (field) {
                "pinned" -> chat.pinned = value
                "unread" -> chat.unread = value
                "archived" -> {
                    check(chat.archived != value)
                    if (!value && calls.count { it == "archived true " + chat.key } == 2) check(archiveReads > 0)
                    chat.archived = value
                }
            }
        }
        chat.revision++
        return ok(obj("ok" to true, "profile" to chat.profile, "session_id" to chat.sid, field to body.get(field)))
    }

    private fun remove(chat: SessionsQaChat, url: HttpUrl): MockResponse {
        check(scenario == SessionsQaCase.DELETE && chat.sid == "folio" && !chat.archived)
        check(url.queryParameterNames == setOf("request_id", "profile", "expected_generation", "expected_revision"))
        val reviewed = checkNotNull(snapshots.remove(chat.key))
        check(url.queryParameter("expected_revision") == reviewed.toString() &&
            url.queryParameter("expected_generation") == chat.generation.toString())
        val id = checkNotNull(url.queryParameter("request_id"))
        check(id.isNotEmpty() && requestIds.add(id))
        consume("delete " + chat.key)
        if (reviewed != chat.revision) return MockResponse().setResponseCode(409)
        chats.remove(chat.key)
        return ok(obj("ok" to true, "deleted" to true, "session_id" to chat.sid, "profile" to chat.profile))
    }

    @Synchronized fun changeRemoteRevision(key: String) { chats.getValue(key).revision++ }

    @Synchronized fun disconnect() {
        offline = true
        check(sockets.getValue("default").close(1011, "Fictional service interruption"))
    }

    @Synchronized fun reconnect() { offline = false }

    private fun socket(profile: String, base: WebSocketListener) = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            synchronized(this@SessionsQaGateway) { sockets[profile] = webSocket }
            base.onOpen(webSocket, response)
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            val rpc = JSONObject(text)
            if (!answer(webSocket, profile, rpc)) base.onMessage(webSocket, text)
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = base.onClosing(webSocket, code, reason)
    }

    @Synchronized private fun answer(socket: WebSocket, profile: String, rpc: JSONObject): Boolean {
        val method = rpc.text("method")
        val input = rpc.child("params")
        val response = obj("jsonrpc" to "2.0", "id" to rpc.opt("id"))
        try {
            val result = when (method) {
                "profiles.list" -> obj("profiles" to JSONArray().put(maple).put(obj(
                    "name" to "ivy", "display_name" to "Ivy", "canonical_session" to obj("id" to "ivy-home"),
                    "ui_meta_revisions" to obj())))
                "projects.list", "projects.tree" -> obj("projects" to JSONArray())
                "session.resume" -> {
                    check(input.text("profile").ifEmpty { "default" } == profile)
                    val chat = chats.getValue(profile + "/" + input.getString("session_id"))
                    check(!chat.archived && input.keys().asSequence().all { it in setOf("profile", "session_id", "omit_messages") })
                    val review = input.optBoolean("omit_messages")
                    calls += (if (review) "review " else "resume ") + chat.key
                    val paged = chat.key == "default/folio" && scenario in setOf(SessionsQaCase.FIND, SessionsQaCase.EXPORT)
                    chat.snapshot(review || paged)
                }
                "session.create" -> createThread(profile, input)
                "session.mutate" -> mutate(profile, input)
                "prompt.submit" -> submit(profile, input)
                "session.export" -> transcript(profile, input)
                else -> {
                    check(method == "client.capabilities" || GatewayReads.permits(method, input)) { "Unexpected $method" }
                    return false
                }
            }
            if (result == null) response.put("error", obj("code" to -32601))
            else response.put("result", result)
        } catch (e: Exception) {
            failure = failure ?: e
            response.put("error", obj("code" to 409))
        }
        socket.send(response.toString())
        return true
    }

    private fun mutate(profile: String, input: JSONObject): JSONObject {
        val parent = chats.getValue("default/folio")
        check(profile == parent.profile && input.getString("session_id") == parent.runtime)
        check(calls.lastOrNull() == "review " + parent.key)
        check(input.keys().asSequence().toSet() == setOf("session_id", "operation", "payload",
            "expected_revision", "expected_generation", "request_id"))
        fence(parent, input)
        val payload = input.getJSONObject("payload")
        val operation = input.getString("operation")
        val receipt = obj("session_id" to parent.runtime, "operation" to operation, "execution_generation" to parent.generation)
        when (operation) {
            "branch" -> {
                val whole = payload.length() == 0
                check(whole || payload.length() == 1 && payload.getInt("through_message_id") == 37)
                val sid = if (whole) "complete" else "fold"
                consume("branch $sid")
                val child = SessionsQaChat(profile, sid, if (whole) "Entire copy" else "Fold only", timeNow(), 1)
                check(chats.put(child.key, child) == null)
                child.rows.addAll(parent.rows.take(if (whole) parent.rows.size else 2).map { it.copyObject() })
                receipt.put("branched_session_id", sid)
            }
            "rewind" -> {
                check(payload.length() == 1 && payload.getInt("target_message_id") == 94)
                consume("rewind 94")
                val at = parent.rows.indexOfFirst { it.getInt("row_id") == 94 && it.text("role") == "user" }
                check(at > 0)
                parent.rows.subList(at, parent.rows.size).clear()
                parent.revision++
            }
            else -> error("Unexpected history mutation")
        }
        return receipt.put("revision", parent.revision)
    }

    private fun createThread(profile: String, input: JSONObject): JSONObject {
        check(profile == "default" && input.text("profile") == profile && input.text("source") == "gui" &&
            input.opt("follow_profile_config") == true && !input.has("messages") && !input.has("api_text"))
        val key = input.getString("request_id")
        check(key.isNotBlank())
        consume("create thread")
        if (createId == null) {
            createId = key
            // Reject a receipt for another Bot before any prompt can be delivered.
            return SessionsQaChat("ivy", "wrong", "Another proof", timeNow(), 1, "wrong").snapshot(false)
        }
        check(key == createId)
        val child = SessionsQaChat(profile, "binding-thread", "Fold width", timeNow(), 1, "binding-thread")
        check(chats.put(child.key, child) == null)
        return child.snapshot(false)
    }

    private fun submit(profile: String, input: JSONObject): JSONObject {
        val child = scenario == SessionsQaCase.THREAD
        val chat = chats.getValue(if (child) "default/binding-thread" else "default/folio")
        check(profile == chat.profile && input.text("session_id") == chat.runtime)
        val submission = input.getString("submission_id")
        check(submission.startsWith("hq-") && submissions.add(submission))
        val queued = child && prompts.isNotEmpty()
        check(if (queued) input.opt("queued") == true else !input.has("queued"))
        val expected = when (scenario) {
            SessionsQaCase.EDIT -> EDITED
            SessionsQaCase.REGENERATE -> PROMPT
            SessionsQaCase.EXCERPT -> QUOTED
            SessionsQaCase.THREAD -> if (queued) FOLLOW_UP else THREAD_ASK
            else -> error("Unexpected prompt")
        }
        check(input.getString("text") == expected)
        check(input.keys().asSequence().all { it in setOf("session_id", "text", "submission_id", "queued", "api_text") })
        if (child && !queued) {
            check(submission == "hq-$createId")
            val context = input.getString("api_text")
            check(context.startsWith("<thread-context>\n") && context.endsWith("</thread-context>\n\n$THREAD_ASK"))
            check(listOf(FIRST, ANCHOR, PROMPT, "still working", "[thread anchor: row 37]").all { it in context })
            check(SessionsQaData.SIDE_DRAFT !in context && SessionsQaData.HOME_DRAFT !in context)
        } else check(!input.has("api_text"))
        if (scenario in setOf(SessionsQaCase.EDIT, SessionsQaCase.REGENERATE))
            check(calls.takeLast(2) == listOf("rewind 94", "resume default/folio"))
        consume(if (queued) "queue child" else if (child) "send child" else "send folio")
        prompts += input.copyObject()
        val row = if (queued) 501 else 301
        if (!queued) {
            chat.rows += user(row, expected).put("submission_id", submission)
            chat.running = true
            chat.revision++
        }
        return obj("status" to if (queued) "queued" else "started", "user_row_id" to row,
            "ref" to obj("profile_id" to profile, "session_id" to chat.runtime),
            "execution_generation" to chat.generation, "admission_id" to "paper-$row")
    }

    private fun event(chat: SessionsQaChat, name: String, data: JSONObject, admission: String) {
        val params = obj("type" to name, "session_id" to chat.runtime, "seq" to ++sequence,
            "execution_generation" to chat.generation, "subscription_id" to "stream-" + chat.runtime,
            "admission_id" to admission, "payload" to data)
        check(sockets.getValue(chat.profile).send(obj("method" to "event", "params" to params).toString()))
    }

    private fun complete(chat: SessionsQaChat, row: Int, text: String) {
        chat.running = false
        chat.updated = timeNow()
        chat.rows += reply(row, text)
        chat.revision++
        event(chat, "message.complete", obj("text" to text, "row_id" to row, "run_id" to "print-$row"), "paper-" + (row - 1))
    }

    @Synchronized fun finishProof() {
        val chat = chats.getValue("default/press")
        chat.approval = false
        complete(chat, 42, FINISHED)
    }

    @Synchronized fun finishPrompt() {
        val chat = chats.getValue("default/folio")
        check(chat.running && prompts.size == 1)
        event(chat, "message.delta", obj("text" to "There are ", "run_id" to "print-302"), "paper-301")
        complete(chat, 302, ANSWER)
    }

    @Synchronized fun finishThread() {
        val chat = chats.getValue("default/binding-thread")
        check(prompts.size == 2 && chat.running)
        complete(chat, 302, THREAD_REPLY)
        chat.rows += user(501, FOLLOW_UP).put("submission_id", prompts.last().getString("submission_id"))
        event(chat, "turn.started", obj(), "paper-501")
        complete(chat, 502, FOLLOW_REPLY)
        chat.unread = true
    }

    private fun transcript(profile: String, input: JSONObject): JSONObject? {
        val chat = chats.getValue("default/folio")
        check(profile == "default" && input.getString("session_id") == chat.runtime)
        check(input.keys().asSequence().toSet() == setOf("session_id", "format", "redact"))
        val format = input.getString("format")
        val redact = input.get("redact") as Boolean
        consume("export $format $redact")
        return when (calls.count { it.startsWith("export ") }) {
            1 -> null
            2 -> obj("session_id" to "other-runtime", "format" to format, "content" to "Another Bot’s transcript")
            else -> {
                val text = chat.exportFixture(format, redact)
                exports += text
                val alias = when (format) { "md" -> "markdown"; "json" -> "snapshot"; else -> format }
                obj("session_id" to chat.runtime, "format" to alias, "filename" to "../Proof:copy.old", "content" to text)
            }
        }
    }
}
