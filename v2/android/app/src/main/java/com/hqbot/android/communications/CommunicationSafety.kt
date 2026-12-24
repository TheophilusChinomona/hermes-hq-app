package com.hqbot.android.communications

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.net.URI
import java.security.MessageDigest
import java.time.Instant
import java.time.OffsetDateTime

internal const val MAX_WORDS = 20_000
internal const val MAX_ARGUMENT_BYTES = 256_000
internal const val MAX_ALERT_BYTES = 64_000

private val controls = Regex("""[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]""")
private val secret = Regex(
    """(?ix)
        \b(?:[\w-]{0,32}[_-])?(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|password|
             passwd|passphrase|passcode|pwd|api[\x20_-]?key|client[\x20_-]?secret|secret|
             (?:access|refresh|session|auth|bearer|private)[\x20_-]?token|token|
             one[\x20-]?time[\x20-]?(?:code|password)|verification[\x20-]?code|otp|pin(?:[\x20-]?code)?)
             \b["']?(?:\s*[:=]|\s+(?:is\b|[\w/+.-]{6,}|\d{3,})) |
        \b(?:bearer|basic)\s+[a-z0-9._+/=-]{5,} |
        \b(?:sk[-_](?:proj-|live_|test_)?|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|ASIA)[a-z0-9_-]{8,} |
        \beyJ[a-z0-9_-]{5,}\.[a-z0-9_-]+\.[a-z0-9_-]+ |
        -----BEGIN[\x20A-Z]*PRIVATE[\x20]KEY----- |
        (?:https?|ftp)://[^\s/]*@ | [?\x26](?:key|code|sig|signature|password|token|access_token|auth|x-amz-signature)= |
        \[(?:redacted|secret|hidden|masked|private[\x20](?:header|key)|credentials|key|token|Hermes[\x20]HQ\b[^\]]*)\] |
        </?(?:think|analysis|private|redacted|secret)(?:\s|>) | \b(?:model_only|encrypted_content)["']?\s*:
    """.trimIndent(),
)

internal fun String.safeId() = isNotBlank() && length <= 1024 && trim() == this &&
    none { it.isISOControl() } && !controls.containsMatchIn(this) && hasValidPairs()

internal fun String.safePublic(): Boolean =
    !controls.containsMatchIn(this) && !secret.containsMatchIn(this) &&
        !endsWith("… (truncated)") && !contains('\uFFFD') && hasValidPairs()

private fun String.hasValidPairs(): Boolean {
    var i = 0
    while (i < length) {
        val c = this[i++]
        if (c.isHighSurrogate()) {
            if (i == length || !this[i++].isLowSurrogate()) return false
        } else if (c.isLowSurrogate()) return false
    }
    return true
}

internal fun String.validEntry(): Boolean = length <= MAX_WORDS * 2 && isNotBlank() &&
    codePointCount(0, length) <= MAX_WORDS && safePublic() &&
    !contains("[Hermes HQ", ignoreCase = true)

internal fun JSONObject.item(key: String): Any? = opt(key)?.takeUnless { it === JSONObject.NULL }

/** String fields are never coerced from booleans, arrays or objects. Never clip data before review. */
internal fun JSONObject.words(vararg keys: String, max: Int = MAX_WORDS): String {
    for (key in keys) {
        val value = item(key) ?: continue
        require(value is String && value.length <= max * 2 && value.safePublic())
        val text = value.trim()
        require(text.codePointCount(0, text.length) <= max)
        if (text.isNotEmpty()) return text
    }
    return ""
}

internal fun String.header(): String {
    require(none { it.isISOControl() || it == '\u2028' || it == '\u2029' } && safePublic())
    return trim()
}

/** Multiple aliases for a routing field must agree. Check before trimming line breaks. */
internal fun JSONObject.header(vararg keys: String): String =
    keys.mapNotNull { key ->
        val value = item(key) ?: return@mapNotNull null
        require(value is String && value.length <= 2048)
        value.header().ifBlank { null }
    }.distinct().also { require(it.size <= 1) }.firstOrNull().orEmpty()

internal fun JSONObject.flag(key: String): Boolean? {
    val raw = item(key) ?: return null
    require(raw is Boolean)
    return raw
}

internal fun JSONObject.locked(): Boolean =
    listOf("read_only", "readonly", "readOnly", "archived", "protectedTurn", "held", "queue_held")
        .any { flag(it) == true } || listOf("writable", "can_reply", "replyable").any { flag(it) == false }

internal fun JSONObject.withheld(): Boolean =
    listOf("hidden", "private", "internal", "model_only", "modelOnly", "sensitive", "redacted",
        "commentary_withheld", "truncated", "partial", "partialOutput").any { flag(it) == true } ||
        item("output_risk") != null || item("encrypted_content") != null

internal fun JSONObject.visible(plugin: Boolean = false): Boolean {
    if (item("display_kind") !in setOf(null, "normal", "message", "assistant", "tool", "reply", "text", "user") &&
        !(plugin && item("display_kind") == "plugin_card")) return false
    if (item("row_kind") == "compaction" || item("channel") in setOf("analysis", "commentary") ||
        (item("phase") as? String)?.trim()?.lowercase() in setOf("analysis", "commentary")) return false
    if (withheld() || listOf("outcomeUnavailable", "stopped", "toolFailed", "streaming", "is_error", "failed")
            .any { flag(it) == true }) return false
    val pending = item("pending")
    if (if (pending is JSONArray) pending.length() > 0 else flag("pending") == true) return false
    if (flag("ok") == false || flag("success") == false || item("error") !in listOf(null, false, "")) return false
    if ((item("status") as? String)?.lowercase() in setOf("failed", "error", "stopped", "cancelled",
            "canceled", "running", "streaming", "incomplete", "expired", "denied", "rejected")) return false
    val meta = item("display_metadata")?.asObject() ?: return true
    return !meta.withheld()
}

internal fun JSONObject.expiry(): Long? = listOf("expires_at", "deadline_at").mapNotNull { key ->
    val raw = item(key) ?: return@mapNotNull null
    require(raw is String || raw is Number)
    val number = raw.toString().toBigDecimalOrNull()
    val millis = if (number != null) {
        require(number.signum() > 0 && number.precision() <= 20 && number.scale() in -15..12)
        val value = if (number < 100_000_000_000L.toBigDecimal()) number.movePointRight(3) else number
        value.toLong().also { require(value <= Long.MAX_VALUE.toBigDecimal()) }
    } else {
        val text = raw as String
        try { Instant.parse(text).toEpochMilli() } catch (_: Exception) { OffsetDateTime.parse(text).toInstant().toEpochMilli() }
    }
    require(millis > 0)
    millis
}.minOrNull()

internal fun Any.asObject(limit: Int = MAX_ARGUMENT_BYTES): JSONObject {
    if (this is JSONObject) return this
    require(this is String && length <= limit && toByteArray().size <= limit)
    val raw = trim()
    require(raw.startsWith('{') && raw.endsWith('}'))
    // Bound nesting before passing untrusted strings to Android's recursive JSONTokener.
    var depth = 0
    var quoted = false
    var escaped = false
    var keys = 0
    for (c in raw) {
        when {
            escaped -> escaped = false
            quoted && c == '\\' -> escaped = true
            c == '"' -> quoted = !quoted
            quoted -> require(c >= ' ')
            c == '{' || c == '[' -> require(++depth <= 16)
            c == '}' || c == ']' -> require(--depth >= 0)
            c == ':' -> keys++
            else -> require(c in " \t\n\r,.-+0123456789eEtruefalsn")
        }
    }
    require(depth == 0 && !quoted)
    val parser = JSONTokener(raw)
    val result = parser.nextValue() as? JSONObject ?: error("Expected object")
    require(parser.nextClean() == '\u0000')
    // Android accepts duplicate keys with the last value winning. Never review that projection.
    fun fields(value: Any?): Int = when (value) {
        is JSONObject -> value.length() + value.keys().asSequence().sumOf { fields(value.opt(it)) }
        is JSONArray -> (0 until value.length()).sumOf { fields(value.opt(it)) }
        else -> 0
    }
    require(keys == fields(result))
    return result
}

/** Stable across object key order and wire escaping. Only the fingerprint survives parsing. */
internal fun canonical(value: Any?): String = buildString {
    fun write(item: Any?, depth: Int) {
        require(depth <= 16 && length <= MAX_ARGUMENT_BYTES)
        when (item) {
            null, JSONObject.NULL -> append("null")
            is JSONObject -> {
                require(item.length() <= 4096)
                append('{')
                for ((index, key) in item.keys().asSequence().sorted().withIndex()) {
                    require(key.length <= 1024)
                    if (index > 0) append(',')
                    append(jsonString(key)).append(':')
                    write(item.opt(key), depth + 1)
                }
                append('}')
            }
            is JSONArray -> {
                require(item.length() <= 4096)
                append('[')
                for (i in 0 until item.length()) {
                    if (i > 0) append(',')
                    write(item.opt(i), depth + 1)
                }
                append(']')
            }
            is String -> {
                require(item.length <= MAX_ARGUMENT_BYTES && item.hasValidPairs())
                append(jsonString(item))
            }
            is Number, is Boolean -> append(item.toString())
            else -> error("Invalid data")
        }
        require(length <= MAX_ARGUMENT_BYTES)
    }
    write(value, 0)
}

// Match JSON.stringify for the Electron admission id, including slashes and non-ASCII text.
internal fun jsonString(value: String) = buildString {
    append('"')
    for (c in value) when (c) {
        '"' -> append("\\\"")
        '\\' -> append("\\\\")
        '\n' -> append("\\n")
        '\r' -> append("\\r")
        '\t' -> append("\\t")
        '\b' -> append("\\b")
        '\u000c' -> append("\\f")
        else -> if (c < ' ') append("\\u" + c.code.toString(16).padStart(4, '0')) else append(c)
    }
    append('"')
}

internal fun sha256(value: String): String =
    MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        .joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }

internal fun communicationLink(raw: String): CommunicationLink? {
    if (raw.length !in 1..2048 || !raw.safePublic() || raw.any { it.isWhitespace() || it == '\\' }) return null
    val uri = try { URI(raw) } catch (_: Exception) { return null }
    val host = uri.host?.lowercase() ?: return null
    if (uri.scheme != "https" || uri.rawUserInfo != null || uri.port != -1 ||
        uri.rawQuery != null || uri.rawFragment != null || '%' in uri.rawPath.orEmpty() ||
        !host.matches(Regex("""[a-z0-9.-]+\.[a-z]{2,63}""")) || host.contains("..") ||
        host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost") ||
        host.endsWith(".lan") || host.endsWith(".home") || host.contains("xn--")) return null
    return CommunicationLink(host, raw)
}
