package com.hqbot.android.stepshots

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

internal const val INLINE_LIMIT = 4 * 1024 * 1024
private const val SUMMARY_LIMIT = 65_536
private val tool = Regex("(?:computer_use(?:_[a-z0-9_]+)?|browser_[a-z0-9_]+)")
private val invalidId = Regex("""[\p{Cc}\p{Cf}\s]""")
private val hidden = listOf("model_only", "modelOnly", "hidden", "private", "redacted", "internal",
    "commentary_withheld", "refused", "is_error", "isError", "failed", "toolFailed", "stopped",
    "truncated", "partialOutput", "outcomeUnavailable", "withheld", "sensitive", "is_private")
private val privateKinds = setOf("analysis", "commentary", "internal", "thinking", "reasoning", "signature",
    "input_image", "input_text", "tool_call",
    "redacted_thinking", "encrypted", "private", "hidden", "content_refused", "failed_turn", "auto_continue")
private val failed = setOf("error", "failed", "refused", "rejected", "denied", "cancelled", "canceled", "interrupted")
private val incomplete = setOf("pending", "running", "queued", "streaming", "in_progress", "in-progress",
    "tool.start", "tool.progress")

internal fun JSONObject.identifier(vararg fields: String): String? {
    var result: String? = null
    for (field in fields) {
        if (isNull(field)) continue
        val value = opt(field) as? String ?: return null
        if (value.length !in 1..512 || invalidId.containsMatchIn(value) || result != null && result != value) return null
        result = value
    }
    return result
}

internal fun JSONObject.callId() = identifier("tool_call_id", "tool_id", "callId")
internal fun JSONObject.runId() = identifier("admission_id", "run")
internal fun isScreenTool(name: String) = name.length <= 96 && tool.matches(name)
internal fun JSONObject.screenTool() = identifier("name", "tool_name")?.takeIf(::isScreenTool)

internal fun JSONObject.belongs(owner: StepOwner, live: Boolean, generation: Long? = null): Boolean {
    fun same(key: String, expected: String) = isNull(key) || expected.isNotEmpty() && opt(key) == expected
    val sid = if (live) owner.runtime else owner.stored
    if (!same("session_id", sid) || !same("sid", sid) || !same("sessionId", sid) ||
        !same("stored_session_id", owner.stored) || !same("session_key", owner.stored) ||
        !same("runtime_session_id", owner.runtime) || !same("runtime_id", owner.runtime) ||
        !same("account_id", owner.account) ||
        !same("accountId", owner.account) || !same("profile", owner.profile) || !same("profile_name", owner.profile) ||
        !isNull("demo") && opt("demo") != owner.demo ||
        (!isNull("run") || !isNull("admission_id")) && runId() == null) return false
    if (live && !isNull("execution_generation")) {
        val value = opt("execution_generation") as? Number ?: return false
        if (value.toLong() < 0 || value.toDouble() != value.toLong().toDouble() ||
            generation != null && generation != value.toLong()) return false
    }
    return true
}

// Android's recursive JSON reader also accepts comments and trailing input. Bound depth before
// invoking it, and never scan malformed JSON or fragments as though they were public summaries.
private fun structured(text: String, limit: Int): Any? {
    if (text.length > limit) return null
    val json = text.trim()
    if (!(json.startsWith('{') && json.endsWith('}') || json.startsWith('[') && json.endsWith(']'))) return null
    var quoted = false
    var escaped = false
    var depth = 0
    var entries = 0
    for (ch in json) {
        if (escaped) escaped = false
        else if (quoted && ch == '\\') escaped = true
        else if (ch == '"') quoted = !quoted
        else if (!quoted) when (ch) {
            '{', '[' -> if (++depth > 16) return null
            '}', ']' -> if (--depth < 0) return null
            ',' -> if (++entries > 4096) return null
            '/', '#', '\'', ';', '=' -> return null
        }
    }
    if (quoted || depth != 0) return null
    return try {
        val reader = JSONTokener(json)
        reader.nextValue().takeIf { reader.nextClean() == '\u0000' }
    } catch (_: Exception) {
        null
    }
}

private fun JSONObject.set(key: String) =
    !isNull(key) && opt(key) != false && opt(key) != 0 && opt(key) != ""

private fun JSONObject.allowed(completed: Boolean): Boolean {
    if (hidden.any { set(it) } || set("error") || !isNull("ok") && opt("ok") != true ||
        !isNull("success") && opt("success") != true ||
        opt("row_kind") == "compaction" || completed && set("pending")) return false
    if (!isNull("display_kind") && opt("display_kind") !in
        listOf("", "normal", "tool", "tool_result", "message", "text", "assistant", "reply")) return false
    for (key in listOf("phase", "channel", "type", "status", "state")) {
        if (isNull(key)) continue
        val raw = opt(key) as? String ?: return false
        if (raw.length > 96) return false
        val value = raw.trim().lowercase()
        if (value in privateKinds || value in failed || completed && value in incomplete) return false
    }
    return true
}

internal fun JSONObject.publicResult(completed: Boolean = true): Boolean {
    if (!allowed(completed)) return false
    if (isNull("display_metadata")) return true
    val meta = when (val raw = opt("display_metadata")) {
        is JSONObject -> raw
        is String -> structured(raw, SUMMARY_LIMIT) as? JSONObject
        else -> null
    }
    return meta != null && meta.allowed(completed)
}

internal fun JSONObject.timeMillis(live: Boolean): Long? {
    val now = System.currentTimeMillis()
    val raw = opt("timestamp")
    val stamp = (raw as? Number)?.toDouble() ?: (raw as? String)?.takeIf { it.length <= 32 }?.toDoubleOrNull()
    if (stamp == null || !stamp.isFinite() || stamp <= 0) return if (live) now else null
    return (if (stamp < 1e12) stamp * 1000 else stamp).toLong().coerceIn(1, now)
}

internal fun JSONObject.action(): String? {
    val args = when (val raw = opt("arguments") ?: opt("args")) {
        is JSONObject -> raw
        is String -> structured(raw, 8192) as? JSONObject
        else -> null
    } ?: return null
    if (!args.publicResult() || args.has("display_content")) return null
    return (args.opt("action") as? String)?.takeIf { it.length <= 24 }?.lowercase()
}

// Only local phrases reach display or accessibility. Never interpolate app names, URLs or typed text.
internal fun stepCaption(name: String, action: String?): String = when (name) {
    "browser_navigate" -> "Opened a page"
    "browser_vision", "browser_screenshot" -> "Looked at the page"
    "browser_click" -> "Clicked in the browser"
    "browser_type" -> "Typed in the browser"
    "browser_scroll" -> "Scrolled the page"
    "browser_snapshot" -> "Read the page"
    "browser_back" -> "Went back"
    else -> if (name.startsWith("browser_")) "Used the browser" else when (action) {
        "capture", "screenshot" -> "Looked at the screen"
        "left_click", "middle_click", "click" -> "Clicked"
        "double_click" -> "Double-clicked"
        "right_click" -> "Right-clicked"
        "type" -> "Typed"
        "key", "hotkey", "press_key" -> "Pressed keys"
        "scroll" -> "Scrolled"
        "drag" -> "Dragged"
        "move", "mouse_move" -> "Moved the pointer"
        "zoom" -> "Zoomed in"
        "wait" -> "Waited"
        else -> "Used the computer"
    }
}

private val summary = Regex("""(?i)(?:^|[\s(])screenshot (?:saved to|path:)\s*(\S{1,1024})(?=\s|$)""")
private val folder = Regex("""[a-zA-Z0-9_+-][a-zA-Z0-9_+ .-]{0,126}""")
private val drive = Regex("""[A-Za-z]:[/\\]""")
private val generated = Regex("""(computer_use_|browser_screenshot_|shot-)[A-Za-z0-9_-]{1,128}\.(?i:png|jpe?g|webp)""")

/** Only known generated names in Hermes screenshot folders. No interpretation of a submitted URI. */
internal fun screenshotFile(path: String, profile: String, name: String): Boolean {
    if (path.length !in 1..1024 || !isScreenTool(name)) return false
    val rest = when {
        path.startsWith('/') -> path.drop(1)
        path.startsWith("~/") -> path.drop(2)
        drive.matches(path.take(3)) && !('\\' in path && '/' in path) -> path.drop(3).replace('\\', '/')
        else -> return false
    }
    val parts = rest.split('/')
    if (parts.size !in 3..24) return false
    val prefix = generated.matchEntire(parts.last())?.groupValues?.get(1) ?: return false
    val browser = name.startsWith("browser_")
    if (prefix == "computer_use_" && browser || prefix == "browser_screenshot_" && !browser) return false
    val home = parts.indexOf(".hermes")
    // A custom HERMES_HOME can also be a top-level directory, e.g. /studio/cache/images.
    val root = if (home >= 0) home else 1
    if (parts.take(root).any {
            !folder.matches(it) || it.endsWith(' ') || it.endsWith('.') ||
                it.lowercase() in listOf("profiles", "sessions", "secrets", "credentials")
        }) return false
    var tail = parts.drop(if (home >= 0) home + 1 else root).dropLast(1)
    if (tail.firstOrNull() == "profiles") {
        if (tail.getOrNull(1) != profile) return false
        tail = tail.drop(2)
    }
    return when (tail) {
        listOf("screenshots") -> home >= 0 && prefix == "shot-"
        listOf("cache", "images"), listOf("cache", "screenshots") -> prefix != "shot-"
        else -> false
    }
}

internal fun inlineMime(data: String): String? {
    if (data.length !in 1..INLINE_LIMIT) return null
    val mime = when (data.take(26).substringBefore(',').lowercase()) {
        "data:image/png;base64" -> "image/png"
        "data:image/jpeg;base64", "data:image/jpg;base64" -> "image/jpeg"
        "data:image/webp;base64" -> "image/webp"
        else -> return null
    }
    val first = data.indexOf(',') + 1
    if (first <= 0 || first >= data.length || (data.length - first) % 4 != 0) return null
    for (index in first until data.length) {
        val char = data[index]
        if (char == '=') {
            if (index < data.length - 2 || data.last() != '=') return null
        } else if (char !in 'A'..'Z' && char !in 'a'..'z' && char !in '0'..'9' && char != '+' && char != '/') return null
    }
    return mime
}

/** A projected field, including null or empty, replaces every other representation of that body. */
internal fun JSONObject.screenshot(owner: StepOwner, live: Boolean, name: String): StepSource? {
    var inline: StepSource.Inline? = null
    fun file(value: Any?): StepSource.File? =
        (value as? String)?.takeIf { screenshotFile(it, owner.profile, name) }?.let { StepSource.File(it) }
    fun saved(value: Any?): StepSource.File? {
        if (value !is String || value.length > SUMMARY_LIMIT) return null
        when (value.firstOrNull { !it.isWhitespace() }) {
            '{', '[', '"', '<', '`' -> return null
        }
        val path = summary.find(value)?.groupValues?.get(1) ?: return null
        return file(path.removeSuffix(".").removeSuffix(")"))
    }
    fun JSONObject.visible() = publicResult() && belongs(owner, live) &&
        (isNull("role") || opt("role") in listOf("tool", "function"))
    fun parts(array: JSONArray?): StepSource.File? {
        if (array == null || array.length() > 64) return null
        for (i in 0 until array.length()) {
            val part = array.opt(i)
            if (part is String) saved(part)?.let { return it }
            if (part !is JSONObject || !part.visible()) continue
            if (part.has("display_content")) {
                saved(part.opt("display_content"))?.let { return it }
                continue
            }
            val kind = part.opt("type")
            if (kind == null || kind == "text" || kind == "output_text") saved(part.opt("text"))?.let { return it }
            if (inline != null || kind != null && kind != "image_url") continue
            val data = when (val image = part.opt("image_url")) {
                is String -> image
                is JSONObject -> if (image.visible() && !image.has("display_content")) image.opt("url") as? String else null
                else -> null
            }
            if (data != null && inlineMime(data) != null) inline = StepSource.Inline(data)
        }
        return null
    }

    val projected = has("display_content")
    val keys = if (projected) listOf("display_content")
        else listOf("result", "content", "result_text", "text", "summary")
    for (key in keys) {
        val raw = opt(key)
        val value = if (raw is String && raw.length <= INLINE_LIMIT + SUMMARY_LIMIT &&
            raw.firstOrNull { !it.isWhitespace() } in listOf('{', '[')) {
            structured(raw, INLINE_LIMIT + SUMMARY_LIMIT) ?: return null
        } else raw
        when (value) {
            is String -> saved(value)?.let { return it }
            is JSONArray -> parts(value)?.let { return it }
            is JSONObject -> {
                if (!value.visible()) return null
                if (value.has("display_content")) {
                    inline = null
                    val shown = value.opt("display_content")
                    return if (shown is JSONArray) parts(shown) ?: inline else saved(shown)
                }
                val meta = value.optJSONObject("meta")
                if (meta != null && meta.visible() && !meta.has("display_content")) {
                    file(meta.opt("screenshot_path"))?.let { return it }
                }
                file(value.opt("screenshot_path"))?.let { return it }
                for (field in listOf("text_summary", "summary", "text", "output", "message", "result")) {
                    saved(value.opt(field))?.let { return it }
                }
                parts(value.optJSONArray("content"))?.let { return it }
            }
        }
    }
    if (!projected) {
        val meta = optJSONObject("meta")
        if (meta != null && meta.visible() && !meta.has("display_content")) {
            file(meta.opt("screenshot_path"))?.let { return it }
        }
        file(opt("screenshot_path"))?.let { return it }
    }
    return inline
}
