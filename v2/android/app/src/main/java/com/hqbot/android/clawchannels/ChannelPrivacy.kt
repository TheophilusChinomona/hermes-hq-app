package com.hqbot.android.clawchannels

import java.text.Normalizer
import org.json.JSONObject

private val hiddenFlags = listOf(
    "sensitive", "isSensitive", "private", "isPrivate", "hidden", "isHidden", "protected", "isProtected",
    "redacted", "isRedacted", "masked", "isMasked", "withheld", "isWithheld", "isSecret", "internal",
    "isInternal", "confidential", "isConfidential", "doNotShare", "writeOnly",
)
private val hiddenKinds = setOf(
    "private", "sensitive", "hidden", "secret", "redacted", "masked", "withheld", "protected", "restricted",
    "confidential", "nonpublic", "non-public", "internal", "password", "credential",
)

internal fun JSONObject.visible(): Boolean =
    opt("secret") != true && hiddenFlags.none { !isNull(it) && opt(it) != false } &&
        listOf("public", "visible", "canView").none { !isNull(it) && opt(it) != true } &&
        listOf("classification", "visibility", "sensitivity", "format", "kind", "type").none {
            (opt(it) as? String)?.trim()?.lowercase() in hiddenKinds
        }

internal fun JSONObject.publicObject(key: String): JSONObject? =
    optJSONObject(key)?.takeIf { it.visible() }

private val identifier = Regex("[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}")
private val labelChars = Regex("""[\p{L}\p{M}\p{N} _'’-]+""")
private val privateText = Regex(
    """(?i)(?:pass(?:word|phrase|wd)|token|bearer|auth(?:orization)?|credential|cookie|secret|redacted|""" +
        """hidden|private|confidential|withheld|__openclaw|(?:api|client|access|public|signing|ssh)[ _-]?key|""" +
        """(?:login|pairing|setup|verification|recovery)[ _-]?code|-----BEGIN|""" +
        """(?:^|[ _-])(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|eyj|akia|aiza|glpat-|gsk_)[a-z0-9_-]{4,}|""" +
        """[a-z0-9_-]{32,}|[a-f0-9]{24,})""",
)
private val reserved = setOf("constructor", "prototype", "__proto__", "defaults", "tostring", "valueof")
private fun safeText(text: String) = text.count { it.isDigit() } < 7 && !privateText.containsMatchIn(text)

// A channel ID is also one literal schema path segment. Never trim, normalize, truncate,
// interpolate an address or accept a path separator in a request target.
internal fun channelKey(value: Any?): String? = (value as? String)?.takeIf {
    identifier.matches(it) && it.lowercase() !in reserved && safeText(it)
}

internal fun publicLabel(value: Any?): String? {
    val raw = (value as? String)?.takeIf { it.length in 1..64 } ?: return null
    val text = Normalizer.normalize(raw, Normalizer.Form.NFKC).trim(' ')
    return text.takeIf { it.length in 1..64 && labelChars.matches(it) && it.any(Char::isLetter) && safeText(it) }
}

internal fun connectionMode(raw: Any?): String? = when (raw) {
    "polling" -> "Polling"
    "webhook" -> "Webhook"
    "socket" -> "Socket"
    "http" -> "HTTP"
    "websocket" -> "WebSocket"
    "bridge" -> "Bridge"
    "auto" -> "Automatic"
    else -> null
}

internal fun messagePolicy(raw: Any?): String? = when (raw) {
    "pairing" -> "Pairing required"
    "allowlist" -> "Allowlist"
    "open" -> "Open"
    "disabled" -> "Disabled"
    else -> null
}
