package com.hqbot.android.suggestions

import java.security.MessageDigest
import java.util.Locale

private val validCardPattern = Regex("[a-zA-Z0-9_-]{1,64}")
private val reservedIds = setOf(
    "__proto__", "constructor", "toString", "toLocaleString", "valueOf", "hasOwnProperty",
    "isPrototypeOf", "propertyIsEnumerable", "__defineGetter__", "__defineSetter__",
    "__lookupGetter__", "__lookupSetter__",
)

internal fun validCardId(id: String) = id !in reservedIds && validCardPattern.matches(id)

internal fun String.scalarPrefix(count: Int): String =
    if (length <= count || codePointCount(0, length) <= count) this else substring(0, offsetByCodePoints(0, count))

// Python's str.split() also treats the unit separators and NEL as whitespace.
internal fun collapse(value: String): String = buildString(value.length) {
    var gap = false
    for (c in value) {
        if (c.isWhitespace() || c == '\u0085' || c in '\u001c'..'\u001f') {
            gap = isNotEmpty()
        } else {
            if (gap) append(' ')
            append(c)
            gap = false
        }
    }
}

internal fun digest(value: String, bytes: Int): String {
    val hash = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
    val digits = "0123456789abcdef"
    return buildString(bytes * 2) {
        for (i in 0 until bytes) {
            val b = hash[i].toInt() and 255
            append(digits[b ushr 4])
            append(digits[b and 15])
        }
    }
}

/** Only for matching the plugin's 0.5 result with a single proposal. Never issues an ID. */
internal fun proposedId(title: String, pitch: String): String =
    "pt-" + digest(collapse(title).lowercase(Locale.ROOT) + "\n" + collapse(pitch).lowercase(Locale.ROOT), 5)

private val privateText = Regex(
    """(?i)\[Hermes HQ\b|\[Proactivity\b|<\s*/?(?:analysis|thinking|think|system|memory-context)\b|""" +
        """\b(?:authorization|cookie|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|secret)\s*[:=]|""" +
        """\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|""" +
        """\bhttps?://[^/\s:@]+:[^/\s]*@|\b(?:sk-|github_pat_|gh[pousr]_|xox[baprs]-)[\w.-]{8,}""",
)
private val unsafeControls = Regex("""[\u0000-\u0008\u000e-\u001b\u007f-\u0084\u0086-\u009f\u202a-\u202e\u2066-\u2069]""")

internal fun safeWords(text: String): Boolean {
    if (text.length > 24_000 || unsafeControls.containsMatchIn(text) || privateText.containsMatchIn(text)) return false
    var i = 0
    while (i < text.length) {
        val c = text[i++]
        if (c.isHighSurrogate()) {
            if (i == text.length || !text[i++].isLowSurrogate()) return false
        } else if (c.isLowSurrogate()) return false
    }
    return true
}

internal fun startText(task: SuggestedTask): String = buildString {
    require(validCardId(task.id))
    append("[Hermes HQ proactive ").append(task.id).append(": start]\n").append(task.title)
    val plan = task.planPreview
    if (plan.isNotEmpty()) append("\n[Plan: ").append(plan).append(']')
}

// Match the desktop's ordinary card admission claim. The fields here are validated,
// single-line strings, so the only JSON quoting needed is for backslashes and quotes.
internal fun inputId(deck: SuggestionDeck, task: SuggestedTask): String {
    fun quote(s: String): String = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"")
        .replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t") + "\""
    val fields = listOf(deck.scope.profile, requireNotNull(deck.scope.runtimeSessionId), deck.key, task.id, "start", "")
    val claim = fields.joinToString(",", "[", ",0,") { quote(it) } + quote(startText(task)) + "]"
    return "card-" + digest(claim, 16)
}

data class SuggestionMark(val id: String, val started: Boolean, val label: String)
data class CheckInLine(val job: String, val sender: String, val words: String)

/** Use only on public user/queue text or an already classified scheduled delivery. */
object SuggestionText {
    private val header = Regex("""^\[Hermes HQ proactive ([a-zA-Z0-9_-]{1,64}): (start|hide)\]$""")

    /** Show this label in bubbles and previews. Never show the action header or [Plan] line. */
    fun mark(text: String): SuggestionMark? {
        val trimmed = text.trimStart()
        val match = header.matchEntire(trimmed.substringBefore('\n').trimEnd()) ?: return null
        val id = match.groupValues[1]
        if (!validCardId(id)) return null
        val started = match.groupValues[2] == "start"
        val first = trimmed.substringAfter('\n', "").trimStart().substringBefore('\n').trim()
        val label = first.takeIf {
            it.isNotEmpty() && !it.contains("[Plan:", ignoreCase = true) && safeWords(it)
        }?.let { collapse(it).scalarPrefix(90) } ?: if (started) "Started task" else "Hidden suggestion"
        return SuggestionMark(id, started, label)
    }

    fun queued(scope: SuggestionScope, text: String): SuggestionDecision? =
        mark(text)?.takeIf { it.started }?.let { SuggestionDecision(scope, it.id, SuggestionStatus.QUEUED) }

    /** Keep the unmodified job value for matching updates. Leave unrelated reports untouched. */
    fun checkIn(job: String, body: String): CheckInLine? {
        val name = job.trim().lowercase(Locale.ROOT)
        if (name != "proactivity" && name != "proactivity midday") return null
        val words = when (body.trim().lowercase(Locale.ROOT).removePrefix("proactivity ")) {
            "check-in" -> if (name == "proactivity midday") "Midday check-in" else "Morning check-in"
            "check-in (morning)" -> "Morning check-in"
            "check-in (midday)" -> "Midday check-in"
            "check-in (manual)" -> "Check-in you asked for"
            else -> return null
        }
        return CheckInLine(job, "Proactivity", words)
    }

    private val cron = Regex(
        """^(?:\[Cron delivery: ([^\]\n]{1,160})\]|Cronjob Response: ([^\n]{1,160})|\[Cronjob "([^"\n]{1,160})" output\b[^\]\n]*\])[ \t]*\n""",
    )
    private val details = Regex("""^(?:\(job_id: [^)\n]*\)[ \t]*\n)?(?:-{3,}[ \t]*\n)?""")

    fun checkIn(delivery: String): CheckInLine? {
        if (delivery.length > 4096) return null
        val raw = delivery.trim().replace("\r\n", "\n")
        val match = cron.find(raw) ?: return null
        val job = match.groupValues.drop(1).firstOrNull { it.isNotEmpty() } ?: return null
        return checkIn(job, raw.substring(match.value.length).trimStart().replaceFirst(details, ""))
    }
}
