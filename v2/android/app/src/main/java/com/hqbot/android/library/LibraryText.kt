package com.hqbot.android.library

import java.io.ByteArrayOutputStream
import java.io.InputStream
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

internal data class TablePreview(val rows: List<List<String>>, val clipped: Boolean)

/** Bounded RFC-style quoting for CSV and TSV, including newlines and escaped quotes inside cells. */
internal fun delimited(text: String, delimiter: Char, rowLimit: Int = 500, columnLimit: Int = 32): TablePreview {
    val rows = mutableListOf<List<String>>()
    var row = mutableListOf<String>()
    val value = StringBuilder()
    var quoted = false
    var started = false
    var truncated = false
    var i = if (text.startsWith('\uFEFF')) 1 else 0
    fun append(c: Char) { if (value.length < 1024) value.append(c) else truncated = true }
    fun cell() {
        if (row.size < columnLimit) row.add(value.toString()) else truncated = true
        value.setLength(0)
        started = false
    }
    fun endRow() {
        cell()
        if (rows.size < rowLimit) rows.add(row) else truncated = true
        row = mutableListOf()
    }
    while (i < text.length && rows.size < rowLimit) {
        val c = text[i++]
        when {
            quoted -> when {
                c != '"' -> append(c)
                text.getOrNull(i) == '"' -> { append('"'); i++ }
                else -> quoted = false
            }
            c == '"' && !started && value.isEmpty() -> { quoted = true; started = true }
            c == delimiter -> cell()
            c == '\n' || c == '\r' -> {
                if (c == '\r' && text.getOrNull(i) == '\n') i++
                endRow()
            }
            else -> append(c)
        }
    }
    if (started || value.isNotEmpty() || row.isNotEmpty()) endRow()
    return TablePreview(rows, truncated || quoted || i < text.length)
}

internal fun textBlocks(text: String, maxSize: Int = 3200): List<String> {
    if (text.isEmpty()) return emptyList()
    val result = mutableListOf<String>()
    var from = 0
    while (from < text.length) {
        val limit = from + minOf(text.length - from, maxSize.coerceAtLeast(2))
        var end = limit
        var split = -1
        var lines = 0
        for (i in from until limit) {
            if (text[i] == '\n') {
                split = i + 1
                if (++lines == 80) { end = split; break }
            }
        }
        if (end < text.length) {
            if (split > from + maxSize / 3) end = split
            if (end > from + 1 && text[end - 1].isHighSurrogate()) end--
        }
        result.add(text.substring(from, end))
        from = end
    }
    return result
}

/** Only structural tags reach Android's text formatter. All attributes, URLs, media and active elements are removed. */
internal object OfflinePage {
    private val structural = setOf("p", "br", "b", "strong", "i", "em", "small", "h1", "h2", "h3", "h4", "h5", "h6",
        "blockquote", "sup", "sub", "ul", "li", "code", "pre", "div", "s", "u")
    private val discard = setOf("script", "style", "svg", "iframe", "noscript", "template", "head", "title", "object", "canvas", "audio", "video")
    private val tagName = Regex("""^/?([a-zA-Z0-9]+)\b""")

    fun readable(raw: String): String {
        val source = Dashboards.staticPage(raw)
        var from = 0
        var count = 0
        val output = StringBuilder()
        while (from < source.length && count++ < 20_000 && output.length < 180_000) {
            val tag = source.indexOf('<', from)
            if (tag < 0) { output.append(source, from, source.length); break }
            output.append(source, from, tag)
            if (source.startsWith("<!--", tag)) {
                val end = source.indexOf("-->", tag + 4)
                if (end < 0) break
                from = end + 3
                continue
            }
            val end = source.indexOf('>', tag + 1)
            if (end < 0) break
            from = end + 1
            val token = source.substring(tag + 1, minOf(tag + 32, end)).trimStart()
            val name = tagName.find(token)?.groupValues?.get(1)?.lowercase() ?: continue
            val close = token.startsWith('/')
            when {
                !close && name in discard -> {
                    val finish = source.indexOf("</$name", from, ignoreCase = true)
                    if (finish < 0) break
                    val last = source.indexOf('>', finish)
                    if (last < 0) break
                    from = last + 1
                }
                name == "tr" && close -> output.append("<br>")
                name in setOf("td", "th") && close -> output.append("  ")
                name == "section" || name == "article" -> output.append("<br>")
                name in structural -> output.append(if (close) "</$name>" else "<$name>")
            }
        }
        return output.toString().take(180_000)
    }
}

internal fun exportName(raw: String): String {
    val name = GatewayPath.label(raw).replace(Regex("""[\p{Cc}\p{Cf}<>:"/\\|?*]"""), "_").trim(' ', '.')
    if (name.isBlank() || !safeComponent(name)) return "HQ file"
    val dot = name.lastIndexOf('.')
    val extension = if (dot > 0 && name.length - dot <= 12) name.substring(dot) else ""
    val stem = name.removeSuffix(extension)
    var size = 0
    return buildString {
        for (code in stem.codePoints().toArray()) {
            val part = String(Character.toChars(code))
            size += part.toByteArray().size
            if (size > 160) break
            append(part)
        }
        append(extension)
    }
}

internal fun canViewExternally(name: String) = name.extension() in setOf(
    "pdf", "mp3", "m4a", "wav", "flac", "mp4", "webm", "ogg", "opus", "mov", "aac", "avi", "mpg", "mkv",
    "xlsx", "xls", "pptx", "docx", "odt", "ods", "epub", "rtf"
) || name.extension() in rasterTypes

internal suspend fun readLimited(input: InputStream, limit: Int): ByteArray {
    val output = ByteArrayOutputStream()
    val chunk = ByteArray(64 * 1024)
    while (true) {
        currentCoroutineContext().ensureActive()
        val count = input.read(chunk)
        if (count < 0) break
        if (count == 0) error("The document provider stopped responding.")
        require(count <= limit - output.size()) { "Choose a file up to ${byteLabel(limit.toLong())}." }
        output.write(chunk, 0, count)
    }
    return output.toByteArray()
}

internal data class DiffLine(val text: String, val before: String = "", val after: String = "", val marker: Char = ' ')
private val hunkStart = Regex("""^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@""")
internal fun diffLines(raw: String): List<DiffLine> {
    var old: Int? = null
    var new: Int? = null
    val result = mutableListOf<DiffLine>()
    for (fullLine in raw.lineSequence()) {
        val line = if (fullLine.length <= 4096) fullLine else fullLine.take(4096) + " … Line truncated"
        if (result.size >= 30_000) {
            result += DiffLine("… Preview limited to 30,000 lines.")
            break
        }
        val match = hunkStart.find(line)
        val marker = line.firstOrNull()
        if (match != null) {
            old = match.groupValues[1].toIntOrNull()
            new = match.groupValues[2].toIntOrNull()
            result += DiffLine(line, marker = '@')
        } else if (old == null && (line.startsWith("+++") || line.startsWith("---"))) {
            result += DiffLine(line, marker = '@')
        } else {
            val left = if (marker == '-' || marker == ' ') old else null
            val right = if (marker == '+' || marker == ' ') new else null
            result += DiffLine(line, left?.toString().orEmpty(), right?.toString().orEmpty(), marker ?: ' ')
            if (left != null) old = left + 1
            if (right != null) new = right + 1
        }
    }
    return result
}
