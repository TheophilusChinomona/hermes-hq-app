package com.hqbot.android.shoppingsetup

import org.json.JSONArray
import org.json.JSONObject

// Scoped to a single demo screen. No host API, intents, storage, clock jobs or browser.
internal class FictionalShopping : ShoppingGateway {
    private var linkConnected = false
    private var linkInstalled = false
    private var linkPhase: String? = null
    private var shopInstalled = true
    private var shopEnabled = true
    private var shopConnected = true
    private var shopPhase: String? = null

    fun finishSignIn(provider: Provider, fail: Boolean) {
        when (provider) {
            Provider.Link -> {
                valid(linkPhase == "authorize")
                linkPhase = if (fail) "failed" else "done"
            }
            Provider.Shop -> {
                valid(shopPhase == "authorization_required")
                shopPhase = if (fail) "failed" else "completed"
            }
        }
    }

    fun discard(provider: Provider) {
        when (provider) {
            Provider.Link -> linkPhase = null
            Provider.Shop -> shopPhase = null
        }
    }

    private fun linkStatus() = JSONObject()
        .put("supported", true)
        .put("cli_installed", linkInstalled)
        .put("can_install", true)
        .put("mcp_configured", linkInstalled)
        .put("plugin_enabled", linkInstalled)
        .put("authenticated", linkConnected)

    private fun linkProgress(): JSONObject {
        val phase = linkPhase ?: throw InvalidReply()
        val reply = JSONObject().put("job", "fictional-link").put("state", phase)
        when (phase) {
            "installing" -> linkPhase = "configuring"
            "configuring" -> linkPhase = "authorize"
            "authorize" -> reply
                .put("verification_url", "https://app.link.com/device/setup?code=demo")
                .put("phrase", "garden bench")
            "done" -> {
                linkInstalled = true
                linkConnected = true
                linkPhase = null
            }
            "failed" -> linkPhase = null
        }
        return reply
    }

    private fun shopProgress(): JSONObject {
        val phase = shopPhase ?: throw InvalidReply()
        val reply = JSONObject().put("flow_id", "fictional-shop").put("status", phase)
        when (phase) {
            "authorization_required" -> reply.put(
                "authorization_url",
                "${SHOP_ROOT}authorize?response_type=code&client_id=$SHOP_CLIENT&scope=personal_agent&state=demo",
            )
            "completed" -> {
                shopConnected = true
                shopPhase = null
            }
            "failed" -> shopPhase = null
        }
        return reply
    }

    override suspend fun request(
        path: String,
        method: String,
        body: JSONObject?,
        profile: String,
    ): JSONObject {
        valid(profile == DEFAULT_BOT)
        return when ("$method $path") {
            "GET $LINK_ROOT" -> linkStatus()
            "POST $LINK_ROOT/connect" -> {
                valid(body?.opt("client_name") == "Hermes Agent")
                linkPhase = if (linkInstalled) "authorize" else "installing"
                linkProgress()
            }
            "GET $LINK_ROOT/connect/fictional-link" -> linkProgress()
            "DELETE $LINK_ROOT" -> {
                linkConnected = false
                linkStatus()
            }
            "PUT /api/mcp/servers/shop/enabled" -> {
                valid(shopInstalled)
                shopEnabled = body?.opt("enabled") as? Boolean ?: throw InvalidReply()
                JSONObject().put("ok", true)
            }
            "POST /api/mcp/servers/shop/auth" -> {
                valid(shopInstalled && shopEnabled)
                shopPhase = "authorization_required"
                shopProgress()
            }
            "GET ${SHOP_FLOWS}fictional-shop" -> shopProgress()
            "DELETE ${SHOP_FLOWS}fictional-shop" -> {
                shopPhase = null
                JSONObject().put("ok", true).put("status", "cancelled")
            }
            else -> throw InvalidReply()
        }
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        valid(params.opt("profile") == DEFAULT_BOT)
        return when (method) {
            "mcp.servers.list", "mcp.servers.status" -> {
                val servers = JSONArray()
                if (shopInstalled) {
                    val row = JSONObject().put("name", "shop")
                    if (method == "mcp.servers.status") {
                        row.put("status", if (shopEnabled) "connected" else "disabled")
                    } else {
                        row.put("url", SHOP_ROOT).put("source", "config").put("auth", "oauth")
                            .put("enabled", shopEnabled).put("oauth_tokens_present", shopConnected)
                    }
                    servers.put(row)
                }
                JSONObject().put("servers", servers)
            }
            "mcp.servers.add" -> {
                valid(!shopInstalled && params.opt("name") == "shop")
                valid(params.optJSONObject("config")?.opt("url") == SHOP_ROOT)
                shopInstalled = true
                shopEnabled = true
                shopConnected = false
                JSONObject().put("ok", true).put("name", "shop")
            }
            "mcp.servers.remove" -> {
                valid(shopInstalled && params.opt("name") == "shop")
                shopInstalled = false
                shopConnected = false
                JSONObject().put("ok", true).put("removed", true)
            }
            else -> throw InvalidReply()
        }
    }
}
