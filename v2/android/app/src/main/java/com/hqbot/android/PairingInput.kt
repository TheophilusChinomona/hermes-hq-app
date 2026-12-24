package com.hqbot.android

import com.hqbot.android.claw.ClawProtocol
import org.json.JSONObject
import java.net.URLDecoder
import java.util.Base64

private val gatewayLink = Regex("""(?i)^openclaw://gateway/?\?([^#\s]+)$""")
private val codeToken = Regex("""(?i)(?:oc-pair://)?[a-z0-9_=-]{20,16384}""")
private val setupFields = setOf("host", "port", "tls", "bootstrapToken", "token", "password",
    "expiresAtMs", "access", "tlsFingerprint")

private fun linkField(raw: String) = URLDecoder.decode(raw.replace("+", "%2B"), "UTF-8")

private fun setupFromLink(query: String): JSONObject {
    val result = JSONObject()
    for (item in query.split('&')) {
        require('=' in item)
        val key = linkField(item.substringBefore('='))
        require(key in setupFields && !result.has(key))
        val value = linkField(item.substringAfter('='))
        require('\uFFFD' !in value && value.none(Char::isISOControl))
        when (key) {
            "port", "expiresAtMs" -> result.put(key, value.toLong())
            "tls" -> result.put(key, value.lowercase() in setOf("1", "yes", "true"))
            else -> result.put(key, value)
        }
    }
    require(result.opt("tls") == true)
    return result
}

internal fun decodeSetupPayload(text: String): JSONObject {
    val cleaned = text.trim().replaceFirst(Regex("^oc-pair://", RegexOption.IGNORE_CASE), "")
    require(cleaned.length in 1..16_384)
    val json = if (cleaned.startsWith("{")) cleaned else {
        val bytes = Base64.getUrlDecoder().decode(cleaned.replace('+', '-').replace('/', '_'))
        try { bytes.decodeToString(throwOnInvalidSequence = true) } finally { bytes.fill(0) }
    }
    return ClawProtocol.decode(json)
}

/** Accept a pairing link or the setup line in a copied /pair qr reply. Never
 * combine an address from surrounding prose with a code from another source. */
internal fun setupPayload(input: String): JSONObject {
    require(input.length in 1..16_384)
    val text = input.trim()
    val link = gatewayLink.matchEntire(text)
    if (link != null) return setupFromLink(link.groupValues[1])
    if (text.startsWith('{') || text.none(Char::isWhitespace)) return decodeSetupPayload(text)
    val candidates = text.split(Regex("""\s+""")).asSequence().map {
        it.trim('\u0060', '\'', '"', '“', '”', '‘', '’', '(', ')', '[', ']', '{', '}', '<', '>', '.', ',', ';', ':')
    }.filter(codeToken::matches).distinct().take(12).mapNotNull { raw ->
        runCatching { decodeSetupPayload(raw) }.getOrNull()?.takeIf {
            it.has("setupCode") || it.has("url") || it.has("host")
        }
    }.take(2).toList()
    require(candidates.size == 1)
    return candidates.single()
}

internal fun setupHost(raw: String): String {
    val host = if (raw.startsWith('[') && raw.endsWith(']')) raw.drop(1).dropLast(1) else raw
    require(host.isNotBlank() && host.length <= 253 &&
        host.none { it.isWhitespace() || it.isISOControl() || it in "/\\?#@[]%" })
    return if (':' in host) "[$host]" else host
}
