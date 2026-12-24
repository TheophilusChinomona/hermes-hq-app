package com.hqbot.android

import androidx.compose.runtime.*
import com.hqbot.android.library.GatewayPath
import com.hqbot.android.library.LibraryClient
import com.hqbot.android.library.board
import com.hqbot.android.projects.projects
import com.hqbot.android.quick.QuickCardSummary
import com.hqbot.android.quick.QuickTile
import com.hqbot.android.quick.feedKind
import com.hqbot.android.quick.targetBot
import com.hqbot.android.work.JobRepository
import com.hqbot.android.work.KANBAN
import com.hqbot.android.work.PlanRepository
import com.hqbot.android.work.WorkClient
import com.hqbot.android.work.boardName
import com.hqbot.android.work.masked
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull

/** Read only the named directory while editing a shortcut. No file previews or chat history. */
internal suspend fun favoriteOptions(
    api: HqApi, kind: String, bot: String, visible: Set<String>, current: () -> Boolean, app: android.content.Context? = null
): List<QuickCardSummary> {
    if (api.demo || !current() || bot.isNotEmpty() && bot !in visible) return emptyList()
    val client = WorkClient(api) { check(current()); api }
    fun option(id: String, name: String, owner: String = bot) =
        QuickCardSummary(kind, id, owner, name = masked(name).take(140))
    val choices = when (kind) {
        "job-card" -> JobRepository(client).list(bot.ifBlank { "all" }).jobs.mapNotNull {
            val owner = it.text("profile")
            val id = it.text("id")
            if (owner !in visible || bot.isNotEmpty() && bot != owner || id.isEmpty()) null
            else option("$owner|$id", it.text("name", "title").ifBlank { id }, owner)
        }
        "tasks", "goal" -> {
            val board = PlanRepository(client).fetch()
            if (!board.enabled) emptyList()
            else if (kind == "tasks") board.sections.mapNotNull { section ->
                val id = section.text("id")
                if (id.isBlank() || board.section(id) == null) null else option("list:$id", section.text("name"))
            } else board.goals.mapNotNull { goal ->
                val id = goal.text("id")
                if (id.isBlank() || board.goal(id) == null) null else option(id, goal.text("title"))
            }
        }
        "kanban" -> client.request("$KANBAN/boards").rows("boards").map {
            option(it.text("slug"), it.boardName)
        }
        "project", "files-folder" -> projects(api).mapNotNull { project ->
            if (project.archived || project.id.isBlank()) return@mapNotNull null
            val folder = GatewayPath.normal(project.folder)
            val target = folder ?: project.id.takeIf { kind == "project" } ?: return@mapNotNull null
            option(target, project.name)
        }
        "group-chat" -> gatewayRooms(api, app, current).map { option(it.key, it.title) }
        "dashboard-tile", "dashboard-page" -> {
            val board = LibraryClient(api).board()
            if (kind == "dashboard-page") board.pages.map { option(it.id, it.name) }
            else board.pins.filter { board.available(it) && it.profile in visible }.map { option(it.id, it.name) }
        }
        else -> emptyList()
    }
    if (!current()) return emptyList()
    return choices.filter { it.target.isNotBlank() && it.name.isNotBlank() }
        .groupBy { it.target }.mapNotNull { it.value.singleOrNull() }.take(500)
}

@Composable
internal fun favoriteChoices(tile: QuickTile): List<QuickCardSummary>? {
    val host = LocalFavoriteRows.current ?: return null
    val kind = tile.feedKind()
    if (host.api.demo || !host.active() || kind == "chat-session") return null
    val owner = tile.targetBot()
    val visible = shortcutRoster(host.model.bots, host.model.prefs).mapTo(mutableSetOf()) { it.key }
    var result by remember(host, kind, owner, visible, host.version) { mutableStateOf<List<QuickCardSummary>?>(null) }
    LaunchedEffect(host, kind, owner, visible, host.version) {
        val list = try {
            withTimeoutOrNull(10_000) { favoriteOptions(host.api, kind, owner, visible, host::active, host.model.getApplication<android.app.Application>()) }
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { null }
        if (host.active()) result = list
    }
    return result
}
