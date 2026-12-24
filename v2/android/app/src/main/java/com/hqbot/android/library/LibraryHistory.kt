package com.hqbot.android.library

import java.security.MessageDigest
import java.util.Locale
import org.json.JSONObject

private const val INVALID_HISTORY = "HQ couldn’t verify this version history. The source files are unchanged."
private const val STALE_HISTORY = "This tile or its history changed. Refresh versions and try again."
private const val INDEX_LIMIT = 256 * 1024

internal data class TileVersion(val number: Int, val at: Long, val design: String, val description: String) {
    val file get() = "v$number.html"
}

internal data class TileHistory(
    val tile: LibraryFile, val stamp: String, val directory: String, val indexStamp: String = "",
    val current: Int = 0, val versions: List<TileVersion> = emptyList()
)

private fun JSONObject.versionNumber(field: String): Int {
    val n = opt(field) as? Number ?: error(INVALID_HISTORY)
    return n.toInt().takeIf { it in 0 until 100_000_000 && it.toDouble() == n.toDouble() } ?: error(INVALID_HISTORY)
}

internal fun TileHistory.withIndex(source: String): TileHistory {
    val index = try { strictObject(source, INDEX_LIMIT) } catch (_: Exception) { error(INVALID_HISTORY) }
    val number = index.versionNumber("current")
    val records = index.optJSONArray("versions") ?: error(INVALID_HISTORY)
    check(records.length() <= 60) { INVALID_HISTORY }
    val seen = mutableSetOf<Int>()
    val entries = List(records.length()) { i ->
        val row = records.optJSONObject(i) ?: error(INVALID_HISTORY)
        val id = row.versionNumber("number")
        val time = row.opt("at") as? Number ?: error(INVALID_HISTORY)
        check(id > 0 && seen.add(id) && row.text("file") == "v$id.html" && time.toDouble().isFinite() &&
            row.opt("kind") is String && (row.isNull("what") || row.opt("what") is String) &&
            row.text("design").matches(Regex("[a-f0-9]{20}"))) { INVALID_HISTORY }
        val label = when (row.text("kind")) {
            "outside" -> "Changed in a chat"
            "first" -> "When versions began"
            "made" -> row.text("what").ifBlank { "Original design" }
            else -> row.text("what").ifBlank { "Changed in Tiles" }
        }
        TileVersion(id, millis(time), row.text("design"), safeLabel(label).take(600))
    }
    check(if (entries.isEmpty()) number == 0 else number in seen) { INVALID_HISTORY }
    return copy(current = number, versions = entries.sortedByDescending { it.number })
}

private fun designDigest(value: String): String = MessageDigest.getInstance("SHA-256").digest(value.toByteArray())
    .take(10).joinToString("") { "%02x".format(Locale.ROOT, it.toInt() and 255) }

private val dataBlocks = Regex("""(?is)<script\b[^>]*type\s*=\s*["']?application/json["']?[^>]*>.*?</script\s*>""")

/** Native's design is the normalized markup with changing data blocks removed. */
internal fun markupDigest(html: String): String = designDigest(dataBlocks.replace(html,
    """<script type="application/json"></script>""").trim().replace(Regex("""[\s\p{Z}]+"""), " "))

/** Older desktop versions used a card structure digest, exclusively for the generated HQ template. */
internal fun desktopDigest(html: String): String? {
    val open = """<script type="application/json" id="hq-tile">"""
    if (!html.startsWith("""<!doctype html><meta charset="utf-8"><title>""") || !html.contains(open)) return null
    val raw = html.substringAfter(open).substringBefore("</script>")
    if ('<' in raw) return null
    val data = runCatching { Dashboards.parse(raw) }.getOrNull() ?: return null
    fun escaped(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    val expected = buildString {
        append("""<!doctype html><meta charset="utf-8"><title>""").append(escaped(data.cards.first().title))
        append("</title>").append(open).append(raw).append("</script>")
        for (card in data.cards) {
            val summary = when (card.kind) {
                "progress" -> card.value + " / " + decimal(card.maximum)
                "chart" -> card.points.mapIndexed { i, n ->
                    listOfNotNull(card.labels.getOrNull(i), decimal(n)).joinToString(" ")
                }.joinToString(", ")
                "metric", "trend" -> listOf(card.value, card.change).filter(String::isNotEmpty).joinToString(" ")
                else -> card.summary
            }
            append("<h2>").append(escaped(card.title)).append("</h2><p>").append(escaped(summary)).append("</p>")
        }
    }
    if (html != expected) return null
    val structure = jsonArray(data.cards.map { card ->
        jsonArray(listOf(card.kind, card.title, if (card.kind == "progress") card.style else false,
            if (card.kind == "chart") card.style else false))
    })
    return designDigest(structure.toString().replace("\\/", "/"))
}

private suspend fun LibraryClient.historyText(file: LibraryFile, limit: Int): Pair<ByteArray, String> {
    val info = stat(file)
    check(info.resolved == file.path && info.stamp.isNotEmpty() && info.size in 1L until limit.toLong()) { INVALID_HISTORY }
    val content = bytes(file, limit, info)
    check(stat(file) == info) { STALE_HISTORY }
    return content to info.stamp
}

private suspend fun LibraryClient.historyEntry(bot: String, folder: String, name: String, directory: Boolean): String? {
    val expected = GatewayPath.join(folder, name) ?: error(INVALID_HISTORY)
    val listing = read("/api/fs/list?path=" + encoded(folder), bot)
    val entries = listing.optJSONArray("entries") ?: error(INVALID_HISTORY)
    check(entries.length() <= 5000) { INVALID_HISTORY }
    val rows = listing.items("entries").filter { it.text("name") == name }
    if (rows.isEmpty()) return null
    val item = rows.singleOrNull() ?: error(INVALID_HISTORY)
    check(GatewayPath.normal(item.text("path")) == expected &&
        (item.optBoolean("isDirectory") || item.optBoolean("is_directory")) == directory &&
        !item.optBoolean("isLink") && !item.optBoolean("isSymlink") && !item.optBoolean("is_symlink")) { INVALID_HISTORY }
    return expected
}

/** Read a confined sibling index. No file name from an index is ever used to choose a gateway path. */
internal suspend fun LibraryClient.versions(tile: LibraryFile): TileHistory {
    check(tile.kind == "file" && tile.path.extension() in setOf("htm", "html")) { "Choose an HTML tile." }
    val original = stat(tile)
    val path = original.resolved
    check(original.stamp.isNotEmpty() && !path.startsWith("~/") && !path.startsWith("\\\\")) { INVALID_HISTORY }
    val parent = GatewayPath.parent(path) ?: error(INVALID_HISTORY)
    val folderName = GatewayPath.label(path).substringBeforeLast('.').ifEmpty { "tile" } + ".versions"
    val folder = GatewayPath.join(parent, folderName) ?: error(INVALID_HISTORY)
    val empty = TileHistory(tile, original.stamp, folder)
    historyEntry(tile.profile, parent, folderName, true) ?: return empty
    val index = historyEntry(tile.profile, folder, "versions.json", false) ?: return empty
    val (data, stamp) = historyText(tile.copy(path = index), INDEX_LIMIT)
    return empty.copy(indexStamp = stamp).withIndex(data.readUtf8())
}

internal suspend fun LibraryClient.savedVersion(list: TileHistory, version: TileVersion): ByteArray {
    check(version in list.versions && versions(list.tile) == list) { STALE_HISTORY }
    val path = historyEntry(list.tile.profile, list.directory, version.file, false) ?: error("That saved version is missing.")
    val (bytes, _) = historyText(list.tile.copy(path = path), DOCUMENT_LIMIT)
    val raw = bytes.readUtf8()
    check(raw.isNotBlank() && (markupDigest(raw) == version.design || desktopDigest(raw) == version.design)) { INVALID_HISTORY }
    return bytes
}
