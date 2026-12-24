package com.hqbot.android.speech

import com.hqbot.android.calls.containsPrivateText
import java.text.BreakIterator
import java.util.Locale

internal const val MAX_REPLY = 100_000
internal const val LOCAL_PART = 220
internal const val GATEWAY_PART = 1_600

private val hiddenTag = Regex(
    """(?i)<\s*(/?)\s*(think|thinking|reasoning|thought|reasoning_scratchpad|scratchpad|analysis|system|tool_call|tool_result|internal|injected_context)\b[^<>]*>"""
)
private val hiddenHead = Regex(
    """(?i)^[\s>*#+-]*(?:\[\s*(?:system|internal|runtime note|hermes hq|out-of-band user message|proactivity|background process|your active task list was preserved)\b|gateway message origin\b|\(hermes hq\b|bot screen:\s*this profile)"""
)
private val privateNote = Regex(
    """(?i)\[\s*(?:system(?: note)?|runtime note|note to self|context|internal|triggering message id)\s*:|<\s*/?\s*(?:analysis|think|thinking|reasoning|system|tool_call|tool_result)\b"""
)
private val runContext = Regex("""(?i)^[\s>]*#{1,6}\s*run context\b""")
private val attachment = Regex("""(?i)(?:\bMEDIA:\s*|(?:^|\s)@(?:file|image|folder|url|tool|terminal):|::preview\{)""")
private val invisible = Regex("""[\u00ad\u200b\u2060\ufeff]""")
private val silent = Regex("""(?i)\[?(?:SILENT|NO[ _]REPLY|HEARTBEAT_OK|CRON_FAILURE|静默|沉默)]?""")
private val thinking = Regex(
    """(?i)^(?:\([^\n)]{1,48}\)\s*)?(?:processing|thinking|reasoning|analyzing|pondering|computing|reflecting|brainstorming)(?:\.{3}|…)\s*"""
)
private val fence = Regex("""`{3,}|~{3,}""")
private val comment = Regex("""(?s)<!--.*?(?:-->|\z)""")
private val directive = Regex("""(?i)^\s*(?:::[a-z][\w-]*\{|MEDIA:|data:\w+/|\[[^\]\n]{1,256}]:\s*\S)""")
private val link = Regex("""(!?)\[([^\]\n]{0,1024})]\(""")
private val address = Regex(
    """(?i)(?:\b[a-z][\w+.-]{0,32}://|\b(?:mailto|tel|file|content|data|MEDIA):|\bwww\.)\S+"""
)
private val tag = Regex("""</?[A-Za-z][^<>\n]*>""")
private val emoji = Regex("""[\x{1F000}-\x{1FAFF}\x{2600}-\x{27BF}\x{E0020}-\x{E007F}\uFE0F\u200D\u20E3]+""")
private val paragraph = Regex("""\n{2,}""")
private val finalColon = Regex("""(?m):$""")
private val hyphenated = Regex("""(\p{L})-\n(?=\p{L})""")
private val bullet = Regex("""(?m)^[ \t>]*(?:#{1,6}|[-+*])\s+""")
private val marks = Regex("""[`*_~>#]""")
private val spaces = Regex("""[\s\p{Z}]+""")
private val pipe = Regex("""(?<!\\)\|""")
private val divider = Regex(""":?-{3,}:?""")
private val words = Regex("""[\p{L}\p{N}]""")
private val sentence = Regex("""(?:(?<![.!?…])[.!?…]+["'”’)\]]*(?=\s|$)|[。！？]+["'”’)\]」』]*)""")

private fun removeHidden(text: String): String {
    val stack = ArrayDeque<String>()
    var offset = 0
    return buildString {
        for (match in hiddenTag.findAll(text)) {
            if (stack.isEmpty()) append(text, offset, match.range.first)
            val name = match.groupValues[2].lowercase(Locale.ROOT)
            if (match.groupValues[1].isEmpty()) stack.addLast(name)
            else if (stack.lastOrNull() == name) stack.removeLast()
            else throw SpeechProblem(PRIVATE_WORDS)
            if (stack.isEmpty()) append(' ')
            offset = match.range.last + 1
        }
        if (stack.isEmpty()) append(text, offset, text.length)
    }
}

private fun removeCode(text: String): String {
    var opening: String? = null
    var start = 0
    return buildString {
        for (token in fence.findAll(text)) {
            val marker = opening
            if (marker == null) {
                append(text, start, token.range.first)
                append(' ')
                opening = token.value
            } else if (token.value.startsWith(marker)) {
                start = token.range.last + 1
                opening = null
            }
        }
        if (opening == null) append(text, start, text.length)
    }
}

// Skip the complete destination, including balanced parentheses and optional titles.
private fun linkLabels(line: String): String {
    var offset = 0
    return buildString {
        while (offset < line.length) {
            val found = link.find(line, offset) ?: break
            append(line, offset, found.range.first)
            val label = found.groupValues[2]
            if (found.groupValues[1].isEmpty() && !label.startsWith("Preview:", ignoreCase = true)) append(label)
            offset = found.range.last + 1
            var depth = 1
            while (depth > 0 && offset < line.length) {
                when (line[offset++]) {
                    '(' -> depth++
                    ')' -> depth--
                    '\\' -> if (offset < line.length) offset++
                }
            }
        }
        append(line, offset, line.length)
    }
}

private fun tableCells(line: String): List<String>? {
    if ('|' !in line) return null
    val row = line.trim().trimStart('>', ' ', '\t')
    val cells = pipe.split(row.removePrefix("|").removeSuffix("|")).map { it.trim() }
    return cells.takeIf { it.size > 1 || row.startsWith('|') && row.endsWith('|') }
}

private fun readableLines(text: String): String {
    val lines = text.lines()
    var i = 0
    return buildString {
        while (i < lines.size) {
            val raw = lines[i++].trim()
            if (runContext.containsMatchIn(raw)) break
            if (hiddenHead.containsMatchIn(raw) || privateNote.containsMatchIn(raw)) throw SpeechProblem(PRIVATE_WORDS)
            val line = attachment.find(raw)?.let { raw.take(it.range.first).trimEnd() } ?: raw
            if (raw.isNotEmpty() && line.isEmpty()) continue
            if (directive.containsMatchIn(line) || silent.matches(line.trim('*', '`', '.', '!', ' '))) continue
            val cells = tableCells(line)
            val rule = if (cells != null && i < lines.size) tableCells(lines[i]) else null
            if (cells != null && rule != null && cells.size == rule.size && rule.all(divider::matches)) {
                i++
                while (i < lines.size && tableCells(lines[i]) != null) i++
                val title = cells.filter(String::isNotBlank).joinToString(", ").replace("\\|", " ")
                if (title.isNotEmpty()) {
                    append(linkLabels(title))
                    if (title.last() !in ".!?:") append('.')
                    append('\n')
                }
            } else {
                append(linkLabels(line))
                append('\n')
            }
        }
    }
}

/** Input is the final public reply only. Never accept a transcript, tool output or a draft.
 * Validate the whole passage before any part is handed to an engine or a gateway. */
internal fun readableSpeech(raw: String): String {
    if (raw.length > MAX_REPLY) throw SpeechProblem("Choose a shorter reply to read aloud.")
    val visible = removeHidden(removeCode(raw.replace(invisible, "").replace(comment, " ")))
        .replace('\u2028', '\n').replace('\u2029', '\n')
    val lines = readableLines(visible)
    if (containsPrivateText(lines)) throw SpeechProblem(PRIVATE_WORDS)
    val sections = lines.replace(tag, " ").replace(address, " ").replace(emoji, " ")
        .replace(bullet, "").replace(marks, "").replace(hyphenated, "$1").replace(finalColon, ".")
        .trim().split(paragraph)
    val plain = sections.mapIndexed { index, section ->
        val part = section.trim()
        if (index == sections.lastIndex || part.isEmpty() || part.last() in ".!?…。！？\"’”") part else "$part."
    }.joinToString(" ").replace(spaces, " ").trim().replace(thinking, "").trim()
    if (!words.containsMatchIn(plain) || silent.matches(plain.trimEnd('.'))) throw SpeechProblem(NO_WORDS)
    if (containsPrivateText(plain)) throw SpeechProblem(PRIVATE_WORDS)
    return plain
}

internal fun speechCheckpoint(text: String, offset: Int, start: Int, end: Int): Int? {
    if (offset !in text.indices || start < 0 || end <= start || end > text.length - offset) return null
    val absolute = offset + start
    return absolute.takeUnless { text[it].isLowSurrogate() }
}

/** Prefer sentences, then spaces, then a character boundary. Never split a surrogate pair.
 * Short local parts also bound how far a voice with no word callbacks can repeat on Resume. */
internal fun splitSpeech(
    text: String,
    limit: Int,
    oneSentence: Boolean = false
): List<String> {
    require(limit in 2..GATEWAY_PART)
    val boundaries = BreakIterator.getCharacterInstance(Locale.ROOT).apply { setText(text) }
    val ends = sentence.findAll(text).map { it.range.last + 1 }.iterator()
    var next = if (ends.hasNext()) ends.next() else null
    var from = 0
    return buildList {
        while (from < text.length) {
            if (text[from].isWhitespace()) {
                from++
                continue
            }
            val maximum = minOf(text.length, from + limit)
            var to = from
            while (true) {
                val end = next ?: break
                if (end > maximum) break
                next = if (ends.hasNext()) ends.next() else null
                if (end > from) {
                    to = end
                    if (oneSentence) break
                }
            }
            if (maximum == text.length && !oneSentence) to = maximum
            if (to == from) {
                to = maximum
                if (to < text.length) {
                    while (to > from && !text[to].isWhitespace()) to--
                    if (to == from) {
                        to = if (boundaries.isBoundary(maximum)) maximum else boundaries.preceding(maximum)
                        if (to <= from) throw SpeechProblem("Choose a shorter passage to read aloud.")
                    }
                }
            }
            add(text.substring(from, to).trimEnd())
            from = to
        }
    }
}
