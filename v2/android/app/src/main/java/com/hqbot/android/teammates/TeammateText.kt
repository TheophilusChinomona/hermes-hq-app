package com.hqbot.android.teammates

import org.json.JSONArray
import org.json.JSONObject

internal fun JSONObject.str(name: String): String? = opt(name) as? String
internal fun JSONObject.bool(name: String): Boolean? = opt(name) as? Boolean
internal fun JSONObject.num(name: String): Double? =
    (opt(name) as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0.0 }

internal fun JSONObject.whole(name: String): Long? = num(name)?.takeIf {
    it <= 9_007_199_254_740_991.0 && it % 1.0 == 0.0
}?.toLong()

internal fun JSONObject.instant(name: String): Long? = num(name)?.takeIf { it > 0.0 }?.let {
    (if (it < 100_000_000_000.0) it * 1000.0 else it).takeIf { ms -> ms < 253_402_300_800_000.0 }?.toLong()
}

internal fun JSONObject.duration(name: String): Long? =
    num(name)?.takeIf { it < 315_576_000.0 }?.let { (it * 1000.0).toLong() }

internal fun JSONArray.objects(max: Int): List<JSONObject> =
    (0 until minOf(length(), max)).mapNotNull { optJSONObject(it) }

internal fun String.usable(limit: Int = 512) = isNotBlank() && length <= limit && trim() == this &&
    none { it.isISOControl() || it in '\u202A'..'\u202E' || it in '\u2066'..'\u2069' }

internal fun String.routeId(limit: Int = 512): Boolean = usable(limit) && none(Char::isWhitespace) &&
    !contains("://") && !startsWith('/') && !startsWith('\\') && this != ".." && !contains("../")

internal fun JSONObject.id(name: String, limit: Int = 512): String? =
    str(name)?.takeIf { it.routeId(limit) }

/** Keep untrusted serialized sidecars shallow enough for Android's recursive JSON reader. */
internal fun parsedRecord(value: String): JSONObject? {
    if (value.length > 131072 || !value.trimStart().startsWith('{')) return null
    var level = 0
    var quoted = false
    var escaped = false
    for (ch in value) {
        if (escaped) {
            escaped = false
        } else if (quoted && ch == '\\') {
            escaped = true
        } else if (ch == '"') {
            quoted = !quoted
        } else if (!quoted) {
            when (ch) {
                '{', '[' -> if (++level > 32) return null
                '}', ']' -> if (--level < 0) return null
            }
        }
    }
    if (quoted || level != 0) return null
    return try { JSONObject(value) } catch (_: Exception) { null }
}

internal fun JSONObject.record(name: String): JSONObject? = when (val v = opt(name)) {
    is JSONObject -> v
    is String -> parsedRecord(v)
    else -> null
}

private val privateKinds = setOf(
    "hidden", "internal", "auto_continue", "content_refused", "failed_turn", "analysis",
    "reasoning", "thinking", "redacted_thinking", "encrypted", "signature", "model_only", "private",
)
private val privateFlags = listOf(
    "model_only", "modelOnly", "hidden", "internal", "commentary_withheld", "redacted", "sensitive",
    "commentaryWithheld", "is_hidden", "is_private", "private",
)
private val kindKeys = listOf("channel", "phase", "display_kind", "type", "role")

private fun JSONObject.restricted(): Boolean =
    privateFlags.any { has(it) && !isNull(it) && opt(it) != false } ||
        kindKeys.any { str(it)?.trim()?.lowercase() in privateKinds } ||
        bool("visible") == false || bool("public") == false

/** Reject malformed metadata. It may have contained a model-only marker. */
internal fun JSONObject.isPrivate(): Boolean {
    if (restricted()) return true
    if (!has("display_metadata") || isNull("display_metadata")) return false
    return record("display_metadata")?.restricted() != false
}

private val privateTag = Regex(
    """(?i)<\s*(/?)\s*(think(?:ing)?|reasoning(?:_scratchpad)?|thought|scratchpad|analysis|redacted_thinking|system|developer|tool_call|tool_response|private|internal|model_only)\b[^>]*>"""
)
private val privateMarker = Regex(
    """(?im)(?:<\|(?:channel|im_start|start|analysis|assistant|system|developer|tool|message|end)\|>|(?:^|\n)\s*(?:\[(?:system|developer|internal|analysis|reasoning|thinking|hidden|assistant|user)\]|(?:system|developer|analysis|reasoning|thinking|private instructions|model.only|internal instructions|system prompt|tool arguments|tool result|user|assistant)\s*:)|["'](?:reasoning(?:_content)?|encrypted_content|model_only|display_reasoning|scratchpad|signature|thinking|analysis|tool_calls|instructions|system_prompt|token_ids|role)["']\s*:|\[(?:INTERNAL NOTIFICATION|Hermes HQ (?:Auto|[^\]\n]*note)|OUT-OF-BAND USER MESSAGE|Your active task list was preserved|STILL IN PROGRESS|ASYNC DELEGATION)|Gateway message origin \(|--- Attached Context ---|Full live transcript|(?:^|\n)\s*(?:Original goal|Task ID|Transcript path|Delegation ID|Command):)"""
)
private val controls = Regex("""[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u202A-\u202E\u2066-\u2069\uFEFF]""")
private val secret = Regex(
    """(?i)(?:\b(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key)\s*["']?\s*:|\b(?:bearer|basic)\s+\S+|\b(?:sk-(?:proj-)?|github_pat_|gh[pousr]_|xox[baprs]-|AKIA|AIza)[\w.-]{8,}|\beyJ[\w_-]{3,}\.[\w_-]{3,}\.[\w_-]{3,}|(?:^|\b)(?:[\w-]{0,32}[_-])?(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|private[_ -]?key|session[_ -]?key|token|secret|password|passcode|passwd|pwd|verification code|one[- ]time code|otp|pin|signature)["']?\s*(?:is\s+|[:=])|(?:https?|wss?)://[^/\s:@]+:[^/\s]*@|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:^|\s)--(?:token|password|secret|api-key)\b|[A-Za-z0-9+/=_-]{96,})"""
)
private val silent = Regex("""(?i)^\[?(?:SILENT|NO[ _]REPLY|HEARTBEAT_OK|静默|沉默)]?$""")
private val unfinishedTag = Regex("""(?i)<\s*/?\s*(?:think|reason|thought|analysis|scratch|internal|system|developer|private|model_only)[^>]*$""")
private val internalLine = Regex(
    """(?im)^\s*(?:\[(?:System:|Developer:|Hermes HQ\b|Proactivity\b|Triggering message id:|Background process \S+ heartbeat|IMPORTANT:)|\(Hermes HQ\b|Bot Screen:|data:[^;\s]+;base64,|[{\[]\s*\{?\s*"[^"\n]+"\s*:)"""
)

internal const val HIDDEN_TEXT = "Sensitive content hidden"

/** Only projected prose enters the UI. Never store wire objects or expose raw error text. */
internal fun publicWords(raw: String?, limit: Int = 2048): String {
    if (raw.isNullOrBlank() || raw.length > 131072) return ""
    val text = raw.replace("\r\n", "\n").replace('\r', '\n').replace(controls, "")
    val visible = if ('<' !in text) text else buildString {
        var cursor = 0
        val stack = ArrayDeque<String>()
        for (tag in privateTag.findAll(text)) {
            val label = tag.groupValues[2].lowercase()
            if (stack.isEmpty()) append(text, cursor, tag.range.first)
            if (tag.groupValues[1].isEmpty()) {
                if (stack.size >= 32) return ""
                stack.addLast(label)
            } else if (stack.removeLastOrNull() != label) {
                // An orphan close may follow a truncated private preamble.
                return ""
            }
            cursor = tag.range.last + 1
        }
        if (stack.isEmpty()) append(text, cursor, text.length)
    }
    val words = visible.trim()
    if (words.isEmpty() || silent.matches(words) || privateMarker.containsMatchIn(words) ||
        internalLine.containsMatchIn(words) || words.startsWith('{') || words.startsWith("[{") ||
        unfinishedTag.containsMatchIn(words)) return ""
    if (secret.containsMatchIn(words)) return HIDDEN_TEXT
    if (words.length <= limit) return words
    val end = (limit - 1).coerceAtLeast(0)
    return words.take(if (end > 0 && words[end - 1].isHighSurrogate()) end - 1 else end).trimEnd() + "…"
}

internal const val GUIDANCE_LIMIT = 4000

internal fun safeGuidance(text: String): String? {
    val trimmed = text.trim()
    if (trimmed.isEmpty() || trimmed == HIDDEN_TEXT || trimmed.length > GUIDANCE_LIMIT || secret.containsMatchIn(trimmed) ||
        publicWords(trimmed, GUIDANCE_LIMIT) != trimmed) return null
    return trimmed
}

internal fun JSONObject.words(name: String, limit: Int = 2048) =
    if (isPrivate() || has("display_content")) "" else publicWords(str(name), limit)

/** A present but empty projection is final, including on nested text parts. */
internal fun JSONObject.displayText(): String {
    if (isPrivate()) return ""
    val raw = when {
        has("display_content") -> opt("display_content")
        has("text") -> opt("text")
        else -> opt("content")
    }
    return when (raw) {
        is String -> raw
        is JSONArray -> buildString {
            for (i in 0 until minOf(128, raw.length())) {
                val part = raw.opt(i)
                val value = when (part) {
                    is String -> part
                    is JSONObject -> {
                        if (part.isPrivate() || part.str("role") in setOf("system", "developer") ||
                            part.str("type") !in setOf(null, "text", "output_text", "input_text") ||
                            part.str("phase")?.trim()?.equals("commentary", true) == true ||
                            part.str("channel")?.trim()?.equals("commentary", true) == true ||
                            part.str("display_kind") == "commentary") continue
                        part.str(if (part.has("display_content")) "display_content" else "text") ?: continue
                    }
                    else -> continue
                }
                if (length + value.length > 131072) return ""
                if (isNotEmpty()) append('\n')
                append(value)
            }
        }
        else -> ""
    }.takeIf { it.length <= 131072 }.orEmpty()
}

internal fun JSONObject.publicField(field: String, limit: Int = 2048): String =
    if (has("display_content")) publicWords(displayText(), limit) else words(field, limit)

internal fun JSONObject.matchesScope(scope: TeammateScope): Boolean =
    (!has("profile") || str("profile") == scope.profile) &&
        (!has("session_id") || str("session_id") == scope.runtimeId) &&
        (!has("stored_session_id") || str("stored_session_id") == scope.sessionId) &&
        (!has("execution_generation") || whole("execution_generation") == scope.generation) &&
        (!has("agentId") || str("agentId") == scope.profile) &&
        (!has("sessionKey") || str("sessionKey") == scope.sessionId)

internal fun toolCaption(name: String?, live: Boolean = false): String {
    val pair = when (name) {
        "read_file", "read" -> "Reading a file" to "Read a file"
        "write_file", "write" -> "Writing a file" to "Wrote a file"
        "patch", "edit", "edit_file", "apply_patch" -> "Editing files" to "Edited files"
        "search_files", "grep", "find" -> "Searching files" to "Searched files"
        "web_search" -> "Searching the web" to "Searched the web"
        "web_extract", "web_fetch" -> "Reading a page" to "Read a page"
        "terminal", "exec", "shell" -> "Running a command" to "Ran a command"
        "execute_code" -> "Running code" to "Ran code"
        "delegate_task" -> "Delegating work" to "Delegated work"
        "message_agent", "send_bot_message" -> "Contacting a Bot" to "Contacted a Bot"
        "todo", "todo_list" -> "Updating tasks" to "Updated tasks"
        "react_to_message" -> "Adding a reaction" to "Added a reaction"
        else -> return publicWords(name?.replace('_', ' ')?.replace('-', ' '), 100)
            .replaceFirstChar { it.uppercase() }.ifBlank { if (live) "Using a tool" else "Tool step" }
    }
    return if (live) pair.first else pair.second
}
