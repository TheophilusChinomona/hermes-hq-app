package com.hqbot.android.quick

import com.hqbot.android.HqApi
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal fun newId(): String = UUID.randomUUID().toString()
internal fun JSONObject.string(key: String): String = (opt(key) as? String).orEmpty()
internal fun JSONObject.flag(key: String): Boolean = opt(key) == true
internal fun JSONArray.values(): List<Any> = List(length()) { opt(it) ?: JSONObject.NULL }
internal fun Iterable<*>.array(): JSONArray = JSONArray().also { out -> forEach { out.put(it) } }

// Treat all host objects and nested values as immutable. A null patch removes an optional wire field.
internal fun JSONObject.patch(vararg changes: Pair<String, Any?>): JSONObject {
    val result = JSONObject()
    keys().forEach { key -> result.put(key, opt(key)) }
    for ((key, value) in changes) {
        if (value == null) result.remove(key) else result.put(key, value)
    }
    return result
}
internal fun obj(vararg values: Pair<String, Any?>): JSONObject = JSONObject().patch(*values)
internal fun JSONObject.detached(): JSONObject = JSONObject(toString())

private val stringKeys = (
    "id kind name symbol color size pageId gatewayId bot botName project projectId projectName message " +
        "job jobName page pageName pin pinName taskView taskViewName goalId goalName roomKey roomName " +
        "sessionId sessionTitle boardSlug boardName columnStatus promptId command url folderPath " +
        "folderName dashboardPageId dashboardPageName"
    ).split(' ')
private val boolKeys = listOf("wide", "short", "flag", "draftOnly", "collapsed", "showAvatar")

internal val actionFields = (stringKeys + boolKeys + listOf("days", "steps", "unreadable")).toSet()

// Unsupported sensitive or executable extensions stay opaque, even on an otherwise known kind.
private val inactiveFields = setOf("privateFields", "credentials", "password", "script", "javascript", "shell")
internal fun JSONObject.restricted(): Boolean =
    flag("private") || flag("sensitive") || inactiveFields.any { !isNull(it) }

internal fun JSONObject.readable(step: Boolean = false): Boolean {
    if (string("id").isBlank() || string("kind").isBlank() || !isNull("unreadable") || restricted()) return false
    if (stringKeys.any { !isNull(it) && opt(it) !is String }) return false
    if (boolKeys.any { !isNull(it) && opt(it) !is Boolean }) return false
    if (!isNull("size") && string("size") !in sizeNames) return false
    if (!isNull("days")) {
        val days = opt("days") as? Number ?: return false
        if (days.toDouble() != days.toInt().toDouble() || days.toInt() !in 1..365) return false
    }
    if (step && (!isNull("gatewayId") || !isNull("steps"))) return false
    if (!isNull("steps")) {
        val steps = optJSONArray("steps") ?: return false
        if ((0 until steps.length()).any { steps.optJSONObject(it)?.readable(true) != true }) return false
    }
    return true
}

internal data class FavoritePage(val data: JSONObject) {
    val id = data.string("id")
    val name = data.string("name")
    val symbol = data.string("symbol").ifBlank { if (id == HOME) "house.fill" else "star.fill" }
}
internal fun page(id: String, title: String, symbol: String? = null) =
    FavoritePage(obj("id" to id, "name" to title, "symbol" to symbol))

/** Opaque and future records are kept verbatim. Never interpret an unreadable record as a shortcut. */
internal class QuickTile(val data: JSONObject, val original: Any = data) {
    operator fun get(field: String): String = data.string(field)
    fun change(vararg fields: Pair<String, Any?>) = QuickTile(data.patch(*fields))
    val id = this["id"]
    val kind = this["kind"]
    val supported = data === original && kind in quickTypes && data.readable()
    val type get() = if (supported) quickTypes[kind] else null
    val title get() = if (data.restricted()) "Unavailable action" else this["name"].ifBlank { type?.title ?: "Unknown action" }
    val bot get() = this["bot"]
    val pageId get() = this["pageId"].ifEmpty { HOME }
    val section get() = supported && kind == "section"
    val card get() = type?.card == true
    val steps get() = data.optJSONArray("steps")?.values()?.mapNotNull { it as? JSONObject }.orEmpty()
    val signature: String by lazy { original.toString() }
    val size: String get() {
        if (section) return "banner"
        val requested = this["size"].ifEmpty { if (data.flag("wide")) "wide" else "small" }
        if (card && requested == "mini") return "small"
        if (!card && requested in doubleHeights) return "wide"
        return requested.takeIf { it in sizeNames } ?: "small"
    }
    val short get() = !card && !section && size != "mini" && data.flag("short")
    fun belongsTo(scope: QuickScope): Boolean =
        this["gatewayId"].isEmpty() || this["gatewayId"] == scope.account
    fun resize(next: String): QuickTile {
        if (section || type?.sizes?.contains(next) != true) return this
        return change(
            "wide" to true.takeIf { next in wideSizes },
            "size" to next.takeUnless { it == "small" || it == "wide" },
            "short" to true.takeIf { !card && next != "mini" && short }
        )
    }
    fun onPage(id: String) = change("pageId" to id.takeUnless { it == HOME })
    fun duplicate() = change("id" to newId(), "name" to "$title Copy")
    fun subtitle(scope: QuickScope): String {
        if (!belongsTo(scope)) return "Another gateway"
        if (!supported) return "Unavailable in this version"
        val who = bot.takeIf { it.isNotBlank() }?.let(scope::label)
        return when (kind) {
            "routine" -> if (steps.size == 1) "1 step" else "${steps.size} steps"
            "tasks" -> this["taskViewName"].ifBlank { taskViews[this["taskView"]] ?: "Tasks" }
            "usage" -> "${data.optInt("days", 7)} days"
            "page" -> quickRoutes[this["page"]] ?: "Unavailable page"
            "new-chat" -> listOfNotNull(who, this["projectName"].ifBlank { null }).joinToString(" · ")
            "open-chat", "memo", "talk", "bot-card", "inline-ask", "quick-ask", "send", "prompt", "slash-command" ->
                who?.let { if (it == title) type?.title.orEmpty() else it } ?: "Choose a Bot"
            "run-job", "job-card" -> this["jobName"].ifBlank { "Upcoming jobs" }
            "goal" -> this["goalName"].ifBlank { "Goal" }
            "chat-session" -> who ?: "Session"
            "group-chat" -> this["roomName"].ifBlank { "Group chat" }
            "kanban" -> this["columnStatus"].ifBlank { this["boardName"].ifBlank { "Board" } }
            "dashboard-tile" -> this["pinName"].ifBlank { "Tiles" }
            "dashboard-page" -> this["dashboardPageName"].ifBlank { "Tiles" }
            "files-folder" -> this["folderName"].ifBlank { "Files" }
            "link" -> "View address"
            "add-task" -> who?.let { "For $it" } ?: "For me"
            "search" -> "All conversations"
            else -> type?.title.orEmpty()
        }
    }
}

internal fun makeTile(kind: String, scope: QuickScope, pageId: String = HOME, id: String = newId()): QuickTile {
    val type = quickTypes.getValue(kind)
    val bot = scope.preferred.takeIf { it.isNotEmpty() && kind in botRequired }
    val defaultName = when {
        kind == "tasks" -> "Today"
        kind == "job-card" -> "Upcoming Jobs"
        kind == "section" -> "My section"
        kind == "routine" -> "Morning routine"
        bot != null && kind in setOf("open-chat", "bot-card") -> scope.label(bot)
        bot != null && kind in asks -> "Ask ${scope.label(bot)}"
        else -> type.title
    }
    val wide = type.card && kind !in setOf("gateway-status", "dashboard-tile", "group-chat", "chat-session")
    val tile = QuickTile(obj(
        "id" to id, "kind" to kind, "name" to defaultName, "symbol" to type.symbol, "color" to type.color,
        "wide" to true.takeIf { wide }, "pageId" to pageId.takeUnless { it == HOME },
        "bot" to bot, "botName" to bot?.let(scope::label)
    ))
    return when (kind) {
        "new-chat" -> tile.change("flag" to false)
        "send", "prompt" -> tile.change("flag" to true, "draftOnly" to true)
        "quick-ask" -> tile.change("flag" to true)
        "tasks" -> tile.change("taskView" to "today", "taskViewName" to "Today")
        "usage" -> tile.change("days" to 7)
        "slash-command" -> tile.change("command" to "/status")
        "dashboard-page" -> tile.change("dashboardPageId" to HOME, "dashboardPageName" to "Main")
        else -> tile
    }
}

internal fun pageShortcut(route: String, scope: QuickScope, pageId: String, id: String = newId()): QuickTile {
    val title = quickRoutes.getValue(route)
    return makeTile("page", scope, pageId, id).change("page" to route, "pageName" to title, "name" to title)
}

internal data class QuickBoard(
    val root: JSONObject,
    val pages: List<FavoritePage>,
    val tiles: List<QuickTile>,
    val selected: String,
    val onlyHere: Boolean = root.flag("hideOtherGateways"),
    val locked: Boolean = false
) {
    val current get() = pages.first { it.id == selected }
    val prompts by lazy { readPrompts(root) }
    fun find(id: String) = tiles.firstOrNull { it.id == id }
    fun pageOf(t: QuickTile) = t.pageId.takeIf { target -> pages.any { it.id == target } } ?: HOME
    fun onPage(id: String = selected) = tiles.filter { pageOf(it) == id }

    fun visible(
        scope: QuickScope, query: String = "", editing: Boolean = false,
        feed: QuickFeed = QuickFeed(scope.account)
    ): List<QuickTile> {
        val words = query.trim()
        var hidden = false
        return tiles.filter { tile ->
            if (words.isEmpty() && pageOf(tile) != selected) return@filter false
            if (editing) return@filter true
            if (onlyHere && !tile.here(scope, prompts, feed)) return@filter false
            if (words.isNotEmpty()) {
                val terms = if (tile.belongsTo(scope)) listOf(
                    tile.title, tile.subtitle(scope), tile.kind, tile.type?.title, tile.bot,
                    pages.firstOrNull { it.id == pageOf(tile) }?.name
                ) else listOf("Another gateway")
                return@filter !tile.section && terms.any { it?.contains(words, ignoreCase = true) == true }
            }
            if (tile.section && tile.belongsTo(scope)) {
                hidden = tile.data.flag("collapsed")
                true
            } else !hidden
        }
    }

    fun sectionCount(id: String): Int = onPage().dropWhile { it.id != id }.drop(1).takeWhile { !it.section }.size
    fun choose(id: String) = if (pages.any { it.id == id }) copy(selected = id) else this

    fun putPage(updated: FavoritePage): QuickBoard {
        if (updated.name.isBlank() || updated.id.isBlank()) return this
        val next = if (pages.any { it.id == updated.id }) pages.map { if (it.id == updated.id) updated else it }
        else pages + updated
        return copy(pages = next, selected = updated.id)
    }

    fun stepPage(id: String, by: Int): QuickBoard {
        val index = pages.indexOfFirst { it.id == id }
        if (index <= 0 || index + by !in 1 until pages.size) return this
        return copy(pages = pages.shift(index, index + by))
    }

    fun removePage(id: String): QuickBoard {
        if (id == HOME || pages.none { it.id == id }) return this
        return copy(
            pages = pages.filterNot { it.id == id },
            tiles = tiles.map { if (it.pageId == id) it.onPage(HOME) else it },
            selected = if (selected == id) HOME else selected
        )
    }

    fun put(tile: QuickTile): QuickBoard {
        val next = if (find(tile.id) == null) tiles + tile else tiles.map { if (it.id == tile.id) tile else it }
        return copy(tiles = next)
    }

    fun insertAfter(id: String, duplicate: QuickTile): QuickBoard {
        val index = tiles.indexOfFirst { it.id == id }
        if (index < 0 || find(duplicate.id) != null) return this
        return copy(tiles = tiles.toMutableList().apply { add(index + 1, duplicate) })
    }

    fun remove(id: String) = copy(tiles = tiles.filterNot { it.id == id })

    // Replace only the selected page's slots. Other pages may be interleaved in the sync document.
    fun move(id: String, to: Int): QuickBoard {
        val rows = onPage()
        val from = rows.indexOfFirst { it.id == id }
        if (from < 0 || to !in rows.indices || from == to) return this
        val ordered = rows.shift(from, to).iterator()
        return copy(tiles = tiles.map { if (pageOf(it) == selected) ordered.next() else it })
    }

    fun state(): JSONObject {
        if (locked) return root
        val actual = pages.takeUnless {
            it.size == 1 && it.first().id == HOME && it.first().name == "Home" && it.first().data.length() == 2
        }.orEmpty()
        return root.patch(
            "version" to root.optInt("version", 1).coerceAtLeast(1),
            "seeded" to true,
            "pages" to actual.map { it.data }.array(),
            "tiles" to tiles.map { it.original }.array(),
            "currentPage" to selected,
            "hideOtherGateways" to onlyHere,
            "hqn.favorites" to null
        )
    }
}

internal fun <T> List<T>.shift(from: Int, to: Int): List<T> {
    if (from !in indices || to !in indices) return this
    return toMutableList().also { it.add(to, it.removeAt(from)) }
}

private fun validArrays(state: JSONObject): Boolean {
    if (state.has("tiles") && state.optJSONArray("tiles") == null) return false
    if (state.has("pages") && state.optJSONArray("pages") == null) return false
    return state.optJSONArray("pages")?.values().orEmpty().all {
        it is JSONObject && !it.restricted() && it.string("id").isNotBlank() && it.opt("name") is String &&
            (it.isNull("symbol") || it.opt("symbol") is String)
    }
}

internal fun readBoard(state: JSONObject, scope: QuickScope): QuickBoard {
    val home = page(HOME, "Home")
    if (!validArrays(state) || (!scope.demo && state.flag("_quickDemo"))) {
        return QuickBoard(state, listOf(home), emptyList(), HOME, locked = true)
    }
    val pages = state.optJSONArray("pages")?.values().orEmpty().map { FavoritePage(it as JSONObject) }
        .distinctBy { it.id }
    val ordered = listOf(pages.firstOrNull { it.id == HOME } ?: home) + pages.filterNot { it.id == HOME }
    val selected = state.string("currentPage").takeIf { id -> ordered.any { it.id == id } } ?: HOME
    val raw = state.optJSONArray("tiles")?.values().orEmpty()
    val taken = raw.mapNotNull { (it as? JSONObject)?.string("id") }.toMutableSet()
    val tiles = raw.mapIndexed { index, value ->
        if (value is JSONObject && value.string("id").isNotBlank()) QuickTile(value)
        else {
            var id = "unreadable-$index"
            while (!taken.add(id)) id += "-"
            QuickTile(obj("id" to id, "kind" to "unknown"), value)
        }
    }.distinctBy { it.id }
    val local = if (scope.demo) state.patch("_quickDemo" to true) else state
    var board = QuickBoard(local, ordered, tiles, selected)
    if (tiles.isEmpty() && pages.isEmpty() && !state.flag("seeded")) {
        if (scope.demo) board = demoBoard(board, scope)
        else if (scope.choices.isNotEmpty()) board = board.copy(tiles = starter(scope))
    }

    val legacy = state.optJSONArray("hqn.favorites")?.values().orEmpty().filterIsInstance<String>()
    if (legacy.isNotEmpty() || tiles.any { it.supported && it.kind == "page" && it["page"] == "favorites" }) {
        val kept = board.tiles.filterNot { it.supported && it.kind == "page" && it["page"] == "favorites" }
        val used = kept.filter { it.kind == "page" }.map { it["page"] }.toSet()
        val old = legacy.distinct().filter { it in quickRoutes && it !in used && board.find("favorite-$it") == null }
        board = board.copy(tiles = kept + old.map { pageShortcut(it, scope, HOME, "favorite-$it") })
    }
    return board
}

/**
 * Only this projection goes into the gateway's "favorites" document (FavoritesSync.SyncedFavorites).
 * Pass an account-local envelope to QuickPage. Keep the library, selection, filters, demo and saved
 * messages off this wire. Null means a demo, unreadable, restricted or uninitialized board.
 * Skip sync in that case. The local copy still retains opaque entries for recovery.
 */
fun quickFavoritesDocument(state: JSONObject): JSONObject? {
    if (state.flag("_quickDemo") || !validArrays(state) || !state.has("tiles")) return null
    val tiles = state.getJSONArray("tiles")
    if ((0 until tiles.length()).any { tiles.optJSONObject(it)?.readable() != true }) return null
    val extras = state.optJSONObject("_favoriteExtensions")?.favoriteExtras() ?: JSONObject()
    if (extras.restricted()) return null
    return extras.patch("tiles" to tiles, "pages" to (state.optJSONArray("pages") ?: JSONArray())).detached()
}

/** Install a host-merged Favorites value while retaining this device's account-local choices. */
fun withQuickFavorites(state: JSONObject, favorites: JSONObject): JSONObject {
    if (state.flag("_quickDemo") || favorites.flag("_quickDemo") || !validArrays(favorites) ||
        !favorites.has("tiles") || !favorites.has("pages")) return state
    val doc = favorites.detached()
    val selected = state.string("currentPage").takeIf { id ->
        doc.getJSONArray("pages").values().any { (it as? JSONObject)?.string("id") == id }
    } ?: HOME
    val extras = doc.favoriteExtras().takeIf { it.length() > 0 }
    return state.patch(
        "tiles" to doc.getJSONArray("tiles"), "pages" to doc.getJSONArray("pages"),
        "seeded" to true, "version" to state.optInt("version", 1).coerceAtLeast(1),
        "currentPage" to selected, "_favoriteExtensions" to extras
    )
}

private fun JSONObject.favoriteExtras() = patch(
    "tiles" to null, "pages" to null, "currentPage" to null, "version" to null,
    "seeded" to null, "hideOtherGateways" to null, "dismissedExplore" to null,
    "hqn.favorites" to null, LIBRARY to null, "routineReviews" to null,
    "_favoriteExtensions" to null, "saved" to null, "answers" to null, "drafts" to null,
    "_quickDemo" to null, "_quickDemoDone" to null
)

/**
 * Optional composer entry, only after the user chooses “Personal page”.
 * Pass the returned state to onChange, then navigate to "quick-actions". No composer text is read.
 * Opening an existing page preserves its edits, including an intentionally empty page.
 */
fun quickPersonalPage(api: HqApi, state: JSONObject): JSONObject {
    val scope = QuickScope.from(api)
    val board = readBoard(state, scope)
    val bot = scope.profile
    if (board.locked || !scope.knows(bot)) return state
    val id = "personal-$bot"
    if (board.pages.any { it.id == id }) return board.choose(id).state()
    val own = board.putPage(page(id, scope.label(bot), "heart.fill"))
    val actions = listOf("bot-card", "inline-ask", "new-chat", "prompt", "tasks", "job-card")
        .map { kind ->
            val tile = makeTile(kind, scope, id).change("bot" to bot, "botName" to scope.label(bot))
            if (kind == "prompt") tile.change(
                "name" to "Daily brief",
                "message" to "Outline today’s priorities and flag anything that needs a decision."
            ) else tile
        }
    return own.copy(tiles = board.tiles + actions).state()
}
