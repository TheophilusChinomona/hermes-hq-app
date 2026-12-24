package com.hqbot.android.quick

internal val starterIds = listOf("starter-memo", "starter-talk", "starter-new-chat", "starter-add-task", "starter-search")

internal fun starter(scope: QuickScope): List<QuickTile> {
    val first = scope.copy(profile = scope.choices.firstOrNull().orEmpty())
    return starterIds.map { id ->
        val tile = makeTile(id.removePrefix("starter-"), first, id = id)
        when (tile.kind) {
            "memo" -> tile.change("name" to "Memo")
            "new-chat" -> tile.resize("wide")
            else -> tile
        }
    }
}

internal enum class StarterLayout(val title: String, val detail: String, val symbol: String) {
    Command("Command Center", "A shortcut strip, Today, your Bot and status.", "square.grid.2x2.fill"),
    Daily("Daily Focus", "A large checklist, your next goal and quick capture.", "sun.max.fill"),
    Voice("Voice & Capture", "Voice, chat, questions and tasks.", "waveform"),
    Builder("Builder & Ops", "Service status, usage, jobs and Kanban.", "terminal.fill");

    fun tiles(scope: QuickScope, page: String, feed: QuickFeed): List<QuickTile> = buildList<QuickTile> {
        val bot = scope.preferred.isNotEmpty()
        fun tile(kind: String, size: String, title: String? = null): QuickTile {
            val t = makeTile(kind, scope, page).resize(size)
            return if (title != null) t.change("name" to title) else t
        }
        when (this@StarterLayout) {
            Command -> {
                if (bot) {
                    add(tile("memo", "mini", "Memo"))
                    add(tile("talk", "mini"))
                    add(tile("quick-ask", "mini", "Ask"))
                    add(tile("add-task", "mini", "Task").change("symbol" to "plus.circle.fill"))
                }
                add(tile("needs-you", "wide"))
                add(tile("tasks", "wide"))
                if (bot) add(tile("bot-card", "wide"))
                add(tile("gateway-status", "small", "Gateway"))
                add(tile("usage", "small"))
            }
            Daily -> {
                add(tile("tasks", "large"))
                feed.cards.firstOrNull {
                    it.kind == "goal" && it.profile.isEmpty() && it.available && it.target.isNotEmpty()
                }?.let {
                    add(tile("goal", "wide", it.name).change("goalId" to it.target, "goalName" to it.name))
                }
                add(tile("needs-you", "wide"))
                add(tile("add-task", "small"))
                add(tile(if (bot) "memo" else "search", "small"))
            }
            Voice -> {
                if (bot) {
                    add(tile("memo", "small"))
                    add(tile("talk", "small"))
                    add(tile("quick-ask", "wide"))
                    add(tile("new-chat", "wide"))
                    add(tile("bot-card", "wide"))
                }
                add(tile("add-task", "small"))
                add(tile("search", "small"))
            }
            Builder -> {
                add(tile("gateway-status", "small", "Gateway"))
                add(tile("usage", "small"))
                add(tile("active-runs", "wide"))
                add(tile("job-card", "wide"))
                add(tile("kanban", "wide"))
                add(pageShortcut("terminal", scope, page).change("symbol" to "apple.terminal.fill"))
                add(pageShortcut("review", scope, page).change("symbol" to "plus.forwardslash.minus", "color" to "green"))
            }
        }
    }.filter { issue(it, scope, emptyList(), feed) == null }
}

internal data class GridSlot(val tile: QuickTile, val column: Int, val row: Int, val width: Int, val height: Int)
internal data class GridBand(val columns: Int, val slots: List<GridSlot>) {
    val rows = slots.maxOf { it.row + it.height }
}

internal fun gridColumns(width: Float, fontScale: Float): Int = when {
    width < 302f || fontScale >= 1.5f || width / fontScale.coerceAtLeast(1f) < 286f -> 1
    width < 620f -> 2
    else -> ((width + 10) / (210 * fontScale.coerceAtLeast(1f))).toInt().coerceIn(2, 5)
}

/**
 * Consecutive mini actions get a strip of their own. A vertical widget starts a two-row band.
 * Place in reading order, never jumping over a wide item to fill an earlier hole.
 */
internal fun gridBands(items: List<QuickTile>, columns: Int): List<GridBand> {
    val cols = columns.coerceIn(1, 5)
    val out = mutableListOf<GridBand>()
    var index = 0
    while (index < items.size) {
        val first = items[index]
        if (cols == 1 || first.section) {
            out += GridBand(1, listOf(GridSlot(first, 0, 0, 1, 1)))
            index++
            continue
        }
        if (first.size == "mini") {
            val strip = mutableListOf<GridSlot>()
            while (index < items.size && items[index].size == "mini" && strip.size < 2 * cols) {
                strip += GridSlot(items[index++], strip.size, 0, 1, 1)
            }
            out += GridBand(2 * cols, strip)
            continue
        }
        val rows = if (first.size in doubleHeights) 2 else 1
        val occupied = Array(rows) { BooleanArray(cols) }
        val band = mutableListOf<GridSlot>()
        var cursor = 0
        while (index < items.size) {
            val tile = items[index]
            if (tile.section || tile.size == "mini") break
            val span = when (tile.size) {
                in fullWidths -> cols
                in wideSizes -> 2
                else -> 1
            }
            val tall = if (tile.size in doubleHeights) 2 else 1
            if (tall > rows) break
            var slot: GridSlot? = null
            search@ for (y in 0..(rows - tall)) for (x in 0..(cols - span)) {
                if (y * cols + x < cursor) continue
                if ((y until y + tall).all { r -> (x until x + span).none { c -> occupied[r][c] } }) {
                    slot = GridSlot(tile, x, y, span, tall)
                    break@search
                }
            }
            val cell = slot ?: break
            cursor = cell.row * cols + cell.column + span
            for (y in cell.row until cell.row + tall) for (x in cell.column until cell.column + span) {
                occupied[y][x] = true
            }
            band += cell
            index++
        }
        out += GridBand(cols, band)
    }
    return out
}
