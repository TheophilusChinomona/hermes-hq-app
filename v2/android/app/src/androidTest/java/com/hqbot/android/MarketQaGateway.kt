package com.hqbot.android

import okhttp3.HttpUrl
import okhttp3.WebSocket
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject

internal enum class MarketQaCase {
    TELEGRAM, LOST_RECEIPT, CATALOG_SKILL, CATALOG_PLUGIN, SKILL_LIFECYCLE, PLUGIN_UPDATE,
    PAGE_OWNERS, PAGE_DIRECTORY, PAGE_INTERACTIVE, BRAIN, BRAIN_IVY, BRAIN_READ_ONLY
}

/** A case owns its whole exchange. Only the existing loopback login, chat and unrelated dock
 * reads fall through to GatewayDeviceTest. Do not put request bodies or URLs in failures. */
internal class MarketQaGateway(val scenario: MarketQaCase, private val port: Int) {
    private val telegram = MarketQaTelegram(this)
    private val addons = MarketQaAddons(this)
    private val pages = MarketQaPages(this)
    private val sockets = mutableSetOf<WebSocket>()
    private var tickets = 0
    private var upgrades = 0
    private val pending = ArrayDeque<String>()
    private val events = mutableListOf<String>()
    @Volatile private var failure: String? = null
    var bot = "default"
        private set

    fun requireLoopback(url: HttpUrl) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port ||
            url.username.isNotEmpty() || url.password.isNotEmpty()) {
            failure = "Unexpected destination for $scenario"
            throw java.io.IOException("Outside the fictional gateway")
        }
    }

    @Synchronized fun opened(socket: WebSocket) {
        if (upgrades <= 0 || !sockets.add(socket)) failure = "Missing authenticated upgrade for $scenario"
        else upgrades--
    }

    private fun reject(e: Exception) {
        val location = e.stackTrace.filter { it.fileName?.startsWith("MarketQa") == true }
            .take(4).joinToString { "${it.fileName}:${it.lineNumber}" }
        failure = failure ?: "Rejected $scenario exchange at $location, next step ${pending.firstOrNull() ?: "read"}"
    }

    fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun settled() {
        checkRequests()
        check(pending.isEmpty()) { "Missing $scenario steps $pending" }
    }

    @Synchronized fun choose(profile: String) {
        settled()
        require(profile in setOf("default", "ivy") && profile != bot)
        bot = profile
    }

    /** Arm a mutation only immediately before confirming in the real dialog. Revalidation
     * and readback have to arrive in order. A second write or an unreviewed write fails. */
    @Synchronized fun expect(vararg steps: String) {
        settled()
        pending.addAll(steps.toList())
    }

    fun saw(step: String, reviewed: Boolean = false) {
        if (pending.isEmpty()) require(!reviewed)
        else require(pending.removeFirst() == step)
        events += step
    }

    @Synchronized fun count(step: String) = events.count { it == step }

    @Synchronized fun expireLink() = telegram.expire()
    @Synchronized fun approveLink() = telegram.approve()
    @Synchronized fun expectNotes(owner: String, mismatch: Boolean = false) {
        settled()
        pages.expectNotes(owner, mismatch)
    }

    @Synchronized fun verify() {
        settled()
        check(sockets.isNotEmpty() && upgrades == 0)
        when (scenario) {
            MarketQaCase.TELEGRAM, MarketQaCase.LOST_RECEIPT -> telegram.verify()
            MarketQaCase.PAGE_OWNERS, MarketQaCase.PAGE_DIRECTORY, MarketQaCase.PAGE_INTERACTIVE,
            MarketQaCase.BRAIN, MarketQaCase.BRAIN_IVY, MarketQaCase.BRAIN_READ_ONLY -> pages.verify()
            else -> addons.verify()
        }
    }

    @Synchronized fun rpc(socket: WebSocket, method: String, input: JSONObject): JSONObject? {
        val ivy = scenario == MarketQaCase.BRAIN_IVY && method == "session.resume" && input.opt("session_id") == "side"
        if (!ivy && !method.startsWith("plugins.") && !method.startsWith("skills.")) return null
        return try {
            require(socket in sockets)
            if (ivy) {
                require(socket !== sockets.first() && (!input.has("profile") || input.opt("profile") == "ivy"))
                saw("resume ivy", reviewed = true)
                return obj("session_id" to "ivy-runtime", "stored_session_id" to "side", "profile" to "ivy",
                    "execution_generation" to 2, "revision" to 5, "subscription_id" to "ivy-sub",
                    "messages" to JSONArray().put(obj("id" to "1", "row_id" to 1,
                        "role" to "user", "content" to "Saved cotton sample")))
            }
            require(method == "plugins.manage")
            addons.rpc(input)
        } catch (e: Exception) {
            reject(e)
            obj("ok" to false)
        }
    }

    @Synchronized fun http(request: RecordedRequest, route: String, signedIn: Boolean): MockResponse? {
        try {
            // The shared fixture issues a ticket using its login cookie and connects without
            // a cookie. Bind the WS used for plugins.manage to one such upgrade per connection.
            if (route == "/api/ws") {
                val url = checkNotNull(request.requestUrl)
                require(request.method == "GET" && tickets > 0 && !signedIn)
                require(request.getHeader("Cookie") == null && request.getHeader("Authorization") == null)
                require(url.queryParameterValues("ticket") == listOf("single-use"))
                tickets--
                upgrades++
                return null
            }
            val owned = route.startsWith("/api/messaging/") || route.startsWith("/api/pairing") ||
                route.startsWith("/api/skills") || route.startsWith("/api/actions/") ||
                route.startsWith("/api/tools/toolsets") || route.startsWith("/api/dashboard/plugins") ||
                route.startsWith("/dashboard-plugins/") || route.startsWith("/api/plugins/field-notes/") ||
                route.startsWith("/api/plugins/hermes-hq-gbrain/") || route.startsWith("/api/plugins/folio-console/")
            if (!owned && route != "/api/auth/ws-ticket" && route != "/api/cron/jobs") return null
            require(signedIn && request.headers.values("Cookie") == listOf("hermes_session_at=fixture-only"))
            require(request.getHeader("Authorization") == null)
            if (route == "/api/auth/ws-ticket") {
                tickets++
                return null
            }
            val call = MarketQaHttp(request, route)
            return when {
                route == "/api/cron/jobs" -> {
                    // The Jobs badge may refresh at any point, even between review and write.
                    call.read("all")
                    marketQaReply(obj("jobs" to JSONArray()))
                }
                route.startsWith("/api/dashboard/") || route.startsWith("/dashboard-plugins/") ||
                    route.startsWith("/api/plugins/") -> pages.http(call)
                route.startsWith("/api/messaging/") || route.startsWith("/api/pairing") -> telegram.http(call)
                else -> addons.http(call)
            }
        } catch (e: Exception) {
            reject(e)
            return MockResponse().setResponseCode(400)
        }
    }
}

/** Check every field, including scalar types, array order and unexpected fields. */
internal fun marketQaExact(actual: Any?, expected: Any) {
    when (expected) {
        is JSONObject -> {
            require(actual is JSONObject && actual.length() == expected.length())
            for (key in expected.keys()) marketQaExact(actual.get(key), expected.get(key))
        }
        is JSONArray -> {
            require(actual is JSONArray && actual.length() == expected.length())
            for (index in 0 until expected.length()) marketQaExact(actual.get(index), expected.get(index))
        }
        else -> require(actual == expected)
    }
}

internal fun marketQaReply(body: Any) = MockResponse().setHeader("Content-Type", "application/json")
    .setBody(body.toString())

internal class MarketQaHttp(private val request: RecordedRequest, val path: String) {
    private val url = checkNotNull(request.requestUrl)
    val profile = requireNotNull(url.queryParameter("profile"))
    val verb = request.method

    private fun query(owner: String, extra: Map<String, String>) {
        val expected = extra + ("profile" to owner)
        require(url.querySize == expected.size)
        expected.forEach { (key, value) -> require(url.queryParameterValues(key) == listOf(value)) }
    }

    fun read(owner: String, vararg extra: Pair<String, String>) {
        require(verb == "GET" && request.bodySize == 0L)
        query(owner, extra.toMap())
    }

    fun write(owner: String, method: String, body: JSONObject) {
        require(verb == method && request.bodySize > 0L)
        query(owner, emptyMap())
        require(request.getHeader("Content-Type")?.substringBefore(';') == "application/json")
        marketQaExact(JSONObject(request.body.clone().readUtf8()), body)
    }
}
