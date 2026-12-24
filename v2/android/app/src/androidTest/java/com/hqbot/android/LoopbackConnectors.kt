package com.hqbot.android

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject

internal enum class ConnectorCase { WEB, LOCAL, RULES, BATCH, LEGACY, RECOVERY, ACCOUNTS, ACCESS, PRESETS }

/**
 * One in-memory directory per test. Only GatewayDeviceTest's loopback transports reach this
 * object. Commands, addresses, arguments and color labels are inert JSON, never interpreted.
 * No request payload or server-provided diagnostic is retained in an assertion message.
 */
internal class LoopbackConnectors(private val scenario: ConnectorCase, origin: String) {
    init {
        val port = origin.removePrefix("https://127.0.0.1:").toIntOrNull() ?: 0
        require(origin.startsWith("https://127.0.0.1:") && port in 1..65535)
    }

    val address = "$origin/fixture/paper/mcp"
    private val local = scenario == ConnectorCase.LOCAL
    private val legacy = scenario == ConnectorCase.LEGACY
    private val batch = scenario == ConnectorCase.BATCH
    private val custom = local || scenario == ConnectorCase.WEB
    private val name = when (scenario) {
        ConnectorCase.LOCAL -> "paper-local"
        ConnectorCase.WEB -> "paper-web"
        else -> "paper-press"
    }
    private var profile = "default"
    private var added = false
    private var removed = false
    private var enabled = true
    private var probes = 0
    private var edits = 0
    private var alias = "studio"
    private var disconnected = false
    private var revision = 4
    private var inventoryStale = scenario == ConnectorCase.ACCESS
    private var galleryEnabled = true

    private val pending = ArrayDeque<String>()
    private val impact = mutableSetOf<String>()
    @Volatile private var failure: String? = null

    fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun verify() {
        checkRequests()
        check(pending.isEmpty() && impact.isEmpty()) { "Missing connector call before returning to the UI: $pending" }
    }

    private var overview = false
    private var logReads = 0

    @Synchronized fun overview(value: Boolean) {
        verify()
        require(scenario == ConnectorCase.RECOVERY && overview != value)
        overview = value
    }

    @Synchronized fun select(bot: String) {
        verify()
        require(bot != profile && bot in listOf("default", "ivy"))
        profile = bot
    }

    @Synchronized fun changeMemberElsewhere() {
        verify()
        require(scenario == ConnectorCase.ACCESS && revision == 4 && !inventoryStale)
        revision++ // Another client blocked archive after the review opened.
    }

    // Unordered list reads are allowed while a page loads. From review through readback the
    // selected operation has one exact sequence, including preflight reads and scope checks.
    @Synchronized fun expect(action: String) {
        verify()
        val filter = listOf("filter", "support")
        val policy = listOf("policy", "inventory")
        val review = listOf("catalog", "connections") + policy
        val calls = when (action) {
            "add", "disable", "remove" -> listOf("servers", action, "servers")
            "probe" -> listOf("servers") + filter + "probe" + filter
            "failed probe" -> listOf("servers") + filter + "failed probe"
            "block", "approval", "restore", "batch" -> listOf("servers") + filter + action + filter + listOf("servers", "status")
            "rename" -> listOf("accounts", "rename")
            "impact", "disconnect" -> {
                impact.addAll(listOf("default", "ivy"))
                if (action == "impact") listOf("impact") else listOf("impact", "accounts", "disconnect")
            }
            "logs" -> listOf("servers", "logs")
            "refresh" -> listOf("policy", "refresh")
            "conflict" -> review
            "read only", "block browse", "disable gallery", "enable gallery" -> review + action + policy
            else -> error("Unknown connector review")
        }
        pending.addAll(calls)
    }

    private fun saw(call: String, reviewed: Boolean = false) {
        if (pending.isEmpty()) require(!reviewed)
        else {
            require(pending.first() == call)
            pending.removeFirst()
        }
    }

    private fun reject(e: Exception) {
        val lines = e.stackTrace.filter { it.fileName == "LoopbackConnectors.kt" }.map { it.lineNumber }
        failure = failure ?: "Rejected $scenario connector request at $lines, expected ${pending.firstOrNull() ?: "read"}"
    }

    // JSONObject equality is identity-based on Android. Compare the entire shape (including
    // extra fields, scalar types, array order and duplicate entries) without printing values.
    private fun exact(actual: Any?, expected: Any) {
        when (expected) {
            is JSONObject -> {
                require(actual is JSONObject && actual.length() == expected.length())
                for (key in expected.keys()) exact(actual.get(key), expected.get(key))
            }
            is JSONArray -> {
                require(actual is JSONArray && actual.length() == expected.length())
                for (index in 0 until expected.length()) exact(actual.get(index), expected.get(index))
            }
            else -> require(actual == expected)
        }
    }

    @Synchronized fun rpc(method: String, input: JSONObject): JSONObject? {
        if (!method.startsWith("mcp.") && !method.startsWith("connectors.") &&
            method !in setOf("connection.respond", "reload.mcp")) return null
        return try {
            when {
                method.startsWith("mcp.") -> serverRpc(method, input)
                else -> managedRpc(method, input)
            }
        } catch (e: Exception) {
            reject(e)
            obj("ok" to false)
        }
    }

    @Synchronized fun http(request: RecordedRequest, path: String): MockResponse? {
        val support = "/api/plugins/hermes-hq-push/status"
        if (!path.startsWith("/api/mcp") && !path.startsWith("/api/connectors") && !path.startsWith("/fixture/") &&
            path !in setOf(support, "/api/config", "/api/skills", "/api/logs")) return null
        return try {
            val url = checkNotNull(request.requestUrl)
            val owner = if (path == support) "default" else profile
            if (path == "/api/logs") {
                require(scenario == ConnectorCase.RECOVERY && profile == "ivy")
                require(url.querySize == 4 && url.queryParameter("profile") == "ivy")
                require(url.queryParameter("search") == name && url.queryParameter("lines") == "300" &&
                    url.queryParameter("file") == "agent")
            } else require(url.encodedQuery == "profile=$owner")
            val result = when (request.method) {
                "GET" -> {
                    require(request.bodySize == 0L)
                    when (path) {
                        "/api/logs" -> {
                            saw("logs", reviewed = true)
                            logReads++
                            obj("lines" to JSONArray().put("09:32:21 paper-press: ERROR timed out key=unlisted-panel")
                                .put("09:32:22 other-press: permission denied"))
                        }
                        "/api/skills" -> obj("skills" to JSONArray().put(obj("name" to "Paper folding", "enabled" to true)))
                        "/api/mcp/catalog" -> obj("entries" to JSONArray())
                        "/api/mcp/servers" -> {
                            require(!local && (!custom || added && !removed))
                            saw("filter")
                            obj("servers" to JSONArray().put(obj("name" to name, "source" to "config", "tools" to rules())))
                        }
                        support -> {
                            saw("support")
                            if (legacy) return MockResponse().setResponseCode(404)
                            obj("toolPermissions" to true, "toolPermissionsAsk" to true)
                        }
                        else -> error("Unexpected connector read")
                    }
                }
                "PUT" -> {
                    val body = JSONObject(request.body.readUtf8())
                    when (path) {
                        "/api/mcp/servers/$name/enabled" -> {
                            require(scenario == ConnectorCase.WEB && profile == "default" && added && !removed && enabled)
                            exact(body, obj("enabled" to false))
                            saw("disable", reviewed = true)
                            enabled = false
                        }
                        "/api/config", "/api/mcp/servers/$name/tools" -> saveRule(path, body)
                        else -> error("Unexpected connector write")
                    }
                    obj("ok" to true)
                }
                else -> error("Unexpected connector verb")
            }
            MockResponse().setHeader("Content-Type", "application/json").setBody(result.toString())
        } catch (e: Exception) {
            reject(e)
            MockResponse().setResponseCode(400)
        }
    }

    private fun serverRpc(method: String, input: JSONObject): JSONObject {
        val profile = if (overview) {
            require(method in setOf("mcp.servers.list", "mcp.servers.status"))
            input.getString("profile").also { require(it in listOf("default", "ivy")) }
        } else this.profile
        val present = !custom || added && !removed
        val failed = scenario == ConnectorCase.RECOVERY && profile == "ivy" && probes < 2
        val scoped = obj("profile" to profile)
        return when (method) {
            "mcp.servers.list" -> {
                exact(input, scoped)
                saw("servers")
                val rows = JSONArray()
                if (present) {
                    val detail = when {
                        local -> "Fictional program metadata"
                        scenario == ConnectorCase.RECOVERY && profile == "ivy" -> "Ivy press $address?proof=unlisted-panel"
                        else -> "Paper proofs for @$profile"
                    }
                    rows.put(obj("name" to name, "source" to "config", "enabled" to enabled,
                        "transport" to if (local) "stdio" else "http", "description" to detail,
                        "url" to address.takeUnless { local }))
                }
                obj("servers" to rows)
            }
            "mcp.servers.status" -> {
                require(present)
                exact(input, scoped)
                saw("status")
                val state = when {
                    local -> "configured"
                    !enabled -> "disabled"
                    failed -> "failed"
                    else -> "connected"
                }
                obj("servers" to JSONArray().put(obj("name" to name, "status" to state,
                    "tools" to if (local) null else if (failed) 0 else 2)))
            }
            "mcp.servers.add" -> {
                require(custom && !added && profile == "default")
                val config = if (local) obj("command" to "/__fictional__/metadata-only",
                    "args" to JSONArray(listOf("paper folder", "matte")), "cwd" to "/gallery mock",
                    "env" to obj("EXHIBIT_COLOR" to "blue"))
                else obj("url" to address, "headers" to obj("X-Exhibit-Color" to "blue"))
                exact(input, scoped.put("name", name).put("config", config))
                saw("add", reviewed = true)
                added = true
                obj("ok" to true)
            }
            "mcp.servers.remove" -> {
                require(custom && present && profile == "default" && (local || !enabled))
                exact(input, scoped.put("name", name))
                saw("remove", reviewed = true)
                removed = true
                obj("removed" to true)
            }
            "mcp.servers.test" -> {
                require(!local && present && enabled && profile == (if (custom) "default" else "ivy"))
                exact(input, scoped.put("name", name).put("refresh", true))
                val refused = failed && probes == 0
                saw(if (refused) "failed probe" else "probe", reviewed = true)
                probes++
                if (refused) obj("ok" to false, "detail" to "unlisted-panel")
                else obj("ok" to true, "prompts" to 2, "resources" to 3, "tools" to JSONArray()
                    .put(obj("name" to "read_card", "description" to "Read a card.",
                        "annotations" to obj("readOnlyHint" to true)))
                    .put(obj("name" to "archive_card", "description" to "Archive a card.",
                        "annotations" to obj("destructiveHint" to true))))
            }
            else -> error("Unsupported MCP operation")
        }
    }

    private fun include(blocked: Boolean) = JSONArray(listOf("read_card", "unlisted") +
        if (blocked) emptyList() else listOf("archive_card"))

    private fun exclude(blocked: Boolean) = JSONArray(if (blocked) listOf("retired", "archive_card") else listOf("retired"))

    private fun rules(): JSONObject = if (legacy) obj("include" to include(edits == 1))
        else obj("exclude" to exclude(edits > 0), "permissions" to obj("unlisted" to "auto_review",
            "read_card" to if (edits == 0 || !batch && edits == 1) "auto_review" else "needs_approval"))

    private fun saveRule(path: String, body: JSONObject) {
        require(profile == "ivy" && probes == 1 && edits < 2)
        if (legacy) {
            require(path == "/api/mcp/servers/$name/tools")
            exact(body, obj("include" to include(edits == 0)))
        } else {
            require((batch || scenario == ConnectorCase.RULES) && path == "/api/config")
            val patch = obj("exclude" to exclude(true))
            if (batch || edits == 1) patch.put("permissions", obj("read_card" to "needs_approval"))
            exact(body, obj("config" to obj("mcp_servers" to obj(name to obj("tools" to patch)))))
        }
        saw(if (batch) "batch" else if (edits == 0) "block" else if (legacy) "restore" else "approval", reviewed = true)
        edits++
    }

    private fun managedRpc(method: String, input: JSONObject): JSONObject {
        val scoped = obj("profile" to profile)
        return when (method) {
            "connectors.catalog" -> {
                exact(input, scoped)
                saw("catalog")
                obj("connectors" to JSONArray()
                    .put(obj("slug" to "gallery", "name" to "Paper Gallery", "category" to "Art", "description" to "Local panels"))
                    .put(obj("slug" to "atlas", "name" to "Sky Atlas", "category" to "Maps", "description" to "Sky charts")))
            }
            "connectors.list" -> {
                exact(input, scoped.put("owner", obj("type" to "account")))
                saw("connections")
                fun app(slug: String, on: Boolean) = obj("connector" to slug, "enabled" to on,
                    "connected" to true, "connection_status" to "active")
                obj("available" to true, "connectors" to JSONArray().put(app("gallery", galleryEnabled)).put(app("atlas", true)))
            }
            "connectors.accounts" -> {
                val target = input.getString("profile")
                exact(input, obj("profile" to target))
                if (pending.firstOrNull() == "impact") {
                    require(impact.remove(target))
                    if (impact.isEmpty()) saw("impact", reviewed = true)
                } else {
                    require(target == profile)
                    saw("accounts")
                }
                fun account(app: String, id: String, label: String) = obj("connector" to app, "connection_id" to id,
                    "alias" to label, "status" to "active")
                val accounts = JSONArray().put(account("atlas", "chart-9", "observatory"))
                if (!disconnected) accounts.put(account("gallery", "panel-2", alias))
                accounts.put(account("gallery", "panel-7", "garden"))
                obj("accounts" to accounts)
            }
            "connectors.accounts.rename", "connectors.accounts.remove" -> {
                require(scenario == ConnectorCase.ACCOUNTS && profile == "default" && !disconnected)
                scoped.put("connection_id", "panel-2")
                if (method.endsWith(".rename")) {
                    require(alias == "studio")
                    exact(input, scoped.put("alias", "print-desk"))
                    saw("rename", reviewed = true)
                    alias = "print-desk"
                } else {
                    require(alias == "print-desk" && impact.isEmpty())
                    exact(input, scoped)
                    saw("disconnect", reviewed = true)
                    disconnected = true
                }
                obj("connector" to "gallery", "connection_id" to "panel-2", "alias" to alias,
                    "status" to if (disconnected) "removed" else "active")
            }
            "connectors.policy.get" -> {
                exact(input, scoped)
                saw("policy")
                val off = JSONArray()
                if (revision >= 5) off.put("archive")
                if (revision >= 6) off.put("browse")
                if (scenario == ConnectorCase.PRESETS) off.put("hidden")
                val member = obj("mode" to "deny", "disabled_connectors" to
                    if (galleryEnabled) JSONArray() else JSONArray().put("gallery"),
                    "tools" to obj("gallery" to off, "atlas" to JSONArray().put("sync")))
                val org = obj("mode" to "unrestricted", "tools" to obj("gallery" to JSONArray().put("publish")))
                obj("layers" to JSONArray()
                    .put(obj("kind" to "member", "revision" to "v$revision", "body" to member))
                    .put(obj("kind" to "org", "body" to org)))
            }
            "connectors.tools" -> {
                val slug = input.getString("slug")
                require(slug == "gallery" || slug == "atlas")
                val refresh = input.opt("refresh") == true
                exact(input, scoped.put("slug", slug).put("refresh", refresh))
                if (refresh) {
                    require(inventoryStale && slug == "gallery" && profile == "default")
                    saw("refresh", reviewed = true)
                    inventoryStale = false
                } else saw("inventory")
                fun tool(id: String, label: String) = obj("slug" to id, "name" to label).also {
                    if (scenario == ConnectorCase.PRESETS) it.put("facet", when (id) {
                        "archive" -> "destructive"
                        "publish" -> "write"
                        else -> "read"
                    })
                }
                val tools = if (slug == "gallery") JSONArray().put(tool("browse", "Browse panels"))
                    .put(tool("archive", "Archive panels")).put(tool("publish", "Publish panels"))
                else JSONArray().put(tool("browse", "Browse charts")).put(tool("sync", "Sync charts"))
                obj("connector" to slug, "stale" to (inventoryStale && slug == "gallery"), "tools" to tools)
            }
            "connectors.policy.set" -> {
                require(profile == "default" && !inventoryStale)
                if (scenario == ConnectorCase.PRESETS) {
                    require(revision == 4)
                    exact(input, scoped.put("expected_revision", "v4").put("change",
                        obj("type" to "tools", "connector" to "gallery",
                            "disabled_tools" to JSONArray(listOf("archive", "hidden")))))
                    saw("read only", reviewed = true)
                    revision++
                    return obj("revision" to "v5")
                }
                require(scenario == ConnectorCase.ACCESS)
                val change = when (revision) {
                    5 -> obj("type" to "tools", "connector" to "gallery",
                        "disabled_tools" to JSONArray(listOf("archive", "browse")))
                    6, 7 -> obj("type" to "connector", "connector" to "gallery", "enabled" to (revision == 7))
                    else -> error("Unexpected member revision")
                }
                exact(input, scoped.put("expected_revision", "v$revision").put("change", change))
                saw(when (revision) {
                    5 -> "block browse"
                    6 -> "disable gallery"
                    else -> "enable gallery"
                }, reviewed = true)
                galleryEnabled = revision != 6
                revision++
                obj("revision" to "v$revision")
            }
            else -> error("Unsupported managed operation")
        }
    }

    @Synchronized fun finish() {
        verify()
        when (scenario) {
            ConnectorCase.WEB -> check(added && removed && !enabled && probes == 1)
            ConnectorCase.LOCAL -> check(added && removed && probes == 0)
            ConnectorCase.RULES, ConnectorCase.LEGACY -> check(edits == 2 && probes == 2)
            ConnectorCase.BATCH -> check(edits == 1 && probes == 2)
            ConnectorCase.RECOVERY -> check(probes == 2 && edits == 0 && profile == "default" && logReads == 1 && !overview)
            ConnectorCase.ACCOUNTS -> check(disconnected && alias == "print-desk" && revision == 4)
            ConnectorCase.PRESETS -> check(revision == 5 && galleryEnabled && !disconnected && alias == "studio")
            ConnectorCase.ACCESS -> check(revision == 8 && galleryEnabled && !disconnected && alias == "studio")
        }
    }
}
