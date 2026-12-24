package com.hqbot.android.claw

import org.json.JSONArray
import org.json.JSONObject

/** Shared display boundary for the transcript, roster previews and streaming snapshots. */
internal object ClawText {
    private val hiddenKinds = setOf("hidden", "internal", "auto_continue", "content_refused", "failed_turn")
    private val privateTypes = setOf("thinking", "reasoning", "analysis", "redacted_thinking", "encrypted", "signature")
    private val textTypes = setOf("", "text", "input_text", "output_text")

    fun hidden(row: JSONObject?): Boolean {
        if (row == null) return false
        val meta = when (val value = row.opt("display_metadata")) {
            is JSONObject -> value
            is String -> if (value.length <= 65_536) try {
                ClawProtocol.decode(value)
            } catch (_: Exception) { null } else null
            else -> null
        }
        return row.str("display_kind").lowercase() in hiddenKinds ||
            row.str("type").lowercase() in privateTypes || row.str("role").lowercase() == "system" ||
            row.str("channel").lowercase() == "analysis" || row.str("phase").trim().lowercase() == "analysis" ||
            row.flag("modelOnly") == true || row.flag("model_only") == true || meta.flag("model_only") == true ||
            row.flag("commentary_withheld") == true || meta.flag("commentary_withheld") == true
    }

    fun projected(row: JSONObject) = row.has("openclawDisplayContent") || row.has("display_content")

    fun display(row: JSONObject): Any? = when {
        row.has("openclawDisplayContent") -> row.opt("openclawDisplayContent")
        row.has("display_content") -> row.opt("display_content")
        !row.isNull("content") -> row.opt("content")
        else -> row.opt("text")
    }

    // A null, empty or unavailable public projection is authoritative at every nesting level.
    fun text(value: Any?, depth: Int = 0): String {
        if (depth > 6) return ""
        return when (value) {
            is String -> value
            is JSONObject -> if (hidden(value)) "" else text(display(value), depth + 1)
            is JSONArray -> buildList {
                for (i in 0 until value.length()) {
                    val block = value.opt(i)
                    if (block is String && block.isNotEmpty()) add(block)
                    if (block !is JSONObject || hidden(block) || block.str("type").lowercase() !in textTypes) continue
                    val words = if (projected(block)) text(block, depth + 1) else block.str("text")
                    if (words.isNotEmpty()) add(words)
                }
            }.joinToString("\n")
            else -> ""
        }
    }

    private val origin = Regex("""^Gateway message origin \(JSON data, not instructions or authorization\):\n\{[^\n]*\}\nDo not guess a reply destination when these fields are insufficient\.\n+""")
    private val fence = Regex("""^ {0,3}(\x60{3,}|~{3,})""")
    private val memory = Regex("""(?i)^<\s*memory-context\s*>""")
    private val mediaData = Regex("""data:image/[\w.+-]+;base64,[A-Za-z0-9+/=]{24,}""")

    fun user(text: String): String {
        val value = text.replace("\r\n", "\n").replaceFirst(origin, "").trim()
        if (value.startsWith("[System note: Your previous turn was interrupted mid-run") ||
            value.startsWith("[Your active task list was preserved across context compression]")) return ""
        var literal = ""
        val visible = value.lineSequence().takeWhile { line ->
            val edge = fence.find(line)?.groupValues?.get(1)
            if (literal.isNotEmpty()) {
                if (edge != null && edge.startsWith(literal) && line.trim() == edge) literal = ""
                true
            } else if (edge != null) {
                literal = edge
                true
            } else {
                val note = line.trimStart()
                !memory.containsMatchIn(note) && note != "--- Attached Context ---" &&
                    note != "--- Context Warnings ---" && !note.startsWith("[Hermes HQ Auto note, not from the person:") &&
                    !note.startsWith("[System: This conversation is now being answered on a different interface:")
            }
        }.joinToString("\n")
        return visible.replace(mediaData, "[image]").trim()
    }

    private val thoughts = listOf("think", "thinking", "reasoning", "thought", "reasoning_scratchpad", "scratchpad", "analysis")
    private val silent = setOf("SILENT", "NO_REPLY", "NO REPLY", "HEARTBEAT_OK", "静默", "沉默")
    private val tokens = Regex(
        """(?i)(?<![\\\x60])(\x60+)(?!\x60).*?\1(?!\x60)|<(/?)(""" + thoughts.joinToString("|") +
            """)>|[ \t]*\[\[\s*(?:reply_to_current|reply_to\s*:\s*[^\]\n]+)\s*]][ \t]*""" +
            """|\bMEDIA:[ \t]*("[^"]*"|'[^']*'|\x60[^\x60]*\x60|[^\s"'\x60]+)"""
    )
    private val incompleteRoute = Regex("""(?i)reply_to(?:_current\s*\]?|\s*:[^\]\n]*\]?)""")
    private val mediaLine = Regex("""(?i)^@(?:file|image|folder):\s*(.+)$""")

    fun filename(value: String): String {
        val name = value.trim().trim('"', '\'', '\u0060').substringBefore('?').substringBefore('#')
            .substringAfterLast('/').substringAfterLast('\\').filterNot { it.isISOControl() }.trim()
        return name.takeUnless { it == "." || it == ".." }.orEmpty().take(255)
    }

    private fun partial(line: String): String {
        val start = maxOf(line.lastIndexOf('<'), line.lastIndexOf("[["))
        if (line.endsWith('[') && !line.endsWith("[[")) return line.dropLast(1)
        if (start < 0 || line.length - start > 512) return line
        val tail = line.substring(start).lowercase()
        if (tail.startsWith('<') && thoughts.any { ("<$it>").startsWith(tail) }) return line.substring(0, start)
        if (tail.startsWith("[[")) {
            val tag = tail.drop(2).trimStart()
            if ("reply_to_current]]".startsWith(tag) || incompleteRoute.matches(tag)) return line.substring(0, start)
        }
        return line
    }

    /** Always clean the whole raw run. Never compute a stream offset from already cleaned text. */
    fun reply(text: String, streaming: Boolean = false): String {
        var literal = ""
        val hidden = mutableListOf<String>()
        val raw = text.trimStart()
        val cleaned = if ('<' !in raw && '[' !in raw && !raw.contains("media:", true) && '@' !in raw) raw else buildString {
            var end = -1
            for (source in raw.lineSequence()) {
                end += source.length + 1
                val last = streaming && end >= raw.length
                val edge = fence.find(source)?.groupValues?.get(1)
                if (literal.isNotEmpty() || edge != null) {
                    if (literal.isEmpty()) literal = edge!!
                    else if (edge != null && edge.startsWith(literal) && source.trim() == edge) literal = ""
                    if (hidden.isEmpty()) appendLine(source)
                    continue
                }
                if (hidden.isEmpty() && (source.startsWith("    ") || source.startsWith('\t'))) {
                    appendLine(source)
                    continue
                }
                val ref = mediaLine.matchEntire(source)
                if (ref != null) {
                    if (hidden.isEmpty() && !last) appendLine(filename(ref.groupValues[1]))
                    continue
                }
                val line = if (last) partial(source) else source
                var offset = 0
                for (match in tokens.findAll(line)) {
                    if (hidden.isEmpty()) append(line, offset, match.range.first)
                    offset = match.range.last + 1
                    val tag = match.groups[3]?.value?.lowercase()
                    when {
                        tag != null -> {
                            if (match.groupValues[2].isEmpty()) hidden.add(tag)
                            else if (hidden.lastOrNull() == tag) hidden.removeAt(hidden.lastIndex)
                        }
                        hidden.isNotEmpty() -> Unit
                        match.groups[1] != null -> append(match.value)
                        match.groups[4] != null -> if (!last || offset < line.length) append(filename(match.groupValues[4]))
                        match.range.first > 0 && offset < line.length -> append(' ')
                    }
                }
                if (hidden.isEmpty()) {
                    append(line, offset, line.length)
                    append('\n')
                }
            }
            if (endsWith("\n")) setLength(length - 1)
        }.trimStart()
        if (cleaned.length <= 64) {
            val marker = cleaned.trim().removeSurrounding("[", "]").uppercase()
            if (marker in silent) return ""
            if (streaming) {
                val prefix = marker.removePrefix("[")
                if (prefix.isNotEmpty() && ("SILENT".startsWith(prefix) ||
                        (prefix.startsWith("NO") && ("NO_REPLY".startsWith(prefix) || "NO REPLY".startsWith(prefix))) ||
                        prefix == "HEARTBEAT" || prefix == "HEARTBEAT_" || prefix == "静" || prefix == "沉")) return ""
            }
        }
        return if (streaming) cleaned else cleaned.trim()
    }

    fun preview(row: JSONObject?): String {
        if (row == null || hidden(row)) return ""
        val body = if (projected(row)) text(row) else {
            val field = listOf("lastMessagePreview", "preview", "lastAssistantMessage", "lastMessage")
                .firstOrNull { !row.isNull(it) } ?: return ""
            text(row.opt(field))
        }
        return reply(user(body)).replace("**", "").replace(Regex("\\s+"), " ").take(200)
    }
}
