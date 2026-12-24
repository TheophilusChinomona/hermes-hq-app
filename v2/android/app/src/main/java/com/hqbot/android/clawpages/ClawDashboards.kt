package com.hqbot.android.clawpages

import kotlin.math.abs
import org.json.JSONArray
import org.json.JSONObject

/** Mirrors the native gallery. Only visible previews and the selected board request widget data. */
internal suspend fun ClawReader.dashboards(offset: Int = 0): ClawPage {
    val params = JSONObject()
        .put("hasBoard", true)
        .put("archived", "all")
        .put("rowMode", "compact")
        .put("includeDerivedTitles", true)
        .put("includeLastMessage", true)
        .put("limit", 50)
    if (offset > 0) params.put("offset", offset)
    val result = read("sessions.list", params)
    val sessions = result.array("sessions") ?: throw IncompletePage()
    val seen = mutableSetOf<String>()
    val entries = result.objects("sessions").mapNotNull { session ->
        val key = session.id("key", "sessionKey") ?: return@mapNotNull null
        if (session.bool("hasBoard") == false || !session.matchesProfile(profile) || !seen.add(key)) {
            return@mapNotNull null
        }
        val title = listOf("customName", "label", "displayName", "derivedTitle", "subject", "title")
            .firstNotNullOfOrNull { session.text(it)?.takeUnless { name -> name == key } } ?: "Untitled dashboard"
        val author = session.obj("createdActor")?.text("label") ?: session.text("createdActor")
            ?: session.obj("owner")?.obj("actor")?.text("label") ?: display(profile)
        val archived = session.bool("archived") == true || session.bool("isArchived") == true ||
            (session.long("archivedAt") ?: 0L) > 0 || session.id("status") == "archived"
        val state = when {
            archived -> "Archived"
            session.bool("running") == true || session.bool("isRunning") == true -> "Running"
            else -> session.text("status")?.human()
        }
        val stamp = session.stamp("updatedAt", "lastActivityAt")
        val row = ClawRow(
            title,
            detail = session.text("lastMessagePreview", limit = 180),
            caption = listText(author, time(stamp)), tag = author, badge = state,
            next = ClawLink(title) { dashboard(key, false) },
            preview = ClawLink(title) { dashboard(key, true) },
        )
        (stamp ?: 0) to row
    }.sortedByDescending { it.first }.map { it.second }
    val more = result.nextOffset(offset, sessions.length())?.let { next ->
        ClawNext("Next page", ClawLink("Dashboards") { dashboards(next) })
    }
    val none = "No dashboards for this Bot. Refresh after a conversation gets a board."
    return ClawPage(
        blocks = listOfNotNull(group("Dashboards", entries), if (entries.isEmpty()) ClawNote(none) else null, more),
        search = "Search dashboards", filterName = "Author", allowTitleSort = true, empty = none,
        layout = ClawLayout.Gallery,
    )
}

private fun sameSession(value: String?, expected: String, agent: String): Boolean {
    fun canonical(key: String) = if (key.startsWith("agent:")) key else "agent:$agent:$key"
    return value == null || canonical(value) == canonical(expected)
}

private fun boardParams(key: String, agent: String) =
    JSONObject().put("sessionKey", key).put("agentId", agent)

private data class BoardTab(val id: String, val title: String, val position: Int)

private suspend fun ClawReader.dashboard(key: String, preview: Boolean): ClawPage {
    val reply = read("board.get", boardParams(key, profile))
    checkAgent(reply)
    validPage(sameSession(reply.id("sessionKey"), key, profile) && reply.array("widgets") != null)
    val tabs = reply.objects("tabs", 64).mapIndexedNotNull { i, raw ->
        val id = raw.id("tabId") ?: return@mapIndexedNotNull null
        BoardTab(id, raw.text("title") ?: "Tab ${i + 1}", raw.integer("position") ?: i)
    }.distinctBy { it.id }.sortedBy { it.position }.ifEmpty { listOf(BoardTab("", "Overview", 0)) }
    val widgets = reply.objects("widgets", 160)
        .filter { it.id("name") != null }.withIndex()
        .sortedBy { it.value.integer("position") ?: it.index }
        .map { it.value }
    val assigned = widgets.groupBy { if (tabs.first().id.isEmpty()) "" else it.id("tabId") ?: tabs.first().id }
    val initial = tabs.indexOfFirst { assigned[it.id]?.isNotEmpty() == true }.coerceAtLeast(0)
    if (preview) {
        val items = assigned[tabs[initial].id].orEmpty().filter { it.readable() }
        val blocks = items.flatMap { it.reportContents() }
        val stats = blocks.filterIsInstance<ClawStats>().flatMap { it.items }.take(2)
        val chart = blocks.filterIsInstance<ClawChart>().firstOrNull()
        val text = reply.text("description") ?: blocks.filterIsInstance<ClawNote>().firstOrNull()?.text
        return page(when {
            stats.isNotEmpty() -> ClawStats(stats)
            chart != null -> chart.copy(points = chart.points.takeLast(12))
            text != null -> ClawNote(text.take(160))
            else -> null
        })
    }
    val progress = if (can("progressCard.get")) progressCard(key) else emptyList()
    val pageTabs = tabs.map { tab ->
        val parts = buildList {
            val visible = assigned[tab.id].orEmpty()
            var ownProgress = false
            for (widget in visible) {
                val title = widget.text("title", "kindLabel", "name") ?: "Widget"
                if (!widget.readable()) {
                    add(ClawNote("This widget requires access from the gateway.", title))
                    continue
                }
                val kind = widget.id("pluginKind")
                if (kind == "session:progress") {
                    val linked = widget.obj("props")?.id("sessionKey")
                    if (sameSession(linked, key, profile)) {
                        ownProgress = true
                        addAll(progress.ifEmpty { listOf(ClawNote("No progress has been shared yet.", title)) })
                    } else if (linked != null && can("progressCard.get") &&
                        (!linked.startsWith("agent:") || linked.startsWith("agent:$profile:"))) {
                        add(ClawNext(title, ClawLink(title) {
                            ClawPage(progressCard(linked), empty = "No progress has been shared yet.")
                        }))
                    } else {
                        add(ClawNote("This task’s progress is unavailable for the current Bot.", title))
                    }
                } else {
                    val report = widget.reportContents()
                    if (report.isEmpty()) {
                        val detail = if (kind == "session:website") "Website" else "Interactive widget"
                        add(ClawNote("$detail · Open this board in OpenClaw to view it.", title))
                    } else addAll(report)
                }
            }
            if (!ownProgress) addAll(progress)
        }
        ClawPage(parts, empty = "This tab has no widgets.").link(tab.title)
    }
    return ClawPage(tabs = pageTabs, initialTab = initial)
}

private fun JSONObject.readable(): Boolean = !has("grantState") || opt("grantState") == "none" || opt("grantState") == "granted"

private suspend fun ClawReader.progressCard(key: String): List<ClawBlock> {
    val response = optional("progressCard.get", boardParams(key, profile)) ?: return emptyList()
    if (response.isNull("card")) return emptyList()
    val card = response.obj("card") ?: throw IncompletePage()
    validPage(sameSession(card.id("sessionKey"), key, profile))
    checkAgent(card)
    val steps = card.objects("steps", 100).mapNotNull { item ->
        val step = item.text("step") ?: return@mapNotNull null
        ClawRow(step, badge = item.text("status")?.human())
    }
    val complete = steps.count { it.badge == "Completed" }
    return listOfNotNull(
        card.text("markdown", limit = 8_192)?.let { ClawNote(it, "Task progress") },
        group("$complete of ${steps.size} completed", steps, card.whenAt("updatedAt", "updatedAtMs")),
    )
}

private fun JSONObject.reportContents(): List<ClawBlock> {
    if (!readable() || id("pluginKind")?.let { it != "session:report" } == true) return emptyList()
    val title = text("title", "name") ?: "Report"
    val blocks = obj("props")?.objects("blocks", 24).orEmpty()
    return blocks.mapIndexedNotNull { i, raw ->
        reportBlock(raw, if (i == 0) title else null)
    }
}

internal fun reportBlock(block: JSONObject, widget: String? = null): ClawBlock? {
    val kind = block.id("type") ?: return null
    val heading = if (kind in setOf("stat", "metric", "number", "kpi")) widget else block.text("title") ?: widget
    return when (kind) {
        "text" -> block.text("text", limit = 8192)?.let { ClawNote(it, heading) }
        "metrics", "stat", "metric", "kpi", "number" -> {
            val items = if (kind == "metrics") block.objects("items", 8) else listOf(block)
            val metrics = items.mapNotNull { item ->
                val label = item.text("label", "title") ?: return@mapNotNull null
                val value = scalar(item.opt("value")) ?: return@mapNotNull null
                ClawStat(label, value, item.text("detail"))
            }
            if (metrics.isEmpty()) null else ClawStats(metrics, heading)
        }
        "table" -> {
            val names = block.array("columns") ?: return null
            val data = block.array("rows") ?: return null
            if (names.length() !in 1..8) return null
            val columns = names.elements().map { display(it as? String) ?: return null }
            val rows = data.elements(40).filterIsInstance<JSONArray>().map { cells ->
                columns.indices.map { scalar(cells.opt(it)).orEmpty() }
            }
            ClawTable(heading, columns, rows)
        }
        "chart" -> {
            val points = block.objects("points", 40).mapNotNull { raw ->
                val label = raw.text("label") ?: return@mapNotNull null
                val value = raw.num("value") ?: return@mapNotNull null
                if (abs(value) > 9_007_199_254_740_991.0) return@mapNotNull null
                ClawPoint(label, value)
            }
            if (points.isEmpty()) null else ClawChart(heading ?: "Chart", points, block.id("style") == "line")
        }
        "links", "list" -> {
            val entries = block.array("items").elements(20).mapNotNull { value ->
                val item = value as? JSONObject
                val label = item?.text("label") ?: display(value as? String) ?: return@mapNotNull null
                ClawRow(label, item?.text("detail"))
            }
            group(heading ?: if (kind == "links") "References" else "Items", entries)
        }
        else -> null
    }
}
