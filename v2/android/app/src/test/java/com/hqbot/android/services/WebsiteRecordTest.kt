package com.hqbot.android.services

import com.hqbot.android.HqApi
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class WebsiteRecordTest {
    private val website = "https://shop.example.test"
    private val empty = VaultView(emptyList(), emptyList())
    private val fields = mapOf("identifier" to "fiction@example.test", "password" to "fictional-example")

    @Test fun scopesToOneCompleteHttpsOrigin() {
        assertEquals(website, vaultWebsite("https://SHOP.EXAMPLE.TEST:443/"))
        assertEquals(website + ":8443", vaultWebsite(website + ":8443"))
        for (bad in listOf("", "http://shop.example.test", "https://*.example.test", website + "/checkout",
            website + "?order", website + "#part", website + ".", website + ":", "https://guest@shop.example.test")) {
            assertNull(bad, vaultWebsite(bad))
        }
    }

    @Test fun labelCannotBePrivateOrAReplayOfAnExistingItem() = runBlocking {
        val api = ServiceStub(demo = true)
        val gateway = ServiceGateway({ api }, "garden", FictionalServices(api.profiles, api.profile))
        val view = gateway.vault()
        for (name in listOf("", "example@example.test", "1234 5678 1234", view.items.first().label.uppercase()))
            assertNotNull(WebsiteRecord(VaultKind.Login, name, website).problemWith(view))
        assertNull(WebsiteRecord(VaultKind.Login, "Workshop", website).problemWith(view))
    }

    @Test fun sampleCanAddAndRemoveEveryKindWithoutEnteringRealDetails() = runBlocking {
        val api = ServiceStub(demo = true)
        val demo = FictionalServices(api.profiles, api.profile)
        val gateway = ServiceGateway({ api }, "garden", demo)
        val other = ServiceGateway({ api }, "default", demo)
        val initial = other.vault()
        for (kind in VaultKind.entries) {
            val before = gateway.vault()
            val entry = WebsiteRecord(kind, "Test " + kind.title, website)
            entry.save(gateway, before, emptyMap())
            refused { entry.save(gateway, before, emptyMap()) }
            val after = gateway.vault()
            val row = after.items.single { it.label == entry.label }
            assertEquals(kind.wire, row.kind)
            assertEquals(website, row.origin)
            assertEquals(listOf(website), row.allowed)
            assertEquals(initial, other.vault())
            gateway.editVaultItem(after, row, null)
            assertEquals(before, gateway.vault())
        }
        refused { WebsiteRecord(VaultKind.Login, "Test", website).save(gateway, gateway.vault(), fields) }
        assertTrue(api.calls.isEmpty())
    }

    @Test fun unsupportedFieldsOrMissingFieldsNeverContactAGateway() = runBlocking {
        val api = ServiceStub()
        val gateway = ServiceGateway({ api }, "garden")
        for (bad in listOf(fields - "password", fields + ("origin" to "other"), fields + ("identifier" to " "))) {
            refused { WebsiteRecord(VaultKind.Login, "Test", website).save(gateway, empty, bad) }
        }
        for (kind in VaultKind.entries) refused {
            WebsiteRecord(kind, "Test", website).save(gateway, empty, emptyMap())
        }
        refused { WebsiteRecord(VaultKind.Login, "fictional-example", website).save(gateway, empty, fields) }
        assertTrue(api.calls.isEmpty())
    }

    @Test fun readOnlyAndReplacedConnectionsCannotAddToTheVault() = runBlocking {
        val api = ServiceStub()
        val readonly = object : HqApi by api { override val readOnly = true }
        var live: HqApi = api
        val gateway = ServiceGateway({ live }, "garden")
        live = ServiceStub()
        for (g in listOf(gateway, ServiceGateway({ readonly }, "garden"))) {
            refused { WebsiteRecord(VaultKind.Login, "Test", website).save(g, empty, fields) }
        }
        assertTrue(api.calls.isEmpty())
    }

    @Test fun renamingUsesTheReviewedRevisionAndVerifiesFreshMetadata() = runBlocking {
        for (next in listOf(6, 5, 4, null)) {
            val api = ServiceStub()
            val item = obj("id" to "local-item", "kind" to "login", "origin" to website, "revision" to 5,
                "label" to "Old label")
            api.reply = { call ->
                when (call.operation) {
                    "vault.sources" -> obj("sources" to emptyList<String>())
                    "vault.list" -> obj("items" to listOf(item))
                    "vault.update" -> {
                        val params = requireNotNull(call.body)
                        assertEquals(5L, params.getLong("expected_revision"))
                        assertEquals("garden", call.target)
                        item.put("label", params.getString("label")).put("revision", next)
                        obj("id" to item.id("id"))
                    }
                    else -> error("Unexpected method")
                }
            }
            val gateway = ServiceGateway({ api }, "garden")
            val view = gateway.vault()
            if (next == 6) gateway.editVaultItem(view, view.items.single(), "Test")
            else refused { gateway.editVaultItem(view, view.items.single(), "Test") }
            assertEquals(1, api.calls.count { it.operation == "vault.update" })
        }
    }

    @Test fun changedOrInvalidRevisionNeverDispatchesAnUpdate() = runBlocking {
        val api = ServiceStub()
        val item = obj("id" to "local-item", "kind" to "login", "origin" to website, "revision" to 5, "label" to "Old")
        api.reply = { call ->
            when (call.operation) {
                "vault.sources" -> obj("sources" to emptyList<String>())
                "vault.list" -> obj("items" to listOf(item))
                else -> error("Unexpected method")
            }
        }
        val gateway = ServiceGateway({ api }, "garden")
        val view = gateway.vault()
        item.put("revision", 6)
        refused { gateway.editVaultItem(view, view.items.single(), "Test") }
        for (invalid in listOf(3.5, -1, 9007199254740992L, "5", JSONObject.NULL)) {
            item.put("revision", invalid)
            assertFalse(gateway.vault().items.single().editable)
            refused { gateway.rpc("vault.update", obj("id" to "local-item", "label" to "Test", "expected_revision" to invalid)) }
        }
    }

    private fun fixture(write: (JSONObject) -> JSONObject) = ServiceStub().apply {
        var added = false
        reply = { call ->
            assertEquals("garden", call.target)
            when (call.operation) {
                "vault.sources" -> obj("sources" to emptyList<String>())
                "vault.list" -> obj("items" to if (!added) emptyList<JSONObject>() else
                    listOf(obj("id" to "new", "kind" to "login", "origin" to website, "label" to "Test", "backend" to "local")))
                "vault.add" -> {
                    added = true
                    write(requireNotNull(call.body))
                }
                else -> error("Unexpected method")
            }
        }
    }

    @Test fun onlyTheScopedWriteReceivesThePrivateValuesAndTheResultIsVerified() = runBlocking {
        val api = fixture { body ->
            val secret = body.nested("secret")
            assertEquals("email", secret.id("identifier_type"))
            assertEquals("fictional-example", secret.raw("password"))
            assertEquals(website, body.raw("origin"))
            obj("id" to "new")
        }
        val gateway = ServiceGateway({ api }, "garden")
        val entry = WebsiteRecord(VaultKind.Login, "Test", website)
        entry.save(gateway, empty, fields)
        assertEquals(listOf("vault.sources", "vault.list", "vault.add", "vault.sources", "vault.list"),
            api.calls.map { it.operation })
        assertFalse(api.calls.any { it.body!!.has("secret") })
        assertFalse(entry.toString().contains("Test"))
    }

    @Test fun interruptedOrMismatchedReceiptIsNeverResent() = runBlocking {
        for (fail in listOf(true, false)) {
            val api = fixture {
                if (fail) throw IOException("fictional private reason")
                obj("id" to "unexpected")
            }
            val gateway = ServiceGateway({ api }, "garden")
            val entry = WebsiteRecord(VaultKind.Login, "Test", website)
            repeat(2) {
                val failure = runCatching { entry.save(gateway, empty, fields) }.exceptionOrNull()
                assertTrue(failure is ServiceProblem)
                assertFalse(failure.toString().contains("private reason"))
            }
            assertEquals(1, api.calls.count { it.operation == "vault.add" })
            assertFalse(api.calls.any { it.body!!.has("secret") })
        }
    }
}
