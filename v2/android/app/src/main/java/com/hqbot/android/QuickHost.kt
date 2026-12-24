package com.hqbot.android

import androidx.compose.runtime.*
import com.hqbot.android.quick.*
import com.hqbot.android.projects.projects
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject

internal fun JSONObject.quickState() = child("quickBoard").copyObject().also { out ->
    optJSONArray("snippets")?.let { out.put(LIBRARY, it) }
}

internal fun HqModel.openPersonalPage() {
    val source = api ?: return
    if (!currentGateway(source) || source.profile != bot?.key) return
    saveFavorites(quickPersonalPage(source, prefs.quickState()))
    navigate("quick-actions")
}

@Composable internal fun QuickActions(m: HqModel, api: MobileGateway) {
    val state = remember(m.prefs) { m.prefs.quickState() }
    val saved = remember(m.prefs) {
        val store = m.prefs.child("saved")
        store.keys().asSequence().associateWith { store.optString(it) }
    }
    val scope = rememberCoroutineScope()
    val rows = remember(api, m) { FavoriteRowHost(m, api) }
    val feed = favoriteFeed(m, api, state, rows.version)
    FavoriteReview(rows)
    PinFavorite(rows)
    fun current() = m.api === api && m.account?.key == api.accountId && m.nav.page == "quick-actions"
    fun openDraft(profile: String, text: String) {
        if (!current()) return
        val bot = m.bots.singleOrNull { it.key == profile }
        if (bot == null) { m.notice = "This Bot is no longer available."; return }
        if (text.isEmpty()) m.openBot(bot) else m.libraryDraft(profile, "", text)
    }
    fun openTarget(tile: QuickTile, next: Handoff): Boolean {
        if (!current()) return true
        fun route(id: String): Boolean {
            if (m.pages.none { it.id == id }) m.notice = "This page isn’t available here."
            else m.navigate(id)
            return true
        }
        if (next is Handoff.Destination) {
            if (tile.kind in favoriteWorkKinds) {
                m.visitFavorite(tile.workPreset(shortcutRoster(m.bots, m.prefs).map { it.key }))
                return true
            }
            when (tile.kind) {
                "chat-session" -> {
                    val thread = m.threads.singleOrNull { it.sid == tile.target() && it.profile == tile.bot && !it.archived }
                    if (thread == null) m.notice = "This conversation is unavailable. Choose it again in Sessions."
                    else m.open(thread)
                    return true
                }
                "proactivity" -> return route("proactivity-beta")
                "group-chat" -> {
                    if (m.pages.any { it.id == "groups" }) m.openRoom(tile.target())
                    else m.notice = "Group chats are unavailable here."
                    return true
                }
                "files-folder" -> { m.openFavoriteFolder(api, tile); return true }
                "dashboard-tile", "open-tile", "dashboard-page" -> { m.openFavoriteTile(api, tile); return true }
            }
            return route(next.id)
        }
        if (next !is Handoff.Draft) return false
        val bot = m.bots.singleOrNull { it.key == next.profile } ?: run {
            m.notice = "This Bot is no longer available."
            return true
        }
        when (tile.kind) {
            "new-chat" -> scope.launch {
                try {
                    val key = tile.target()
                    if (key.isEmpty()) m.newChat(bot) else {
                        val project = projects(api).singleOrNull {
                            val id = tile["projectId"]
                            !it.archived && (id.isEmpty() || it.id == id) &&
                                (key == it.folder || key == it.id || api.demo && key == it.id + "-" + bot.key) &&
                                (tile["projectName"].isEmpty() || it.name == tile["projectName"])
                        } ?: throw GatewayError("The project changed. Choose it again in Favorites.")
                        if (!current() || !m.currentGateway(api)) return@launch
                        m.beginProjectChat(project, bot.key)
                    }
                    if (next.text.isNotBlank() && m.selected?.profile == bot.key && m.selected?.fresh == true) m.append(next.text)
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) { m.notice = e.notice() }
            }
            "memo", "talk" -> m.openFavoriteVoice(api, bot, memo = tile.kind == "memo")
            "quick-ask", "inline-ask" -> {
                if (m.selected?.profile != bot.key) m.openBot(bot)
                if (m.selected?.profile == bot.key) m.appendQuestion(tile.id, next.text)
            }
            else -> return false
        }
        return true
    }
    val starred = m.prefs.namesOf("commandStars").mapNotNull(::commandName).distinct().take(16)
    CompositionLocalProvider(LocalQuickFeed provides feed, LocalQuickAction provides ::openTarget,
        LocalFavoriteRows provides rows,
        LocalCommandStars provides starred) {
        QuickPage(api, state, saved,
            onChange = { if (current()) m.saveFavorites(it) },
            onSave = { id, value -> if (current()) m.setScoped("saved", id, value) },
            onDraft = ::openDraft, onRoute = { if (current()) m.navigate(it) })
    }
}
