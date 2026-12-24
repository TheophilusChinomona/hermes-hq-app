package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

internal enum class Scope { BOTH, HERMES, CLAW }
internal data class Place(
    val id: String, val label: String, val section: String, val icon: String = id,
    val aliases: String = "", val scope: Scope = Scope.BOTH, val setting: Boolean = false,
    val pinnable: Boolean = !setting
) {
    fun supports(engine: Engine) = when (scope) {
        Scope.BOTH -> true
        Scope.HERMES -> engine != Engine.OPENCLAW
        Scope.CLAW -> engine == Engine.OPENCLAW
    }

    fun matches(search: String, claw: Boolean = false) = search.trim().split(Regex("\\s+")).all {
        ("$label $section $aliases " + clawWords(claw)).contains(it, ignoreCase = true)
    }
}

/** Route identifiers follow the mobile registry, independently of their translated titles or icons. */
internal object Directory {
    private fun tool(id: String, label: String, section: String, icon: String = id, aliases: String = "",
                     scope: Scope = Scope.HERMES, pin: Boolean = true) = Place(id, label, section, icon, aliases, scope, false, pin)
    private fun preference(id: String, label: String, icon: String = id, aliases: String = "",
                           section: String = "App preferences", scope: Scope = Scope.BOTH) =
        Place(id, label, section, icon, aliases, scope, true, false)
    val entries = listOf(
        tool("bots", "Bots", "Workspace", aliases = "agents roster", scope = Scope.BOTH),
        tool("sessions", "Sessions", "Workspace", aliases = "all chats conversations history projects inbox", scope = Scope.BOTH),
        tool("unconfirmed", "Unconfirmed messages", "Workspace", "alerts", "delivery retry unsent lost sends", Scope.BOTH, false),
        tool("tasks", "Tasks", "Workspace", aliases = "todos reminders today lists"),
        tool("goals", "Goals", "Workspace", "tasks", "objectives milestones"),
        tool("kanban", "Kanban", "Workspace", "board", "board cards"),
        tool("jobs", "Jobs", "Workspace", aliases = "cron schedule runs"),
        tool("inbox", "Inbox", "Workspace", aliases = "delivery results notifications"),
        tool("quick-actions", "Favorites", "Workspace", "favorites", "quick actions prompts shortcuts", Scope.BOTH),
        tool("files", "Files", "Files & tools", aliases = "folder download upload documents"),
        tool("artifacts", "Artifacts", "Files & tools", aliases = "library reports"),
        tool("pinned", "Tiles", "Files & tools", "tiles", "dashboards cards widgets"),
        tool("review", "Changes", "Files & tools", aliases = "review diff git"),
        tool("terminal", "Terminal", "Files & tools", aliases = "shell command line"),
        tool("browser", "Browser", "Files & tools", aliases = "preview web links", scope = Scope.BOTH),
        tool("groups", "Group Chats", "Bots", "group", "rooms group messages"),
        tool("memory", "Memory", "Bots", aliases = "notes user profile"),
        tool("connect-apps", "Connect Apps", "Marketplace", "apps", "built-in connectors integrations"),
        tool("marketplace", "Skills & Plugins", "Marketplace", "market", "extension catalog"),
        tool("plugin-pages", "Plugin pages", "Marketplace", "plugins", "installed dashboards extensions", pin = false),
        tool("plugin-page.hermes-hq-gbrain", "GBrain", "Marketplace", "knowledge", "facts knowledge base recall"),
        tool("usage", "Token Usage", "Insights", aliases = "tokens activity cost history"),
        tool("command-center", "Status & Maintenance", "Insights", "status", "diagnostics health gateway"),
        tool("spawn-tree", "Spawn Tree", "Insights", "spawn", "helpers subagents"),
        tool("star-map", "Star Map", "Insights", "constellation", "learning"),
        tool("openclaw:dashboards", "Dashboards", "Workspace", "pinned", "boards widgets", Scope.CLAW),
        tool("openclaw:meetings", "Meetings", "Workspace", "audio", "recordings transcripts logbook", Scope.CLAW),
        tool("openclaw:custodian", "Ask OpenClaw", "Workspace", "bots", "custodian change history", Scope.CLAW),
        tool("openclaw:dreaming", "Dreaming", "Insights", "constellation", "dream diary", Scope.CLAW),
        tool("openclaw:memory-import", "Memory Import", "Workspace", "memory", "migration preview", Scope.CLAW),
        tool("openclaw:systems", "Systems", "Workspace", "devices", "storage backups nodes projects", Scope.CLAW),
        tool("openclaw:portals", "Portals", "Workspace", "browser", "screens", Scope.CLAW),
        tool("openclaw:live", "Live Workspace", "Workspace", "terminal", "computer terminals", Scope.CLAW),
        tool("openclaw:workboard", "Workboard", "Workspace", "board", "tasks kanban", Scope.CLAW),
        tool("openclaw:jobs", "Jobs", "Workspace", "jobs", "scheduled cron", Scope.CLAW),
        tool("openclaw:files", "Agent Files", "Workspace", "files", "instructions", Scope.CLAW),
        tool("openclaw:memory", "Memory & Wiki", "Workspace", "memory", "knowledge", Scope.CLAW),
        tool("openclaw:activity", "Activity", "Insights", "pulse", "usage sessions", Scope.CLAW),
        tool("openclaw:questions", "Questions", "Workspace", "questions", "requests", Scope.CLAW),
        tool("openclaw:skills", "Skills", "Marketplace", "skills", "clawhub", Scope.CLAW),
        tool("openclaw:plugins", "Plugins", "Marketplace", "plugins", "extension catalog", Scope.CLAW),
        tool("guide", "HQ 2 guide", "Help", "about", "walkthrough help getting started", Scope.BOTH, false),
        tool("settings", "Settings", "Preferences", "settings", "options preferences", Scope.BOTH, false),
        preference("appearance", "Appearance", aliases = "look dark mode color theme font text size bubbles"),
        preference("chat", "Chat", aliases = "typing send return composer tools reactions links"),
        preference("notifications", "Notifications", aliases = "alerts preview mute"),
        preference("sounds", "Sounds & Haptics", "audio", "sound & haptics sounds vibration feedback music"),
        preference("profiles", "Bot Profiles", aliases = "agents manage bot", section = "Bots & Channels"),
        preference("gateway", "Gateways", aliases = "sign in add switch server connection", section = "Connections"),
        preference("browser-settings", "Browser settings", "browser", "Bot web access setup", "Voice & Tools", Scope.HERMES),
        preference("capabilities", "Capabilities", aliases = "tools toolsets", scope = Scope.HERMES, section = "Voice & Tools"),
        preference("edit-tabs", "Edit Tabs", "pin", "edit pins dock navigation tab bar jobs badge when seen when fixed"),
        preference("voice", "Voice & calls", aliases = "dictation speech read aloud microphone"),
        preference("device-access", "Device Access", "access", "permissions microphone alerts camera"),
        preference("workspace", "Workspace & Tasks", aliases = "visibility work"),
        preference(SESSION_SETTINGS, "Archiving & Project Folder", "sessions", "sessions chat retention", scope = Scope.HERMES),
        preference("models", "Models", aliases = "reasoning thinking effort provider", section = "Bot"),
        preference("proactivity-beta", "Proactivity", "jobs", "check-ins check ins checkin proactive suggestions schedule nudges", "Bot", Scope.HERMES),
        preference("instructions", "Instructions", "profile", "personality system prompt", "Bot", Scope.HERMES),
        preference("billing", "Billing", "usage", "allowance account credit balance invoice subscription spending quota cloud", "Bot", Scope.HERMES),
        preference("providers", "Providers", aliases = "accounts AI models", section = "Bot", scope = Scope.HERMES),
        preference("config", "Hermes Agent", "config", "configuration gateway", "Bot", Scope.HERMES),
        preference("connectors", "Connectors", "connectors", "MCP servers", "Connections", Scope.HERMES),
        preference("composio", "Composio", "composio", "connect apps", "Connections", Scope.HERMES),
        preference("messaging", "Messaging", "messaging", "channels", "Bots & Channels", Scope.HERMES),
        preference("import-sessions", "Import Sessions", "sessions", "foreign Claude Code Codex history conversations", "Bots & Channels", Scope.HERMES),
        preference("webhooks", "Webhooks", "hooks", "hooks", "Connections", Scope.HERMES),
        preference("openclaw:status", "Gateway Status", "status", "health", "OpenClaw", Scope.CLAW),
        preference("openclaw:config", "Gateway Config", "config", "schema", "OpenClaw", Scope.CLAW),
        preference("openclaw:secrets", "Secrets & Env", "vault", "environment", "OpenClaw", Scope.CLAW),
        preference("openclaw:debug", "Debug & Logs", "terminal", "diagnostics", "OpenClaw", Scope.CLAW),
        preference("openclaw:devices", "Devices & Nodes", "devices", "pairing", "OpenClaw", Scope.CLAW),
        preference("openclaw:channels", "Channels", "channels", "messaging", "OpenClaw", Scope.CLAW),
        preference("openclaw:approvals", "Approvals", "approvals", "permissions", "OpenClaw", Scope.CLAW),
        preference("openclaw:profile", "Profile", "profile", "account preferences", "OpenClaw", Scope.CLAW),
        preference("openclaw:search", "Web Search", "search", "search provider", "OpenClaw", Scope.CLAW),
        preference("openclaw:voice", "Voice & Speech", "audio", "talk speech synthesis", "OpenClaw", Scope.CLAW),
        preference("openclaw:skill-workshop", "Skill Workshop", "skills", "proposals", "OpenClaw", Scope.CLAW),
        preference("openclaw:mcp", "MCP Servers", "connectors", "tool servers connectors", "OpenClaw", Scope.CLAW),
        preference("openclaw:labs", "Labs", "config", "experiments", "OpenClaw", Scope.CLAW),
        preference("openclaw:about", "About & Updates", "about", "versions", "OpenClaw", Scope.CLAW),
        preference("payments", "Shopping & Payments", "vault", "orders cards purchases wallet Stripe Link Shop Pay", "Privacy", Scope.HERMES),
        preference("vault", "Passwords", "vault", "vault", "Privacy", Scope.HERMES),
        preference("sync", "Sync", "gateway", "gateway shared preferences devices synchronize", "Privacy", Scope.HERMES),
        preference("backup-reset", "Backup & Reset", "backup", "export restore local settings", "Privacy"),
        preference("about", "About", "about", "version support help", "Help")
    )
    private val index = entries.associateBy { it.id }
    val defaults = listOf("bots", "sessions", "jobs")
    fun defaults(engine: Engine) = if (engine == Engine.OPENCLAW) listOf("bots", "sessions", "openclaw:jobs") else defaults
    // These two setup destinations may be on a bar saved before they moved under Settings.
    fun canonical(id: String) = when (id) {
        "favorites" -> "quick-actions"
        "openclaw:models" -> "models"
        else -> id
    }
    fun validPin(id: String) = index[canonical(id)]?.pinnable == true || id in setOf("profiles", "capabilities") ||
        com.hqbot.android.pluginpages.isPluginPageDestination(id)
    operator fun get(id: String) = index[canonical(id)]
    fun shown(engine: Engine, preferences: JSONObject) = entries.filter {
        it.supports(engine) && (it.id != "tasks" || preferences.tasksVisible())
    }
    fun visible(saved: List<String>, available: List<Place>): List<String> {
        val supported = available.filter { validPin(it.id) }.mapTo(hashSetOf(), Place::id)
        return saved.map(::canonical).distinct().filter { it in supported }.take(4).ifEmpty { listOf("bots") } + "more"
    }
    fun layout(pins: List<String>, visible: List<String>, next: List<String>): List<String> {
        require(next.isNotEmpty() && next.size <= 4 && next.distinct().size == next.size && next.all(::validPin))
        val replacements = next.iterator()
        return buildList {
            for (pin in pins) if (pin !in visible) add(pin) else if (replacements.hasNext()) add(replacements.next())
            while (replacements.hasNext()) add(replacements.next())
        }.distinct()
    }
    fun search(query: String, pages: List<Place>, settingsOnly: Boolean = false): List<Place> {
        val claw = pages.any { it.scope == Scope.CLAW }
        val term = query.trim()
        return pages.filter { (!settingsOnly || it.setting) && it.matches(term, claw) }.sortedBy {
            when {
                it.label.equals(term, true) -> 0
                it.label.startsWith(term, true) -> 1
                it.clawWords(claw).contains(term, true) || it.aliases.contains(term, true) -> 2
                else -> 3
            }
        }
    }
    fun path(place: Place) = if (place.setting) listOf("more", "settings", place.id) else listOf("more", place.id)
}

/** Keep each tab's own stack, including the active conversation and pushed settings. */
internal data class Navigation(
    val tab: String = "bots",
    val stacks: Map<String, List<String>> = emptyMap(),
    val previous: String? = null
) {
    val stack get() = stacks[tab].orEmpty()
    val page get() = stack.lastOrNull() ?: tab
    val conversationSlot get() = stack.lastIndexOf("conversation").takeIf { it >= 0 }?.let { tab to it }
    fun select(destination: String): Navigation =
        if (tab == destination) copy(stacks = stacks - tab)
        else copy(tab = destination, previous = tab)
    fun push(route: String): Navigation = if (page == route) this else copy(stacks = stacks + (tab to (stack + route)))
    fun back(): Navigation = if (stack.isNotEmpty()) copy(stacks = stacks + (tab to stack.dropLast(1)))
        else if (previous != null) copy(tab = previous, previous = null) else this
    fun direct(route: String): Navigation {
        val parent = if (Directory[route]?.setting == true && page == "more") push("settings") else this
        return parent.push(route)
    }
}
