package com.hqbot.android.clawmcp

import org.json.JSONObject

internal class McpChat(
    val key: String,
    val label: String,
    val primary: Boolean = false,
    private val sessionId: String? = null,
) {
    fun sameConversation(other: McpChat) = key == other.key && sessionId == other.sessionId
    override fun toString() = "McpChat"
}

private val background = setOf(
    "cron", "scheduled", "automation", "oneshot", "job", "kanban", "tool", "subagent", "internal", "system",
)
private val sessionSuffix = Regex("[a-zA-Z0-9][a-zA-Z0-9._:+-]*")
private val privateSuffix = Regex("(?i)redacted|withheld|__openclaw|password|secret|token|bearer|api[_-]?key")
internal fun String.ordinaryKey(owner: McpOwner): Boolean {
    val prefix = "agent:${owner.profile}:"
    if (length > 512 || !startsWith(prefix)) return false
    val tail = substring(prefix.length)
    return sessionSuffix.matches(tail) && !privateSuffix.containsMatchIn(tail) && tail.lowercase().split(':').none {
        it.isEmpty() || it in background || it.startsWith("cron_") || it == "agent" || it == ".."
    }
}

internal fun mcpMainKey(owner: McpOwner, agents: JSONObject?, sessions: JSONObject?): String {
    agents?.checkMcpReply(owner)
    sessions?.checkMcpReply(owner)
    if (agents?.has("agents") == true) {
        val list = agents.mcpRows("agents", 512)
        val matches = (0 until list.length()).mapNotNull { list.optJSONObject(it) }
            .filter { (it.opt("id") as? String)?.equals(owner.profile, ignoreCase = true) == true }
        val row = matches.singleOrNull()
        if (row == null || row.opt("id") != owner.profile || !row.mcpVisible() || row.opt("kind") == "system") {
            throw McpAccessChanged()
        }
    }
    fun canonical(raw: Any?): String {
        val key = raw as? String ?: throw InvalidMcpReply()
        val full = if (key.startsWith("agent:")) key else "agent:${owner.profile}:$key"
        if (!full.ordinaryKey(owner)) throw McpAccessChanged()
        return full
    }
    val sources = listOfNotNull(agents, sessions?.mcpObject("defaults"), sessions)
    val keys = sources.filter { it.has("mainKey") }.map { canonical(it.opt("mainKey")) }.distinct()
    if (keys.size > 1) throw McpAccessChanged()
    return keys.singleOrNull() ?: canonical("main")
}

internal fun mcpSessionParams(profile: String): JSONObject = JSONObject().put("rowMode", "compact")
    .put("limit", 40).put("includeDerivedTitles", true).put("agentId", profile)

private fun JSONObject.ordinaryChat(owner: McpOwner): Boolean {
    if (!mcpVisible() || !mcpScopeMatches(owner) || opt("archived") == true ||
        opt("hasAutomation") == true || !isNull("archivedAt") ||
        (opt("sessionId") as? String)?.startsWith("cron_", ignoreCase = true) == true) return false
    val tags = listOf("source", "kind", "createdVia", "channel", "lastChannel").map { opt(it) } +
        optJSONObject("origin")?.opt("provider")
    return tags.none { (it as? String)?.trim()?.lowercase() in background }
}

internal fun mcpChats(owner: McpOwner, agents: JSONObject?, sessions: JSONObject?): List<McpChat> {
    val main = mcpMainKey(owner, agents, sessions)
    val chats = linkedMapOf(main to McpChat(main, "Main conversation", primary = true))
    val labels = mutableSetOf("main conversation")
    if (sessions == null) return chats.values.toList()
    validMcp(sessions.has("sessions"))
    val rows = sessions.mcpRows("sessions", 40)
    val seen = mutableSetOf<String>()
    val excluded = mutableSetOf<String>()
    for (i in 0 until rows.length()) {
        val row = rows.optJSONObject(i) ?: continue
        val key = (row.opt("key") ?: row.opt("sessionKey")) as? String ?: continue
        if (!key.ordinaryKey(owner)) continue
        if (!row.ordinaryChat(owner) || row.has("sessionKey") && row.opt("sessionKey") != key ||
            !seen.add(key)) {
            excluded.add(key)
            continue
        }
        val instance = row.opt("sessionId") as? String
        if (!row.isNull("sessionId") && (instance == null || instance.length !in 1..192 ||
                !sessionSuffix.matches(instance) || privateSuffix.containsMatchIn(instance))) {
            excluded.add(key)
            continue
        }
        if (key == main) {
            chats[key] = McpChat(key, "Main conversation", primary = true, sessionId = instance)
            continue
        }
        val name = listOf("customName", "label", "displayName", "derivedTitle", "title")
            .firstNotNullOfOrNull { mcpLabel(row.opt(it)) } ?: "Conversation ${i + 1}"
        val label = if (labels.add(name.lowercase())) name else "$name · ${i + 1}"
        chats[key] = McpChat(key, label, sessionId = instance)
    }
    return chats.filterKeys { it !in excluded }.values.toList()
}

internal enum class McpEntryKind(val label: String) {
    Global("Global"), Thread("Thread"), File("Session file"), Settings("Settings"), Other("App")
}

internal data class McpEntry(
    val title: String,
    val tool: String?,
    val kind: McpEntryKind,
    val quick: Boolean,
    val enabled: Boolean? = null,
) {
    val detail get() = listOfNotNull(
        tool?.takeUnless { it == title }, kind.label,
        if (quick) "Quick action available" else null,
        enabled?.let { if (it) "Enabled" else "Disabled" },
    ).joinToString(" · ")
}

internal class McpGroup(
    val name: String,
    val entries: List<McpEntry>,
    val settings: Boolean,
    val grouped: Boolean,
)

internal class McpCatalog(
    val groups: List<McpGroup>,
    val offers: List<String>,
    val omitted: Boolean,
)

internal data class McpAppSettings(val enabled: Boolean?, val count: Int?)
internal data class McpResources(val names: List<String>, val omitted: Boolean)

private fun JSONObject.forConversation(owner: McpOwner, chat: McpChat, server: String? = null): Boolean {
    if (!mcpScopeMatches(owner) || has("sessionKey") && opt("sessionKey") != chat.key ||
        server != null && has("serverName") && opt("serverName") != server) throw McpAccessChanged()
    return mcpVisible() && isNull("error") && opt("ok") != false
}

private fun JSONObject.groupedEntry(): McpEntry? {
    val tool = mcpId(opt("toolName")) ?: return null
    val entrypoint = mcpObject("entrypoint")
    val kind = when (entrypoint?.opt("type")) {
        null, "global" -> McpEntryKind.Global
        "thread" -> McpEntryKind.Thread
        "file" -> McpEntryKind.File
        "settings" -> McpEntryKind.Settings
        else -> McpEntryKind.Other
    }
    val quick = kind == McpEntryKind.Global && (entrypoint?.opt("quickAction") == true ||
        entrypoint?.optJSONObject("quickAction")?.mcpVisible() == true)
    return McpEntry(mcpLabel(opt("title")) ?: tool, tool, kind, quick)
}

/** The native client uses server entrypoints. Older gateways also advertise a flat apps list. */
internal fun JSONObject.mcpCatalog(owner: McpOwner, chat: McpChat): McpCatalog {
    validMcp(chat.key.ordinaryKey(owner))
    checkMcpReply(owner, chat.key)
    validMcp(has("servers") || has("apps") || has("onboarding"))
    val groups = mutableListOf<McpGroup>()
    val seen = mutableSetOf<String>()
    var omitted = false
    var total = 0
    val servers = mcpRows("servers", 128)
    for (i in 0 until servers.length()) {
        val row = servers.optJSONObject(i)
        val name = mcpId(row?.opt("serverName"))
        if (row == null || name == null || !row.forConversation(owner, chat)) {
            omitted = true
            continue
        }
        validMcp(seen.add(name.lowercase()))
        val entries = row.mcpRows("entrypoints", 100)
        total += entries.length()
        validMcp(total <= 512)
        val items = (0 until entries.length()).mapNotNull { j ->
            entries.optJSONObject(j)?.takeIf { it.forConversation(owner, chat, name) }?.groupedEntry()
        }.distinctBy { it.tool to it.kind }
        if (items.size != entries.length()) omitted = true
        val settings = row.optJSONObject("settings")?.let { it.forConversation(owner, chat, name) } == true
        groups.add(McpGroup(name, items, settings, grouped = true))
    }
    if (servers.length() == 0) {
        val apps = mcpRows("apps", 512)
        val flat = linkedMapOf<String, MutableList<McpEntry>>()
        for (i in 0 until apps.length()) {
            val row = apps.optJSONObject(i)
            val name = mcpId(row?.opt("serverName"))
            val title = mcpLabel(row?.opt("title")) ?: mcpLabel(row?.opt("name"))
            if (row == null || title == null || !row.forConversation(owner, chat) ||
                name == null && row.has("serverName")) {
                omitted = true
                continue
            }
            flat.getOrPut(name ?: "Apps") { mutableListOf() }.add(
                McpEntry(title, null, McpEntryKind.Other, quick = false, enabled = row.mcpBoolean("enabled")),
            )
        }
        flat.forEach { (name, entries) -> groups.add(McpGroup(name, entries, settings = false, grouped = false)) }
    }
    val onboarding = mcpRows("onboarding", 96)
    val offers = (0 until onboarding.length()).mapNotNull { i ->
        val row = onboarding.optJSONObject(i) ?: return@mapNotNull null
        val plugin = mcpId(row.opt("pluginId")) ?: return@mapNotNull null
        if (row.forConversation(owner, chat)) mcpLabel(row.opt("title")) ?: plugin else null
    }.distinct()
    return McpCatalog(groups, offers, omitted || offers.size < onboarding.length())
}

internal fun JSONObject.mcpAppSettings(owner: McpOwner, chat: McpChat, group: McpGroup): McpAppSettings {
    checkMcpReply(owner, chat.key, group.name)
    val count = if (isNull("apps")) null else optJSONObject("apps")?.length() ?: throw InvalidMcpReply()
    validMcp(count == null || count <= 512)
    return McpAppSettings(mcpBoolean("enabled"), count)
}

internal fun JSONObject.mcpResources(owner: McpOwner, chat: McpChat, group: McpGroup): McpResources {
    checkMcpReply(owner, chat.key, group.name)
    validMcp(has("resources"))
    val resources = mcpRows("resources", 128)
    val names = (0 until resources.length()).mapNotNull { i ->
        val item = resources.optJSONObject(i) ?: return@mapNotNull null
        if (item.forConversation(owner, chat, group.name)) mcpLabel(item.opt("name")) else null
    }
    return McpResources(names.distinct(), names.size != resources.length())
}
