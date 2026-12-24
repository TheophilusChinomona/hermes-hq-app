package com.hqbot.android.library

import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

internal const val PINS_KEY = "hermes-hq-sync.pins"
internal const val BOARD_CONFLICT = "Tiles changed on another device. Refresh Tiles before trying again."
private const val INVALID_BOARD = "HQ couldn’t read this dashboard format. Your tiles are unchanged."
private const val MISSING_TILE = "This tile is no longer available. Refresh Tiles."

internal enum class TileSize(val wire: String, val title: String, val across: Int, val down: Int, val shape: String) {
    Small("small", "Small", 1, 1, "1 × 1 square"),
    Medium("medium", "Medium", 2, 1, "2 × 1 wide"),
    Tall("tall", "Tall", 1, 2, "1 × 2 vertical"),
    Banner("banner", "Banner", 99, 1, "Full width × 1"),
    Large("large", "Large", 2, 2, "2 × 2 square"),
    ExtraLarge("extraLarge", "Extra large", 99, 3, "Full width × 3");

    companion object {
        fun from(value: String): TileSize? = entries.firstOrNull { it.wire == value }
    }
}

internal val pageSymbols = linkedMapOf(
    "" to "None", "rectangle.3.group" to "Dashboard", "chart.bar.fill" to "Chart", "briefcase.fill" to "Work",
    "house.fill" to "Home", "calendar" to "Calendar", "dollarsign.circle.fill" to "Money",
    "chevron.left.forwardslash.chevron.right" to "Code", "heart.fill" to "Health", "bolt.fill" to "Energy",
    "star.fill" to "Favorites", "globe" to "World", "tray.full.fill" to "Inbox"
)

internal data class TileCell(val index: Int, val column: Int, val row: Int, val width: Int, val height: Int)

/** Place each tile in the first free rectangle, including gaps beside tall tiles. */
internal fun packTiles(sizes: List<TileSize>, columns: Int): List<TileCell> {
    val width = columns.coerceIn(1, 12)
    val occupied = mutableListOf<BooleanArray>()
    return sizes.mapIndexed { index, size ->
        val across = minOf(size.across, width)
        var row = 0
        var start: Int?
        do {
            start = (0..width - across).firstOrNull { col ->
                (row until row + size.down).all { r ->
                    r >= occupied.size || (col until col + across).none { occupied[r][it] }
                }
            }
            if (start == null) row++
        } while (start == null)
        val column = requireNotNull(start)
        while (occupied.size < row + size.down) occupied += BooleanArray(width)
        for (r in row until row + size.down) for (c in column until column + across) occupied[r][c] = true
        TileCell(index, column, row, across, size.down)
    }
}

internal data class TilePage(val id: String, val name: String, val symbol: String = "")
internal val liveSources = mapOf("usage" to "Token usage", "jobs" to "Scheduled jobs")
private val livePattern = Regex("""(?i)hq-live://(usage|jobs)/[a-f0-9-]{36}\.tile\.json""")
internal fun liveSource(value: String): String? = livePattern.matchEntire(value)?.groupValues?.get(1)?.lowercase()

private val smallWords = setOf("a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "vs", "with")
internal fun tileTitle(label: String): String = GatewayPath.label(label)
    .replace(Regex("""(?i)(?:\.tile)?\.\w{1,5}$"""), "")
    .replace(Regex("""([a-z])([A-Z])"""), "$1 $2").split(Regex("""[-+_.\s]+"""))
    .filter(String::isNotBlank).mapIndexed { index, word ->
        if (word.any { it.isUpperCase() || it.isDigit() } || index > 0 && word in smallWords) word
        else word.replaceFirstChar { it.titlecase() }
    }.joinToString(" ").ifBlank { label.ifBlank { "Tile" } }

internal data class TilePin(
    val id: String, val profile: String, val value: String, val label: String, val kind: String,
    val session: String, val chat: String, val pinnedAt: Double, val size: TileSize,
    val page: String, val title: String, val pageTitle: String, val jobId: String, val version: Int
) {
    val name get() = title.ifBlank { pageTitle }.ifBlank {
        if (kind == "link") label.ifBlank { webLink(value)?.host ?: "Link" }
        else tileTitle(label.ifBlank { if (safeValue(value)) GatewayPath.label(value) else "Unavailable tile" })
    }
    val live get() = if (kind == "file") liveSource(value) else null
    val source = fingerprint(id, profile, kind, value, pinnedAt.toString(), session, version.toString())
    val isHtml get() = value.extension() in setOf("html", "htm")
    val isDocument get() = kind == "file" && (isHtml || value.endsWith(".tile.json", true))
    val needsApproval get() = kind != "link" && (isDocument || kind == "image")
    val file: LibraryFile? get() {
        if (!validBot(profile) || session.isNotBlank() && !validSession(session) || live != null) return null
        val path = if (kind == "link") value.takeIf { webLink(it) != null } else GatewayPath.fromReference(value)
        return path?.let { LibraryFile(profile, it, session, chat, time = millis(pinnedAt), title = label, kind = kind) }
    }
}

internal class TileBoard private constructor(
    val owner: String, val owners: Set<String>, val revision: Long?, val readOnly: Boolean, val envelope: JSONObject,
    val pages: List<TilePage>, val pins: List<TilePin>
) {
    val at get() = envelope.optLong("at")
    fun page(id: String) = pages.firstOrNull { it.id == id } ?: pages.first()
    fun find(id: String): TilePin = pins.firstOrNull { it.id == id } ?: error(MISSING_TILE)
    fun contains(file: LibraryFile) = pins.any { it.profile == file.profile && it.value == file.path }
    fun available(pin: TilePin) = pin.profile in owners && (pin.live != null || pin.file != null)

    companion object {
        fun parse(reply: JSONObject, roster: List<String>): TileBoard {
            val profiles = reply.items("profiles")
            val owner = profiles.firstOrNull { it.text("name") == "default" } ?: profiles.firstOrNull { it.optBoolean("is_default") }
                ?: error("Connect to the default Hermes profile to load Tiles.")
            require(validBot(owner.text("name"))) { INVALID_BOARD }
            require(owner.isNull("ui_meta") || owner.optJSONObject("ui_meta") != null) { INVALID_BOARD }
            val meta = owner.optJSONObject("ui_meta")
            val revisions = owner.optJSONObject("ui_meta_revisions")
            val revision = when {
                revisions != null && !revisions.has(PINS_KEY) -> 0L
                revisions != null -> (revisions.opt(PINS_KEY) as? Number)?.let {
                    it.toLong().takeIf { n -> n >= 0 && n.toDouble() == it.toDouble() }
                } ?: error(INVALID_BOARD)
                owner.isNull("ui_meta_revisions") -> null
                else -> error(INVALID_BOARD)
            }
            val visible = profiles.filter { it.text("name") in roster && validBot(it.text("name")) &&
                (it.text("name") == "default" || it.optJSONObject("ui_meta")?.optJSONObject("hermes-bots")?.optBoolean("hidden") != true)
            }.mapTo(linkedSetOf()) { it.text("name") }
            val raw = if (meta == null || meta.isNull(PINS_KEY)) {
                json("v" to 1, "at" to 0, "data" to json("pages" to JSONArray(), "pins" to JSONArray()))
            } else meta.optJSONObject(PINS_KEY) ?: error(INVALID_BOARD)
            val readOnly = listOf(reply, owner).any {
                it.optBoolean("read_only") || it.optBoolean("readOnly") || it.opt("can_write") == false
            }
            return decode(owner.text("name"), visible, revision, readOnly, raw)
        }

        fun decode(owner: String, owners: Set<String>, revision: Long?, readOnly: Boolean, raw: JSONObject): TileBoard {
            require((raw.opt("v") as? Number)?.toDouble() == 1.0 &&
                (raw.opt("at") as? Number)?.toDouble()?.let { it.isFinite() && it in 0.0..9.0e15 } == true) { INVALID_BOARD }
            val data = raw.optJSONObject("data") ?: error(INVALID_BOARD)
            fun records(key: String): List<JSONObject> {
                val array = data.optJSONArray(key) ?: error(INVALID_BOARD)
                val rows = data.items(key)
                require(rows.size == array.length() && rows.none { it.text("id").isBlank() } &&
                    rows.map { it.text("id") }.distinct().size == rows.size) { INVALID_BOARD }
                return rows
            }
            val pageRows = records("pages")
            val parsed = pageRows.map {
                require(it.text("name").isNotBlank() && (it.isNull("symbol") || it.opt("symbol") is String)) { INVALID_BOARD }
                TilePage(it.text("id"), safeLabel(it.text("name")), it.text("symbol"))
            }
            val pages = listOf(parsed.find { it.id == "main" } ?: TilePage("main", "Main")) + parsed.filter { it.id != "main" }
            val pins = records("pins").map { row ->
                val stamp = (row.opt("pinnedAt") as? Number)?.toDouble()
                require(stamp != null && stamp.isFinite() && row.text("kind") in setOf("file", "image", "link") &&
                    row.text("value").isNotBlank() && row.text("profile").isNotBlank() &&
                    listOf("label", "sessionId", "sessionTitle").all { row.opt(it) is String } &&
                    listOf("title", "page", "pageTitle", "jobId").all { row.isNull(it) || row.opt(it) is String }) { INVALID_BOARD }
                val size = if (row.isNull("size")) TileSize.Small else TileSize.from(row.text("size")) ?: error(INVALID_BOARD)
                val page = pages.find { it.id == row.text("page") }?.id ?: "main"
                TilePin(row.text("id"), row.text("profile"), row.text("value"), safeLabel(row.text("label")),
                    row.text("kind"), row.text("sessionId"), safeLabel(row.text("sessionTitle")), stamp, size,
                    page, safeLabel(row.text("title")), safeLabel(row.text("pageTitle")), row.text("jobId"), row.optInt("version", 0))
            }
            return TileBoard(owner, owners, revision, readOnly, raw, pages, pins)
        }
    }
}

internal sealed interface BoardEdit {
    data class Add(val files: List<LibraryFile>, val page: String, val size: TileSize, val name: String = "") : BoardEdit
    data class Live(val bot: String, val source: String, val page: String, val size: TileSize,
                    val value: String = "hq-live://$source/" + UUID.randomUUID() + ".tile.json") : BoardEdit
    data class Edit(val id: String, val name: String, val page: String, val size: TileSize) : BoardEdit
    data class Job(val id: String, val job: TileJob?) : BoardEdit
    data class Remove(val id: String) : BoardEdit
    data class Move(val id: String, val target: String) : BoardEdit
    data class Page(val id: String?, val name: String, val symbol: String, val newId: String = UUID.randomUUID().toString()) : BoardEdit
    data class MovePage(val id: String, val target: String) : BoardEdit
    data class DeletePage(val id: String) : BoardEdit
    data class Undo(val before: TileBoard) : BoardEdit
}

/** Modify copies of the original objects so jobs, versions and future fields survive edits. */
internal fun TileBoard.changed(edit: BoardEdit, now: Long = System.currentTimeMillis()): JSONObject {
    check(!readOnly) { "This gateway is read-only." }
    val out = envelope.cloneObject()
    val data = out.getJSONObject("data")
    val items = data.items("pins").toMutableList()
    val originalPages = data.items("pages").associateBy { it.text("id") }
    val tabs = pages.map { originalPages[it.id] ?: json("id" to it.id, "name" to it.name) }.toMutableList()

    fun index(id: String) = items.indexOfFirst { it.text("id") == id }.also { check(it >= 0) { MISSING_TILE } }
    fun pageIndex(id: String) = tabs.indexOfFirst { it.text("id") == id }.also { check(it >= 0) { "Choose an existing page." } }
    fun JSONObject.optional(key: String, value: String) {
        if (value.isBlank()) remove(key) else put(key, value)
    }
    fun setPlacement(pin: JSONObject, title: String, size: TileSize, page: String) {
        pageIndex(page)
        require(title.trim().length <= 120) { "Use up to 120 characters for the tile name." }
        pin.optional("title", title.trim())
        pin.put("size", size.wire)
        pin.optional("page", if (page == "main") "" else page)
    }
    fun add(file: LibraryFile, title: String, page: String, size: TileSize, live: Boolean = false) {
        check(file.profile in owners && validBot(file.profile)) { "Choose a connected Bot." }
        check(items.size < 120) { "Remove a tile first. HQ supports 120 tiles." }
        check(items.none { it.text("id") == file.id || it.text("value") == file.path && it.text("profile") == file.profile }) {
            "This Bot already has a tile for this item."
        }
        require(file.session.isEmpty() || validSession(file.session)) { "Choose this file from its original chat." }
        require(when (file.kind) {
            "link" -> webLink(file.path) != null
            "file", "image" -> if (live) liveSource(file.path) != null else GatewayPath.normal(file.path) != null
            else -> false
        }) { "Choose a file or a valid web link." }
        val pin = json("id" to file.id, "value" to file.path, "label" to safeLabel(file.name).take(260),
            "profile" to file.profile, "sessionId" to file.session, "sessionTitle" to safeLabel(file.chat).take(256),
            "kind" to file.kind, "pinnedAt" to now / 1000.0)
        setPlacement(pin, title, size, page)
        items.add(0, pin)
    }
    when (edit) {
        is BoardEdit.Live -> {
            val label = liveSources[edit.source] ?: error("Choose a live data source.")
            require(liveSource(edit.value) == edit.source) { "This source isn’t supported." }
            add(LibraryFile(edit.bot, edit.value, title = label, kind = "file"), label, edit.page, edit.size, true)
        }
        is BoardEdit.Add -> {
            require(edit.files.size in 1..12) { "Choose up to 12 files." }
            if (edit.files.size > 1) require(edit.files.all {
                it.profile == edit.files.first().profile && it.session.isNotEmpty() && it.session == edit.files.first().session
            }) { "Choose files from one chat." }
            edit.files.asReversed().forEach { add(it, edit.name, edit.page, edit.size) }
        }
        is BoardEdit.Edit -> {
            val current = find(edit.id)
            val pin = items[index(edit.id)]
            setPlacement(pin, edit.name, edit.size, edit.page)
            if (current.page != edit.page) {
                items.removeAt(index(edit.id))
                val last = items.indexOfLast { find(it.text("id")).page == edit.page }
                items.add(if (last < 0) items.size else last + 1, pin)
            }
        }
        is BoardEdit.Job -> {
            val pin = find(edit.id)
            require(available(pin) && pin.kind == "file" && pin.live == null && (pin.isDocument || pin.jobId.isNotEmpty()))
            val job = edit.job
            require(job == null || job.profile == pin.profile && validJobId(job.id)) { "Choose a schedule from this Bot." }
            items[index(edit.id)].optional("jobId", job?.id.orEmpty())
        }
        is BoardEdit.Remove -> items.removeAt(index(edit.id))
        is BoardEdit.Move -> {
            val from = index(edit.id)
            val to = index(edit.target)
            require(find(edit.id).page == find(edit.target).page) { "Choose a tile on this page." }
            items.add(to, items.removeAt(from))
        }
        is BoardEdit.Page -> {
            val name = edit.name.trim()
            require(name.isNotEmpty() && name.length <= 60) { "Use a page name of up to 60 characters." }
            val page = if (edit.id == null) {
                require(edit.newId.isNotBlank() && tabs.none { it.text("id") == edit.newId }) { "Choose another page." }
                json("id" to edit.newId).also { tabs.add(it) }
            } else tabs[pageIndex(edit.id)]
            page.put("name", name)
            if (page.text("symbol") != edit.symbol) {
                require(edit.symbol in pageSymbols) { "Choose a page icon." }
                page.optional("symbol", edit.symbol)
            }
        }
        is BoardEdit.MovePage -> {
            require(edit.id != "main" && edit.target != "main") { "Main is the permanent first page." }
            val from = pageIndex(edit.id)
            val to = pageIndex(edit.target)
            tabs.add(to, tabs.removeAt(from))
        }
        is BoardEdit.DeletePage -> {
            require(edit.id != "main") { "Main is the permanent first page." }
            tabs.removeAt(pageIndex(edit.id))
            items.filter { it.text("page") == edit.id }.forEach { it.remove("page") }
        }
        is BoardEdit.Undo -> {
            val before = edit.before
            require(before.owner == owner && before.pages == pages && before.pins.map { it.source }.toSet() ==
                pins.map { it.source }.toSet()) { BOARD_CONFLICT }
            items.clear()
            items.addAll(before.envelope.getJSONObject("data").items("pins"))
        }
    }
    data.put("pages", jsonArray(tabs)).put("pins", jsonArray(items))
    out.put("at", maxOf(now, at + 1)).put("by", "HQ Bot")
    check(out.toString().toByteArray().size <= 60_000) { "This dashboard is too large to sync. Shorten a name or remove a tile." }
    return out
}

private fun sameJson(a: Any?, b: Any?): Boolean = when {
    a === b -> true
    a is JSONObject && b is JSONObject -> a.length() == b.length() &&
        a.keys().asSequence().all { b.has(it) && sameJson(a.opt(it), b.opt(it)) }
    a is JSONArray && b is JSONArray -> a.length() == b.length() && (0 until a.length()).all { sameJson(a.opt(it), b.opt(it)) }
    a is Number && b is Number -> a.toDouble() == b.toDouble()
    else -> a == b
}

internal suspend fun LibraryClient.board(): TileBoard =
    TileBoard.parse(rpc("profiles.list", json("include_sessions" to false)).also { reply ->
        if (readOnly) reply.put("read_only", true)
    }, bots)

internal suspend fun LibraryClient.commit(original: TileBoard, edit: BoardEdit): TileBoard {
    val current = board()
    check(current.owner == original.owner && current.revision == original.revision &&
        sameJson(current.envelope, original.envelope)) { BOARD_CONFLICT }
    val update = current.changed(edit)
    if (edit is BoardEdit.Job && edit.job != null) verifyJob(current.find(edit.id), edit.job)
    val parameters = json("name" to current.owner, "ui_meta" to json(PINS_KEY to update))
    current.revision?.let { parameters.put("ui_meta_expected_revisions", json(PINS_KEY to it)) }
    val answer = rpc("profiles.configure", parameters)
    val applied = answer.optJSONObject("applied")
    check(applied?.optJSONObject("ui_meta_conflicts")?.has(PINS_KEY) != true) { BOARD_CONFLICT }
    check(answer.opt("ok") == true && applied?.optBoolean("ui_meta") == true) {
        "HQ couldn’t confirm this edit. Refresh Tiles before trying again."
    }
    val revision = applied?.optJSONObject("ui_meta_revisions")?.optLong(PINS_KEY, -1L)?.takeIf { it >= 0 }
    if (revision == null && current.revision != null) {
        val verified = board()
        check(sameJson(verified.envelope, update)) { BOARD_CONFLICT }
        return verified
    }
    return TileBoard.decode(current.owner, current.owners, revision, current.readOnly, update)
}

internal fun tileBands(cells: List<TileCell>): List<List<TileCell>> {
    val bands = mutableListOf<MutableList<TileCell>>()
    var bottom = -1
    for (cell in cells.sortedWith(compareBy<TileCell> { it.row }.thenBy { it.column })) {
        if (cell.row >= bottom) bands.add(mutableListOf())
        bands.last().add(cell)
        bottom = maxOf(bottom, cell.row + cell.height)
    }
    return bands
}
