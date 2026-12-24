package com.hqbot.android.shoppingsetup

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONObject

// Browser addresses may carry short-lived sign-in parameters. They never enter Compose
// state, SavedState, diagnostics, error text, test tags or the clipboard.
internal class ProviderPage private constructor(
    val host: String,
    private val address: String,
    val phrase: String? = null,
) {
    fun launch(open: (String) -> Unit) = open(address)

    fun matches(other: ProviderPage?) =
        other != null && address == other.address && phrase == other.phrase

    companion object {
        // Only the device routes in the pinned Link setup fixtures. In particular, never
        // accept a payment request, another Link subdomain, or a caller-supplied redirect.
        private val device = Regex(
            "https://(app\\.link\\.com|link\\.com)/device(?:/setup)?/?(?:\\?code=[A-Za-z0-9_-]{1,256})?"
        )
        private val words = Regex("[A-Za-z]{1,24}(?:[ -][A-Za-z]{1,24}){1,9}")

        fun link(address: String?, phrase: String?): ProviderPage? {
            if (address == null || address.length > 512 || phrase == null || phrase.length > 160 ||
                !words.matches(phrase)
            ) return null
            val verified = device.matchEntire(address) ?: return null
            return ProviderPage(verified.groupValues[1], address, phrase)
        }

        // The native default management destination is fixed. No wallet-supplied URL,
        // payment method, or extra gateway mutation is needed to open the provider's settings.
        val settings = ProviderPage("app.link.com", "https://app.link.com/settings/payment-methods")

        private val keys = setOf(
            "client_id", "response_type", "scope", "state", "code_challenge",
            "code_challenge_method", "redirect_uri",
        )
        private val safeState = Regex("[A-Za-z0-9._~-]{1,1024}")
        private val challenge = Regex("[A-Za-z0-9_-]{43}")
        private val providerPath = Regex("(?:oauth2?/)?authorize")
        private val callbackPath = Regex("(?:oauth2?/)?callback")

        // Use only an authorization URL actually supplied by a dashboard flow on the
        // registered Shop origin. Never substitute the desktop loopback redirect or guess
        // another sign-in domain. Other deployments must finish in HQ on the gateway.
        fun shop(address: String?): ProviderPage? {
            if (address == null || address.length > 4096 || !address.startsWith(SHOP_ROOT) ||
                address.any { it !in '!'..'~' || it == '\\' || it == '#' } ||
                !providerPath.matches(address.removePrefix(SHOP_ROOT).substringBefore('?'))
            ) return null
            val url = address.toHttpUrlOrNull() ?: return null
            if (url.queryParameterNames.any { key ->
                    key !in keys || url.queryParameterValues(key).size != 1
                } ||
                url.queryParameter("client_id") != SHOP_CLIENT ||
                url.queryParameter("scope") != "personal_agent" ||
                url.queryParameter("response_type") != "code" ||
                !safeState.matches(url.queryParameter("state").orEmpty())
            ) return null
            if ("code_challenge" in url.queryParameterNames ||
                "code_challenge_method" in url.queryParameterNames
            ) {
                if (url.queryParameter("code_challenge_method") != "S256" ||
                    !challenge.matches(url.queryParameter("code_challenge").orEmpty())
                ) return null
            }
            if ("redirect_uri" in url.queryParameterNames) {
                val redirect = url.queryParameter("redirect_uri") ?: return null
                if (!redirect.startsWith(SHOP_ROOT) ||
                    !callbackPath.matches(redirect.removePrefix(SHOP_ROOT))
                ) return null
            }
            return ProviderPage(url.host, address)
        }
    }
}

internal enum class Stage {
    Installing, Configuring, Authorize, Waiting, Blocked, Done, Failed, Cancelled,
}

internal class SetupStep(val id: String, val stage: Stage, val page: ProviderPage? = null)

private val identifier = Regex("[A-Za-z0-9_-]{1,160}")

private fun verifiedId(value: Any?, expected: String?): String {
    val id = value as? String ?: throw InvalidReply()
    valid(identifier.matches(id) && (expected == null || id == expected))
    return id
}

internal fun linkStep(reply: JSONObject, expected: String? = null): SetupStep {
    val id = verifiedId(reply.confirmed().opt("job"), expected)
    val stage = when (reply.opt("state")) {
        "installing" -> Stage.Installing
        "configuring" -> Stage.Configuring
        "authorize" -> {
            val page = ProviderPage.link(
                reply.opt("verification_url") as? String,
                reply.opt("phrase") as? String,
            )
            return SetupStep(id, if (page == null) Stage.Blocked else Stage.Authorize, page)
        }
        "done" -> Stage.Done
        "failed" -> Stage.Failed
        else -> throw InvalidReply()
    }
    return SetupStep(id, stage)
}

// HermesKit's McpDashboardOAuthFlow is the profile-scoped, gateway-managed REST flow.
// The native mcp.servers.oauth.start variant needs a listener that this host doesn't supply.
internal fun shopStep(reply: JSONObject, previous: SetupStep? = null): SetupStep {
    reply.confirmed()
    val id = verifiedId(if (reply.has("flow_id")) reply.opt("flow_id") else reply.opt("id"), previous?.id)
    if (reply.has("id")) valid(reply.opt("id") == id)
    val stage = when (reply.opt("status")) {
        "authorization_required", "pending" -> {
            val hasAddress = reply.has("authorization_url") || reply.has("auth_url")
            val address = if (reply.has("authorization_url")) reply.opt("authorization_url") else reply.opt("auth_url")
            val page = when {
                !hasAddress -> previous?.page
                reply.has("auth_url") && reply.opt("auth_url") != address -> null
                else -> ProviderPage.shop(address as? String)
            }
            val next = when {
                page != null -> Stage.Authorize
                hasAddress || reply.opt("status") == "authorization_required" || previous?.stage == Stage.Blocked ->
                    Stage.Blocked
                else -> Stage.Waiting
            }
            return SetupStep(id, next, page)
        }
        "completed" -> Stage.Done
        "cancelled" -> Stage.Cancelled
        "failed", "error" -> Stage.Failed
        else -> throw InvalidReply()
    }
    return SetupStep(id, stage)
}
