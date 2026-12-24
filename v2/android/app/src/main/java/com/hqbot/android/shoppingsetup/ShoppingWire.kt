package com.hqbot.android.shoppingsetup

import org.json.JSONArray
import org.json.JSONObject

internal const val DEFAULT_BOT = "default"
internal const val LINK_ROOT = "/api/plugins/hermes-hq-push/vault/link"
internal const val SHOP_ROOT = "https://mcp.shop.com/"
internal const val SHOP_FLOWS = "/api/mcp/oauth/flows/"

// Public, pre-registered connector configuration from McpCatalog.builtInConfig and McpAccounts.
internal const val SHOP_CLIENT = "5c733ab2-1903-400a-891e-7ba20c09e2a3"
internal fun shopConfig(): JSONObject = JSONObject()
    .put("url", SHOP_ROOT)
    .put("auth", "oauth")
    .put("protocol", "stateless")
    .put("oauth", JSONObject()
        .put("client_id", SHOP_CLIENT)
        .put("scope", "personal_agent")
        .put("redirect_port", 12345))
    .put("enabled", true)

internal enum class Provider(val title: String, val tag: String) {
    Link("Stripe Link", "shopping.link"),
    Shop("Shop Pay", "shopping.shop-pay"),
}

internal enum class Change(val provider: Provider, val tag: String) {
    Connect(Provider.Link, "connect"),
    Repair(Provider.Link, "repair"),
    Reconnect(Provider.Link, "reconnect"),
    Manage(Provider.Link, "settings"),
    Disconnect(Provider.Link, "disconnect"),
    Install(Provider.Shop, "install"),
    SignIn(Provider.Shop, "sign-in"),
    SignInAgain(Provider.Shop, "reconnect"),
    Enable(Provider.Shop, "enable"),
    Disable(Provider.Shop, "disable"),
    Remove(Provider.Shop, "disconnect"),
}

internal sealed interface Connection {
    val actions: List<Change>
}

// Keep just the flags needed for review and comparison. Do not read wallet contents or identity hints.
internal data class LinkStatus(
    val supported: Boolean,
    val signedIn: Boolean = false,
    val installed: Boolean = false,
    val canInstall: Boolean = false,
    val configured: Boolean = false,
    val pluginEnabled: Boolean = false,
) : Connection {
    val canStart get() = installed || canInstall
    val needsRepair get() = signedIn && (!installed || !configured || !pluginEnabled)

    override val actions: List<Change>
        get() = buildList {
            if (!supported) return@buildList
            if (!signedIn) {
                if (canStart) add(Change.Connect)
            } else {
                if (canStart) add(if (needsRepair) Change.Repair else Change.Reconnect)
                add(Change.Manage)
                add(Change.Disconnect)
            }
        }
}

internal data object ShopMissing : Connection {
    override val actions = listOf(Change.Install)
}

internal data object ShopConflict : Connection {
    override val actions = emptyList<Change>()
}

internal enum class Health { Available, Failed, Unknown }

internal data class ShopServer(
    val name: String,
    val enabled: Boolean,
    val signedIn: Boolean,
    val configurable: Boolean,
    val health: Health,
) : Connection {
    val verified get() = enabled && signedIn && health == Health.Available

    override val actions: List<Change>
        get() = buildList {
            if (!configurable) return@buildList
            if (enabled) {
                add(if (signedIn) Change.SignInAgain else Change.SignIn)
                add(Change.Disable)
            } else {
                add(Change.Enable)
            }
            add(Change.Remove)
        }

    override fun toString() = "ShopServer(enabled=$enabled, signedIn=$signedIn, health=$health)"
}

internal class InvalidReply : Exception()
internal fun valid(condition: Boolean) {
    if (!condition) throw InvalidReply()
}

internal fun JSONObject.confirmed(): JSONObject {
    valid(!has("ok") || opt("ok") == true)
    valid(!has("error") || isNull("error") || opt("error") == "")
    valid(!has("profile") || opt("profile") == DEFAULT_BOT)
    return this
}

private fun JSONObject.flag(key: String, default: Boolean? = null): Boolean {
    if (!has(key) && default != null) return default
    return opt(key) as? Boolean ?: throw InvalidReply()
}

internal fun readLink(reply: JSONObject): LinkStatus {
    val data = reply.confirmed()
    if (!data.flag("supported")) return LinkStatus(supported = false)
    return LinkStatus(
        supported = true,
        signedIn = data.flag("authenticated"),
        installed = data.flag("cli_installed", false),
        canInstall = data.flag("can_install", false),
        configured = data.flag("mcp_configured", false),
        pluginEnabled = data.flag("plugin_enabled", false),
    )
}

private val editableName = Regex("[A-Za-z0-9_][A-Za-z0-9_.-]{0,199}")

private fun JSONObject.servers(): JSONArray =
    confirmed().optJSONArray("servers") ?: throw InvalidReply()

// Names alone never identify a provider. Preserve a legitimate alias but do not mutate an
// ambiguous, plugin-managed, or custom-auth connector. No config or headers leave this codec.
internal fun readShop(reply: JSONObject, removedName: String? = null): Connection {
    val rows = reply.servers()
    var matched: ShopServer? = null
    val names = mutableSetOf<String>()
    for (i in 0 until rows.length()) {
        val row = rows.optJSONObject(i) ?: throw InvalidReply()
        val name = row.opt("name") as? String ?: throw InvalidReply()
        valid(name.isNotBlank() && name == name.trim())
        val key = name.lowercase()
        if (removedName != null && name.equals(removedName, ignoreCase = true)) return ShopConflict
        if (!names.add(key)) return ShopConflict
        val url = row.opt("url") as? String
        if (url != SHOP_ROOT && url != SHOP_ROOT.dropLast(1)) {
            if (key == "shop" || key == "shop_pay") return ShopConflict
            continue
        }
        if (matched != null) return ShopConflict
        val auth = row.opt("auth")
        val headers = row.optJSONObject("headers")
        val noHeaders = row.isNull("headers") || (headers != null && headers.length() == 0)
        val oauth = row.optJSONObject("oauth")
        if (!row.isNull("oauth") && (oauth == null ||
            (oauth.has("client_id") && oauth.opt("client_id") != SHOP_CLIENT) ||
            (oauth.has("scope") && oauth.opt("scope") != "personal_agent") ||
            (oauth.has("redirect_port") && oauth.opt("redirect_port") != 12345))
        ) return ShopConflict
        if ((!row.isNull("auth") && auth != "oauth" && auth != "") || !noHeaders ||
            (!row.isNull("transport") && row.opt("transport") != "http") ||
            (!row.isNull("protocol") && row.opt("protocol") != "stateless") ||
            (!row.isNull("command") && row.opt("command") != "")
        ) return ShopConflict
        matched = ShopServer(
            name = name,
            enabled = row.flag("enabled"),
            signedIn = row.flag("oauth_tokens_present", false),
            configurable = row.opt("source") == "config" && editableName.matches(name) &&
                row.isNull("plugin"),
            health = healthOf(row.opt("status")),
        )
    }
    return matched ?: ShopMissing
}

private fun healthOf(status: Any?): Health = when (status) {
    "failed" -> Health.Failed
    "connected" -> Health.Available
    else -> Health.Unknown
}

internal fun readShopHealth(reply: JSONObject, name: String): Health {
    val rows = reply.servers()
    var result: Health? = null
    for (i in 0 until rows.length()) {
        val row = rows.optJSONObject(i) ?: throw InvalidReply()
        if (row.opt("name") != name) continue
        valid(result == null)
        result = healthOf(row.opt("status"))
    }
    return result ?: Health.Unknown
}
