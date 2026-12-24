package com.hqbot.android.quick

import com.hqbot.android.HqApi

/** More row IDs, also used for pins. No deep links, parameters, service URLs or command strings. */
val quickRouteIds: Set<String> get() = quickRoutes.keys.toSet()

internal const val HOME = "main"
internal const val LIBRARY = "hq.prompts.library"
internal const val MAX_STEPS = 16

internal val quickRoutes = linkedMapOf(
    "bots" to "Bots", "sessions" to "Sessions", "groups" to "Group Chats", "tasks" to "Tasks", "kanban" to "Kanban",
    "jobs" to "Jobs", "files" to "Files", "artifacts" to "Artifacts", "pinned" to "Tiles",
    "review" to "Changes", "terminal" to "Terminal", "command-center" to "Status & Maintenance",
    "usage" to "Token Usage", "spawn-tree" to "Spawn Tree", "star-map" to "Star Map",
    "marketplace" to "Marketplace", "profiles" to "Bot Profiles", "messaging" to "Messaging",
    "webhooks" to "Webhooks", "import-sessions" to "Import Sessions", "connectors" to "Connectors",
    "composio" to "Composio", "capabilities" to "Capabilities", "settings" to "Settings"
)

internal val stepTitles = linkedMapOf(
    "send" to "Message", "slash-command" to "Slash command", "run-job" to "Review a job",
    "open-page" to "Open page", "open-chat" to "Open Bot chat", "open-tile" to "Find a tile"
)

internal val sizeNames = linkedMapOf(
    "mini" to "Mini", "small" to "Small", "wide" to "Wide", "tall-card" to "Vertical",
    "large" to "Large", "banner" to "Banner", "extra-large" to "Extra large"
)
internal val colors = listOf("accent", "red", "orange", "yellow", "green", "teal", "indigo", "pink", "gray")
internal val pageSymbols = linkedMapOf(
    "star.fill" to "Favorites", "house.fill" to "Home", "briefcase.fill" to "Work",
    "sun.max.fill" to "Daily", "bolt.fill" to "Ops", "chart.bar.fill" to "Metrics",
    "bubble.left.and.bubble.right.fill" to "Chats", "checklist" to "Tasks",
    "chevron.left.forwardslash.chevron.right" to "Code", "heart.fill" to "Personal",
    "sparkles" to "AI", "globe" to "Web"
)
internal val taskViews = linkedMapOf("today" to "Today", "upcoming" to "Upcoming", "inbox" to "Inbox", "bots" to "Bots")
internal val jobKinds = setOf("job-card", "run-job")
internal val botRequired = setOf(
    "new-chat", "memo", "talk", "open-chat", "send", "prompt", "inline-ask",
    "quick-ask", "bot-card", "slash-command", "chat-session"
)
internal val botOptional = setOf(
    "add-task", "tasks", "job-card", "kanban", "files-folder", "usage", "live-peek", "proactivity"
)
internal val hasAvatar = botRequired - setOf("inline-ask", "bot-card", "chat-session")
internal val asks = setOf("inline-ask", "quick-ask")
internal val fullWidths = setOf("banner", "extra-large")
internal val doubleHeights = setOf("tall-card", "large", "extra-large")
internal val wideSizes = setOf("wide", "large", "banner", "extra-large")

internal data class ActionType(
    val id: String,
    val title: String,
    val detail: String,
    val symbol: String,
    val color: String,
    val group: String,
    val route: String? = null
) {
    val card get() = group == "Personal cards"
    val sizes get() = when {
        id == "section" -> listOf("banner")
        card -> sizeNames.keys.filterNot { it == "mini" }
        else -> listOf("mini", "small", "wide", "banner")
    }
}

// Keep Apple's symbol and color names on disk. Android draws a corresponding native vector.
internal val quickTypes = listOf(
    ActionType("new-chat", "New Chat", "Start with an optional draft", "square.and.pencil", "accent", "Chats"),
    ActionType("open-chat", "Open Chat", "Go to a Bot’s chat", "bubble.left.fill", "green", "Chats"),
    ActionType("memo", "Voice Memo", "Open chat to record a memo", "mic.fill", "red", "Chats"),
    ActionType("talk", "Talk", "Open voice call options", "waveform", "green", "Chats"),
    ActionType("send", "Message", "Prepare a message for review", "paperplane.fill", "indigo", "Chats"),
    ActionType("search", "Search Chats", "Find a conversation in Sessions", "magnifyingglass", "gray", "Chats", "sessions"),
    ActionType("quick-ask", "Quick Ask", "Type a question or use a prompt", "sparkles", "accent", "Prompts & routines"),
    ActionType("prompt", "Saved Prompt", "Reuse a prompt from your library", "text.quote", "indigo", "Prompts & routines"),
    ActionType("slash-command", "Slash Command", "Review a command as plain text", "command", "pink", "Prompts & routines"),
    ActionType("routine", "Routine", "Review several steps in order", "wand.and.stars", "pink", "Prompts & routines"),
    ActionType("tasks", "Tasks", "Today, Upcoming, Inbox or a list", "checklist", "orange", "Personal cards", "tasks"),
    ActionType("goal", "Goal", "Progress and the next task", "target", "green", "Personal cards", "tasks"),
    ActionType("needs-you", "Needs You", "Requests and upcoming work", "bell.badge.fill", "orange", "Personal cards", "tasks"),
    ActionType("inline-ask", "Inline Ask", "Keep a question and answer here", "text.bubble.fill", "indigo", "Personal cards"),
    ActionType("bot-card", "Bot Card", "Status and a shortcut to chat", "person.crop.circle.fill", "accent", "Personal cards"),
    ActionType("group-chat", "Group Chat", "A room and its participants", "person.2.fill", "teal", "Personal cards", "groups"),
    ActionType("chat-session", "Specific Chat", "A saved conversation", "bubble.left.and.bubble.right.fill", "indigo", "Personal cards", "sessions"),
    ActionType("job-card", "Jobs", "One job or the upcoming schedule", "calendar.badge.clock", "orange", "Personal cards", "jobs"),
    ActionType("kanban", "Kanban", "Board or column overview", "rectangle.split.3x1.fill", "yellow", "Personal cards", "kanban"),
    ActionType("gateway-status", "Gateway Status", "Service and session counts", "gauge.with.dots.needle.67percent", "gray", "Personal cards", "command-center"),
    ActionType("usage", "Token Usage", "Tokens and daily trend", "chart.bar.fill", "accent", "Personal cards", "usage"),
    ActionType("approvals", "Approvals & Questions", "Review requests in the owning chat", "checkmark.shield.fill", "orange", "Personal cards", "bots"),
    ActionType("active-runs", "Active Now", "Running Bots and helpers", "bolt.horizontal.circle.fill", "accent", "Personal cards", "spawn-tree"),
    ActionType("live-peek", "Browser & Screen", "Bots using a browser or screen", "display", "teal", "Personal cards", "bots"),
    ActionType("proactivity", "Proactivity", "Check-ins, suggestions and open items", "sun.horizon", "orange", "Personal cards", "settings"),
    ActionType("dashboard-tile", "Dashboard Tile", "A reference to a pin in Tiles", "chart.xyaxis.line", "accent", "Personal cards", "pinned"),
    ActionType("add-task", "Add Task", "Open Tasks to capture work", "checklist", "teal", "Work", "tasks"),
    ActionType("run-job", "Run Job", "Review a job in Jobs before running it", "bolt.fill", "orange", "Work", "jobs"),
    ActionType("page", "Open Page", "Jump to a destination in HQ", "square.grid.2x2.fill", "gray", "Pages & shortcuts"),
    ActionType("dashboard-page", "Dashboard Page", "Find a page in Tiles", "rectangle.3.group.fill", "orange", "Pages & shortcuts", "pinned"),
    ActionType("files-folder", "Files Folder", "Review and open a saved folder", "folder.fill", "accent", "Pages & shortcuts", "files"),
    ActionType("link", "Web Link", "Review and open a secure web link", "globe", "teal", "Pages & shortcuts"),
    ActionType("section", "Section Header", "Group and collapse actions", "line.3.horizontal", "gray", "Organize")
).associateBy { it.id }

internal val sampleBots = linkedMapOf(
    "default" to "Otto", "ivy" to "Ivy", "herald" to "Herald", "wren" to "Wren", "juno" to "Juno"
)

internal data class QuickScope(
    val account: String,
    val profile: String,
    val profiles: List<String>,
    val demo: Boolean = false,
    val routes: Set<String> = quickRouteIds
) {
    private val occurrences = profiles.groupingBy { it }.eachCount()
    fun knows(bot: String): Boolean = bot.isNotBlank() && occurrences[bot] == 1
    val choices = profiles.filter(::knows)
    val preferred get() = profile.takeIf(::knows) ?: choices.firstOrNull().orEmpty()
    fun label(bot: String): String = if (demo) sampleBots[bot] ?: bot else bot.removePrefix("@").ifBlank { "Bot" }
    fun recipient(bot: String): String = if (demo) "${label(bot)} · @$bot" else "@$bot"

    companion object {
        fun from(api: HqApi, routes: Set<String>? = null): QuickScope {
            val allowed = routes?.intersect(quickRouteIds) ?: quickRouteIds
            val profiles = if (api.demo) sampleBots.keys.toList() else api.profiles.toList()
            return QuickScope(api.accountId, api.profile, profiles, api.demo, allowed)
        }
    }
}
