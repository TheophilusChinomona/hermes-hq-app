package com.hqbot.android

import androidx.compose.runtime.staticCompositionLocalOf
import org.json.JSONObject

internal const val MAIN_CHAT_BOT = "mainChatBot"
internal const val PAGE_ACTIONS = "pageQuickActions"

internal enum class PageAction { CREATE, SEARCH, CHAT, HIDDEN }

internal enum class ActionPage(
    val id: String, val title: String, val icon: String, val search: String, val create: String = "",
) {
    BOTS("bots", "Bots", "bots", "Search bots"),
    SESSIONS("sessions", "Sessions", "sessions", "Search chats"),
    JOBS("jobs", "Jobs", "jobs", "Search jobs", "New job"),
    TASKS("tasks", "Tasks", "tasks", "Search tasks", "Add a task"),
    KANBAN("kanban", "Kanban", "kanban", "Search board", "Add a card"),
    TILES("pinned", "Tiles", "pinned", "Search tiles", "Add a tile"),
    ARTIFACTS("artifacts", "Artifacts", "artifacts", "Search artifacts"),
    CONNECT("connect-apps", "Connect Apps", "apps", "Search apps"),
    MORE("more", "More", "more", "Search anything");

    val original get() = when {
        this == BOTS -> PageAction.CHAT
        create.isNotEmpty() -> PageAction.CREATE
        else -> PageAction.SEARCH
    }
    val choices get() = (listOf(original, PageAction.SEARCH, PageAction.CHAT, PageAction.HIDDEN)).distinct()
    fun label(choice: PageAction) = when (choice) {
        PageAction.CREATE -> create
        PageAction.SEARCH -> search
        PageAction.CHAT -> "Chat with Main Bot"
        PageAction.HIDDEN -> "Hide field"
    }
}

internal data class PageActions(val enabled: Boolean = false, val values: Map<ActionPage, PageAction> = emptyMap()) {
    fun preference(page: ActionPage) = values[page]?.takeIf { it in page.choices } ?: page.original
    fun resting(page: ActionPage, create: Boolean, chat: Boolean): PageAction {
        if (!enabled) return PageAction.HIDDEN
        return when (val preferred = preference(page)) {
            PageAction.CREATE -> if (create) preferred else PageAction.SEARCH
            PageAction.CHAT -> if (chat) preferred else PageAction.SEARCH
            else -> preferred
        }
    }

    fun json() = obj("enabled" to enabled).also { data ->
        values.forEach { (page, value) -> if (value in page.choices) data.put(page.id, value.name.lowercase()) }
    }

    companion object {
        fun read(data: JSONObject?) = PageActions(data?.opt("enabled") == true, ActionPage.entries.mapNotNull { page ->
            page.choices.find { it.name.lowercase() == data?.opt(page.id) }?.let { page to it }
        }.toMap())
    }
}

internal val LocalActionModel = staticCompositionLocalOf<HqModel?> { null }

/** Never fall back to a different Bot when the user explicitly selected a missing or hidden primary chat. */
internal fun mainBotChoices(bots: List<Bot>, prefs: JSONObject): List<Bot> {
    val hidden = hiddenBots(bots, prefs).toSet()
    val counts = bots.groupingBy { it.key }.eachCount()
    return bots.filter { it.key.isNotBlank() && it.key !in hidden && counts[it.key] == 1 }
}

internal fun mainBot(bots: List<Bot>, prefs: JSONObject, engine: Engine): Bot? {
    val visible = mainBotChoices(bots, prefs)
    if (prefs.has(MAIN_CHAT_BOT)) return visible.singleOrNull { it.key == prefs.opt(MAIN_CHAT_BOT) }
    val key = bots.singleOrNull { it.isDefault }?.key ?: if (engine == Engine.OPENCLAW) "main" else "default"
    return visible.singleOrNull { it.key == key } ?: visible.singleOrNull()
}

internal fun HqModel.canStartChat(): Boolean {
    if (!online || readOnly || switching || credentialsForm) return false
    if (engine == Engine.OPENCLAW && (api as? ClawGateway)?.can("chat.send") != true) return false
    return mainBotChoices(bots, prefs).isNotEmpty()
}

internal fun HqModel.openPrimary(profile: String) {
    if (!canStartChat() || !inForeground) return
    val bot = mainBotChoices(bots, prefs).singleOrNull { it.key == profile } ?: return
    openBot(bot)
    if (nav.page == "conversation" && selected?.profile == bot.key)
        keyboard.focus = WorkspaceKeyboard.FocusRequest(KeyIntent.MESSAGE)
}
