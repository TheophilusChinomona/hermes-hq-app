package com.hqbot.android

import okhttp3.HttpUrl
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.util.IdentityHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** One instance per GatewayDeviceTest. The existing sign-in, TLS, socket and cleanup remain in charge. */
internal class ModelQaGateway(port: Int, bot: JSONObject, room: JSONObject) {
    private val originPort = port
    private val maple = bot.copyObject()
    private val ivy = obj("name" to "ivy", "display_name" to "Ivy", "canonical_session" to obj("id" to "room"))
    private val sidebar = obj("recents" to obj("sessions" to JSONArray().put(room.copyObject())
        .put(obj("id" to "room", "title" to "Thread samples", "profile" to "ivy"))))
    private val sockets = IdentityHashMap<WebSocketListener, String>()
    private val catalog = ModelQaCatalog()
    private val documents = ModelQaDocuments()
    private val policies = ModelQaPolicies(catalog)
    private val failure = AtomicReference<String?>(null)
    private val pending = ArrayDeque<String>()
    private var owner = "default"
    @Volatile var session: ModelQaSession? = null
    val priceReset get() = catalog.reset

    fun requireLoopback(url: HttpUrl) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != originPort) {
            failure.compareAndSet(null, "Model fixture blocked a different origin")
            error("Unexpected model fixture origin")
        }
    }

    fun checkRequests() {
        failure.get()?.let { throw AssertionError(it) }
    }

    @Synchronized fun verify() {
        checkRequests()
        check(pending.isEmpty()) { "Missing reviewed model operation: $pending" }
    }

    // Only a positive UI action authorizes a write. Also require its preflight and readback.
    // Extra reads, e.g. a directory refresh, confer no permission to write.
    @Synchronized fun expect(vararg steps: String) {
        verify()
        pending.addAll(steps.toList())
    }
    private fun read(name: String) {
        if (pending.firstOrNull() == name) pending.removeFirst()
    }
    private fun take(vararg allowed: String): String {
        val next = pending.firstOrNull()
        require(next != null && next in allowed)
        return pending.removeFirst()
    }

    @Synchronized fun select(profile: String) {
        verify()
        require(profile in setOf("default", "ivy"))
        owner = profile
    }
    @Synchronized fun wrongOwner(value: Boolean) { policies.wrongOwner = value }
    @Synchronized fun changeWindow() { policies.changeWindow() }
    @Synchronized fun withdrawGrove(withdrawn: Boolean) { catalog.withdrawn = withdrawn }
    @Synchronized fun disableBackend() { policies.backendAvailable = false }
    @Synchronized fun omitRevisions() { documents.versioned = false }
    @Synchronized fun linkJobs() { documents.servingJobs = true }
    @Synchronized fun revisePins() { documents.movePin() }

    // Hold the *next* catalog only. The test releases it in finally and observes the loading UI
    // without relying on an elapsed delay or holding the lock needed by other gateway calls.
    internal class CatalogGate {
        val arrived = CountDownLatch(1)
        val release = CountDownLatch(1)
    }
    private val gate = AtomicReference<CatalogGate?>(null)
    fun delayCatalog() = CatalogGate().also { check(gate.compareAndSet(null, it)) }

    private fun reject(name: String, problem: Exception) {
        val where = problem.stackTrace.filter { it.fileName?.startsWith("ModelQa") == true }
            .take(4).joinToString { "${it.fileName}:${it.lineNumber}" }
        failure.compareAndSet(null, "Rejected model fixture $name at $where")
    }

    @Synchronized fun rpc(listener: WebSocketListener, method: String, input: JSONObject): JSONObject? {
        return try {
            val profile = checkNotNull(sockets[listener])
            when (method) {
                "profiles.list" -> {
                    val sessions = input.get("include_sessions")
                    require(sessions is Boolean)
                    modelQaExact(input, obj("include_sessions" to sessions))
                    // Account-wide roster and shared preference discovery run on the primary
                    // socket. A different Bot's background read cannot satisfy a scoped preflight.
                    if (sessions) {
                        require(profile == "default")
                        read("roster")
                    } else if (profile == owner) read("profiles")
                    else require(profile == "default" && pending.isEmpty())
                    fun row(base: JSONObject, choice: JSONObject) = base.copyObject()
                        .put("model", choice.getString("model")).put("provider", choice.getString("provider"))
                    obj("profiles" to JSONArray().put(documents.attach(row(maple, catalog.main))).put(row(ivy, catalog.ivy)))
                }
                "profiles.configure" -> {
                    require(profile == "default" && owner == profile)
                    val action = take("fern review", "weave default", "grove default", "menu conflict", "menus", "tile choices")
                    if (action == "fern review") {
                        modelQaExact(input, modelQaPick("cove", "fern").put("name", profile))
                        obj("name" to profile, "ok" to true, "confirm_required" to true)
                    } else if (action.endsWith(" default")) {
                        val next = if (action == "weave default") modelQaPick("loom", "weave") else modelQaPick("cove", "grove")
                        modelQaExact(input, next.copyObject().put("name", profile))
                        catalog.main = next
                        obj("name" to profile, "ok" to true)
                    } else documents.configure(action, input)
                }
                "session.resume" -> {
                    require(profile == owner)
                    modelQaExact(input, obj("session_id" to "room", "profile" to profile.takeUnless { it == "default" }))
                    if (profile == "default") return session?.resume() // Optional revision-checked chat fixture.
                    obj("session_id" to "ivy-rt", "stored_session_id" to "room", "profile" to "ivy",
                        "execution_generation" to 4, "revision" to 2, "messages" to JSONArray().put(
                            obj("role" to "user", "row_id" to 1, "content" to "Ivy’s thread samples")))
                }
                "model.options" -> {
                    if (!input.has("picker_usage")) return null
                    require(profile == owner)
                    // The quota meter reads the same public catalog without on-demand usage.
                    if (pending.firstOrNull() !in setOf("prices", "wrong prices", "usage") && input.opt("picker_usage") == false) {
                        modelQaExact(input, obj("profile" to profile, "explicit_only" to true,
                            "include_unconfigured" to false, "picker_usage" to false))
                        return catalog.prices(profile, false)
                    }
                    val action = take("prices", "wrong prices", "usage")
                    modelQaExact(input, obj("profile" to owner, "explicit_only" to true,
                        "include_unconfigured" to false, "picker_usage" to (action == "usage")))
                    catalog.prices(if (action == "wrong prices") "ivy" else owner, action == "usage")
                }
                "session.mutate" -> checkNotNull(session).mutate(input, take("check model", "use model", "reset model"))
                "config.get" -> session?.readSpeed(input)
                "config.set" -> if (input.opt("key") == "model") {
                    checkNotNull(session).mobile(input, take("mobile review", "mobile accept", "mobile reset"))
                } else checkNotNull(session).saveSpeed(input, take("speed on", "speed off"))
                "session.create", "prompt.submit", "slash.exec",
                "approval.respond", "file.attach", "cron.run" -> error("Unreviewed action")
                else -> null
            }?.copyObject()
        } catch (e: Exception) {
            reject(method, e)
            obj("ok" to false)
        }
    }

    private val jobs = "/api/cron/jobs"
    private val options = "/api/model/options"
    private val sidebarPath = "/api/profiles/sessions/sidebar"
    private val reads = mapOf("/api/config" to "config", "/api/model/info" to "info",
        "/api/model/auxiliary" to "helpers", "/api/model/moa" to "mixture",
        "/api/delegation/routing" to "routing", "/api/plugins/advanced-delegation/presets" to "presets")

    fun http(request: RecordedRequest, path: String, signedIn: Boolean, listener: () -> WebSocketListener): MockResponse? {
        val method = request.method
        if (path != "/api/ws" && path != sidebarPath && path != "/api/config" &&
            !path.startsWith("/api/model/") && !path.startsWith("/api/delegation/") &&
            !path.startsWith("/api/plugins/advanced-delegation/") && !path.startsWith(jobs)) return null
        return try {
            val url = checkNotNull(request.requestUrl)
            if (path == "/api/ws") {
                val bot = url.queryParameter("profile")
                require(!signedIn && method == "GET" && bot != null && bot in setOf("default", "ivy") &&
                    url.querySize == 2 && url.queryParameter("ticket") == "single-use")
                val target = listener()
                synchronized(this) { check(sockets.put(target, bot) == null) }
                return MockResponse().withWebSocketUpgrade(target)
            }
            require(signedIn)
            if (method == "GET") require(request.bodySize == 0L)
            if (path == sidebarPath) {
                require(method == "GET" && url.encodedQuery == "limit=200")
                return json(sidebar)
            }
            if (path == jobs && method == "GET" && !synchronized(this) { documents.servingJobs }) return null
            val profile = checkNotNull(url.queryParameter("profile"))
            require(profile in setOf("default", "ivy") && url.encodedQuery == "profile=$profile")
            if (method == "GET" && path == options) gate.getAndSet(null)?.let {
                it.arrived.countDown()
                check(it.release.await(8, TimeUnit.SECONDS))
            }
            synchronized(this) {
                val scheduled = documents.servingJobs && (path == options || path.startsWith(jobs))
                require(owner == profile || scheduled)
                if (method == "GET") json(get(path, profile))
                else {
                    val body = JSONObject(request.body.clone().readUtf8())
                    json(save(method, path, profile, body))
                }
            }
        } catch (e: Exception) {
            reject("$method $path", e)
            MockResponse().setResponseCode(409)
        }
    }

    private fun json(value: JSONObject) = MockResponse().setHeader("Content-Type", "application/json")
        .setBody(value.toString())

    private fun get(path: String, profile: String): JSONObject = when (path) {
        options -> {
            read(if (profile == "ivy") "ivy options" else "options")
            catalog.options(profile)
        }
        jobs -> {
            read("jobs/$profile")
            documents.list(profile)
        }
        else -> {
            read(reads.getValue(path))
            policies.read(path, profile)
        }
    }

    private fun save(method: String?, path: String, profile: String, body: JSONObject): JSONObject {
        if (path.startsWith("$jobs/")) {
            require(documents.servingJobs)
            val operation = when (method to path) {
                "PUT" to "$jobs/proof" -> "models"
                "POST" to "$jobs/proof/pause" -> "pause"
                "POST" to "$jobs/proof/resume" -> "resume"
                else -> error("Unexpected scheduler write")
            }
            take("$operation/$profile")
            return documents.updateJob(profile, operation, body)
        }
        require(profile == "default")
        when (method to path) {
            "PUT" to "/api/config" -> policies.writeConfig(
                take("limit", "unapplied limit", "automatic", "combine", "shorten", "children"), body)
            "POST" to "/api/model/set" -> return policies.writeVision(take("quote", "accept", "inherit"), body)
            "PUT" to "/api/model/moa" -> policies.writeMixture(take("copy", "retire"), body)
            "PUT" to "/api/delegation/backend" -> policies.setBackend(take("route backend", "default backend"), body)
            "PUT" to "/api/delegation/backends/model_map" -> policies.writeRoutes(take("two routes", "one route"), body)
            "POST" to "/api/plugins/advanced-delegation/presets" ->
                policies.writePreset(take("store preset", "apply preset"), body)
            else -> error("Unexpected model write")
        }
        return obj("profile" to profile, "ok" to true)
    }
}
