package com.hqbot.android.notebooks

import java.util.Locale

const val NOTE_BYTE_LIMIT = 2 * 1024 * 1024
private const val BLOCK_SIZE = 2_000
private const val BLOCK_LIMIT = 8_000
private const val LINK_LIMIT = 512

internal data class NoteLink(val label: String, val route: String)

internal data class NoteBlock(
    val text: String,
    val source: String,
    val level: Int = 0,
    val id: String? = null,
    val code: Boolean = false,
    val links: List<NoteLink> = emptyList(),
    val separated: Boolean = false
)

internal class NoteDocument(val blocks: List<NoteBlock>, val limited: Boolean) {
    val headings = blocks.indices.filter { blocks[it].id != null }

    fun findHeading(fragment: String): Int? {
        val slug = validatedAnchor(fragment) ?: return null
        return headings.firstOrNull { blocks[it].id == slug }
    }

    /** Read from the visible paragraph to the next heading, excluding code and link destinations. */
    fun excerpt(name: String, first: Int): String? {
        if (first !in blocks.indices) return null
        val section = StringBuilder()
        for (i in first until blocks.size) {
            val block = blocks[i]
            if (i > first && block.level > 0) break
            if (block.code || block.text.isBlank()) continue
            if (section.isNotEmpty()) section.append(if (block.separated) "\n\n" else "\n")
            section.append(block.text)
            if (section.length > EXCERPT_LIMIT) break
        }
        return draftExcerpt(displayName(name), section.toString())
    }
}

private val atx = Regex("""^ {0,3}(#{1,6})[ \t]+(.+)$""")
private val closingHashes = Regex("""[ \t]+#+[ \t]*$""")
private val definition = Regex("""^ {0,3}\[([^\[\]]{1,160})]:[ \t]*(?:<([^<>]+)>|([^\s<>]+))(?:[ \t]+"[^"]*")?[ \t]*$""")
private val inlineElements = Regex(
    """`+[^`]*`+|(!?)\[([^\[\]]{1,200})](?:\([ \t]*(?:<([^<>]+)>|([^\s()<>]+))(?:[ \t]+"[^"]*")?[ \t]*\)|\[([^\[\]]{0,160})])"""
)
private val emphasis = Regex("""\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`""")
private val listMarker = Regex("""^[-*+][ \t]+""")
private val activeTag = Regex("""(?i)<\s*(script|style|iframe|object|svg|template|audio|video|canvas)\b""")
private val rawTag = Regex("""</?[A-Za-z][^>]*>""")
private val webAddress = Regex("""(?i)(?:https?://|www\.)\S+""")

private data class NoteLine(val source: String, val code: Boolean, val separated: Boolean)
private fun refKey(input: String) = input.trim().lowercase(Locale.ROOT)

private fun plainInline(text: String) = emphasis.replace(text) { match ->
    match.groupValues.drop(1).first { it.isNotEmpty() }
}

/**
 * Deliberately small Markdown subset. Only visible Markdown text produces navigation
 * controls. Images, HTML, code, YAML metadata and unused reference definitions never do.
 */
internal fun readNote(name: String, text: String, checkpoint: () -> Unit = {}): NoteDocument {
    withinLimit(text.length <= NOTE_BYTE_LIMIT && text.toByteArray().size <= NOTE_BYTE_LIMIT)
    require('\u0000' !in text)
    val lines = ArrayList<NoteLine>()
    val references = mutableMapOf<String, String>()
    val normalized = text.removePrefix("\uFEFF")
    val markdown = extension(name.substringBefore('#')) != "txt"
    val redacted = previewText(normalized)
    val originals = normalized.lineSequence().iterator()
    // A sanitizing replacement must never manufacture a link by removing a control character.
    val invalidLines = hashSetOf<Int>()
    var frontMatter = false
    var fence = ""
    var skipThrough: String? = null
    var separated = false
    var limited = false
    for ((index, line) in redacted.lineSequence().withIndex()) {
        if (index % 128 == 0) checkpoint()
        if (index >= 30_000 || lines.size >= BLOCK_LIMIT) { limited = true; break }
        val original = if (originals.hasNext()) originals.next() else null
        val trimmed = line.trim()
        if (markdown && index == 0 && trimmed == "---") { frontMatter = true; continue }
        if (frontMatter) {
            if (trimmed == "---" || trimmed == "...") frontMatter = false
            continue
        }
        val end = skipThrough
        if (end != null) {
            if (line.contains(end, ignoreCase = true)) skipThrough = null
            continue
        }
        if (markdown && fence.isNotEmpty()) {
            if (trimmed.startsWith(fence) && trimmed.all { it == fence.first() }) { fence = ""; continue }
        } else if (markdown) {
            if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
                fence = trimmed.takeWhile { it == trimmed.first() }
                continue
            }
            val tag = activeTag.find(line)?.groupValues?.get(1)
            if (tag != null || "<!--" in line) {
                val marker = if (tag != null) "</$tag>" else "-->"
                if (!line.contains(marker, ignoreCase = true)) skipThrough = marker
                continue
            }
            if (line.length <= BLOCK_SIZE && original == line) {
                val ref = definition.matchEntire(line)
                if (ref != null) {
                    if (references.size < LINK_LIMIT) {
                        val key = refKey(ref.groupValues[1])
                        if (key !in references) references[key] = ref.groupValues[2].ifBlank { ref.groupValues[3] }
                    } else limited = true
                    continue
                }
            }
        }
        if (trimmed.isEmpty()) { separated = true; continue }
        val code = fence.isNotEmpty() || line.startsWith("    ") || line.startsWith('\t')
        var start = 0
        while (start < line.length && lines.size < BLOCK_LIMIT) {
            var stop = minOf(start + BLOCK_SIZE, line.length)
            if (stop < line.length && line[stop - 1].isHighSurrogate()) stop--
            if (original != line || line.length > BLOCK_SIZE || !markdown) invalidLines.add(lines.size)
            lines.add(NoteLine(line.substring(start, stop), code, separated))
            separated = false
            start = stop
        }
        if (start < line.length) limited = true
    }

    val usedIds = hashSetOf<String>()
    val nextIds = mutableMapOf<String, Int>()
    var remaining = LINK_LIMIT
    val blocks = lines.mapIndexed { index, line ->
        if (index % 128 == 0) checkpoint()
        if (line.code || index in invalidLines) {
            return@mapIndexed NoteBlock(line.source, line.source, code = line.code, separated = line.separated)
        }
        val heading = atx.matchEntire(line.source)
        val level = heading?.groupValues?.get(1)?.length ?: 0
        val words = if (heading != null) closingHashes.replace(heading.groupValues[2], "").trim()
            else listMarker.replaceFirst(line.source.trimStart(), "•  ")
        val links = mutableListOf<NoteLink>()
        val displayed = inlineElements.replace(words) { match ->
            val raw = match.value
            if (raw.startsWith('`')) return@replace raw.trim('`')
            val label = plainInline(rawTag.replace(match.groupValues[2], "")).trim()
            val image = match.groupValues[1].isNotEmpty()
            val before = match.range.first - 1
            val escaped = words.getOrNull(before) == '\\'
            val insideTag = words.lastIndexOf('<', before) > words.lastIndexOf('>', before)
            val nested = words.lastIndexOf('[', before) > words.lastIndexOf(']', before)
            val href = match.groupValues[3].ifEmpty { match.groupValues[4] }.ifEmpty {
                references[refKey(match.groupValues[5].ifEmpty { match.groupValues[2] })].orEmpty()
            }
            if (!image && !escaped && !insideTag && !nested && label.isNotEmpty()) {
                if (remaining == 0 || links.size >= 12) limited = true
                else {
                    val route = workspaceNoteLink(name, href)
                    if (route != null) {
                        links.add(NoteLink(label, route))
                        remaining--
                    }
                }
            }
            label
        }
        val plain = plainInline(rawTag.replace(displayed, "")).trimEnd()
        val base = if (level > 0) headingSlug(plain) else ""
        val id = if (base.isEmpty() || base.length > 160) null else {
            var n = nextIds[base] ?: 0
            var candidate = if (n == 0) base else "$base-$n"
            while (!usedIds.add(candidate)) { n++; candidate = "$base-$n" }
            nextIds[base] = n + 1
            candidate
        }
        NoteBlock(webAddress.replace(plain, "[web link]"), line.source, level, id, links = links, separated = line.separated)
    }
    return NoteDocument(blocks, limited)
}
