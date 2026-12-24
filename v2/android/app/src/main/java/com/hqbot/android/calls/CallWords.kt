package com.hqbot.android.calls

import java.text.Normalizer
import java.util.Locale

// Match src/shared/talk.ts. These are whole utterances, never substrings of a request.
private val commands = setOf(
    "stop", "stop listening", "stop it", "stop please", "please stop", "stop stop", "that is all",
    "that s all", "never mind", "nevermind", "end conversation", "end the conversation", "goodbye",
    "good bye", "bye", "cancel"
)
private val wake = Regex("^(?:hey hermes|hermes|ok|okay|hey) ")
private val separators = Regex("""[\p{P}\p{Z}\s]+""")
private fun normalized(text: String) = Normalizer.normalize(text, Normalizer.Form.NFKC)
    .lowercase(Locale.ROOT).replace(separators, " ").trim()

internal fun stopCall(utterance: String): Boolean = normalized(utterance).replace(wake, "") in commands

internal fun likelyEcho(words: String, spoken: String): Boolean {
    if (spoken.isBlank()) return false
    val heard = normalized(words)
    val played = normalized(spoken)
    return heard.isNotBlank() && (heard == played ||
        heard.length >= 12 && " $played ".contains(" $heard "))
}

private val privateWords = Regex(
    """(?i)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:|""" +
        """\b(?:bearer|basic)\s+[-\w./+=~]{5,}|\b(?:sk-|github_pat_|gh[pousr]_|xox[baprs]-|AKIA|AIza)[\w.-]{8,}|""" +
        """\beyJ[\w_-]{3,}\.[\w_-]{3,}\.[\w_-]{3,}|\bhttps?://[^/\s:@]+:[^/\s]*@|""" +
        """\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|secret|password|passcode|pwd|verification code|one[- ]time code|otp|pin)["']?\s*(?:is\s+|[:=]\s*)\S"""
)
private val privateTag = Regex(
    """(?i)<\s*(/?)\s*(think|thinking|reasoning|thought|reasoning_scratchpad|scratchpad|analysis)\b[^>]*>"""
)
private val hiddenLabel = Regex(
    """(?i)^\s*(?:\[(?:system|system note|internal|runtime note|hermes hq|out-of-band user message)\b|gateway message origin\b|MEDIA:|data:(?:audio|image)/)"""
)
private val silentMarker = Regex(
    """(?i)\[?(?:SILENT|NO[ _]REPLY|HEARTBEAT_OK|CRON_FAILURE|静默|沉默)]?"""
)
private val unsafeControls = Regex("""[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]""")
internal fun containsPrivateText(text: String): Boolean =
    privateWords.containsMatchIn(text) || unsafeControls.containsMatchIn(text) ||
        hiddenLabel.containsMatchIn(text) || privateTag.containsMatchIn(text)

internal fun phraseWords(raw: String): String =
    raw.replace(Regex("""[\r\n\t\u2028\u2029]+"""), " ").trim()

private fun withoutThoughts(text: String): String {
    if ('<' !in text) return text
    val open = ArrayDeque<String>()
    var offset = 0
    return buildString {
        for (token in privateTag.findAll(text)) {
            if (open.isEmpty()) append(text, offset, token.range.first)
            val name = token.groupValues[2].lowercase(Locale.ROOT)
            if (token.groupValues[1].isEmpty()) open.addLast(name)
            else if (open.lastOrNull() == name) open.removeLast()
            else return "" // Malformed delimiters must not reveal the preceding text.
            offset = token.range.last + 1
        }
        if (open.isEmpty()) append(text, offset, text.length)
    }
}

// The parent supplies public, final assistant text. Never send links, code blocks or hidden
// text on to a voice engine, or bring them into a device transcript through the speech path.
internal fun spokenWords(raw: String): String {
    if (raw.isBlank() || raw.length > 100_000) return ""
    val visible = withoutThoughts(raw).trim()
    if (visible.isBlank() || silentMarker.matches(visible)) return ""
    val prose = visible
        .replace(Regex("""(?s)(```|~~~).*?(?:\1|$)"""), " ")
        .lines().filterNot { hiddenLabel.containsMatchIn(it) }
        .joinToString("\n")
        .replace(Regex("""!?\[([^\]\n]{0,1000})]\([^)\n]*(?:\)|$)"""), "$1")
        .replace(Regex("""(?i)(?:\b[\w+.-]+://|data:\w+/)\S+"""), " ")
        .replace(Regex("""(?m)^ {0,3}(?:#{1,6}|>|[-*+])\s+"""), "")
        .replace(Regex("""\*\*|__|~~|`+"""), "")
        .replace(Regex("""\s+"""), " ").trim()
    return prose.takeUnless { it.length > 10_000 || containsPrivateText(it) || silentMarker.matches(it) }.orEmpty()
}

// Each part has a separate completion boundary. A failed request can fall back to the
// Android voice for the unplayed suffix, never to a new read of the whole message.
internal fun speechParts(text: String): List<String> = buildList {
    var offset = 0
    while (offset < text.length) {
        var end = (offset + 1600).coerceAtMost(text.length)
        if (end < text.length) {
            val space = text.lastIndexOf(' ', end - 1)
            if (space > offset + 800) end = space + 1
            if (text[end - 1].isHighSurrogate()) end--
        }
        text.substring(offset, end).trim().takeIf { it.isNotEmpty() }?.let(::add)
        offset = end
    }
}
