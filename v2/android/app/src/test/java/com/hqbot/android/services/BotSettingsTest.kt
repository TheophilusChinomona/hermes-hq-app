package com.hqbot.android.services

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BotSettingsTest {
    @Test fun commandEnvironmentAcceptsOnlyExplicitNonSensitiveNamesAndListSchemas() {
        fun book(names: Any, kind: String = "list") = settingsBook(
            obj("terminal" to obj("env_passthrough" to names)),
            obj("fields" to obj(VARIABLE_NAMES to obj("type" to kind))), null, null)
        val base = book(listOf("PAPER_SIZE"))
        val updated = settingsPatch(base, mapOf(VARIABLE_NAMES to "PAPER_SIZE\nEXHIBIT_COLOR"))
        assertEquals("""["PAPER_SIZE","EXHIBIT_COLOR"]""", updated.nested("terminal").getJSONArray("env_passthrough").toString())
        for (invalid in listOf("*", "PRINT_SIZE=small", "ALL COLORS", "SAMPLE_API_KEY", "EXHIBIT_COLOR\nEXHIBIT_COLOR")) {
            refused { settingsPatch(base, mapOf(VARIABLE_NAMES to invalid)) }
            assertNull(book(listOf(invalid)).item(VARIABLE_NAMES))
        }
        assertNull(book("value").item(VARIABLE_NAMES))
        assertNull(book(listOf("PAPER_SIZE"), "string").item(VARIABLE_NAMES))
        assertNull(configPath("terminal.env_passthrough.password"))
    }

    @Test fun enforcementWritesBooleanValuesSeparatelyFromAuto() {
        val base = settingsBook(obj("agent" to obj("tool_use_enforcement" to false)),
            obj("fields" to obj(TOOL_ENFORCEMENT to obj("type" to "string"))), null, null)
        for (value in listOf(false, true, "auto")) {
            val patch = settingsPatch(base, mapOf(TOOL_ENFORCEMENT to value.toString()))
            assertEquals(value, patch.nested("agent").get("tool_use_enforcement"))
        }
        refused { settingsPatch(base, mapOf(TOOL_ENFORCEMENT to "invalid")) }
    }

    @Test fun settingsAreCuratedTypedAndSparse() {
        val raw = obj("agent" to obj("max_turns" to 20, "reasoning_effort" to "medium", "api_key" to "private-marker"),
            "model_context_length" to 0, "security" to obj("redact_secrets" to true),
            "desktop" to obj("repo_scan_roots" to listOf("/old")), "providers" to obj("password" to "private-marker"))
        val schema = obj("fields" to obj("agent.max_turns" to obj("type" to "integer", "min" to 1, "max" to 75),
            "agent.reasoning_effort" to obj("type" to "select", "options" to listOf("low", "medium", "high")),
            "agent.api_key" to obj("type" to "string"), "agent.prototype" to obj("type" to "string"),
            "agent.api_max_retries" to obj("type" to "integer", "read_only" to true)))
        val book = settingsBook(raw, schema, null, null)
        assertFalse(book.toString().contains("private-marker"))
        assertNull(configPath("agent.__proto__.hidden"))
        assertNull(configPath("agent.constructor"))
        assertNull(configPath("agent..name"))
        assertNull(configPath("agent.oauth.accessToken"))
        assertNotNull(book.item("security.redact_secrets"))
        val changes = mapOf("agent.max_turns" to "31", "desktop.repo_scan_roots" to "/studio\n/garden",
            "model_context_length" to "1.5M")
        val patch = settingsPatch(book, changes)
        assertEquals(31, patch.nested("agent").getInt("max_turns"))
        assertEquals(1, patch.nested("agent").length())
        assertEquals(1500000, patch.getInt("model_context_length"))
        assertFalse(patch.has("security"))
        assertEquals(listOf("/studio", "/garden"), patch.nested("desktop").strings("repo_scan_roots"))
        assertEquals(20, raw.nested("agent").getInt("max_turns"))
        for (bad in listOf("0", "2.5", "76", "NaN", "Infinity")) refused { settingsPatch(book, mapOf("agent.max_turns" to bad)) }
        refused { settingsPatch(book, mapOf("agent.reasoning_effort" to "bogus")) }
        refused { settingsPatch(book, mapOf("agent.api_max_retries" to "5")) }
        refused { settingsPatch(book, mapOf("security.redact_secrets" to "yes")) }
        refused { settingsPatch(book, mapOf("model_context_length" to "32k")) }
        assertEquals(0, contextSize("0"))
        assertEquals(64000, contextSize("64,000 tokens"))
    }

    @Test fun staleSettingsAndInstructionsCannotOverwriteNewerDocuments() = runBlocking {
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "garden")
        val base = settingsBook(obj("timezone" to "UTC"), obj(), obj(), obj())
        api.reply = { if (it.operation == CONFIG) obj("timezone" to "Europe/Paris") else obj() }
        refused { service.saveSettings(base, mapOf("timezone" to "Europe/London")) }
        assertTrue(api.calls.none { it.method == "PUT" })
        val first = instructionsFrom(obj("content" to "Original\n", "exists" to true))
        api.reply = { obj("content" to "Changed elsewhere\n", "exists" to true) }
        refused { service.replaceInstructions(first, "My draft\n") }
        assertTrue(api.calls.none { it.method == "PUT" })
        val hidden = instructionsFrom(obj("content" to "password=private-marker"))
        assertFalse(hidden.editable)
        assertFalse(hidden.content.contains("private-marker"))
        refused { service.replaceInstructions(hidden, "Edit") }
        var content = first.content
        api.reply = { call ->
            assertEquals("/api/profiles/garden/soul", call.operation)
            if (call.method == "PUT") content = call.body!!.getString("content")
            obj("content" to content, "exists" to true)
        }
        val saved = service.replaceInstructions(first, "\n  Workspace\n\n")
        assertEquals("\n  Workspace\n\n", saved.content)
        assertEquals(1, api.calls.count { it.method == "PUT" })
    }

    @Test fun channelKeysAreNeverProjectedAndManagedOrStaleFieldsAreBlocked() = runBlocking {
        val secret = "private-marker"
        val fields = listOf(obj("key" to "CHANNEL_API_KEY", "value" to secret, "redacted_value" to secret,
            "is_password" to false, "required" to true, "is_set" to false))
        val row = obj("id" to "postbox", "name" to "Postbox", "env_vars" to fields, "enabled" to false)
        val data = obj("platforms" to listOf(row), "signature" to "first")
        val book = channelsFrom(data)
        val channel = book.rows.single()
        assertFalse(channel.toString().contains(secret))
        assertTrue(channel.fields.single().password)
        assertFalse(channel.ready)
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "default")
        refused { service.editChannel(book, channel, true) }
        refused { service.editChannel(book, channel, clear = listOf("PATH")) }
        assertTrue(api.calls.isEmpty())
        api.reply = { data.put("signature", "changed") }
        refused { service.editChannel(book, channel, false) }
        assertEquals("GET", api.calls.single().method)
        row.put("relay_exclusive", true)
        assertFalse(channelsFrom(data).rows.single().editable)
        row.put("relay_exclusive", false).put("env_vars", org.json.JSONArray(listOf(obj("key" to "BASH_ENV"))))
        assertFalse(channelsFrom(data).rows.single().editable)
    }

    @Test fun pairingRequiresTheReviewedRequestAndVerifiesPostState() = runBlocking {
        val row = obj("platform" to "garden", "user_id" to 42, "user_name" to "Casey", "request_id" to "invite", "age_minutes" to 1)
        val data = obj("pending" to listOf(row), "approved" to emptyList<JSONObject>())
        val request = pairingFrom(data).single()
        assertEquals("42", request.user)
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "garden")
        row.put("request_id", "replaced")
        api.reply = { data }
        refused { service.changePairing(request) }
        assertTrue(api.calls.none { it.method == "POST" })
        row.put("request_id", "invite").put("age_minutes", 2)
        api.reply = { call ->
            if (call.method == "POST") {
                assertEquals("/api/pairing/approve", call.operation)
                val payload = checkNotNull(call.body)
                assertEquals("invite", payload.id("request_id"))
                assertEquals("garden", payload.id("profile"))
                assertFalse(payload.has("user_id"))
                obj("ok" to true)
            } else data
        }
        refused { service.changePairing(request) }
        assertEquals(1, api.calls.count { it.method == "POST" })
        assertEquals(listOf("42", "57"), allowedTelegramUsers("42, 57\n42"))
        assertNull(allowedTelegramUsers(""))
        assertNull(allowedTelegramUsers("４２"))
        assertNull(allowedTelegramUsers("42, +57"))
        assertNull(telegramURL(obj("deep_link" to "https://t.me.example.test/bot")))
    }

    @Test fun webhookActivationAndDeliveryAreConstrained() = runBlocking {
        val route = obj("name" to "weekly", "enabled" to false, "url" to "https://studio.example.test/webhooks/weekly?private=hidden",
            "secret" to "hidden", "secret_set" to false, "deliver_extra" to obj("chat_id" to "studio"))
        val list = hookList(obj("enabled" to true, "subscriptions" to listOf(route)))
        val item = list.rows.single()
        assertFalse(list.toString().contains("hidden"))
        assertEquals("studio", item.destination)
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "default")
        refused { service.updateHook(list, item, true) }
        assertTrue(api.calls.isEmpty())
        val form = HookForm(name = "New route", signature = "github", deliver = "email", destination = "team@example.test")
        assertEquals("new-route", form.id)
        assertNull(form.validation(list))
        assertNotNull(form.copy(name = "weekly").validation(list))
        assertNotNull(form.copy(direct = true).validation(list))
        assertNotNull(form.copy(direct = true, prompt = "Hello", skills = "name").validation(list))
        assertNotNull(form.copy(destination = "two addresses").validation(list))
        assertNotNull(form.copy(prompt = "\${GARDEN_KEY}").validation(list))
        assertNotNull(form.copy(name = "../new").validation(list))
        assertNotNull(form.validation(list.copy(enabled = false)))
        assertFalse(validDestination("log", "person"))
        assertFalse(validDestination("github_comment", "org/repo#1"))
        assertTrue(validDestination("telegram", "-42"))
        refused { form.payload(list, "") }
    }

    @Test fun checkInsHonorPluginVersionSourceAccessAndBotScope() = runBlocking {
        val service = com.hqbot.android.CheckIns(com.hqbot.android.DemoGateway("ivy",
            com.hqbot.android.SampleWorkspace(), this) {})
        val initial = service.read()
        for (invalid in listOf(mapOf("watch_all_bots" to true), mapOf("watch_bots" to listOf("other")),
            mapOf("checkin_time" to "24:30"), mapOf("daily_message_budget" to 11))) {
            assertTrue(runCatching { service.change(initial, invalid) }.exceptionOrNull() is com.hqbot.android.GatewayError)
        }
        val next = service.change(initial, mapOf("checkin_time" to "23:59", "enabled" to true))
        assertEquals("23:59", next.settings["checkin_time"])
        assertTrue(runCatching { service.change(initial, mapOf("checkin_time" to "10:00")) }.isFailure)
    }

    @Test fun passwordViewOmitsSecretsIdentifiersAndLockedItems() {
        val marker = "private-marker"
        val sources = vaultSources(obj("sources" to listOf(obj("name" to "locked", "enabled" to true, "needs_unlock" to true),
            obj("name" to "off", "enabled" to false))))
        fun item(backend: String) = obj("id" to backend, "backend" to backend, "kind" to "login", "label" to "Studio",
            "identifier" to marker, "password" to marker, "secret" to obj("password" to marker), "otp_secret" to marker,
            "allowed_origins" to listOf("https://team.example.test/", "https://*.example.test"))
        val visible = vaultRows(obj("items" to listOf(item("local"), item("locked"), item("off"), item("unknown"))), sources).single()
        assertEquals("local", visible.backend)
        assertEquals(listOf("https://team.example.test"), visible.allowed)
        assertFalse(visible.toString().contains(marker))
        val access = obj("job" to "review", "state" to "choose", "vaults" to listOf(obj("name" to "Work", "id" to "work")))
        val current = managerJob(access, "")
        refused { managerChoice(current, listOf("different"), false, false) }
        refused { managerChoice(current, emptyList(), false, true) }
        assertEquals(listOf("work"), managerChoice(current, listOf("work", "work"), false, false).strings("vaults"))
        refused { managerJob(access.put("job", "other"), "", current) }
    }
}
