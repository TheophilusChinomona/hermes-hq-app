package com.hqbot.android

import okhttp3.HttpUrl
import okhttp3.WebSocket
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

internal data class CheckinsQaRequest(val action: String, val body: JSONObject? = null, val code: Int = 200)

/** Opt in only from GatewayDeviceTest. Its normal sign-in, ticket exchange, socket and private
 * test workspace stay in charge. Nothing here executes a plugin, a schedule or a task. */
internal class CheckinsQaGateway(val port: Int) {
    private val bots = listOf(CheckinsQaBot("default", "Maple", "room", "rt"),
        CheckinsQaBot("ivy", "Ivy", "garden", "garden-rt")).associateBy { it.profile }
    private val pending = ArrayDeque<CheckinsQaRequest>()
    private var owner = ""
    private var failure: String? = null
    private var offline = false
    private var marketplace = false
    private var installs = 0
    @Volatile var submissions = 0
        private set

    fun requireLoopback(url: HttpUrl) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port) {
            synchronized(this) { failure = "A Check-ins request tried to leave the fixture." }
            throw java.io.IOException("Unexpected Check-ins origin")
        }
    }

    @Synchronized fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun settled() = pending.isEmpty()

    @Synchronized fun verify() {
        checkRequests()
        check(pending.isEmpty()) { "Missing Check-ins calls for $owner: ${pending.map { it.action }}" }
    }

    @Synchronized fun expect(profile: String, vararg calls: CheckinsQaRequest) {
        verify()
        require(profile in bots && calls.isNotEmpty())
        owner = profile
        pending.addAll(calls.toList())
    }

    @Synchronized fun <T> read(profile: String = "default", block: CheckinsQaBot.() -> T): T =
        bots.getValue(profile).block()

    @Synchronized fun change(profile: String = "default", block: CheckinsQaBot.() -> Unit) {
        verify()
        bots.getValue(profile).block()
    }

    @Synchronized fun missingPlugin() {
        marketplace = true
        change { installed = false; settings.put("enabled", false) }
    }

    @Synchronized fun losePrimaryConnection() {
        verify()
        // Closing the primary connection marks the account offline. The open Ivy conversation
        // retains its own runtime and can still offer a device-only decision.
        offline = true
        check(checkNotNull(bots.getValue("default").socket).close(1011, "Fixture disconnected"))
    }

    @Synchronized fun allowReconnect() { offline = false }

    private fun reject(action: String, e: Exception) {
        val line = e.stackTrace.firstOrNull { it.fileName == "CheckinsQaGateway.kt" }?.lineNumber
        failure = failure ?: "Rejected Check-ins $action at line $line, expected " +
            (pending.firstOrNull()?.action ?: "a passive read")
    }

    // Android JSONObject equality is identity-based. Check field sets, nested values and types
    // without printing a prompt, cookie, request body or server-provided diagnostic on failure.
    private fun exact(actual: Any?, expected: Any?) {
        when (expected) {
            is JSONObject -> {
                require(actual is JSONObject && actual.length() == expected.length())
                for (key in expected.keys()) exact(actual.get(key), expected.get(key))
            }
            is JSONArray -> {
                require(actual is JSONArray && actual.length() == expected.length())
                for (i in 0 until expected.length()) exact(actual.get(i), expected.get(i))
            }
            else -> require(actual == expected)
        }
    }

    // A review arms just its preflight, exact write and readback. Outside a review only passive
    // reads and one initial capability announcement per Bot and app instance are permitted.
    private fun observe(bot: CheckinsQaBot, action: String, body: JSONObject?): Int {
        if (pending.isEmpty()) {
            require(action in setOf("GET status", "GET overview", "GET tasks/states", "PUT cards"))
            return 200
        }
        val step = pending.first()
        require(bot.profile == owner && action == step.action)
        exact(body, step.body)
        pending.removeFirst()
        return step.code
    }

    @Synchronized fun restarting() {
        verify()
        for (bot in bots.values) {
            bot.announcements = 0
            bot.stateReads = 0
        }
    }

    @Synchronized fun rpc(socket: WebSocket, method: String, input: JSONObject): JSONObject? = try {
        when (method) {
            "profiles.list" -> obj("profiles" to JSONArray(bots.values.map { it.profileRow() }))
            "session.resume" -> {
                val bot = bots.getValue(input.optString("profile", "default"))
                exact(input, obj("session_id" to bot.stored, "profile" to bot.profile.takeUnless { it == "default" }))
                require(bots.values.none { it !== bot && it.socket === socket })
                bot.socket = socket
                bot.resumes++
                bot.snapshot()
            }
            "plugins.manage" -> plugins(socket, input)
            "prompt.submit" -> {
                val bot = bots.getValue(input.getString("profile"))
                require(!offline && bot.socket === socket && bot.runtime == input.getString("session_id"))
                observe(bot, method, input)
                submissions++
                check(submissions == 1)
                val ref = obj("session_id" to bot.runtime, "profile_id" to bot.profile)
                val receipt = obj("ref" to ref, "admission_id" to "admitted-proof", "execution_generation" to 2,
                    "submission_id" to input.getString("submission_id"))
                if (bot.running) {
                    receipt.put("status", "queued")
                    bot.queued = receipt.copyObject().put("text", input.getString("text"))
                } else {
                    bot.sent = input.copyObject()
                    receipt.put("status", "started").put("user_row_id", 8)
                }
                receipt
            }
            "session.create", "session.mutate", "session.steer", "session.redirect", "session.interrupt",
            "config.set", "slash.exec", "prompt.cancel", "profiles.configure" -> error("Unreviewed action")
            else -> null
        }
    } catch (e: Exception) {
        reject(method, e)
        obj("ok" to false)
    }

    private fun plugins(socket: WebSocket, input: JSONObject): JSONObject {
        val bot = bots.getValue("default")
        require(marketplace && input.getString("profile") == bot.profile && socket === bot.socket)
        val action = input.getString("action")
        if (action == "list") {
            exact(input, obj("action" to "list", "profile" to bot.profile))
            return obj("plugins" to JSONArray().apply {
                if (bot.installed) put(obj("name" to "hermes-hq-proactive", "key" to "studio-plugin",
                    "status" to "enabled", "version" to bot.version, "source" to "git"))
            })
        }
        observe(bot, "plugins.manage $action", input)
        return when (action) {
            "inspect" -> obj("ok" to true, "agent" to true, "sha" to "a".repeat(40),
                "capabilities" to obj("declared" to JSONArray().put("read_notes"), "hash" to "scope-one",
                    "descriptions" to obj("read_notes" to "Read sample notes")))
            "install" -> {
                require(!bot.installed && installs == 0)
                installs++
                bot.installed = true
                obj("ok" to true)
            }
            else -> error("Unexpected plugin action")
        }
    }

    private fun json(data: Any) = MockResponse().setHeader("Content-Type", "application/json").setBody(data.toString())

    @Synchronized fun http(request: RecordedRequest, route: String, signedIn: Boolean): MockResponse? {
        val prefix = "/api/plugins/hermes-hq-proactive/"
        val method = request.method
        try {
            if (route == "/api/ws") {
                val url = checkNotNull(request.requestUrl)
                require(method == "GET" && !signedIn && checkNotNull(url.queryParameter("profile")) in bots)
                return null // The shared dispatcher checks the ticket and upgrades the connection.
            }
            if (route == "/api/auth/ws-ticket" && offline) {
                // Stop automatic reconnect attempts until the person chooses Retry.
                require(signedIn && method == "POST")
                return MockResponse().setResponseCode(401)
            }
            if (route == "/api/profiles/sessions/sidebar") {
                require(signedIn && method == "GET")
                val rows = JSONArray(bots.values.map { it.sidebarRow() }).put(obj("id" to "bookmark",
                    "title" to "Pinned sketch", "profile" to "default", "pinned" to true))
                return json(obj("recents" to obj("sessions" to rows)))
            }
            val supporting = route in setOf("/api/dashboard/plugins", "/api/skills", "/api/config",
                "/api/config/schema", "/api/config/defaults", "/api/config/issues")
            if (!route.startsWith(prefix) && !supporting) {
                require(method == "GET" || route == "/auth/password-login" || route == "/api/auth/ws-ticket")
                return null
            }
            require(signedIn)
            val url = checkNotNull(request.requestUrl)
            val bot = bots.getValue(checkNotNull(url.queryParameter("profile")))
            val path = route.removePrefix(prefix)
            require(url.queryParameterValues("profile") == listOf(bot.profile))
            if (path == "tasks/states") require(url.querySize == 2 && url.queryParameter("limit") == "500")
            else require(url.querySize == 1)
            if (method == "GET") require(request.bodySize == 0L)
            if (supporting) {
                require(method == "GET")
                return when (route) {
                    "/api/dashboard/plugins" -> json(bot.directory())
                    "/api/skills" -> json(obj("skills" to JSONArray()))
                    "/api/config" -> json(obj("timezone" to "UTC"))
                    else -> json(obj())
                }
            }
            require(!offline)
            val body = if (method == "GET") null else JSONObject(request.body.clone().readUtf8())
            val action = "$method $path"
            val code = observe(bot, action, body)
            if (code != 200) return MockResponse().setResponseCode(code)
            if (!bot.installed) return MockResponse().setResponseCode(404)
            val response = when (action) {
                "GET status" -> bot.status()
                "GET overview" -> {
                    bot.overviews++
                    bot.overview()
                }
                "PUT cards" -> {
                    exact(body, obj())
                    require((bot.older || bot.cards.isNotEmpty()) && bot.announcements == 0)
                    bot.announcements++
                    obj("ok" to true)
                }
                "GET tasks/states" -> {
                    require((bot.older || bot.cards.isNotEmpty()) && bot.announcements == 1)
                    bot.stateReads++
                    obj("profile" to bot.profile, "states" to JSONObject(bot.states), "partial" to bot.partial)
                }
                "PATCH settings" -> {
                    val patch = checkNotNull(body)
                    for (key in patch.keys()) {
                        val value = patch.get(key)
                        bot.settings.put(key, if (key == "paused_until" && value == "tomorrow")
                            Instant.now().plusSeconds(86400).toString() else value)
                    }
                    obj("ok" to true)
                }
                "POST checkin" -> {
                    require(!bot.manual && bot.settings.getBoolean("enabled"))
                    bot.manual = true
                    bot.cards = listOf(CheckinsQaTask.LABELS)
                    obj("ok" to true)
                }
                "POST offers/mount/respond" -> {
                    require(bot.offer.isNotEmpty())
                    bot.offer = ""
                    obj("ok" to true)
                }
                "PATCH loops/paper" -> {
                    require(bot.loop)
                    bot.loop = false
                    obj("ok" to true)
                }
                else -> task(bot, action)
            }
            return json(response)
        } catch (e: Exception) {
            reject("$method $route", e)
            return MockResponse().setResponseCode(409)
        }
    }

    private fun task(bot: CheckinsQaBot, action: String): JSONObject {
        val id = action.substringAfter("POST tasks/").substringBefore('/')
        require(bot.cards.any { it.id == id })
        val state = bot.states[id] ?: "pending"
        val next = when (action) {
            "POST tasks/$id/hide" -> { require(state == "pending"); "hidden" }
            "POST tasks/$id/unhide" -> {
                require(state == "hidden")
                if (bot.expireOnUndo) "expired" else "pending"
            }
            "POST tasks/$id/start" -> { require(state == "pending" && bot.sent != null); "started" }
            else -> error("Unexpected task request")
        }
        bot.states[id] = next
        return obj("ok" to true, "profile" to bot.profile, "card_id" to id,
            "task" to obj("card_id" to id, "status" to next))
    }
}
