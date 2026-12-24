package com.hqbot.android

import okhttp3.HttpUrl
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject

/** Installed only for the provider cases, behind GatewayDeviceTest's cookie check.
 * A review permits exactly one operation. Never record request bodies, even on failure. */
internal class LoopbackProviders(private val origin: String) {
    private val custom = "/api/providers/custom-endpoints"
    private val pool = "/api/credentials/pool"
    private val login = "/api/providers/oauth"
    val signInReads = java.util.concurrent.atomic.AtomicInteger()
    @Volatile var slowFirstList = false
    private val hooks = "/api/webhooks"
    val inkUrl = "$origin/fixture/ink/v1"
    val revisedUrl = "$origin/fixture/ink/v2"
    private val endpoints = linkedMapOf("studio" to obj("id" to "studio", "name" to "Studio base",
        "model" to "paper-mini", "base_url" to "$origin/fixture/base/v1", "source" to "providers"))
    private var active = "studio"
    private val accounts = mutableListOf(obj("id" to "house", "label" to "Studio team",
        "source" to "inherited", "auth_type" to "oauth", "last_status" to "ok"))
    private var strategy = "fill_first"
    private var session: String? = null
    private var starts = 0
    private var polls = 0
    private var connected = false
    private val configured = mutableSetOf<String>()
    private val routes = linkedMapOf<String, JSONObject>()
    private var revision = 1
    private var permitted: String? = null
    @Volatile private var failure: String? = null

    fun handles(path: String) = path.startsWith("/api/providers/") || path.startsWith("/fixture/") ||
        path == "/api/model/info" || path == "/api/model/options" || path == "/api/config" ||
        listOf(pool, "/api/env", hooks).any { path == it || path.startsWith("$it/") }

    @Synchronized fun permit(operation: String) {
        verify()
        permitted = operation
    }

    fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun verify() {
        checkRequests()
        check(permitted == null) { "Missing reviewed request $permitted" }
    }

    @Synchronized fun exhaustAndMoveMorning() {
        verify()
        check(accounts.map { it.text("id") } == listOf("house", "morning", "evening"))
        accounts.add(accounts.removeAt(1).put("last_status", "exhausted"))
    }

    @Synchronized fun handle(request: RecordedRequest, path: String): MockResponse {
        val op = "${request.method} $path"
        val expected = permitted
        return try {
            val url = checkNotNull(request.requestUrl)
            require(url.queryParameterValues("profile") == listOf("default"))
            val permittedQuery = when (op) {
                "GET /api/model/options" -> setOf("profile", "explicit_only")
                "DELETE $login/palette" -> setOf("profile", "mode", "sub")
                else -> setOf("profile")
            }
            require(url.queryParameterNames == permittedQuery)
            if (request.method != "GET" || "/poll/" in path) {
                require(permitted == op)
                permitted = null
            }
            val body = if (request.bodySize == 0L) obj() else JSONObject(request.body.readUtf8())
            if (body.has("profile")) require(body.remove("profile") == "default")
            val response = when {
                op == "GET /api/model/options" -> {
                    require(url.queryParameter("explicit_only") == "1")
                    val providers = JSONArray().put(obj("slug" to "palette", "name" to "Palette",
                        "authenticated" to true, "models" to JSONArray(listOf("paper-mini"))))
                    for ((id, row) in endpoints) providers.put(obj("slug" to "custom:$id", "name" to row.text("name"),
                        "is_current" to (id == active), "models" to JSONArray().put(row.text("model"))))
                    obj("providers" to providers)
                }
                op == "GET /api/model/info" -> {
                    val current = endpoints.getValue(active)
                    obj("provider" to "custom:$active", "model" to current.text("model"), "base_url" to current.text("base_url"))
                }
                path == custom || path.startsWith("$custom/") -> handleEndpoints(op, body)
                path == pool || path.startsWith("$pool/") || path == "/api/config" -> handlePool(op, body)
                path == login || path.startsWith("$login/") -> handleSignIn(op, url, body)
                path == "/api/env" -> handleEnvironment(op, body)
                path == hooks || path.startsWith("$hooks/") -> handleWebhooks(op, body)
                else -> error("Unexpected request")
            }
            val reply = MockResponse().setHeader("Content-Type", "application/json").setBody(response.toString())
            if (op == "GET $login" && signInReads.incrementAndGet() == 1 && slowFirstList) {
                reply.setBodyDelay(4, java.util.concurrent.TimeUnit.SECONDS)
            }
            reply
        } catch (e: Exception) {
            // Report the contract check, never a JSON parse error, query, or field contents.
            val lines = e.stackTrace.filter { it.fileName == "LoopbackProviders.kt" }.map { it.lineNumber }
            failure = failure ?: "Rejected ${request.method} in LoopbackProviders.kt at $lines (expected $expected)"
            MockResponse().setResponseCode(400)
        }
    }

    private fun JSONObject.only(vararg names: String) {
        require(keys().asSequence().toSet() == names.toSet())
    }

    private fun handleEndpoints(op: String, body: JSONObject): JSONObject {
        when (op) {
            "GET $custom" -> return obj("endpoints" to JSONArray(endpoints.map { (id, row) ->
                row.copyObject().put("is_current", active == id)
            }))
            "POST $custom/validate", "POST $custom" -> {
                val editing = endpoints.containsKey("ink-lab")
                require(body.opt("base_url") == (if (editing) revisedUrl else inkUrl) && body.opt("api_mode") == "chat_completions")
                require(body.opt("discover_models") == true && body.opt("make_default") == false)
                val fields = arrayOf("base_url", "api_mode", "discover_models", "make_default", "name", "model")
                if (op.endsWith("/validate")) {
                    body.only(*fields, "api_key")
                    require(body.opt("name") == "Ink Lab" && body.opt("model") == "")
                    require(body.remove("api_key") == "fiction-probe")
                    return obj("ok" to true, "reachable" to true, "models" to
                        JSONArray(listOf("ink-one", "ink-two", "ink-one", "fiction-probe")))
                }
                val existing = endpoints["ink-lab"]
                if (existing == null) {
                    body.only(*fields, "api_key", "context_length")
                    require(body.remove("api_key") == "fiction-ink")
                    require(body.opt("name") == "Ink Lab" && body.opt("model") == "ink-two")
                    require(body.opt("context_length") == 128000)
                } else {
                    // Omission preserves the saved key. An empty string would erase it.
                    body.only(*fields, "id", "context_length", "models")
                    require(body.opt("id") == "ink-lab" && existing.opt("base_url") == inkUrl)
                    require(body.getJSONArray("models").toString() == JSONArray(listOf("ink-small", "ink-large")).toString())
                    require(body.opt("name") == "Ink Workshop" && body.opt("model") == "ink-manual")
                    require(body.isNull("context_length") && existing.opt("has_api_key") == true)
                }
                endpoints["ink-lab"] = body.put("id", "ink-lab").put("has_api_key", true)
                    .put("source", "providers").put("models", JSONArray(if (editing)
                        listOf("ink-one", "ink-two", "ink-small", "ink-large", "ink-manual") else listOf("ink-one", "ink-two")))
            }
            "POST $custom/ink-lab/activate", "POST $custom/studio/activate" -> {
                body.only()
                val id = op.substringBeforeLast('/').substringAfterLast('/')
                require(id in endpoints && active != id)
                active = id
            }
            "DELETE $custom/ink-lab" -> {
                body.only()
                require(active == "studio" && endpoints.remove("ink-lab") != null)
            }
            else -> error("Unexpected endpoint request")
        }
        return obj("ok" to true)
    }

    private fun handlePool(op: String, body: JSONObject): JSONObject {
        when (op) {
            "GET $pool" -> {
                val entries = accounts.mapIndexed { index, row -> row.copyObject().put("index", index + 1) }
                return obj("providers" to JSONArray().put(obj("provider" to "palette", "entries" to JSONArray(entries))))
            }
            "POST $pool" -> {
                body.only("provider", "label", "api_key")
                val label = body.getString("label")
                require(body.opt("provider") == "palette" && label in listOf("Morning", "Evening"))
                require(accounts.none { it.opt("label") == label } && body.remove("api_key") == "fiction-${label.lowercase()}")
                accounts.add(obj("id" to label.lowercase(), "label" to label, "source" to "manual",
                    "auth_type" to "api_key", "last_status" to "ok"))
            }
            "GET /api/config" -> return obj("credential_pool_strategies" to obj("palette" to strategy, "spare" to "random"))
            "PUT /api/config" -> {
                body.only("config")
                val config = body.getJSONObject("config")
                config.only("credential_pool_strategies")
                val choices = config.getJSONObject("credential_pool_strategies")
                choices.only("palette")
                require(choices.opt("palette") == "round_robin" && accounts.size == 3)
                strategy = choices.getString("palette")
            }
            "DELETE $pool/palette/3" -> {
                body.only()
                val target = accounts[2]
                require(target.opt("id") == "morning" && target.opt("last_status") == "exhausted")
                accounts.removeAt(2)
            }
            else -> error("Unexpected pool request")
        }
        return obj("ok" to true, "provider" to "palette")
    }

    private fun handleSignIn(op: String, url: HttpUrl, body: JSONObject): JSONObject {
        body.only()
        return when (op) {
            "GET $login" -> obj("providers" to JSONArray()
                .put(obj("id" to "studio", "name" to "Studio seat", "logged_in" to true,
                    "disconnectable" to true, "status" to obj("inherited_from_default" to true)))
                .put(obj("id" to "palette", "name" to "Palette Cloud", "flow" to "device_code",
                    "logged_in" to connected, "disconnectable" to true, "split_sign_out" to true,
                    "status" to if (connected) obj("sub" to "paper-member") else obj())))
            "POST $login/palette/start" -> {
                require(!connected && session == null)
                session = "paper-${++starts}"
                polls = 0
                obj("ok" to true, "session_id" to session, "verification_uri" to "$origin/fixture/approve",
                    "user_code" to "PAPER DEMO", "expires_in" to 600)
            }
            "DELETE $login/sessions/$session" -> {
                require(session != null && !connected)
                session = null
                obj("ok" to true)
            }
            "GET $login/palette/poll/$session" -> {
                require(session != null && !connected)
                val id = session
                if (++polls == 2) {
                    connected = true
                    session = null
                }
                obj("session_id" to id, "status" to if (connected) "approved" else "pending")
            }
            "DELETE $login/palette" -> {
                require(connected && url.queryParameterValues("mode") == listOf("sign_out"))
                require(url.queryParameterValues("sub") == listOf("paper-member"))
                connected = false
                obj("ok" to true, "provider" to "palette")
            }
            else -> error("Unexpected sign-in request")
        }
    }

    private fun handleEnvironment(op: String, body: JSONObject): JSONObject {
        val key = body.text("key")
        when (op) {
            "GET /api/env" -> {
                fun entry(name: String, category: String, description: String) = obj(
                    "category" to category, "description" to description, "is_set" to (name in configured),
                    "is_password" to (category == "provider"), "redacted_value" to "hidden-preview",
                    "value" to "hidden-body")
                return obj("PALETTE_API_KEY" to entry("PALETTE_API_KEY", "provider", "Palette access. token=hidden-detail")
                    .put("provider", "palette").put("provider_label", "Palette key").put("provider_primary", true),
                    "STUDIO_PORT" to entry("STUDIO_PORT", "setting", "Studio port number"),
                    "CHANNEL_SAMPLE" to obj("is_set" to true, "category" to "provider", "channel_managed" to true))
            }
            "PUT /api/env" -> {
                when (key) {
                    "PALETTE_API_KEY" -> {
                        body.only("key", "value", "provider_setup")
                        require(body.opt("provider_setup") == true)
                        require(body.remove("value") == if (key in configured) "fiction-replacement" else "fiction-palette")
                    }
                    "STUDIO_PORT" -> {
                        body.only("key", "value")
                        require(body.remove("value") == "31577")
                    }
                    else -> error("Unexpected environment name")
                }
                configured.add(key)
            }
            "DELETE /api/env" -> {
                body.only("key")
                require(key == "PALETTE_API_KEY" && configured.remove(key) && "STUDIO_PORT" in configured)
            }
            else -> error("Unexpected environment request")
        }
        return obj("ok" to true)
    }

    private fun handleWebhooks(op: String, body: JSONObject): JSONObject {
        when (op) {
            "GET $hooks" -> return obj("enabled" to true, "base_url" to "$origin/fixture/events",
                "subscriptions" to JSONArray(routes.values.toList()), "revision" to revision.toString())
            "POST $hooks" -> {
                val name = body.getString("name")
                val direct = name == "ink-relay"
                val fields = arrayOf("name", "description", "events", "skills", "prompt", "deliver", "deliver_only",
                    "deliver_chat_id", "signature")
                if (direct) body.only(*fields) else body.only(*fields, "secret")
                require(name in listOf("ink-brief", "ink-relay") && name !in routes)
                require(body.remove("secret") == (if (direct) null else "fiction-stamp") && body.opt("deliver_only") == direct)
                require(body.opt("deliver") == "telegram" && body.opt("deliver_chat_id") == "paper-42")
                val events = body.getJSONArray("events")
                val skills = body.getJSONArray("skills")
                require(events.length() == 2 && events.strings() == listOf("printed", "packed"))
                require(if (direct) skills.length() == 0 else skills.length() == 1 && skills.opt(0) == "ink-notes")
                require(body.opt("prompt") == if (direct) "Print ready." else "Summarize the run.")
                require(body.opt("description") == "Paper run" && body.opt("signature") == "gitlab")
                val url = "$origin/fixture/events/$name"
                routes[name] = body.put("url", url).put("secret_set", true).put("enabled", true)
                revision++
                return obj("ok" to true, "name" to name, "url" to url, "secret" to "hidden-receipt")
            }
            "PUT $hooks/ink-relay/enabled" -> {
                body.only("enabled")
                require(body.opt("enabled") == false && routes.getValue("ink-relay").opt("enabled") == true)
                routes.getValue("ink-relay").put("enabled", false)
            }
            "DELETE $hooks/ink-relay" -> {
                body.only()
                require(routes.getValue("ink-relay").opt("enabled") == false)
                routes.remove("ink-relay")
                require(routes.getValue("ink-brief").opt("enabled") == true)
            }
            else -> error("Unexpected webhook request")
        }
        revision++
        return obj("ok" to true)
    }
}
