package com.hqbot.android

import okhttp3.HttpUrl
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject

/** Opt-in dispatcher for GatewayDeviceTest's HTTPS server. Keep its actual login, ready
 * event and ordinary chat. Bind replies to the profile on each authenticated upgrade,
 * including profiles.describe, whose params do not carry the connection's profile. */
internal class IdentityQaGateway(private val port: Int) {
    private val world = IdentityQaDirectory()
    private val tickets = mutableSetOf<String>()
    private val steps = ArrayDeque<String>()
    private var pending: IdentityQaChange? = null
    private var reviewedDesign: IdentityQaChange? = null
    private val writes = mutableListOf<String>()
    private val descriptions = mutableMapOf<String, Int>()
    private val folders = mutableMapOf<String, Int>()
    private val histories = mutableListOf<String>()
    private val runLists = mutableListOf<String>()
    private val documentReads = mutableMapOf<String, Int>()
    @Volatile private var rejection: String? = null
    @Volatile var offline = false

    fun requireLoopback(url: HttpUrl) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port) {
            rejection = "Identity QA prevented a request outside the fixture."
            error(checkNotNull(rejection))
        }
    }

    fun checkRequests() {
        rejection?.let { throw AssertionError(it) }
    }

    @Synchronized fun settled() {
        checkRequests()
        check(steps.isEmpty() && pending == null && reviewedDesign == null) { "Identity QA still expects $steps" }
    }

    @Synchronized fun inspect(block: IdentityQaDirectory.() -> Unit) {
        settled()
        world.block()
    }

    @Synchronized fun assertWrites(vararg calls: String) {
        settled()
        check(writes == calls.toList()) { "Expected ${calls.toList()}, received $writes" }
    }

    @Synchronized fun described(owner: String) = descriptions[owner] ?: 0
    @Synchronized fun projectsRead(owner: String) = folders[owner] ?: 0
    @Synchronized fun reads(owner: String) = documentReads[owner] ?: 0
    @Synchronized fun resumed(owner: String) = histories.count { it == owner }
    @Synchronized fun runsRead() = runLists.toList()

    /** A null change expects only a read, for example when a stale review must fail. */
    @Synchronized fun directory(change: IdentityQaChange? = null) =
        expect(listOf("registry", "roster"), change)

    @Synchronized fun duplicate(create: IdentityQaChange, design: IdentityQaChange) {
        directory(create)
        reviewedDesign = design
        steps.addAll(listOf(design.operation, "registry", "roster"))
    }

    @Synchronized fun document(owner: String, save: String? = null, lostReply: Boolean = false) {
        val write = save?.let { value ->
            IdentityQaChange("PUT $owner", obj("content" to value), readback = !lostReply,
                status = if (lostReply) 503 else 200) {
                val old = documents.getValue(owner)
                check(!old.managed && value != old.content)
                documents[owner] = IdentityQaDocument(value, old.revision + 1)
                obj("ok" to true)
            }
        }
        expect(listOf("GET $owner"), write)
    }

    private fun expect(reads: List<String>, change: IdentityQaChange?) {
        settled()
        steps.addAll(reads)
        if (change != null) {
            pending = change
            steps.addLast(change.operation)
            if (change.readback) steps.addAll(reads)
        }
    }

    private fun observed(step: String) {
        if (steps.isEmpty()) return
        check(steps.first() == step) { "Order" }
        steps.removeFirst()
    }

    private fun mutate(operation: String, input: JSONObject?): JSONObject {
        val approved = checkNotNull(pending)
        check(approved.operation == operation && sameJson(approved.body, input))
        observed(operation)
        pending = reviewedDesign
        reviewedDesign = null
        writes.add(operation)
        return approved.respond(world)
    }

    private fun rejected(failure: Exception) {
        val site = failure.stackTrace.firstOrNull { it.fileName?.startsWith("IdentityQa") == true }
        rejection = rejection ?: "Unexpected identity request at ${site?.fileName}:${site?.lineNumber}, " +
            "expected ${steps.firstOrNull() ?: "read only"}."
    }

    private fun reply(data: JSONObject) = MockResponse().setHeader("Content-Type", "application/json")
        .setBody(data.toString())

    @Synchronized fun http(
        request: RecordedRequest, route: String, signedIn: Boolean, shared: WebSocketListener,
    ): MockResponse? {
        return try {
            if (offline) {
                check(request.method == "GET" || route == "/api/auth/ws-ticket" && signedIn && request.method == "POST")
                return MockResponse().setResponseCode(503)
            }
            val url = checkNotNull(request.requestUrl)
            val owner = url.queryParameter("profile")
            when {
                route == "/api/auth/ws-ticket" -> {
                    check(signedIn && request.method == "POST" && url.querySize == 0)
                    check(request.body.clone().readUtf8() == "{}")
                    val ticket = "paper-" + id()
                    tickets.add(ticket)
                    reply(obj("ticket" to ticket))
                }
                route == "/api/ws" -> {
                    check(!signedIn && request.getHeader("Cookie") == null && request.getHeader("Authorization") == null)
                    check(request.method == "GET" && owner != null && owner in world.bots && url.querySize == 2)
                    check(tickets.remove(checkNotNull(url.queryParameter("ticket"))))
                    MockResponse().withWebSocketUpgrade(connection(owner, shared))
                }
                route == "/api/profiles/sessions/sidebar" -> {
                    check(signedIn && request.method == "GET" && url.encodedQuery == "limit=200")
                    reply(world.sidebar())
                }
                route == "/api/profiles" -> {
                    check(signedIn && request.method == "GET" && url.encodedQuery == "profile=default")
                    observed("registry")
                    if (world.view in setOf(IdentityQaView.UNAVAILABLE, IdentityQaView.ROSTER_ONLY))
                        MockResponse().setResponseCode(503)
                    else reply(world.directory(registry = true))
                }
                route.startsWith("/api/profiles/") -> {
                    check(signedIn && owner != null && url.encodedQuery == "profile=$owner")
                    val soul = route == "/api/profiles/$owner/soul"
                    check(soul || route == "/api/profiles/$owner")
                    val action = "${request.method} $owner"
                    when {
                        soul && request.method == "GET" -> {
                            // A model copy or comparison must never fetch a private document.
                            check(steps.isNotEmpty())
                            observed(action)
                            documentReads[owner] = reads(owner) + 1
                            reply(world.documents.getValue(owner).json())
                        }
                        soul && request.method == "PUT" || !soul && request.method in setOf("PATCH", "DELETE") -> {
                            val input = if (request.bodySize == 0L) null else JSONObject(request.body.clone().readUtf8())
                            val status = checkNotNull(pending).status
                            reply(mutate(action, input)).setResponseCode(status)
                        }
                        else -> error("Profile verb")
                    }
                }
                route.startsWith("/api/cron/") -> {
                    check(signedIn && request.method == "GET" && owner != null)
                    if (route == "/api/cron/jobs") {
                        check(url.querySize == 1 && (owner == "all" || owner in world.bots))
                        reply(world.jobs(owner))
                    } else {
                        check(route == "/api/cron/jobs/outline/runs" && owner == world.printOwner)
                        check(url.querySize == 2 && url.queryParameter("limit") == "100")
                        runLists.add(owner)
                        reply(obj("job_id" to "outline", "profile" to owner, "runs" to JSONArray()))
                    }
                }
                else -> {
                    // Only the existing shared sign-in posts outside the reviewed profile routes.
                    check(request.method == "GET" || route == "/auth/password-login" && request.method == "POST")
                    null
                }
            }
        } catch (failure: Exception) {
            rejected(failure)
            MockResponse().setResponseCode(400)
        }
    }

    private fun connection(owner: String, shared: WebSocketListener) = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) = shared.onOpen(webSocket, response)
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = shared.onClosing(webSocket, code, reason)
        override fun onMessage(webSocket: WebSocket, text: String) {
            val call = JSONObject(text)
            val packet = dispatch(owner, call.text("method"), call.child("params"))
            if (packet == null) shared.onMessage(webSocket, text)
            else webSocket.send(packet.put("jsonrpc", "2.0").put("id", call.get("id")).toString())
        }
    }

    private fun rpcError(code: Int) = obj("error" to obj("code" to code))

    @Synchronized private fun dispatch(owner: String, method: String, input: JSONObject): JSONObject? {
        return try {
            val result = when (method) {
                "profiles.list" -> {
                    check(input.length() == 1 && input.opt("include_sessions") is Boolean)
                    // More can read shared project preferences on the Bot being left.
                    if (input.getBoolean("include_sessions")) {
                        check(owner == "default")
                        observed("roster")
                    }
                    if (world.view == IdentityQaView.UNAVAILABLE) return rpcError(503)
                    world.directory(registry = false)
                }
                "profiles.create", "profiles.configure" -> {
                    check(owner == "default")
                    mutate(method, input)
                }
                "profiles.describe" -> {
                    check(sameJson(input, obj("name" to owner)))
                    descriptions[owner] = described(owner) + 1
                    world.describe(owner)
                }
                "projects.list" -> {
                    // More search can also consult the current Bot's project index.
                    check(sameJson(input, if (owner == "default") obj() else obj("profile" to owner)))
                    folders[owner] = projectsRead(owner) + 1
                    world.projects(owner)
                }
                "session.resume" -> {
                    val bot = world.bots.getValue(owner)
                    val scope = owner.takeUnless { it == "default" }
                    check(bot.chat == "room" && sameJson(input, obj("session_id" to "room", "profile" to scope)))
                    histories.add(owner)
                    if (owner == "default") return null
                    check(owner == world.printOwner)
                    obj("session_id" to "print-runtime", "stored_session_id" to bot.chat, "profile" to owner,
                        "execution_generation" to 3, "revision" to 8, "subscription_id" to "prints",
                        "messages" to JSONArray().put(obj("row_id" to 1, "role" to "assistant",
                            "content" to "The proof has a blue edge.")))
                }
                "inbox.list" -> obj("profile" to input.text("profile"), "items" to JSONArray())
                else -> {
                    // The shared listener handles the initial handshake and background reads.
                    // No fallback may submit a turn, mark the Inbox read or start a job.
                    check(method == "client.capabilities" ||
                        (method != "inbox.read" && !method.startsWith("profiles.") && GatewayReads.permits(method, input)))
                    return null
                }
            }
            obj("result" to result)
        } catch (failure: Exception) {
            rejected(failure)
            rpcError(409)
        }
    }
}
