package com.hqbot.android

import com.hqbot.android.work.JOBS
import com.hqbot.android.work.TASKS
import okhttp3.HttpUrl
import okhttp3.WebSocket
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

internal enum class QuickQaWrite { COMPLETE, RUN, LOST_RUN, DENY, SEND, LOST_SEND }

/**
 * The parent owns login, ticket exchange, TLS, sockets and Maple's conversation. Both Bots
 * deliberately have the same stored chat ID and job ID. Each write needs a one-use expectation
 * installed immediately before the final UI action. No request is forwarded to another server.
 */
internal class QuickQaGateway(private val port: Int, maple: JSONObject, room: JSONObject) {
    private val profiles = JSONArray().put(maple).put(obj("name" to "ivy", "display_name" to "Ivy",
        "canonical_session" to obj("id" to "room"), "ui_meta_revisions" to obj()))
    private val ivyRoom = obj("id" to "room", "profile" to "ivy", "title" to "Paper proofs")
    private val sessions = JSONArray().put(room).put(ivyRoom)
        .put(obj("id" to "side", "profile" to "default", "title" to "Print list"))
        .put(obj("id" to "side", "profile" to "ivy", "title" to "Print list", "pinned" to true))
    private val history = JSONArray()
        .put(obj("row_id" to 1, "role" to "user", "content" to "Saved paper note"))
        .put(obj("row_id" to 2, "role" to "assistant", "content" to "This is an earlier reply."))
    private val request = obj("kind" to "approval", "prompt_id" to "proof-request",
        "execution_generation" to 4, "command" to "Read the paper sample list",
        "choices" to JSONArray(listOf("once", "deny")))
    private var mapleSocket: WebSocket? = null
    private var ivySocket: WebSocket? = null
    private var verifiedRequest = false
    private var pending: QuickQaWrite? = null
    private var words = ""
    private val writes = mutableListOf<QuickQaWrite>()
    @Volatile private var failure: String? = null

    @Volatile var approval = false
    @Volatile var duplicateJob = false
    @Volatile var revisedJob = false
    @Volatile var revisedTask = false
    @Volatile var tasksDown = false
    @Volatile var locked = false
    @Volatile var ivyReads = 0
        private set
    @Volatile var taskReads = 0
        private set
    @Volatile var submission = ""
        private set
    private var completed = false
    private var awaitingReply = false
    private var readingAnswer = false

    fun requireLoopback(url: HttpUrl) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port) {
            failure = "Favorites attempted to leave the disposable gateway"
            throw IOException(failure)
        }
    }

    fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun expect(change: QuickQaWrite, message: String = "") {
        checkRequests()
        check(pending == null)
        pending = change
        words = message
        verifiedRequest = false
    }

    @Synchronized fun verify(vararg expected: QuickQaWrite) {
        checkRequests()
        check(pending == null && writes == expected.toList()) {
            "Expected ${expected.toList()}, received $writes, awaiting $pending"
        }
    }

    @Synchronized fun finish(unconfirmed: List<String>) {
        checkRequests()
        check(pending == null && !awaitingReply) { "Unfinished Favorites request" }
        val expected = if (QuickQaWrite.LOST_SEND in writes) listOf(submission) else emptyList()
        check(unconfirmed == expected) { "Unconfirmed messages did not match the gateway receipts" }
    }

    // Opening an unread Bot Chat can also mark that exact thread read. This is independent
    // of submitting the question and must never affect Maple's same-ID chat or either pin.
    @Synchronized fun openingAnswer() {
        check(!awaitingReply && writes == listOf(QuickQaWrite.SEND))
        readingAnswer = true
    }

    private fun consume(change: QuickQaWrite) {
        require(pending == change)
        pending = null
        writes += change
    }

    private fun json(value: JSONObject) = MockResponse()
        .setHeader("Content-Type", "application/json").setBody(value.toString())

    private fun task() = obj("id" to "paper", "who" to "me", "status" to if (completed) "done" else "open",
        "rev" to if (completed) 9 else if (revisedTask) 8 else 7,
        "title" to if (revisedTask) "Count the blue sheets" else "Count the sheets",
        "notes" to "The tray is on the left.")
    private fun job(owner: String): JSONObject {
        val updated = owner == "ivy" && revisedJob
        return obj("id" to "proof", "profile" to owner, "name" to "Print digest",
            "state" to "scheduled", "enabled" to true, "schedule" to if (updated) "0 9 * * *" else "0 8 * * *",
            "deliver" to if (updated) "inbox" else "local",
            "prompt" to when {
                owner == "default" -> "Count the frames."
                updated -> "Count the blue proofs."
                else -> "Count the proofs."
            })
    }

    // Called only after the shared dispatcher's signed-in check. The dock also reads all jobs.
    @Synchronized fun http(request: RecordedRequest, route: String): MockResponse? {
        val owner = request.requestUrl?.queryParameter("profile")
        try {
            if (request.method == "GET") return when (route) {
                "/api/profiles/sessions/sidebar" -> json(obj("recents" to obj("sessions" to sessions)))
                "/api/sessions/room/mutation-snapshot" -> if (readingAnswer && owner == "ivy")
                    json(obj("exists" to true, "profile" to owner, "stored_session_id" to "room",
                        "runtime_revision" to 6, "runtime_generation" to 4)) else null
                "/api/sessions/room" -> if (readingAnswer && owner == "ivy") json(ivyRoom) else null
                TASKS -> {
                    taskReads++
                    if (tasksDown) MockResponse().setResponseCode(503)
                    else json(obj("tasks" to JSONArray().put(task()), "sections" to JSONArray(), "read_only" to locked))
                }
                JOBS -> {
                    require(owner in setOf("default", "ivy", "all"))
                    if (owner == "ivy") ivyReads++
                    val jobs = JSONArray()
                    if (owner != "ivy") jobs.put(job("default"))
                    if (owner != "default") {
                        jobs.put(job("ivy"))
                        if (duplicateJob) jobs.put(job("ivy").put("prompt", "Count the ribbons."))
                    }
                    json(obj("jobs" to jobs, "read_only" to locked))
                }
                "$JOBS/proof/runs" -> {
                    // A lost acknowledgement can coexist with a completed run. Jobs is authoritative.
                    val runs = JSONArray()
                    if (owner == "ivy" && writes.any { it == QuickQaWrite.LOST_RUN || it == QuickQaWrite.RUN })
                        runs.put(obj("id" to "paper-run", "job_id" to "proof", "profile" to owner,
                            "title" to "Evening proof run", "status" to "completed", "preview" to "All 24 proofs checked."))
                    json(obj("profile" to owner, "job_id" to "proof", "runs" to runs))
                }
                else -> null
            }
            if (route == "/api/auth/ws-ticket" && request.method == "POST") return null
            require(!locked && request.requestUrl?.querySize == 1)
            val body = JSONObject(request.body.clone().readUtf8())
            return when (route) {
                "/api/sessions/room" -> {
                    require(readingAnswer && owner == "ivy" && request.method == "PATCH")
                    require(body.text("profile") == owner && body.opt("unread") == false)
                    require(body.text("request_id").isNotBlank() && body.optLong("expected_revision") == 6L &&
                        body.optLong("expected_generation") == 4L)
                    val allowed = setOf("profile", "unread", "request_id", "expected_revision",
                        "expected_generation", "last_read_at")
                    require(body.keys().asSequence().all { it in allowed })
                    readingAnswer = false
                    json(obj("ok" to true, "profile" to owner, "session_id" to "room"))
                }
                "$TASKS/paper" -> {
                    require(request.method == "PATCH" && owner == "default" && revisedTask && !completed && !tasksDown)
                    require(sameJson(body, obj("status" to "done", "rev" to 8)))
                    consume(QuickQaWrite.COMPLETE)
                    completed = true
                    json(obj("task" to task()))
                }
                "$JOBS/proof/trigger" -> {
                    require(request.method == "POST" && owner == "ivy" && !duplicateJob && body.length() == 0)
                    if (revisedJob) {
                        consume(QuickQaWrite.LOST_RUN)
                        MockResponse().setResponseCode(503)
                    } else {
                        consume(QuickQaWrite.RUN)
                        json(job("ivy"))
                    }
                }
                else -> error("Unexpected write")
            }
        } catch (_: Exception) {
            failure = "Unexpected, repeated or incorrectly scoped Favorites HTTP ${request.method} at $route"
            return MockResponse().setResponseCode(409)
        }
    }

    @Synchronized fun rpc(socket: WebSocket, rpc: JSONObject): Boolean {
        val method = rpc.text("method")
        val input = rpc.child("params")
        val owner = input.text("profile").ifBlank { "default" }
        val envelope = obj("jsonrpc" to "2.0", "id" to rpc.get("id"))
        try {
            val response = when (method) {
                "profiles.list" -> obj("profiles" to profiles)
                "session.resume" -> {
                    require(input.text("session_id") == "room")
                    if (owner == "default") {
                        require(socket !== ivySocket)
                        mapleSocket = socket
                        return false
                    }
                    require(owner == "ivy" && socket !== mapleSocket)
                    ivySocket = socket
                    if (input.optBoolean("omit_messages") && approval && pending == QuickQaWrite.DENY)
                        verifiedRequest = true
                    obj("profile" to "ivy", "session_id" to "ivy-runtime", "stored_session_id" to "room",
                        "title" to "Paper proofs", "revision" to 6, "execution_generation" to 4,
                        "subscription_id" to "ivy-sub",
                        "messages" to history, "prompts" to JSONArray().apply { if (approval) put(request) })
                }
                "approval.respond" -> {
                    require(socket === ivySocket && verifiedRequest && approval)
                    require(sameJson(input, obj("profile" to "ivy", "session_id" to "ivy-runtime",
                        "prompt_id" to "proof-request", "execution_generation" to 4, "choice" to "deny")))
                    consume(QuickQaWrite.DENY)
                    approval = false
                    obj("status" to "resolved", "prompt_id" to "proof-request")
                }
                "prompt.submit" -> {
                    val lost = pending == QuickQaWrite.LOST_SEND
                    val runtime = if (lost) "rt" else "ivy-runtime"
                    require(if (lost) socket === mapleSocket && owner == "default" else socket === ivySocket && owner == "ivy")
                    val id = input.getString("submission_id")
                    require(id.startsWith("hq-") && id.length > 3 && submission.isEmpty() && words.isNotBlank())
                    require(sameJson(input, obj("session_id" to runtime, "text" to words, "submission_id" to id,
                        "profile" to "ivy".takeUnless { lost })))
                    consume(if (lost) QuickQaWrite.LOST_SEND else QuickQaWrite.SEND)
                    submission = id
                    if (!lost) {
                        history.put(obj("row_id" to 3, "role" to "user", "content" to words, "submission_id" to id))
                        awaitingReply = true
                    }
                    obj("status" to if (lost) "unknown" else "started", "admission_id" to "press-turn",
                        "execution_generation" to if (lost) 2 else 4, "user_row_id" to 3.takeUnless { lost },
                        "ref" to obj("session_id" to runtime, "profile_id" to owner))
                }
                "session.create", "session.mutate", "session.steer", "session.redirect", "session.branch",
                "session.branch_stored", "message.react", "file.attach", "image.attach_bytes", "prompt.cancel",
                "slash.exec", "profiles.configure", "config.set", "clarify.respond", "cron.run", "inbox.read" ->
                    error("Unexpected change")
                else -> return false
            }
            envelope.put("result", response)
        } catch (_: Exception) {
            failure = "Unexpected, repeated or incorrectly scoped Favorites RPC $method"
            envelope.put("error", obj("code" to 409))
        }
        socket.send(envelope.toString())
        return true
    }

    // Release the reply only after the test sees the waiting state or a routine receipt.
    @Synchronized fun reply(text: String) {
        check(awaitingReply)
        awaitingReply = false
        history.put(obj("row_id" to 4, "role" to "assistant", "content" to text))
        check(checkNotNull(ivySocket).send(obj("method" to "event", "params" to obj(
            "type" to "message.complete", "session_id" to "ivy-runtime", "seq" to 1,
            "execution_generation" to 4, "subscription_id" to "ivy-sub", "admission_id" to "press-turn",
            "payload" to obj("row_id" to 4, "text" to text))).toString()))
    }
}
