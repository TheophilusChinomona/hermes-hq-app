package com.hqbot.android.compare

import java.net.URI
import java.util.Locale
import org.json.JSONObject

/** Only the current card may hold the target. Never include the URL in a prompt, log or saved draft. */
internal class ApprovalPage private constructor(val provider: String, private val address: String) {
    val site: String get() = URI(address).host
    // Identify the vetted endpoint without displaying the approval identifier or any query.
    val destination: String get() = site + when {
        provider == "Link" -> "/activity/approve/…"
        URI(address).path.startsWith("/agreements/approve", ignoreCase = true) -> "/agreements/approve"
        URI(address).path.startsWith("/cgi-bin/", ignoreCase = true) -> "/cgi-bin/webscr"
        else -> "/checkoutnow"
    }
    fun checkedAddress(): String? = address.takeIf { parse(it) == this }
    override fun toString() = provider
    override fun equals(other: Any?) = other is ApprovalPage && address == other.address && provider == other.provider
    override fun hashCode() = address.hashCode()

    companion object {
        // Match the native payment approval hosts and paths before Android resolves the external intent.
        fun parse(address: String): ApprovalPage? {
            if (address.length !in 1..2048 || address.any { it !in '!'..'~' || it == '\\' }) return null
            val url = runCatching { URI(address) }.getOrNull() ?: return null
            if (url.scheme != "https" || url.rawAuthority != url.host || url.host == null ||
                url.rawFragment != null || url.rawUserInfo != null || url.port != -1) return null
            val path = url.rawPath ?: return null
            if (path.contains("//") || path.split('/').any { it == "." || it == ".." } ||
                !path.matches(Regex("""/[A-Za-z0-9_./~-]+"""))) return null
            val provider = when (url.host.lowercase(Locale.ROOT)) {
                "app.link.com" -> {
                    if (url.rawQuery != null || !path.matches(Regex("""/activity/approve/[A-Za-z0-9_~-]+"""))) return null
                    "Link"
                }
                "www.paypal.com" -> {
                    val route = path.lowercase(Locale.ROOT)
                    if (route != "/cgi-bin/webscr" && listOf("/checkoutnow", "/agreements/approve")
                            .none { route == it || route.startsWith("$it/") }) return null
                    // Payment identifiers stay opaque and are never rendered. Do not forward
                    // nested destinations, credentials, redirects or conflicting parameters.
                    val query = url.rawQuery
                    if (query != null) {
                        val fields = query.split('&')
                        val allowed = when {
                            route == "/cgi-bin/webscr" -> setOf("cmd", "token", "ba_token")
                            route.startsWith("/agreements/approve") -> setOf("ba_token", "token")
                            else -> setOf("token")
                        }
                        if (fields.any { !it.matches(Regex("""[a-z_]+=[A-Za-z0-9._~-]+""")) ||
                                it.substringBefore('=') !in allowed ||
                                it.startsWith("cmd=") && it != "cmd=_express-checkout" } ||
                            fields.count { !it.startsWith("cmd=") } != 1 || fields.size > 2) return null
                    }
                    "PayPal"
                }
                else -> return null
            }
            return ApprovalPage(provider, address)
        }

        fun read(order: JSONObject): ApprovalPage? {
            val supplied = listOf("approve_url", "approveUrl").filter { order.has(it) }
            return supplied.singleOrNull()?.let { order.opt(it) as? String }?.let(::parse)
        }
    }
}
