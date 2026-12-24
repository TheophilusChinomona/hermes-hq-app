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

internal enum class ComparisonQaCase {
    PRODUCTS, STREAM, SEND, PRODUCT_GALLERY,
    CANCEL, APPROVAL, STALE, TOTAL, OWNERS,
    FLIGHTS, HOTELS, HOTEL_GALLERY, WATCH, PAY, DECLINE, PRICE_CHANGE, FARE, RATE;

    val direct get() = this in setOf(WATCH, PAY, DECLINE, PRICE_CHANGE, FARE, RATE)
    val sends get() = this == SEND || direct && this != PRICE_CHANGE

    val sample get() = this == PRODUCT_GALLERY || this == HOTEL_GALLERY
}

/**
 * The gateway owns the transcript. A review or draft cannot advance it. Only explicit
 * fixture events, a reseeded history or the single permitted text submission can do so.
 * Keep the surrounding device test's login, TLS, WebSocket handshake and model lifecycle.
 */
internal class LoopbackComparisons(
    val scenario: ComparisonQaCase,
    private val port: Int,
    private val maple: JSONObject,
    private val room: JSONObject,
) {
    private class Chat(val profile: String, val runtime: String) {
        var socket: WebSocket? = null
        var sequence = 0
        var revision = 1
        var reads = 0
        val rows = mutableListOf(ComparisonQaData.user(1, ComparisonQaData.NOTE))
    }

    val photoRequests = java.util.concurrent.CopyOnWriteArrayList<String>()
    fun photo(url: okhttp3.HttpUrl): ByteArray {
        val expected = when (scenario) {
            ComparisonQaCase.PRODUCTS -> listOf("birch/side", "birch/front")
            ComparisonQaCase.HOTELS -> listOf("drift/room", "drift/deck")
            else -> error("Unexpected comparison photo request")
        }
        val next = expected[photoRequests.size]
        check(url.toString() == "https://example.com/art/$next.png")
        photoRequests.add(next)
        val bitmap = android.graphics.Bitmap.createBitmap(48, 32, android.graphics.Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(if (next == expected.first()) 0xff982d56.toInt() else 0xff194086.toInt())
        val buffer = java.io.ByteArrayOutputStream()
        check(bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, buffer))
        bitmap.recycle()
        return buffer.toByteArray()
    }

    private val primary = Chat("default", "rt")
    private val profiles = buildMap<String, Chat> {
        put(primary.profile, primary)
        if (scenario == ComparisonQaCase.OWNERS) put("ivy", Chat("ivy", "rt-ivy"))
    }
    private val tickets = mutableSetOf<String>()
    private var issued = 0
    private var loggedIn = false
    private var sidebarReads = 0
    private var allowed: Draft? = null
    private var reviewChecks = 0
    private var waitingForReview = false
    private var submitted: String? = null
    private var readBack = false
    private var refuse = false
    private var refused = false
    @Volatile private var failure: String? = null

    fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    // Check the real outgoing URL here. HTTP/2 can omit Host on the recorded request.
    fun requireLoopback(url: HttpUrl) {
        if (scenario.sample || !url.isHttps || url.host != "127.0.0.1" || url.port != port ||
            url.username.isNotEmpty() || url.password.isNotEmpty()) {
            failure = "A comparison attempted to leave its isolated transport"
            throw IOException("Unexpected comparison destination")
        }
    }

    private fun rejected(kind: String, e: Exception) {
        val line = e.stackTrace.firstOrNull { it.fileName == "LoopbackComparisons.kt" }?.lineNumber
        failure = failure ?: "Rejected $scenario $kind request at LoopbackComparisons.kt:$line"
    }

    @Synchronized fun http(
        request: RecordedRequest, path: String, signedIn: Boolean, shared: WebSocketListener,
    ): MockResponse? = try {
        val url = requireNotNull(request.requestUrl)
        val read = request.method == "GET" && request.bodySize == 0L
        fun reply(data: JSONObject) = MockResponse().setHeader("Content-Type", "application/json")
            .setBody(data.toString())
        require(!scenario.sample)
        when (path) {
            "/api/status", "/api/auth/providers" -> {
                require(read)
                null
            }
            "/auth/password-login" -> {
                require(!loggedIn && !signedIn && request.method == "POST" && url.querySize == 0)
                val data = JSONObject(request.body.clone().readUtf8())
                require(data.opt("username") == "gallery" && data.opt("provider") == "fictional" &&
                    data.opt("password") == "fictional-example" && data.length() == 3)
                loggedIn = true
                null // Existing fixture issues the cookie and counts the login.
            }
            "/api/auth/ws-ticket" -> {
                require(loggedIn && signedIn && request.method == "POST" && url.querySize == 0)
                val data = request.body.clone().readUtf8()
                require(data.isEmpty() || JSONObject(data).length() == 0)
                val ticket = "comparison-" + ++issued
                tickets += ticket
                reply(obj("ticket" to ticket))
            }
            "/api/ws" -> {
                require(read && loggedIn && !signedIn && request.getHeader("Cookie") == null)
                require(url.querySize == url.queryParameterNames.size &&
                    url.queryParameterNames.all { it == "profile" || it == "ticket" })
                require(tickets.remove(requireNotNull(url.queryParameter("ticket"))))
                val owner = profiles.getValue(url.queryParameter("profile") ?: "default")
                MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        synchronized(this@LoopbackComparisons) {
                            owner.socket = webSocket
                            owner.sequence = 0
                        }
                        shared.onOpen(webSocket, response)
                    }
                    override fun onMessage(webSocket: WebSocket, text: String) = shared.onMessage(webSocket, text)
                    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) =
                        shared.onClosing(webSocket, code, reason)
                })
            }
            else -> {
                require(loggedIn && signedIn && read)
                when (path) {
                    "/api/auth/me" -> null
                    "/api/profiles/sessions/sidebar" -> {
                        require(url.queryParameterValues("profile").size <= 1 &&
                            url.queryParameter("profile") in setOf(null, "all", "default"))
                        sidebarReads++
                        val chats = JSONArray().put(room).put(obj("id" to "proofs", "profile" to "default",
                            "title" to "Paper proofs", "last_active" to 1_750_000_000L, "pinned" to true))
                        if ("ivy" in profiles) chats.put(obj("id" to "room", "profile" to "ivy", "title" to "Ivy proofs"))
                        reply(obj("recents" to obj("sessions" to chats)))
                    }
                    // The shared Tasks visibility switch refreshes on connection and foreground.
                    "/api/plugins/hermes-hq-push/tasks/settings" -> {
                        require(url.querySize == 1 && url.queryParameter("profile") == "default")
                        reply(obj("enabled" to true))
                    }
                    "/api/plugins/hermes-hq-push/tasks" -> {
                        require(url.querySize == 1 && url.queryParameter("profile") == "default")
                        reply(obj("rev" to 1, "tasks" to JSONArray(), "sections" to JSONArray(),
                            "offers" to JSONArray(), "settings" to obj("enabled" to true)))
                    }
                    // The jobs badge may refresh during any chat operation.
                    "/api/cron/jobs" -> {
                        val roster = if (profiles.size == 1) "default" else "all"
                        require(url.querySize == 1 && url.queryParameter("profile") == roster)
                        reply(obj("jobs" to JSONArray()))
                    }
                    // A foreground chat checks for the browser activity indicator without opening a viewer.
                    "/api/plugins/hermes-hq-browser/health", "/api/plugins/dispatch-browser/health" -> {
                        require(url.querySize == 1 && url.queryParameter("profile") == "default")
                        MockResponse().setResponseCode(404)
                    }
                    "/api/groups", "/api/groups/list", "/api/plugins/hermes-hq-groups/status",
                    "/api/plugins/hermes-hq-groups/groups", "/api/dashboard/plugins" -> null
                    "/api/plugins/hermes-hq-push/status" -> {
                        require((scenario == ComparisonQaCase.SEND || scenario.direct) && url.queryParameter("profile") == "default")
                        reply(obj("ok" to true))
                    }
                    else -> {
                        // Only fixed endpoint names from this in-process fixture, never request data.
                        val route = path.takeIf { it.matches(Regex("/api/[a-z/-]{1,72}")) } ?: "unlisted"
                        failure = failure ?: "Unexpected $scenario read of $route"
                        error("Unexpected HTTP read")
                    }
                }
            }
        }
    } catch (e: Exception) {
        rejected("HTTP", e)
        MockResponse().setResponseCode(403)
    }

    @Synchronized fun rpc(socket: WebSocket, rpc: JSONObject): Boolean {
        val method = rpc.getString("method")
        val input = rpc.child("params")
        fun answer(body: JSONObject) {
            check(socket.send(body.put("jsonrpc", "2.0").put("id", rpc.get("id")).toString()))
        }
        try {
            val chat = profiles.values.single { it.socket === socket }
            require(loggedIn && !scenario.sample)
            when (method) {
                "subagent.list" -> {
                    require(input.length() == 2 && input.opt("profile") == chat.profile &&
                        input.opt("session_id") == chat.runtime && chat.reads > 0)
                    answer(obj("result" to obj("subagents" to JSONArray())))
                }
                "bot_delivery.list" -> {
                    require(input.length() == 1 && input.opt("profile") == chat.profile)
                    answer(obj("result" to obj("sender" to chat.profile, "deliveries" to JSONArray())))
                }
                "runtime.describe" -> {
                    require(input.length() == 0)
                    answer(obj("error" to obj("code" to -32601, "message" to "Contract discovery unavailable")))
                }
                "profiles.list" -> {
                    require(chat === primary)
                    require(!input.has("profile") || input.opt("profile") == "default" || input.opt("profile") == "all")
                    val bots = JSONArray().put(maple)
                    if ("ivy" in profiles) bots.put(obj("name" to "ivy", "display_name" to "Ivy",
                        "canonical_session" to obj("id" to "room"), "ui_meta_revisions" to obj()))
                    answer(obj("result" to obj("profiles" to bots)))
                }
                "session.resume" -> {
                    require(sidebarReads > 0 && input.opt("session_id") == "room")
                    require(!input.has("profile") || input.opt("profile") == chat.profile)
                    require(input.keys().asSequence().all { it == "profile" || it == "session_id" ||
                        it == "omit_messages" && input.opt(it) == false })
                    if (refuse) {
                        require(chat === primary && !refused)
                        refuse = false
                        refused = true
                        answer(obj("error" to obj("code" to 409, "message" to "This item changed. Refresh and review before saving.")))
                    } else {
                        chat.reads++
                        if (chat === primary && submitted != null) readBack = true
                        answer(obj("result" to obj(
                            "session_id" to chat.runtime, "stored_session_id" to "room", "profile" to chat.profile,
                            "execution_generation" to 2, "revision" to chat.revision, "subscription_id" to "sub-" + chat.profile,
                            "messages_omitted" to false, "messages" to JSONArray(chat.rows),
                        )))
                    }
                }
                "session.transcript" -> {
                    require(chat.reads > 0 && input.opt("session_id") == chat.runtime)
                    require(!input.has("profile") || input.opt("profile") == chat.profile)
                    if (waitingForReview) {
                        check(chat === primary && input.opt("order") == "latest" && input.optInt("limit") == 120)
                        waitingForReview = false
                        reviewChecks++
                        if (scenario == ComparisonQaCase.PRICE_CHANGE) {
                            primary.rows[1] = ComparisonQaData.order(20, ComparisonQaData.folio("38.00"))
                            primary.revision++
                        }
                    }
                    answer(obj("result" to obj("session_id" to chat.runtime, "profile" to chat.profile,
                        "execution_generation" to 2, "revision" to chat.revision, "rows" to JSONArray(chat.rows))))
                }
                "prompt.submit" -> {
                    val reviewed = checkNotNull(allowed)
                    require(chat === primary && chat.reads > 0 && submitted == null && scenario.sends && !waitingForReview)
                    // The authenticated socket identifies the Bot. Never accept a conflicting explicit owner.
                    require(input.opt("session_id") == chat.runtime)
                    if (input.has("profile")) require(input.opt("profile") == chat.profile)
                    require(input.opt("text") == reviewed.text && input.opt("submission_id") is String &&
                        input.text("submission_id").isNotBlank())
                    require(input.keys().asSequence().all { it in setOf("profile", "session_id", "text", "input_id", "submission_id") })
                    if (scenario.direct) {
                        require(reviewChecks == 1 && input.getString("submission_id").startsWith("hq-"))
                    } else {
                        val ids = setOf(reviewed.input, "hq-" + reviewed.input)
                        if (input.has("input_id")) require(input.opt("input_id") is String && input.getString("input_id") in ids)
                        else require(input.getString("submission_id") in ids)
                    }
                    allowed = null
                    submitted = reviewed.text
                    chat.rows += ComparisonQaData.user(80, reviewed.text).put("submission_id", input.get("submission_id"))
                    chat.revision++
                    answer(obj("result" to obj("status" to "started", "admission_id" to "qa-note",
                        "execution_generation" to 2, "user_row_id" to 80,
                        "ref" to obj("session_id" to chat.runtime, "profile_id" to chat.profile))))
                }
                "client.capabilities", "client.hello", "client.activity", "ping", "gateway.ping",
                "commands.catalog", "groups.list", "groups.capabilities", "plugins.list" -> return false
                else -> {
                    val name = method.takeIf { it.matches(Regex("[a-zA-Z_.]{1,64}")) } ?: "unlisted"
                    failure = failure ?: "Unexpected $scenario RPC $name"
                    error("Unexpected comparison RPC")
                }
            }
        } catch (e: Exception) {
            rejected("WebSocket", e)
            answer(obj("error" to obj("code" to 403, "message" to "Unexpected comparison request")))
        }
        return true
    }

    private fun frame(type: String, body: JSONObject, runtime: String = primary.runtime) {
        checkRequests()
        check(primary.reads > 0)
        val params = obj("type" to type, "seq" to ++primary.sequence, "session_id" to runtime, "payload" to body)
        check(checkNotNull(primary.socket).send(obj("method" to "event", "params" to params).toString()))
    }

    @Synchronized fun reads(profile: String = "default") = profiles.getValue(profile).reads

    /** Only the ordinary session.resume response supplies history to the UI. */
    @Synchronized fun publish(rows: List<JSONObject>, profile: String = "default") {
        val chat = profiles.getValue(profile)
        check(submitted == null && !refuse)
        chat.rows.subList(1, chat.rows.size).clear()
        chat.rows.addAll(rows)
        chat.revision++
        if (chat === primary) frame("session.replay_gap", obj())
        else check(chat.reads == 0)
    }

    @Synchronized fun failRefresh() {
        check(!refuse && !refused)
        refuse = true
        frame("session.replay_gap", obj())
    }

    @Synchronized fun startStream() {
        val other = obj("run_id" to "unrelated", "text" to "Elsewhere", "tool_calls" to JSONArray().put(
            ComparisonQaData.call("outside", "show_products", ComparisonQaData.lamps())))
        frame("message.complete", other, "unrelated-runtime")
        frame("message.start", obj("run_id" to "catalog-turn"))
    }

    @Synchronized fun completeStream() {
        val args = ComparisonQaData.lamps()
        val live = obj("id" to "catalog-10", "name" to "show_products", "argsText" to args.toString())
        primary.rows += ComparisonQaData.catalog().put("content", ComparisonQaData.STREAM_TEXT)
        primary.revision++
        frame("message.complete", obj("run_id" to "catalog-turn", "text" to ComparisonQaData.STREAM_TEXT,
            "persisted_turn" to obj("final_assistant_row_id" to 10), "tool_calls" to JSONArray().put(live)))
    }

    @Synchronized fun expectDecision(words: String) {
        check(scenario.direct && allowed == null && submitted == null && reviewChecks == 0)
        waitingForReview = true
        if (scenario.sends) allowed = Draft(text = words)
    }

    @Synchronized fun checked() = reviewChecks == 1

    @Synchronized fun expectQuestion(draft: Draft) {
        check(scenario == ComparisonQaCase.SEND && allowed == null && submitted == null)
        check(draft.text == ComparisonQaData.QUESTION + "\n\n" + ComparisonQaWords.price)
        check(draft.files.isEmpty() && draft.links.isEmpty() && draft.quote.isEmpty() && !draft.uncertain)
        allowed = draft
    }

    @Synchronized fun replyToQuestion() {
        check(submitted != null && allowed == null && primary.rows.last().optInt("row_id") == 80)
        primary.rows += obj("role" to "assistant", "row_id" to 81, "content" to ComparisonQaData.CHAT_REPLY)
        primary.revision++
        frame("message.complete", obj("run_id" to "qa-reply", "admission_id" to "qa-note",
            "persisted_turn" to obj("final_assistant_row_id" to 81), "text" to ComparisonQaData.CHAT_REPLY))
    }

    @Synchronized fun verify() {
        checkRequests()
        check(tickets.isEmpty() && !refuse && allowed == null)
        if (scenario.sample) {
            check(issued == 0 && !loggedIn)
            return
        }
        check(issued > 0 && sidebarReads > 0 && primary.reads >= 2)
        check(profiles.values.all { it.reads > 0 })
        check(refused == (scenario == ComparisonQaCase.STREAM))
        check(!waitingForReview && (reviewChecks == 1) == scenario.direct)
        check((submitted != null) == scenario.sends && readBack == (submitted != null))
    }
}
