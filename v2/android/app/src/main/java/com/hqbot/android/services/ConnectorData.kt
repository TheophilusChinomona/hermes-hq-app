package com.hqbot.android.services

import org.json.JSONArray
import org.json.JSONObject

internal data class McpServer(
    val name: String, val enabled: Boolean, val source: String, val transport: String, val plugin: String,
    val host: String, val auth: String, val signedIn: Boolean?, val description: String, val editable: Boolean,
    val composioSession: String?, val revision: String, val status: String = "", val count: Int? = null,
) {
    val trouble get() = enabled && (auth == "oauth" && signedIn == false ||
        status in listOf("failed", "error", "unavailable", "disconnected", "expired", "auth_required"))
    val state get() = when {
        !enabled -> "Disabled"
        auth == "oauth" && signedIn == false -> "Sign in again"
        status.isNotBlank() -> human(status)
        else -> "Configured"
    }
    val config get() = source == "config" && editable && name != "composio"
    val path get() = "/api/mcp/servers/" + name.split('/').joinToString("/") { segment(it) }
}

internal fun validPart(name: String): Boolean = name !in setOf("__proto__", "prototype", "constructor") &&
    Regex("[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255}").matches(name)
internal fun serverName(name: String) = name.length <= 200 && name.split('/').all(::validPart)

internal fun parseServers(value: JSONObject): List<McpServer> = value.rows("servers", true).mapNotNull { row ->
    val name = row.id("name")
    if (!serverName(name) || masked(name) != name) return@mapNotNull null
    val url = row.raw("url")
    val fingerprint = java.security.MessageDigest.getInstance("SHA-256").digest(row.toString().toByteArray())
        .joinToString("") { "%02x".format(it) }
    McpServer(name, row.flag("enabled", true), row.text("source").ifEmpty { "config" },
        row.text("transport").ifEmpty { if (row.raw("command").isNotEmpty()) "stdio" else "" }, row.text("plugin"), httpsLink(url)?.host.orEmpty(), row.text("auth"),
        row.opt("oauth_tokens_present") as? Boolean, row.text("description"),
        value.editable() && row.editable(), if (name == "composio") composioSessionId(url) else null, fingerprint)
}

internal suspend fun ServiceGateway.servers(target: String = profile, status: Boolean = false): List<McpServer> {
    val rows = parseServers(rpc("mcp.servers.list", target = target))
    if (!status || rows.isEmpty()) return rows
    val health = optionalRead { rpc("mcp.servers.status", target = target).rows("servers", true) }.orEmpty().associateBy { it.id("name") }
    return rows.map { server ->
        val snapshot = health[server.name]
        if (snapshot != null) server.copy(status = snapshot.text("status"), count = snapshot.count("tools")) else server
    }
}
internal suspend fun ServiceGateway.sameServer(server: McpServer) {
    val live = servers().singleOrNull { it.name == server.name }
    insist(live != null && live.revision == server.revision && live.editable, CHANGED)
}
internal data class McpApp(
    val name: String, val title: String, val description: String, val transport: String, val auth: String,
    val host: String, val build: Boolean, val fields: List<SecretField>, val installed: Boolean, val editable: Boolean,
    val setup: String,
)
internal suspend fun ServiceGateway.mcpCatalog(): List<McpApp> {
    val result = request("/api/mcp/catalog")
    return result.rows("entries", true).mapNotNull { row ->
        val name = row.id("name")
        if (!simpleName(name) || name == "composio") return@mapNotNull null
        val env = row.rows("required_env").map {
            SecretField(it.id("name"), it.text("prompt").ifEmpty { it.id("name") }, it.flag("required", true))
        }
        val title = when (name) {
            "github" -> "GitHub"
            "gitlab" -> "GitLab"
            "googledrive" -> "Google Drive"
            "googlecalendar" -> "Google Calendar"
            "shop" -> "Shop Pay"
            else -> row.text("title").ifEmpty { human(name) }
        }
        McpApp(name, title, row.text("description"), row.text("transport"), row.text("auth_type"),
            httpsLink(row.raw("url"))?.host ?: httpsLink(row.raw("install_url"))?.host.orEmpty(),
            row.raw("install_url").isNotEmpty(), env, row.flag("installed"),
            row.editable() && result.editable() && env.all { envName(it.key) } && env.distinctBy { it.key }.size == env.size,
            row.text("post_install"))
    }
}

internal data class McpDraft(
    val name: String = "", val web: Boolean = true, val address: String = "", val auth: String = "None",
    val command: String = "", val arguments: String = "", val working: String = "", val extraNames: String = "",
) {
    val keys get() = splitList(extraNames)
    val args get() = arguments.lines().map { it.trim() }.filter { it.isNotEmpty() }
    val valid get(): Boolean {
        if (!Regex("[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}").matches(name) || name.equals("composio", true) ||
            keys.size > 12 || keys.any { if (web) !Regex("[A-Za-z][A-Za-z0-9_-]{0,79}").matches(it) ||
                it.lowercase() in setOf("host", "content-length", "connection", "cookie", "authorization") else !envName(it) }) return false
        if (web) {
            val url = httpsLink(address.trim()) ?: return false
            return url.rawQuery == null && url.rawFragment == null && masked(address) == address &&
                auth in listOf("None", "OAuth", "Bearer token")
        }
        return command.trim().isNotEmpty() && listOf(command, arguments, working).all { masked(it) == it && !it.contains('\u0000') } &&
            !command.contains('\n') && !working.contains('\n') && args.size <= 100
    }
    fun payload(values: Map<String, String>): JSONObject {
        insist(valid)
        val config = if (web) obj("url" to address.trim(), "auth" to if (auth == "OAuth") "oauth" else null)
            else obj("command" to command.trim(), "args" to args.takeIf { it.isNotEmpty() }, "cwd" to working.trim().ifEmpty { null })
        if (keys.isNotEmpty()) {
            val map = JSONObject()
            for (key in keys) map.put(key, values.getValue(key))
            config.put(if (web) "headers" else "env", map)
        }
        return obj("name" to name, "config" to config, "bearer_token" to if (web && auth == "Bearer token") values.getValue("@bearer") else null)
    }
}

internal data class ToolFilter(
    val include: Set<String>?, val exclude: Set<String>, val permissions: Map<String, String>,
    val enforced: Boolean, val asks: Boolean,
) {
    fun enabled(tool: String) = include?.contains(tool) ?: (tool !in exclude)
    fun level(tool: String): String = if (enabled(tool)) permissions[tool] ?: "always_allow" else "blocked"
    fun choices(tool: String): List<String> {
        val saved = permissions[tool] ?: "always_allow"
        return toolLevels.filter { it == "blocked" || (it == saved || enforced) && (it !in askLevels || asks) }
    }

    fun revised(edits: Map<String, String>): ToolFilter {
        insist(edits.isNotEmpty(), CHANGED)
        val on = include?.toMutableSet()
        val off = exclude.toMutableSet()
        val levels = permissions.toMutableMap()
        for ((tool, next) in edits) {
            insist(validPart(tool) && next in choices(tool),
                "This gateway can’t enforce the selected approval policy.")
            if (on != null) {
                if (next == "blocked") on.remove(tool) else on.add(tool)
            } else {
                if (next == "blocked") off.add(tool) else off.remove(tool)
            }
            // Blocking is independent of the saved approval level. Re-enabling
            // a tool should never silently turn off a previous requirement to ask.
            if (next != "blocked" && next != (permissions[tool] ?: "always_allow")) levels[tool] = next
        }
        return copy(include = on, exclude = off, permissions = levels)
    }

    fun change(tool: String, next: String): JSONObject = patch(mapOf(tool to next))

    fun patch(edits: Map<String, String>): JSONObject {
        val updated = revised(edits)
        val tools = if (updated.include != null) obj("include" to updated.include) else obj("exclude" to updated.exclude)
        val changed = obj()
        for ((tool, level) in updated.permissions) {
            if (level != permissions[tool]) changed.put(tool, level)
        }
        if (changed.length() > 0) tools.put("permissions", changed)
        return tools
    }

    fun verifiedBy(result: ToolFilter): Boolean {
        // The server may omit implicit defaults. Other stored levels, including
        // those of hidden or undiscovered tools, have to survive unchanged.
        fun ToolFilter.explicit() = permissions.filterValues { it != "always_allow" }
        return enforced == result.enforced && asks == result.asks && include == result.include &&
            exclude == result.exclude && explicit() == result.explicit()
    }
}
internal val askLevels = listOf("needs_approval", "auto_review")
internal val toolLevels = listOf("always_allow", "auto_review", "needs_approval", "blocked")

internal fun readFilter(row: JSONObject, capabilities: JSONObject?): ToolFilter {
    fun valid(list: JSONArray): Set<String> = (0 until list.length()).map { index ->
        val item = list.opt(index) as? String ?: problem(CHANGED)
        insist(validPart(item), "This server uses patterns. Manage its filters on the gateway.")
        item
    }.toSet()
    insist(row.raw("source") in setOf("config", "plugin") && row.editable())
    insist(row.isNull("tools") || row.opt("tools") is JSONObject)
    val rules = row.nested("tools")
    val include = if (rules.isNull("include")) null else valid(rules.optJSONArray("include") ?: problem(CHANGED))
    val exclude = if (rules.isNull("exclude")) emptySet() else valid(rules.optJSONArray("exclude") ?: problem(CHANGED))
    insist(include == null || exclude.isEmpty(), "Review combined tool filters on the gateway.")
    insist(rules.isNull("permissions") || rules.opt("permissions") is JSONObject)
    val stored = rules.nested("permissions")
    val permissions = stored.namesList().associateWith { name ->
        val value = stored.id(name)
        insist(validPart(name) && value in toolLevels && value != "blocked", CHANGED)
        value
    }
    val enforced = row.raw("source") == "config" && capabilities?.flag("toolPermissions") == true
    return ToolFilter(include, exclude, permissions, enforced, enforced && capabilities?.flag("toolPermissionsAsk", true) == true)
}

internal suspend fun ServiceGateway.filterFor(server: McpServer): ToolFilter {
    val summary = request("/api/mcp/servers")
    insist(summary.editable(), "The gateway manages these tool rules.")
    val row = summary.rows("servers", true).singleOrNull { it.id("name") == server.name } ?: problem(CHANGED)
    val status = if ("default" in profiles) optionalRead { request("/api/plugins/hermes-hq-push/status", target = "default") } else null
    return readFilter(row, status)
}
internal data class ProbedTool(val name: String, val description: String, val hints: String)
internal data class Probe(val tools: List<ProbedTool>, val filter: ToolFilter?, val summary: String)
internal suspend fun ServiceGateway.discover(server: McpServer): Probe {
    sameServer(server)
    val before = optionalRead { filterFor(server) }
    val result = rpc("mcp.servers.test", obj("name" to server.name, "refresh" to true))
    insist(result.flag("ok"), if (result.flag("oauth_needed")) "This server needs sign-in." else "The server didn’t connect. Check its setup and try again.")
    val tools = result.rows("tools", true).map { row ->
        val name = row.id("name")
        insist(validPart(name), "This server uses tool names that need manual review.")
        val annotations = row.nested("annotations")
        ProbedTool(name, row.text("description", 400), details(if (annotations.flag("readOnlyHint")) "Read-only hint" else null,
            if (annotations.flag("destructiveHint")) "May change or delete data" else null,
            if (annotations.flag("openWorldHint")) "External access" else null))
    }
    insist(tools.size <= 1000 && tools.distinctBy { it.name }.size == tools.size, CHANGED)
    val current = if (before != null) optionalRead { filterFor(server) } else null
    return Probe(tools, current?.takeIf { it == before }, details("${tools.size} tools",
        result.count("prompts")?.let { "$it prompts" }, result.count("resources")?.let { "$it resources" }))
}
internal suspend fun ServiceGateway.saveFilter(server: McpServer, before: Probe, tool: String, level: String): ToolFilter =
    saveFilter(server, before, mapOf(tool to level))

internal suspend fun ServiceGateway.saveFilter(server: McpServer, before: Probe, edits: Map<String, String>): ToolFilter {
    val selected = edits.toMap()
    val counts = before.tools.groupingBy { it.name }.eachCount()
    insist(selected.isNotEmpty() && selected.all { (tool, level) ->
        counts[tool] == 1 && before.filter != null && before.filter.level(tool) != level
    }, CHANGED)
    sameServer(server)
    val filter = filterFor(server)
    insist(filter == before.filter, CHANGED)
    val changes = filter.patch(selected)
    if (filter.enforced) {
        val config = obj("mcp_servers" to obj(server.name to obj("tools" to changes)))
        request("/api/config", "PUT", obj("config" to config)).accepted(true)
    } else request(server.path + "/tools", "PUT", changes).accepted(true)
    val fresh = filterFor(server)
    insist(filter.revised(selected).verifiedBy(fresh), UNCONFIRMED)
    return fresh
}
