package com.hqbot.android.shoppingsetup

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class ShoppingWireTest {
    private fun reject(block: () -> Unit) {
        try {
            block()
            fail("An unverified reply was accepted")
        } catch (_: InvalidReply) {
            // Expected. Deliberately do not put response contents in assertion messages.
        }
    }

    private fun server(name: String = "shop") = JSONObject()
        .put("name", name).put("url", SHOP_ROOT).put("auth", "oauth")
        .put("source", "config").put("enabled", true).put("oauth_tokens_present", true)

    private fun list(vararg servers: JSONObject): JSONObject {
        val array = JSONArray()
        servers.forEach { array.put(it) }
        return JSONObject().put("servers", array)
    }

    @Test fun requiresTheSameSignedInAccountDefaultBotModeAndPermission() {
        val owner = ShoppingOwner("fictional", readOnly = false, demo = false)
        fun active(
            account: String = "fictional", bot: String = "default", profiles: List<String> = listOf("default"),
            locked: Boolean = false, demo: Boolean = false, current: Boolean = true,
        ) = owner.matches(account, bot, profiles, locked, demo, current)

        assertTrue(active())
        assertFalse(active(account = "other"))
        assertFalse(active(bot = "all"))
        assertFalse(active(bot = "Default"))
        assertFalse(active(profiles = emptyList()))
        assertFalse(active(locked = true))
        assertFalse(active(demo = true))
        assertFalse(active(current = false))
        assertFalse(ShoppingOwner("", false, false).matches("", "default", listOf("default"), false, false, true))
    }

    @Test fun linkRequiresExplicitSupportAndSignInFlags() {
        val body = JSONObject().put("supported", true).put("authenticated", false)
        assertTrue(readLink(body).actions.isEmpty())
        body.put("can_install", true)
        assertEquals(listOf(Change.Connect), readLink(body).actions)
        body.put("authenticated", true).put("detail", "omit-this")
        val repair = readLink(body)
        assertTrue(repair.needsRepair)
        assertTrue(Change.Repair in repair.actions)
        assertFalse(repair.toString().contains("omit-this"))
        body.put("cli_installed", true).put("plugin_enabled", true).put("mcp_configured", true)
        assertEquals(listOf(Change.Reconnect, Change.Manage, Change.Disconnect), readLink(body).actions)
        assertTrue(readLink(body.put("supported", false)).actions.isEmpty())
        reject { readLink(JSONObject()) }
        reject { readLink(JSONObject().put("supported", true)) }
        reject { readLink(body.put("supported", true).put("authenticated", "true")) }
        reject { readLink(body.put("authenticated", true).put("ok", false)) }
        reject { readLink(body.put("ok", true).put("profile", "other")) }
    }

    @Test fun shopUsesOAuthPresenceAndHealthIndependentlyOfPublicCatalogAccess() {
        assertEquals(ShopMissing, readShop(list()))
        assertEquals(listOf(Change.Install), ShopMissing.actions)
        val row = server("my-shop").put("status", "connected").put("oauth_tokens_present", false)
        val anonymous = readShop(list(row)) as ShopServer
        assertFalse(anonymous.verified)
        assertEquals(Change.SignIn, anonymous.actions.first())
        val signedIn = readShop(list(row.put("oauth_tokens_present", true))) as ShopServer
        assertTrue(signedIn.verified)
        assertEquals("my-shop", signedIn.name)
        assertEquals(Change.SignInAgain, signedIn.actions.first())
        val failed = readShopHealth(list(JSONObject().put("name", "my-shop").put("status", "failed")), "my-shop")
        assertEquals(Health.Failed, failed)
        assertFalse(signedIn.copy(health = failed).verified)
        assertEquals(Health.Unknown, readShopHealth(list(row), "other"))
        val disabled = readShop(list(row.put("enabled", false))) as ShopServer
        assertFalse(disabled.verified)
        assertEquals(listOf(Change.Enable, Change.Remove), disabled.actions)
        assertTrue(readShop(list(row.put("source", "plugin"))).actions.isEmpty())
        assertTrue(readShop(list(server("plugin/shop"))).actions.isEmpty())
        assertTrue(readShop(list(server().put("plugin", "example"))).actions.isEmpty())
    }

    @Test fun shopCannotAdoptAnUnrelatedOrAmbiguousConnector() {
        listOf(
            "http://mcp.shop.com/", "https://mcp.shop.com.example.test/", "https://other@mcp.shop.com/",
            "https://mcp.shop.com:444/", "https://mcp.shop.com/?to=another", "https://mcp.shop.com/#other",
            "https://mcp.shop.com/other", "https://mcp.shop.com/../", "https://shop.example.test/",
        ).forEach { url ->
            val conflict = readShop(list(server("SHOP_PAY").put("url", url)))
            assertEquals(ShopConflict, conflict)
            assertTrue(conflict.actions.isEmpty())
        }
        assertEquals(ShopConflict, readShop(list(server(), server("other"))))
        assertEquals(ShopConflict, readShop(list(server("alias"), server().put("url", "https://example.com/"))))
        assertEquals(ShopConflict, readShop(list(server().put("auth", "header"))))
        assertEquals(ShopConflict, readShop(list(server().put("headers", JSONObject().put("custom", "omit")))))
        assertEquals(ShopConflict, readShop(list(server().put("command", "custom"))))
        assertEquals(ShopConflict, readShop(list(server().put("transport", "stdio"))))
        assertEquals(ShopConflict, readShop(list(server().put("oauth", JSONObject().put("client_id", "other")))))
        assertEquals(ShopConflict, readShop(list(server().put("oauth", JSONObject().put("scope", "other")))))
        assertEquals(ShopConflict, readShop(list(server().put("oauth", JSONObject().put("redirect_port", 23456)))))
        assertEquals(Change.SignInAgain, readShop(list(server().put("oauth", shopConfig().getJSONObject("oauth")))).actions.first())
        assertEquals(ShopConflict, readShop(list(server("alias").put("url", "https://example.test/")), "alias"))
        reject { readShop(list(server().put("enabled", "false"))) }
        reject { readShop(JSONObject()) }
        reject { readShop(JSONObject().put("servers", JSONArray().put("malformed"))) }
        reject { readShop(list().put("ok", false)) }
        reject { readShop(list().put("error", "unavailable")) }
    }

    @Test fun installUsesOnlyThePinnedPublicConnectorConfiguration() {
        val config = shopConfig()
        assertEquals(5, config.length())
        assertEquals("https://mcp.shop.com/", config.getString("url"))
        assertEquals("oauth", config.getString("auth"))
        assertEquals("stateless", config.getString("protocol"))
        assertTrue(config.getBoolean("enabled"))
        val oauth = config.getJSONObject("oauth")
        assertEquals(3, oauth.length())
        assertEquals("5c733ab2-1903-400a-891e-7ba20c09e2a3", oauth.getString("client_id"))
        assertEquals("personal_agent", oauth.getString("scope"))
        assertEquals(12345, oauth.getInt("redirect_port"))
    }

    @Test fun linkHandoffAcceptsOnlyDeviceSetupAndNeverAnArbitraryProviderPage() {
        val device = "https://app.link.com/device/setup?code=demo"
        assertEquals("app.link.com", ProviderPage.link(device, "bright-river-stone")?.host)
        assertNotNull(ProviderPage.link("https://app.link.com/device?code=demo", "garden bench"))
        assertFalse(ProviderPage.link(device, "garden bench").toString().contains("demo"))
        listOf(
            "http://app.link.com/device", "https://test.link.com/device", "https://app.link.com.evil.test/device",
            "https://app.link.com:443/device", "https://app.link.com./device", "https://other@app.link.com/device",
            "https://app.link.com\\@example.test/device", "https://app.link.com/device#extra",
            "https://app.link.com/activity/approve/demo", "https://app.link.com/settings/payment-methods",
            "https://app.link.com/../device", "$device&code=two", "$device&access_token=omit",
            "$device%0d", "$device\n", "https://app.link.com/device?next=https://example.test",
        ).forEach { assertNull(ProviderPage.link(it, "garden bench")) }
        listOf("", "garden\nbench", "garden\u202Ebench", "https://example.test", "garden " + "a".repeat(170)).forEach {
            assertNull(ProviderPage.link(device, it))
        }
        var destination = ""
        ProviderPage.settings.launch { destination = it }
        assertEquals("https://app.link.com/settings/payment-methods", destination)
    }

    @Test fun shopBrowserRequiresAnExplicitProviderCodeFlowForTheRegisteredClient() {
        val address = "${SHOP_ROOT}oauth/authorize?client_id=$SHOP_CLIENT&state=fictional&response_type=code&scope=personal_agent"
        val page = ProviderPage.shop(address)
        assertEquals("mcp.shop.com", page?.host)
        assertFalse(page.toString().contains("fictional"))
        assertFalse(page.toString().contains(SHOP_CLIENT))
        listOf(
            address.replace("mcp.shop.com", "mcp.shop.com.example.test"),
            address.replace("mcp.shop.com", "other@mcp.shop.com"),
            address.replace("mcp.shop.com", "mcp.shop.com:9443"),
            address.replace("https", "http"),
            address.replace(SHOP_CLIENT, "wrong"),
            address.replace("response_type=code", "response_type=token"),
            address.replace("personal_agent", "unknown"),
            address.replace("oauth/authorize", "checkout"),
            address.replace("oauth/authorize", "checkout/authorize"),
            address.replace("oauth/authorize", "oauth/%2e%2e/authorize"),
            address.replace("state=fictional", "state="),
            "$address&state=duplicate", "$address&%73tate=duplicate", "$address#fragment",
            "$address&code_challenge_method=plain", "$address&token=omit", "$address&client_secret=omit",
            "$address&redirect_uri=https%3A%2F%2Fexample.test%2Fcallback",
            "$address&redirect_uri=http%3A%2F%2F127.0.0.1%3A12345%2Fcallback",
        ).forEach { assertNull(ProviderPage.shop(it)) }
    }

    @Test fun stepsBindExactIdentifiersAndDropUntrustedInstructions() {
        val job = JSONObject().put("job", "fixture").put("state", "installing")
        assertEquals(Stage.Installing, linkStep(job).stage)
        reject { linkStep(job, "wrong") }
        reject { linkStep(job.put("job", "../other")) }
        reject { linkStep(job.put("job", "x".repeat(161))) }
        reject { linkStep(job.put("job", "fixture").put("state", "mystery")) }
        val blocked = linkStep(job.put("state", "authorize").put("verification_url", "https://other.example.test/"))
        assertEquals(Stage.Blocked, blocked.stage)
        assertNull(blocked.page)
        val flow = JSONObject().put("flow_id", "demo-flow").put("status", "authorization_required")
            .put("authorization_url", "https://other.example.test/")
        val refused = shopStep(flow)
        assertEquals(Stage.Blocked, refused.stage)
        assertNull(refused.page)
        reject { shopStep(flow.put("id", "other")) }
        reject { shopStep(JSONObject().put("id", "other").put("status", "completed"), refused) }
        reject { shopStep(JSONObject().put("id", "a?profile=b").put("status", "pending")) }
        assertEquals(Stage.Done, shopStep(JSONObject().put("id", "demo-flow").put("status", "completed"), refused).stage)
    }
}
