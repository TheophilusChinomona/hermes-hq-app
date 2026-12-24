package com.hqbot.android

import androidx.compose.runtime.*
import com.hqbot.android.quick.*
import com.hqbot.android.work.BoardRepository
import com.hqbot.android.work.JobRepository
import com.hqbot.android.work.PlanRepository
import com.hqbot.android.work.WorkClient
import com.hqbot.android.work.goalProgress
import com.hqbot.android.work.groups
import com.hqbot.android.work.done
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/** A response can be shown inline only after a matching reviewed message was sent in this account. */
internal data class FavoriteQuestion(val tile: String, val profile: String, val input: String, val words: String,
                                    val thread: String = "", val direct: Boolean = false) {
    fun reply(chat: ChatSnapshot): QuickReply? {
        if (chat.thread.profile != profile || input.isEmpty() || thread.isNotEmpty() && chat.thread.key != thread) return null
        val start = chat.rows.indexOfFirst { it.role == "user" && it.inputId == "hq-$input" && it.text == words && !it.failed }
        if (start < 0) return null
        val row = chat.rows.asSequence().drop(start + 1).takeWhile { it.role != "user" }
            .firstOrNull { it.role == "assistant" && !it.partial && !it.commentary && !it.decisionOnly && it.text.isNotBlank() && !it.failed }
        if (row != null) return QuickReply(tile, profile, words, row.text, chat.thread.key + "/" + row.key)
        if (chat.running && chat.rows.drop(start + 1).none { it.role == "user" })
            return QuickReply(tile, profile, words, "", state = QuickReplyState.Waiting)
        return null
    }
}

@Composable internal fun favoriteFeed(m: HqModel, api: MobileGateway, state: JSONObject, revision: Int = 0): QuickFeed {
    val routes = m.pages.mapTo(mutableSetOf()) { it.id }
    val scope = QuickScope.from(api, routes)
    if (api.demo) return QuickFeed(api.accountId, routes = routes)
    val board = remember(state, scope) { readBoard(state, scope) }
    val roster = shortcutRoster(m.bots, m.prefs)
    val visible = roster.mapTo(mutableSetOf()) { it.key }
    val threads = m.threads.filter { !it.archived && it.profile in visible }
    val snapshots = m.chats.values.filter { !it.thread.archived && !it.thread.fresh && it.thread.profile in visible }
    fun List<ChatSnapshot>.entries(question: Boolean) = take(6).map { chat ->
        FavoriteEntry.Conversation(chat.thread.profile, chat.thread.sid, chat.thread.title.take(120), question)
    }
    val active = snapshots.filter { it.running }
    val requests = snapshots.filter { it.questions.isNotEmpty() }
    val cards = buildList {
        roster.map(m::styled).forEach { bot ->
            val status = when {
                requests.any { it.thread.profile == bot.key } -> "Needs you"
                active.any { it.thread.profile == bot.key } -> "Working"
                !m.online -> "Offline"
                else -> bot.model
            }
            add(QuickCardSummary("bot-card", profile = bot.key, name = bot.name, summary = status))
        }
        threads.filterNot { it.hidden }.forEach {
            add(QuickCardSummary("chat-session", it.sid, it.profile, it.title, it.preview.take(160)))
        }
        for (owner in scope.choices + "") {
            val waiting = requests.filter { owner.isEmpty() || it.thread.profile == owner }
            val working = active.filter { owner.isEmpty() || it.thread.profile == owner }
            for (kind in listOf("approvals", "needs-you")) {
                add(QuickCardSummary(kind, profile = owner, summary = if (waiting.isEmpty()) "No pending requests" else "Waiting for you",
                    lines = waiting.take(3).map { it.thread.title }, count = waiting.sumOf { it.questions.size },
                    entries = waiting.entries(true)))
            }
            add(QuickCardSummary("active-runs", profile = owner, summary = "Working chats", count = working.size,
                lines = working.take(3).map { it.thread.title }, entries = working.entries(false)))
            add(QuickCardSummary("gateway-status", profile = owner, name = m.account?.name.orEmpty(),
                summary = if (m.online) "Connected" else "Offline", lines = listOf(m.bots.size.toString() + " Bots · " + threads.size + " chats")))
        }
    }
    val requestsForPage = board.tiles.filter { it.supported && it.belongsTo(scope) && it.pageId == board.selected &&
        (it.targetBot().isEmpty() || scope.knows(it.targetBot())) && (it.type?.route == null || it.type?.route in routes) }
    // Changes to another tile or to the local composer must not relaunch reads of the same list.
    val keys = requestsForPage.map { listOf(it.feedKind(), it.targetBot(), it.target(), it["columnStatus"]) }.distinct()
    var remote by remember(api, m.online, keys, m.inForeground) { mutableStateOf(emptyList<QuickCardSummary>()) }
    LaunchedEffect(api, m.online, keys, revision, m.inForeground) {
        if (m.online && m.inForeground && m.engine == Engine.HERMES) {
            val loaded = mutableListOf<QuickCardSummary>()
            loadFavoriteCards(api, requestsForPage) { value ->
                if (m.api === api && m.currentGateway(api)) {
                    loaded += value
                    // Leave unrelated cards in place while each list refreshes.
                    remote = remote.filterNot { it.kind == value.kind && it.target == value.target &&
                        it.profile == value.profile && it.columnStatus == value.columnStatus } + value
                }
            }
            if (m.api === api && m.currentGateway(api)) remote = loaded.toList()
        }
    }
    val replies = m.favoriteQuestions.values.mapNotNull { question ->
        snapshots.mapNotNull(question::reply).singleOrNull() ?: when {
            question.profile !in visible -> null
            m.sending[question.thread] == true -> QuickReply(question.tile, question.profile, question.words, "",
                state = QuickReplyState.Waiting)
            question.input in m.unconfirmed -> QuickReply(question.tile, question.profile, question.words,
                "Delivery unconfirmed. Check the Bot Chat before sending again.", state = QuickReplyState.Error)
            question.direct && m.chats[question.thread]?.queue?.any { it.inputId == "hq-" + question.input } == true ->
                QuickReply(question.tile, question.profile, question.words, "", state = QuickReplyState.Waiting)
            question.direct -> QuickReply(question.tile, question.profile, question.words,
                "No answer yet. Check Bot Chat before sending again.", state = QuickReplyState.Error)
            else -> null
        }
    }
    return QuickFeed(api.accountId, cards + remote, replies, routes = routes)
}

internal suspend fun loadFavoriteCards(api: HqApi, tiles: List<QuickTile>, add: (QuickCardSummary) -> Unit) {
    if (api.demo) return
    val requested = tiles.distinctBy { listOf(it.feedKind(), it.target(), it.targetBot(), it["columnStatus"]) }.take(48)
    val client = WorkClient(api)
    suspend fun read(block: suspend () -> Unit) {
        currentCoroutineContext().ensureActive()
        try { withTimeoutOrNull(10000) { block() } }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { /* A missing plugin must not disable unrelated shortcuts. */ }
    }
    val plans = requested.filter { it.feedKind() in setOf("tasks", "goal") }
    if (plans.isNotEmpty()) read {
        val plan = PlanRepository(client).fetch()
        for (tile in plans) {
            val target = tile.target()
            val owner = tile.targetBot()
            if (tile.kind == "tasks") {
                if (!plan.enabled) continue
                if (target.startsWith("list:") && plan.section(target.drop(5)) == null) continue
                val rows = plan.groups(target).flatMap { it.tasks }.distinctBy { it.text("id") }
                    .filter { (owner.isEmpty() || it.text("bot", "profile") == owner) && plan.task(it.text("id")) != null }
                add(QuickCardSummary("tasks", target, owner, name = taskViews[target].orEmpty(),
                    summary = if (rows.isEmpty()) "No tasks" else "Tasks", count = rows.size,
                    lines = rows.take(3).map { it.text("title").take(120) },
                    entries = rows.take(6).map { it.favoriteTask(plan.canWrite) }))
            } else {
                val goal = plan.goal(target) ?: continue
                val rows = plan.tasks.filter { it.text("goal") == target }
                val progress = goalProgress(goal, rows)
                add(QuickCardSummary("goal", target, name = goal.text("title"), summary = progress.label,
                    lines = rows.filterNot { it.done }.take(2).map { it.text("title").take(120) },
                    entries = rows.filterNot { it.done }.filter { plan.task(it.text("id")) != null }
                        .take(3).map { it.favoriteTask(plan.canWrite) },
                    progress = progress.fraction?.toFloat()))
            }
        }
    }
    val jobs = requested.filter { it.feedKind() == "job-card" }
    if (jobs.isNotEmpty()) read {
        val list = JobRepository(client).list(jobs.map { it.targetBot() }.distinct().singleOrNull()?.ifBlank { "all" } ?: "all")
        for (tile in jobs) {
            val owner = tile.targetBot()
            val rows = list.jobs.filter { owner.isEmpty() || it.text("profile") == owner }
                .filter { tile.target().isEmpty() || tile.target() == it.text("profile") + "|" + it.text("id") }
            if (tile.target().isNotEmpty() && rows.size != 1) continue
            val names = rows.map { it.text("name", "title").take(120) }
            add(QuickCardSummary("job-card", tile.target(), owner, name = names.singleOrNull().orEmpty(),
                summary = if (list.failed.isEmpty()) "Schedules" else "Some schedules unavailable",
                count = rows.size, lines = names.take(3),
                entries = rows.take(6).map { it.favoriteJob(!api.readOnly && it.text("profile") !in list.readOnly) }))
        }
    }
    requested.filter { it.kind == "kanban" }.groupBy { it.target() }.entries.take(4).forEach { (slug, group) -> read {
        val board = BoardRepository(client).fetch(slug.ifBlank { null })
        if (slug.isNotBlank() && slug != board.slug) return@read
        for (tile in group) {
            val column = tile["columnStatus"]
            val owner = tile.targetBot()
            val cards = board.cards.filter { (column.isBlank() || it.text("status") == column) &&
                (owner.isEmpty() || it.text("assignee") == owner) }
            add(QuickCardSummary("kanban", slug, owner, name = board.selected.text("name"),
                summary = column.ifBlank { "Cards" }, count = cards.size, columnStatus = column,
                lines = cards.take(3).map { it.text("title").take(120) }))
        }
    } }
    for (tile in requested.filter { it.kind == "usage" }.take(6)) read {
        val who = tile.targetBot()
        val days = tile.target().toIntOrNull() ?: return@read
        val reports = usageFor(api, if (who.isEmpty()) api.profiles else listOf(who), days)
        val trend = reports.flatMap { it.daily }.groupBy { it.label }.toSortedMap().values.map { it.sumOf(UsageLine::tokens).toFloat() }
        add(QuickCardSummary("usage", tile.target(), who, summary = reports.sumOf { it.bot.tokens }.toString() + " tokens",
            lines = listOf("$days days"), trend = trend))
    }
}
