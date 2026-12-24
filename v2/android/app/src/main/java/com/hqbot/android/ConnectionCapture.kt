package com.hqbot.android

import android.content.ClipboardManager
import android.content.Context
import org.json.JSONObject

/** Never persist a scanned setup code or put its contents in a route or toast. */
internal class ReviewedGateway(
    val address: String, private val setup: JSONObject, val expiresAt: Long?, val limited: Boolean = false,
) {
    val fingerprint get() = setup.text("tlsFingerprint")
    val temporary get() = setup.has("bootstrapToken")
    fun credentials(now: Long = timeNow()): JSONObject {
        if (expiresAt != null && expiresAt <= now)
            throw GatewayError("This setup code has expired. Request another one.")
        return JSONObject(setup.toString())
    }
    override fun toString() = "ReviewedGateway"
}

internal class GatewayInput(val address: String, val openClaw: Boolean, val review: ReviewedGateway? = null)

private val embeddedCode = Regex("""(?i)(?:^|[\s<("'“‘\x60])(?:oc-pair://|openclaw://gateway|eyJ[A-Za-z0-9_+-]{15,}|setup code\s*:)""")

internal fun resemblesCode(value: String): Boolean = value.trimStart().startsWith('{') ||
    embeddedCode.containsMatchIn(value) || value.trim().matches(Regex("""[A-Za-z0-9_+/=-]{20,}"""))

/** Selection replacement can paste a shorter value. Compare the inserted span, not the net length. */
internal fun reviewAddressEdit(previous: String, next: String): Boolean {
    if (next.length > MAX_SETUP_TEXT) return true
    if (next.any { it in "@?#" }) return true
    val start = previous.commonPrefixWith(next).length
    val end = minOf(previous.length - start, next.length - start, previous.commonSuffixWith(next).length)
    if (next.length - start - end <= 1) return false
    return resemblesCode(next) || next.contains("://") && next.any(Char::isWhitespace)
}

/** A failed structured review must never fall back to a different URL in the same message. */
internal fun captureGateway(value: String, openClaw: Boolean): GatewayInput {
    if (value.length !in 1..MAX_SETUP_TEXT) throw GatewayError(ADDRESS_HELP)
    if (resemblesCode(value)) {
        val code = parseSetupCode(value)
        return GatewayInput(code.address, true, code)
    }
    val claw = openClaw || value.trimStart().startsWith("wss://", true)
    return GatewayInput(pastedAddress(value, claw), claw)
}

private const val MAX_SETUP_TEXT = 16_384
private val linkInMessage = Regex("""(?i)(?<![A-Za-z0-9+.-])[a-z][a-z0-9+.-]*://[^\s<>"“”]+""")
private val tailnet = Regex("""(?i)(?<![a-z0-9.@-])(?:[a-z0-9-]{1,63}\.){1,10}ts\.net(?::[0-9]+)?(?![a-z0-9./?@-])""")
private const val ADDRESS_HELP = "Paste a secure gateway address without a username, password or access code."

/** Like SignInAddress.pasted, pick the address out of a setup message. Do not paste
 * arbitrary text into a visible address field, especially a token or a pairing code. */
internal fun pastedAddress(value: String, claw: Boolean): String {
    val raw = value.trim()
    if (value.length > MAX_SETUP_TEXT || raw.isEmpty() || raw.startsWith('{') || raw.startsWith('[') && "::" !in raw)
        throw GatewayError(ADDRESS_HELP)
    val found = linkInMessage.find(raw)?.value?.trimEnd('.', ',', ';', ':', '!', '?', ')', '}', '\'', '’', '*', '_', '\u0060')
    val address = if (found != null && "[" !in found) found.trimEnd(']') else found ?: tailnet.find(raw)?.value ?: raw
    if (found == null && address.count { it == '.' } == 2 && address.startsWith("eyJ"))
        throw GatewayError(ADDRESS_HELP)
    return try {
        when {
            !claw && address.startsWith("hermes://connect", ignoreCase = true) -> connectLink(address)
            address.startsWith("https://", ignoreCase = true) ||
                (claw && address.startsWith("wss://", ignoreCase = true)) -> gatewayAddress(address, claw)
            "://" !in address && address.substringBefore('/').let { host ->
                '.' in host && !host.endsWith(".") || host.startsWith("[") || host.substringBefore(':') == "localhost"
            } -> gatewayAddress(address, claw)
            else -> throw GatewayError(ADDRESS_HELP)
        }
    } catch (_: Exception) { throw GatewayError(ADDRESS_HELP) }
}

/** Read only at the user's explicit Paste action. Text-only avoids resolving a
 * clipboard URI or asking another application for access to its data. */
internal fun pasteSetupText(context: Context): String {
    val value = runCatching {
        val clip = context.getSystemService(ClipboardManager::class.java)?.primaryClip
        clip?.takeIf { it.itemCount == 1 }?.getItemAt(0)?.text?.takeIf { it.length in 1..MAX_SETUP_TEXT }?.toString()
    }.getOrNull()
    return value?.takeIf { it.isNotBlank() } ?: throw GatewayError("Copy one address or setup code, then tap Paste.")
}
