package com.hqbot.android.services

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ProviderAndDemoTest {
    @Test fun endpointValidationBindsTheExistingAddressAndNeverResendsAStoredKey() {
        for (unsafe in listOf("http://studio.example.test", "https://name@studio.example.test", "https://studio.example.test?a=b",
            "https://studio.example.test#path", "http://localhost.example.test", "https://studio.example.test:0/")) assertNull(endpointAddress(unsafe))
        assertEquals("http://localhost:11434/v1", endpointAddress("http://localhost:11434/v1/"))
        val row = endpointsFrom(obj("endpoints" to listOf(obj("id" to "studio", "name" to "Studio", "base_url" to "https://studio.example.test",
            "model" to "sketch", "context_length" to 128000, "has_api_key" to true, "api_key" to "private-marker")))).single()
        assertFalse(row.toString().contains("private-marker"))
        val edit = EndpointDraft(row).copy(context = "")
        assertNull(edit.problemFor(row, false))
        val payload = edit.body(row, false)
        assertFalse(payload.has("api_key"))
        assertFalse(payload.getBoolean("make_default"))
        assertTrue(payload.has("context_length") && payload.isNull("context_length"))
        refused { edit.copy(url = "https://other.example.test").body(row, true) }
        refused { edit.copy(context = "-1").body(row, false) }
        refused { edit.copy(mode = "legacy").body(row, false) }
    }

    private fun ink(current: Boolean, clear: Boolean = false) = endpointsFrom(obj("endpoints" to listOf(
        obj("id" to "ink", "name" to "Ink", "base_url" to "https://ink.example.test/v1", "model" to "one",
            "models" to listOf("one"), "has_api_key" to true, "is_current" to current, "can_clear_current_key" to clear)
    ))).single()

    @Test fun sameOriginPathEditsKeepTheKeyAndVerifyManualModels() {
        val row = ink(true)
        val url = "https://INK.example.test:443/archive/v1"
        val edit = EndpointDraft(row).copy(url = url, additional = "two\ntwo, three")
        val request = edit.body(row, false)
        assertEquals(listOf("two", "three"), request.strings("models"))
        assertFalse(request.has("api_key"))
        assertFalse(request.has("clear_current_key"))
        assertFalse(edit.body(row, true).has("models"))
        val fresh = row.copy(url = url, models = listOf("one", "two", "three"))
        assertTrue(edit.confirmed(row, fresh, false))
        assertFalse(edit.confirmed(row, fresh.copy(hasKey = false), false))
        assertFalse(edit.confirmed(row, fresh.copy(models = listOf("two", "three")), false))
        assertFalse(edit.confirmed(row, fresh.copy(id = "other"), false))
        assertFalse(edit.confirmed(row, fresh.copy(current = false), false))
        assertFalse(edit.confirmed(row, row, false))
    }

    @Test fun endpointEditsCannotMoveCredentialsAcrossOriginsOrChangeDirectConfig() {
        val row = ink(false)
        for (target in listOf("https://ink.example.test:444/v1", "https://ink.example.test.evil.test/v1",
            "https://ink.example.test@other.test/v1", "https://ink.example.test/v1?key=x", "http://localhost:8080/v1")) {
            val edit = EndpointDraft(row).copy(url = target)
            refused { edit.body(row, true) }
            refused { edit.body(row, false) }
        }
        assertTrue(sameEndpointOrigin("http://localhost:8081/a", "http://localhost:8081/b"))
        assertFalse(sameEndpointOrigin("http://localhost/a", "https://localhost/a"))
        val direct = row.copy(source = "direct-config")
        refused { EndpointDraft(direct).copy(url = row.url + "/chat").body(direct, false) }
    }

    @Test fun clearingADefaultKeyNeedsExplicitMirrorSupportAndAFreshMatchingRow() {
        val locked = ink(true)
        refused { EndpointDraft(locked).copy(removeKey = true).body(locked, false) }
        for (row in listOf(ink(true, true), ink(false))) {
            val edit = EndpointDraft(row).copy(removeKey = true)
            val request = edit.body(row, false)
            assertEquals("", request.getString("api_key"))
            assertEquals(row.current, request.getBoolean("clear_current_key"))
            assertFalse(request.getBoolean("make_default"))
            assertFalse(edit.confirmed(row, row, false))
            assertTrue(edit.confirmed(row, row.copy(hasKey = false), false))
            refused { edit.body(row, true) }
            refused { edit.copy(url = row.url + "/new").body(row, false) }
            refused { edit.body(row, false, "fictional") }
        }
    }

    @Test fun signInsRespectInheritanceAndAccountReplacement() = runBlocking {
        val status = obj("logged_in" to true, "inherited" to true, "sub" to "first")
        val raw = obj("id" to "studio", "disconnectable" to true, "status" to status, "flow" to "pkce")
        val data = obj("providers" to listOf(raw))
        val inherited = oauthFrom(data).single()
        assertTrue(inherited.connected)
        assertFalse(inherited.disconnect)
        status.put("inherited", false)
        val original = oauthFrom(data).single()
        assertTrue(original.disconnect)
        val api = ServiceStub()
        api.reply = { status.put("sub", "second"); data }
        refused { ServiceGateway({ api }, "default").checkProvider(original) }
        refused { providerSession(original, obj("session_id" to "../path", "auth_url" to "https://example.test")) }
        refused { providerSession(original, obj("session_id" to "request", "auth_url" to "http://example.test")) }
    }

    @Test fun credentialRemovalUsesFreshStableIdentityAndOneBasedManualEntries() = runBlocking {
        val item = obj("id" to "account", "index" to 1, "label" to "Studio", "source" to "manual", "auth_type" to "api_key")
        val data = obj("providers" to listOf(obj("provider" to "garden", "entries" to listOf(item))))
        val entry = poolsFrom(data).single()
        val api = ServiceStub()
        api.reply = { data }
        val service = ServiceGateway({ api }, "default")
        item.put("id", "changed")
        refused { service.removePoolEntry(entry) }
        assertTrue(api.calls.none { it.method == "DELETE" })
        item.put("id", "account").put("index", 0)
        assertFalse(poolsFrom(data).single().removable)
        item.put("index", 1).put("source", "login")
        assertFalse(poolsFrom(data).single().removable)
        item.put("source", "manual")
        var removed = false
        api.reply = { call ->
            if (call.method == "DELETE") {
                assertEquals("/api/credentials/pool/garden/1", call.operation)
                removed = true
                obj("ok" to true, "provider" to "garden")
            } else if (removed) obj("providers" to emptyList<JSONObject>()) else data
        }
        service.removePoolEntry(entry)
        assertTrue(removed)
    }

    @Test fun modelCostConsentIsBoundToOneChoiceAndCanOnlyBeUsedOnce() = runBlocking {
        val api = ServiceStub(demo = true)
        val service = ServiceGateway({ api }, "garden", FictionalServices(api.profiles, api.profile))
        val original = service.defaultModel()
        val request = ModelRequest(original, "meadow", "meadow-large")
        val challenge = service.changeModel(request) ?: throw AssertionError("No cost warning")
        assertEquals(original, service.defaultModel())
        refused { service.changeModel(request.copy(provider = "trail", model = "trail-steady"), challenge) }
        assertFalse(challenge.used)
        assertNull(service.changeModel(request, challenge))
        assertTrue(challenge.used)
        assertEquals("meadow-large", service.defaultModel().model)
        refused { challenge.approve(request) }
        refused { CostReview(request, "Expired", 0L).approve(request) }
        assertTrue(api.calls.isEmpty())
    }

    @Test fun demoMarketplaceMcpAndNousExerciseTheLiveReadersWithoutNetwork() = runBlocking {
        val api = ServiceStub(demo = true)
        val demo = FictionalServices(api.profiles, api.profile)
        val service = ServiceGateway({ api }, "default", demo)
        val second = ServiceGateway({ api }, "garden", demo)
        val listing = service.hubSkills("release").single()
        service.action("/api/skills/hub/install", obj("identifier" to listing.identifier))
        assertTrue(service.skills().any { it.name == listing.name })
        assertFalse(second.skills().any { it.name == listing.name })
        val plugin = demo.listings(AddonKind.Plugin).single { it.name == "timeline" }
        val inspect = PluginReview.read(service.rpc("plugins.manage", obj("action" to "inspect", "catalog_name" to plugin.name)))
        service.rpc("plugins.manage", inspect.install(plugin.name, true)).accepted(true)
        assertTrue(service.plugins().any { it.name == plugin.name && it.enabled })
        val server = service.servers().single { it.name == "library" }
        val inspected = service.discover(server)
        val policy = service.saveFilter(server, inspected, "edit_note", "needs_approval")
        assertEquals("needs_approval", policy.level("edit_note"))
        refused { service.saveFilter(server, inspected, "edit_note", "blocked") }
        assertTrue(service.toolsets().isNotEmpty())
        assertTrue(service.toolConfig("web").providers.isNotEmpty())
        val app = service.managedApps().single { it.slug == "postbox" }
        val rules = service.rules(app.slug)
        assertTrue(rules.enabled)
        service.rpc("connectors.policy.set", rules.change(app.slug, false))
        assertFalse(second.rules(app.slug).enabled)
        refused { service.rpc("connectors.policy.set", rules.change(app.slug, true)) }
        assertEquals(1, service.accounts(app.slug).rows.size)
        assertTrue(api.calls.isEmpty())
    }

    @Test fun demoMessagingConfigAndVaultDoNotShareBotStateOrCreateCredentials() = runBlocking {
        val api = ServiceStub(demo = true)
        val demo = FictionalServices(api.profiles, api.profile)
        val service = ServiceGateway({ api }, "garden", demo)
        val other = ServiceGateway({ api }, "default", demo)
        val before = service.channels()
        val row = before.rows.single { it.id == "postbox" }
        service.editChannel(before, row, false)
        assertFalse(service.channels().rows.single { it.id == "postbox" }.enabled)
        assertTrue(other.channels().rows.single { it.id == "postbox" }.enabled)
        val pending = service.pairing().single { it.pending }
        service.changePairing(pending)
        assertFalse(service.pairing().any { it.pending })
        refused { service.changePairing(pending) }
        val hooks = service.hooks()
        service.updateHook(hooks, hooks.rows.first(), false)
        assertFalse(service.hooks().rows.first().enabled)
        service.saveSettings(service.settings(), mapOf("agent.max_turns" to "16", "timezone" to "UTC"))
        assertEquals("16", service.settings().item("agent.max_turns")?.field?.value)
        assertEquals("24", other.settings().item("agent.max_turns")?.field?.value)
        service.replaceInstructions(service.instructions(), "Watch the garden.\n")
        assertNotEquals(other.instructions().content, service.instructions().content)
        val view = service.vault()
        val item = view.items.first()
        service.editVaultItem(view, item, "Workshop delivery")
        assertEquals("Workshop delivery", service.vault().items.single { it.id == item.id }.label)
        refused { service.rpc("vault.unlock", obj("name" to "orchard")) }
        assertTrue(service.environmentKeys().none { it.set })
        assertTrue(api.calls.isEmpty())
    }

    @Test fun fallbackEditsPreserveOrderLegacyFormatsAndProtectedEntries() {
        val first = obj("provider" to "meadow", "model" to "small", "notes" to "keep")
        val config = obj("fallback_providers" to listOf(first, "studio:fast"), "fallback_model" to "meadow:large")
        val book = backups(config)
        assertTrue(book.legacy)
        val result = backupPayload(config, book, book.rows.reversed())
        assertEquals("fallback_model", result.getJSONArray("unset").getJSONArray(0).getString(0))
        val entries = result.nested("config").getJSONArray("fallback_providers")
        assertEquals("meadow:large", entries.getString(0))
        assertEquals("keep", entries.getJSONObject(2).id("notes"))
        refused { backupPayload(config, book, book.rows + book.rows.first()) }
        first.put("api_key", "private-marker")
        val lockedList = backups(config)
        assertFalse(lockedList.editable)
        assertFalse(lockedList.toString().contains("private-marker"))
        refused { backupPayload(config, lockedList, lockedList.rows) }
    }

    @Test fun mixturesMirrorDefaultsRejectRecursionAndAreDefaultBotOnly() = runBlocking {
        val api = ServiceStub(demo = true)
        val demo = FictionalServices(api.profiles)
        val service = ServiceGateway({ api }, "default", demo)
        val initial = service.mixtures()
        val source = initial.presets.getValue("default")
        val copy = source.copy(name = presetName("Extra Notes"), timeout = "14", referenceTemp = "0", fanout = "every_n:2")
        val next = initial.updated(copy).copy(default = copy.name, active = copy.name)
        assertEquals("extra_notes", copy.name)
        assertEquals(14, next.wire().getInt("reference_timeout"))
        assertEquals(0, next.wire().getInt("reference_temperature"))
        refused { next.updated(copy.copy(aggregator = ModelSlot("moa", "default"))).wire() }
        refused { initial.remove(initial.default) }
        service.saveMixtures(initial, next)
        assertEquals(copy.name, service.mixtures().default)
        refused { ServiceGateway({ api }, "garden", demo).mixtures() }
        assertTrue(api.calls.isEmpty())
    }

    @Test fun composioDemoEditsUseTheSameProjectAccessChecks() = runBlocking {
        val api = ServiceStub(demo = true)
        val demo = FictionalServices(api.profiles, api.profile)
        val gateway = ServiceGateway({ api }, "default", demo)
        val access = ComposioAccess(gateway)
        val state = access.snapshot()
        val grant = access.grants(state).single { it.bot == "garden" }
        assertEquals("off", grant.state)
        access.changeAccess(state, grant, true)
        assertEquals("on", access.grants(state).single { it.bot == "garden" }.state)
        val app = access.connected(state).first { it.status == "ACTIVE" }
        val accounts = access.accounts(state, app.slug)
        access.editAccount(state, app, accounts, accounts.first(), "project")
        assertEquals("project", access.accounts(state, app.slug).first().alias)
        refused { access.editAccount(state, app, accounts, accounts.first(), null) }
        access.close()
        assertTrue(api.calls.isEmpty())
    }
}
