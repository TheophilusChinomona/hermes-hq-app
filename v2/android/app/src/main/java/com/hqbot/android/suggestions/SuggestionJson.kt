package com.hqbot.android.suggestions

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.time.Instant
import java.time.OffsetDateTime
import java.util.Locale

internal fun JSONObject.value(name: String): Any? = opt(name)?.takeUnless { it === JSONObject.NULL }

internal fun JSONObject.field(name: String): String? {
    val raw = value(name) ?: return null
    require(raw is String)
    return raw
}

internal fun JSONObject.flag(name: String): Boolean? {
    val raw = value(name) ?: return null
    require(raw is Boolean)
    return raw
}

internal fun JSONObject.oneOf(vararg names: String): String? {
    val found = names.mapNotNull { field(it)?.takeUnless(String::isBlank) }.distinct()
    require(found.size <= 1)
    return found.firstOrNull()
}

private val failures = setOf("failed", "error", "cancelled", "canceled", "rejected", "interrupted", "refused")
private val unfinished = setOf("running", "pending", "streaming", "in_progress", "in-progress", "queued")

internal fun JSONObject.failed(): Boolean {
    val error = value("error")
    return (error != null && error != false && error != "") || flag("ok") == false ||
        flag("success") == false || flag("is_error") == true || flag("isError") == true ||
        flag("toolFailed") == true || value("failed") == true ||
        (value("status") as? String)?.trim()?.lowercase(Locale.ROOT) in failures ||
        (value("state") as? String)?.trim()?.lowercase(Locale.ROOT) in failures
}

internal fun JSONObject.finished() =
    listOf("status", "state").none { field(it)?.trim()?.lowercase(Locale.ROOT) in unfinished }

internal fun JSONObject.locked(): Boolean =
    has("display_content") || flag("protectedTurn") == true || flag("archived") == true ||
        flag("read_only") == true || flag("readonly") == true || flag("readOnly") == true ||
        flag("can_write") == false || flag("writable") == false

private val publicKinds = setOf(null, "", "normal", "message", "tool", "reply", "user", "text", "assistant")
private val hiddenFlags = listOf(
    "hidden", "model_only", "modelOnly", "private", "redacted", "commentary_withheld",
    "truncated", "partialOutput", "pending", "stopped", "outcomeUnavailable", "automation",
)

internal fun JSONObject.visible(): Boolean {
    if (failed() || field("display_kind") !in publicKinds || value("row_kind") == "compaction") return false
    if (hiddenFlags.any { flag(it) == true }) return false
    for (key in listOf("channel", "phase")) {
        when (field(key)?.trim()?.lowercase(Locale.ROOT)) {
            "analysis", "commentary", "internal", "reasoning", "thinking", "hidden" -> return false
        }
    }
    val meta = value("display_metadata") ?: return true
    val projection = structure(meta) as? JSONObject ?: return false
    return hiddenFlags.none { projection.flag(it) == true }
}

internal fun JSONObject.belongsTo(scope: SuggestionScope): Boolean {
    if (listOf("session_id", "sid").any { name -> field(name)?.let { !scope.owns(it) } == true }) return false
    if (has("profile_id") && value("profile_id") != scope.profileId) return false
    if (listOf("profile", "profile_name").any { name -> field(name)?.let { it != scope.profile } == true }) return false
    if (listOf("account_id", "accountId").any { name -> field(name)?.let { it != scope.accountId } == true }) return false
    return field("stored_session_id")?.let { it == scope.sessionId } != false &&
        field("runtime_session_id")?.let { it == scope.runtimeSessionId } != false &&
        flag("demo")?.let { it == scope.demo } != false
}

private val jsonLiteral = Regex("""true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?""")

/** A whole structured value only. Do not search fragments, captions or fenced examples.
 * Check depth first because the Android JSON reader is recursive and tolerates comments. */
internal fun structure(raw: Any?, limit: Int = 512_000): Any? {
    if (raw is JSONArray || raw is JSONObject) return raw
    if (raw !is String || raw.length > limit) return null
    val s = raw.trim()
    if (!(s.startsWith('{') && s.endsWith('}') || s.startsWith('[') && s.endsWith(']'))) return null
    var depth = 0
    var quoted = false
    var escape = false
    var previous = ' '
    var literal = -1
    for ((index, c) in s.withIndex()) {
        if (literal >= 0 && c in "{}[],\": \t\r\n") {
            if (index - literal > 128 || !jsonLiteral.matches(s.substring(literal, index))) return null
            literal = -1
        }
        if (escape) {
            if (c !in "\"\\/bfnrtu") return null
            escape = false
        } else if (quoted && c == '\\') escape = true
        else if (c == '"') quoted = !quoted
        else if (!quoted) {
            if (c in " \t\r\n") continue
            when (c) {
                '[', '{' -> if (++depth > 32) return null
                ']', '}' -> if (--depth < 0 || previous == ',') return null
                ':' -> if (previous != '"') return null
                ',' -> if (previous in "[{,:") return null
                else -> if (literal < 0) literal = index
            }
        } else if (c < ' ') return null
        previous = c
    }
    if (quoted || depth != 0) return null
    val reader = JSONTokener(s)
    val value = reader.nextValue()
    return value.takeIf { reader.nextClean() == '\u0000' }
}

/** Deliberately fail closed on an unreadable deadline. */
internal fun JSONObject.deadline(): Long? {
    val raw = value("expires_at") ?: value("deadline_at") ?: return null
    val millis = when (raw) {
        is Number -> {
            val value = raw.toDouble()
            require(value.isFinite() && value > 0 && value <= 9_007_199_254_740_991.0)
            (if (value < 1e11) value * 1000 else value).toLong()
        }
        is String -> {
            require(raw.length <= 80 && 'T' in raw)
            runCatching { Instant.parse(raw).toEpochMilli() }.getOrElse {
                OffsetDateTime.parse(raw).toInstant().toEpochMilli()
            }
        }
        else -> error("Invalid expiry")
    }
    return millis
}

internal fun stateOf(raw: Any?): SuggestionStatus? = when ((raw as? String)?.lowercase(Locale.ROOT)) {
    "pending" -> SuggestionStatus.PENDING
    "hidden" -> SuggestionStatus.HIDDEN
    "started" -> SuggestionStatus.STARTED
    "expired" -> SuggestionStatus.EXPIRED
    "withdrawn" -> SuggestionStatus.WITHDRAWN
    "completed", "done" -> SuggestionStatus.COMPLETED
    else -> null
}
