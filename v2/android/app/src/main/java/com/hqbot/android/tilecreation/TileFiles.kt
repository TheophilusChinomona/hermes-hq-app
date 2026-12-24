package com.hqbot.android.tilecreation

import com.hqbot.android.library.Dashboards
import com.hqbot.android.library.FileInfo
import com.hqbot.android.HqApi
import com.hqbot.android.library.LibraryFile
import com.hqbot.android.library.TileDocument
import com.hqbot.android.library.fingerprint
import com.hqbot.android.library.items
import com.hqbot.android.library.readUtf8
import com.hqbot.android.library.strictObject
import com.hqbot.android.library.text
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

internal const val TILE_BYTE_LIMIT = 512_000
internal enum class TileFileType { NativeJson, NativeHtml, StaticHtml }
internal data class SourceProof(val type: TileFileType, val content: String, val location: String, val revision: String)
internal data class CheckedTile(
    val file: LibraryFile, val proof: SourceProof, val bytes: Int, val document: TileDocument?,
    /** Plain text only. Neither the markup nor a file URL is handed to a renderer. */
    val fallback: String = ""
) {
    override fun toString() = "CheckedTile(${proof.type})"
}

private val activeText = Regex(
    """(?i)<|(?:\b(?:https?|ftp|javascript|vbscript|file|content)://?|\b(?:javascript|vbscript):|\bdata:\s*[\w-]+/)|(?:window\.)?hermes\.(?:send|refresh)\s*\(|data-hermes-send|(?:^|\s)(?:MEDIA|@file|@folder|@image|@url):"""
)
private val cardKeys = setOf("kind", "title", "caption")
private val metadata = setOf("source", "asOf", "seconds")
private val itemKeys = setOf("label", "value", "tone")

private fun JSONObject.only(keys: Set<String>) {
    ensureTile(this.keys().asSequence().all { it in keys }, BAD_FILE)
}

private fun validateCard(row: JSONObject, root: Boolean) {
    val specific = when (row.text("kind")) {
        "metric", "trend" -> setOf("value", "change", "tone", "points")
        "chart" -> setOf("points", "style", "labels")
        "progress" -> setOf("value", "max", "shape")
        "metrics", "status", "list" -> if (row.text("kind") == "list" && row.opt("selection") == "email") {
            row.items("items").forEach { it.only(setOf("label", "value", "id")) }
            setOf("items", "mailbox", "selection")
        } else {
            row.items("items").forEach { it.only(itemKeys) }
            setOf("items")
        }
        "text" -> setOf("text")
        else -> throw TileProblem(BAD_FILE)
    }
    row.only(cardKeys + specific + if (root) metadata else emptySet())
}

/**
 * Android's JSONObject accepts duplicate keys. Inspect every original string, even an escaped key or a
 * field which a later duplicate might shadow. strictObject has already bounded depth and checked syntax.
 */
private fun checkJsonStrings(raw: String) {
    val objects = ArrayDeque<MutableSet<String>>()
    var i = 0
    while (i < raw.length) {
        when (raw[i++]) {
            '{' -> objects.addLast(hashSetOf())
            '}' -> objects.removeLast()
            '"' -> {
                val start = i
                var escaped = false
                while (raw[i] != '"') {
                    if (raw[i] == '\\') { escaped = true; i++ }
                    i++
                }
                val value = if (escaped) JSONArray("[" + raw.substring(start - 1, i + 1) + "]").getString(0)
                    else raw.substring(start, i)
                ensureTile(plainTileText(value) && !activeText.containsMatchIn(value), BAD_FILE)
                i++
                while (i < raw.length && raw[i].isWhitespace()) i++
                if (i < raw.length && raw[i] == ':') ensureTile(objects.last().add(value), BAD_FILE)
            }
        }
    }
}

private fun nativeDocument(raw: String): TileDocument {
    val json = strictObject(raw)
    checkJsonStrings(raw)
    if (json.has("cards")) {
        json.only(metadata + "cards")
        json.items("cards").forEach { validateCard(it, false) }
    } else validateCard(json, true)
    // Use the library's bounds, number, tone, kind, timestamp, interval and cardinality rules.
    return Dashboards.parse(raw)
}

private val plainTags = setOf("html", "head", "body", "title", "main", "header", "footer", "section", "article",
    "div", "span", "h1", "h2", "h3", "h4", "h5", "h6", "p", "strong", "b", "em", "i", "small", "ul", "ol",
    "li", "dl", "dt", "dd", "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td", "pre", "code")
private val charsetTag = Regex("""(?i)meta\s+charset\s*=\s*(?:"utf-8"|'utf-8'|utf-8)\s*/?""")
private val dataStart = Regex(
    """(?i)script\s+(?:type\s*=\s*(?:"application/json"|'application/json')\s+id\s*=\s*(?:"hq-tile"|'hq-tile')|id\s*=\s*(?:"hq-tile"|'hq-tile')\s+type\s*=\s*(?:"application/json"|'application/json'))"""
)
private val badEntity = Regex("""&(?!(?:amp|lt|gt|quot|apos|nbsp|#39);)(?:#|[A-Za-z][A-Za-z0-9]*;)""")

/** An allowlist, not an HTML sanitizer. Nothing is executed or loaded. Only a single inert HQ block is data. */
private fun inspectHtml(html: String): Pair<TileDocument?, String> {
    val fallback = StringBuilder()
    val stack = ArrayDeque<String>()
    var document: TileDocument? = null
    var visible = false
    var structural = false
    var pos = 0
    while (pos < html.length) {
        if (html[pos] != '<') {
            val end = html.indexOf('<', pos).let { if (it < 0) html.length else it }
            val words = html.substring(pos, end)
            ensureTile(!activeText.containsMatchIn(words) && !badEntity.containsMatchIn(words) &&
                plainTileText(words), BAD_FILE)
            if (words.isNotBlank() && "title" !in stack && "head" !in stack) {
                visible = true
                if (fallback.isNotEmpty()) fallback.append(' ')
                fallback.append(words.trim())
            }
            pos = end
            continue
        }
        val end = html.indexOf('>', pos + 1)
        ensureTile(end in (pos + 2)..(pos + 160), BAD_FILE)
        val token = html.substring(pos + 1, end).trimEnd()
        val lower = token.lowercase(Locale.ROOT)
        pos = end + 1
        when {
            lower == "!doctype html" || charsetTag.matches(token) || lower in setOf("br", "br/", "hr", "hr/") -> Unit
            lower in plainTags -> {
                ensureTile(stack.size < 32, BAD_FILE)
                stack.addLast(lower)
                if (lower !in setOf("html", "head", "title", "body")) structural = true
            }
            lower.startsWith('/') -> {
                val name = lower.drop(1)
                ensureTile(stack.removeLastOrNull() == name, BAD_FILE)
                if (name in setOf("p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "section")) {
                    if (fallback.isNotEmpty() && fallback.last() != '\n') fallback.append('\n')
                }
            }
            dataStart.matches(token) -> {
                ensureTile(document == null && "title" !in stack, BAD_FILE)
                val stop = html.indexOf('<', pos)
                ensureTile(stop > pos && html.startsWith("</script>", stop, ignoreCase = true), BAD_FILE)
                document = nativeDocument(html.substring(pos, stop))
                pos = stop + "</script>".length
            }
            else -> throw TileProblem(BAD_FILE)
        }
    }
    ensureTile(stack.isEmpty() && (document != null || structural && visible), BAD_FILE)
    val text = fallback.toString().trim().replace("&lt;", "<").replace("&gt;", ">")
        .replace("&quot;", "\"").replace("&apos;", "'").replace("&#39;", "'")
        .replace("&nbsp;", " ").replace("&amp;", "&")
    ensureTile(plainTileText(text), BAD_FILE)
    return document to text
}

internal fun inspectTile(file: LibraryFile, bytes: ByteArray, resolved: String, stamp: String): CheckedTile {
    try {
        ensureTile(file.kind == "file" && tilePath(file.path) && tilePath(resolved) &&
            bytes.size in 1..TILE_BYTE_LIMIT && stamp.isNotBlank(), BAD_FILE)
        val raw = bytes.readUtf8().replace("\r\n", "\n")
        val json = file.path.endsWith(".tile.json", true)
        val (document, fallback) = if (json) nativeDocument(raw) to "" else inspectHtml(raw)
        val type = when {
            json -> TileFileType.NativeJson
            document != null -> TileFileType.NativeHtml
            else -> TileFileType.StaticHtml
        }
        val proof = SourceProof(type, digest(bytes), digest(pathIdentity(resolved)), digest(stamp))
        return CheckedTile(file, proof, bytes.size, document, fallback)
    } catch (_: Exception) {
        throw TileProblem(BAD_FILE)
    }
}

internal fun TileTarget.accepts(result: CheckedTile, before: SourceProof?) {
    when (operation) {
        TileOperation.Change -> ensureTile(before != null && before.type == result.proof.type &&
            before.location == result.proof.location && before.content != result.proof.content,
            "HQ couldn’t confirm an in-place change to the original tile.")
        TileOperation.Duplicate -> ensureTile(before != null && before.type == result.proof.type &&
            before.location != result.proof.location, "The copy needs a separate file in the same format.")
        TileOperation.New -> {
            val cards = result.document?.cards
            ensureTile(when (format) {
                "html" -> result.proof.type == TileFileType.StaticHtml
                "auto", "report" -> cards != null
                "email" -> cards?.singleOrNull()?.let { it.kind == "list" && it.mailbox.isNotEmpty() } == true
                else -> cards?.singleOrNull()?.let { it.kind == format && it.mailbox.isEmpty() } == true
            }, "The file doesn’t match the requested tile format.")
        }
    }
}

private suspend fun HqApi.fileStat(file: LibraryFile): FileInfo {
    val stat = request("/api/fs/stat" + file.query(), profile = file.profile)
    ensureTile((stat.isNull("ok") || stat.opt("ok") == true) &&
        (stat.isNull("error") || stat.opt("error") == false || stat.opt("error") == ""), BAD_FILE)
    val path = stat.text("path")
    val size = stat.integer("size") ?: throw TileProblem(BAD_FILE)
    val stamp = stat.text("stamp")
    val home = if (file.path.startsWith("~/") && path.endsWith(file.path.drop(1)))
        path.removeSuffix(file.path.drop(1)) else ""
    ensureTile(tilePath(path) && (path == file.path || Regex("/(?:home|Users)/[^/]+").matches(home)) &&
        size in 1L..TILE_BYTE_LIMIT.toLong() && stamp.isNotBlank() && stamp.length <= 1024 &&
        listOf("profile", "profile_name").all { stat.isNull(it) || stat.opt(it) == file.profile } &&
        listOf("session_id", "stored_session_id").all { stat.isNull(it) || stat.opt(it) == file.session } &&
        listOf("isDirectory", "is_directory", "isSymlink", "is_symlink", "isLink", "is_link", "binary", "truncated")
            .all { stat.isNull(it) || stat.opt(it) == false } &&
        listOf("isFile", "is_file").all { stat.isNull(it) || stat.opt(it) == true }, BAD_FILE)
    return FileInfo(size, stamp, stat.integer("mtimeMs") ?: stat.integer("mtime_ms") ?: 0L, path)
}

internal suspend fun HqApi.checkFile(file: LibraryFile, guard: suspend () -> Unit): CheckedTile {
    ensureTile(file.profile == profile && tilePath(file.path) && file.kind == "file" &&
        (file.session.isEmpty() || validChat(file.session)), BAD_FILE)
    guard()
    val info = fileStat(file)
    guard()
    val content = download("/api/fs/download" + file.query(), profile = file.profile)
    guard()
    ensureTile(content.size.toLong() == info.size && content.size <= TILE_BYTE_LIMIT, FILE_CHANGED)
    ensureTile(info == fileStat(file), FILE_CHANGED)
    guard()
    return inspectTile(file, content, info.resolved, info.stamp)
}
