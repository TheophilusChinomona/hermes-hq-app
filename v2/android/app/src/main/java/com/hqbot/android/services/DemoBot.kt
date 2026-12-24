package com.hqbot.android.services

import org.json.JSONObject

internal class DemoBot(private val name: String) : DemoAddons() {
    var instructions = "Help the Garden Workshop team turn notes into short plans.\n\nAsk before publishing anything. Include a next step and its owner when one is known."
    private val preferences = obj("timezone" to "America/Chicago", "model_context_length" to 0,
        "display" to obj("personality" to "Helpful and brief", "show_reasoning" to false),
        "terminal" to obj("cwd" to "/workspace/garden", "persistent_shell" to false, "timeout" to 120),
        "agent" to obj("max_turns" to 24, "reasoning_effort" to "medium", "api_max_retries" to 2),
        "approvals" to obj("mode" to "manual", "timeout" to 60), "security" to obj("redact_secrets" to true),
        "browser" to obj("use_real_profile" to false, "allow_private_urls" to false),
        "memory" to obj("memory_enabled" to true, "user_profile_enabled" to false, "memory_char_limit" to 2000),
        "compression" to obj("enabled" to true, "threshold" to 0.75), "stt" to obj("enabled" to false),
        "voice" to obj("max_recording_seconds" to 90), "tool_output" to obj("max_lines" to 250),
        "delegation" to obj("max_concurrent_children" to 2, "child_timeout_seconds" to 300))
    private val defaults = JSONObject(preferences.toString()).put("timezone", "UTC").put("agent", obj("max_turns" to 20,
        "reasoning_effort" to "low", "api_max_retries" to 2))
    private val schema = obj("fields" to obj(
        "timezone" to obj("type" to "select", "options" to listOf("UTC", "America/Chicago", "America/New_York", "Europe/London", "Asia/Tokyo")),
        "display.personality" to obj("type" to "text", "description" to "Guide the tone of new chats."),
        "agent.reasoning_effort" to obj("type" to "select", "options" to listOf("low", "medium", "high")),
        "agent.max_turns" to obj("type" to "integer", "min" to 1, "max" to 100),
        "approvals.mode" to obj("type" to "select", "options" to listOf("manual", "smart")),
        "compression.threshold" to obj("type" to "number", "min" to 0.1, "max" to 1.0)))
    fun config(path: String, method: String, body: JSONObject): JSONObject = when (path) {
        "$CONFIG/schema" -> schema
        "$CONFIG/defaults" -> defaults
        "$CONFIG/issues" -> obj("issues" to emptyList<JSONObject>())
        CONFIG -> if (method == "GET") preferences else {
            val changed = body.nested("config")
            val servers = changed.nested("mcp_servers")
            servers.namesList().forEach { server -> demoMerge(filters.getOrPut(server) { obj() }, servers.nested(server).nested("tools")) }
            demoMerge(preferences, changed)
            if (body.has("unset")) preferences.remove("fallback_model")
            demoOk()
        }
        else -> demoUnavailable()
    }

    private val managers = mutableListOf(
        obj("name" to "local", "display_name" to "Hermes vault", "installed" to true, "enabled" to true),
        obj("name" to "orchard", "display_name" to "Orchard Vault", "installed" to true, "enabled" to false, "needs_unlock" to false))
    private val itemLabels = mutableListOf(
        obj("id" to "workshop", "label" to "Workshop notes", "kind" to "login", "backend" to "local",
            "origin" to "https://workshop.example.test", "allowed_origins" to listOf("https://workshop.example.test")),
        obj("id" to "garden", "label" to "Garden deliveries", "kind" to "address", "backend" to "local"),
        obj("id" to "orchard", "label" to "Reading room", "kind" to "login", "backend" to "orchard", "origin" to "https://books.example.test"))
    fun vault(method: String, params: JSONObject): JSONObject = when (method) {
        "vault.sources" -> obj("sources" to managers)
        "vault.list" -> obj("items" to itemLabels)
        "vault.add" -> {
            insist(!params.has("secret"))
            val id = java.util.UUID.randomUUID().toString()
            itemLabels.add(obj("id" to id, "backend" to "local", "kind" to params.id("kind"),
                "origin" to params.raw("origin"), "allowed_origins" to listOf(params.raw("origin")),
                "label" to params.raw("label")))
            obj("id" to id)
        }
        "vault.source.set" -> managers.single { it.id("name") == params.id("name") && it.id("name") != "local" }
            .put("enabled", params.getBoolean("enabled"))
        "vault.update" -> itemLabels.single { it.id("id") == params.id("id") && it.id("backend") == "local" }.put("label", params.raw("label"))
        "vault.remove" -> obj("removed" to itemLabels.removeAll { it.id("id") == params.id("id") && it.id("backend") == "local" })
        else -> demoUnavailable()
    }

    private var platformRevision = 1
    private val channels = mutableListOf(
        channel("postbox", "Postbox", true, true),
        channel("meadow", "Meadow Chat", true, false),
        channel("trail", "Trail Talk", false, false))
    private val offers = mutableListOf(obj("name" to "lighthouse", "title" to "Lighthouse", "summary" to "Team updates in shared rooms.",
        "badge" to "verified", "disclosure" to "The sample plugin receives room messages."))
    private val requests = mutableListOf(obj("platform" to "postbox", "user_id" to "casey", "user_name" to "Casey Lake",
        "request_id" to "garden-invite", "age_minutes" to 9))
    private val approved = mutableListOf(obj("platform" to "postbox", "user_id" to "jules", "user_name" to "Jules Brook", "approved_at" to 1))
    private fun channel(id: String, title: String, configured: Boolean, enabled: Boolean) =
        obj("id" to id, "name" to title, "description" to "Receive workshop messages through $title.",
            "configured" to configured, "enabled" to enabled, "gateway_running" to true, "state" to "connected",
            "env_vars" to if (configured) emptyList<JSONObject>() else listOf(obj("key" to "TRAIL_ROOM", "prompt" to "Room name",
                "required" to true, "is_password" to false, "is_set" to false)))
    fun messaging(path: String, method: String, input: JSONObject): JSONObject = when {
        path == CHANNELS -> obj("signature" to platformRevision.toString(), "platforms" to channels, "available" to offers)
        path.startsWith("$CHANNELS/") && method == "PUT" -> {
            insist(input.nested("env").length() == 0 && input.has("enabled"))
            channels.single { it.id("id") == path.substringAfterLast('/') }.put("enabled", input.getBoolean("enabled"))
            platformRevision++
            obj("ok" to true, "live" to obj("applied" to true))
        }
        path.startsWith("$CHANNELS/") && path.endsWith("/test") -> demoOk()
        path.startsWith("/api/messaging/catalog/") && path.endsWith("/install") -> {
            val slug = path.removeSuffix("/install").substringAfterLast('/')
            val offer = offers.single { it.id("name") == slug }
            offers.remove(offer)
            channels.add(channel(slug, offer.text("title"), true, true))
            platformRevision++
            obj("ok" to true, "platforms" to listOf(slug))
        }
        path == PAIRING -> obj("pending" to requests, "approved" to approved)
        path == "$PAIRING/approve" -> {
            val pending = requests.single { it.id("request_id") == input.id("request_id") && it.id("platform") == input.id("platform") }
            requests.remove(pending)
            approved.add(obj("user_id" to pending.id("user_id"), "user_name" to pending.id("user_name"),
                "platform" to pending.id("platform"), "approved_at" to 2))
            demoOk()
        }
        path == "$PAIRING/revoke" -> {
            val removed = approved.removeAll { it.id("user_id") == input.id("user_id") && it.id("platform") == input.id("platform") }
            obj("ok" to removed)
        }
        else -> demoUnavailable()
    }

    private val hooks = mutableListOf(
        obj("name" to "workshop-notes", "url" to "https://garden.example.test/hooks/workshop-notes",
            "description" to "Summarize new notes.", "events" to listOf("note.created"), "skills" to listOf("meeting-notes"),
            "deliver" to "log", "signature" to "generic", "secret_set" to true, "enabled" to true),
        obj("name" to "project-updates", "url" to "https://garden.example.test/hooks/project-updates",
            "events" to listOf("project.updated"), "deliver" to "log", "signature" to "linear", "secret_set" to true, "enabled" to false))
    fun webhooks(path: String, method: String, input: JSONObject): JSONObject = when {
        path == HOOKS && method == "GET" -> obj("enabled" to true, "base_url" to "https://garden.example.test/hooks", "subscriptions" to hooks)
        path.endsWith("/enabled") && method == "PUT" -> {
            hooks.single { it.id("name") == path.removeSuffix("/enabled").substringAfterLast('/') }.put("enabled", input.getBoolean("enabled"))
            demoOk()
        }
        method == "DELETE" -> obj("ok" to hooks.removeAll { it.id("name") == path.substringAfterLast('/') })
        else -> demoUnavailable()
    }

    private var mixture = Mixtures(mapOf("default" to MixPreset("default", true,
        ModelSlot("meadow", "meadow-small"), listOf(ModelSlot("trail", "trail-steady")))), "default", "", true).wire()
    private var provider = "meadow"
    private var model = "meadow-small"
    private val helperModels = mutableListOf("vision", "compression", "title_generation").map {
        obj("task" to it, "provider" to "main", "model" to "")
    }
    private val endpoints = mutableListOf(obj("id" to "workshop", "name" to "Workshop Studio",
        "base_url" to "https://studio.example.test/v1", "model" to "garden", "models" to listOf("garden", "garden-fast"),
        "context_length" to 128000, "api_mode" to "chat_completions", "discover_models" to true, "source" to "providers"))
    private val pools = listOf(obj("provider" to "meadow", "entries" to listOf(
        obj("id" to "workshop", "index" to 1, "label" to "Garden Workshop", "source" to "host", "last_status" to "available"),
        obj("id" to "reading", "index" to 2, "label" to "Reading Club", "source" to "host", "last_status" to "standby"))))
    private val loginOptions = listOf(obj("id" to "meadow", "name" to "Meadow AI", "flow" to "external",
        "connected" to false, "subtitle" to "Local sample provider"))
    fun providers(path: String, method: String, input: JSONObject): JSONObject = when {
        path == MIXTURES -> {
            if (method == "PUT") mixture = input
            mixture
        }
        path == MAIN_MODEL -> obj("model" to model, "provider" to provider, "auto_context_length" to 128000)
        path == MODEL_OPTIONS.substringBefore('?') -> {
            val rows = listOf(
                obj("slug" to "meadow", "name" to "Meadow AI", "auth_type" to "local", "authenticated" to true,
                    "models" to listOf("meadow-small", "meadow-large"), "is_current" to (provider == "meadow"),
                    "capabilities" to obj("meadow-small" to obj("context_window" to 128000, "fast" to true),
                        "meadow-large" to obj("context_window" to 256000, "reasoning" to true))),
                obj("slug" to "trail", "name" to "Trail Models", "auth_type" to "local", "authenticated" to true,
                    "models" to listOf("trail-steady", "trail-sprint"), "is_current" to (provider == "trail"))) +
                endpoints.map { row ->
                    obj("slug" to "custom:${row.id("id")}", "name" to row.id("name"), "models" to row.strings("models"),
                        "authenticated" to true, "is_current" to row.flag("is_current"))
                }
            obj("providers" to rows)
        }
        path == HELPERS -> obj("tasks" to helperModels)
        path == SET_MODEL -> {
            if (input.id("model") == "meadow-large" && !input.flag("confirm_expensive_model")) {
                obj("confirm_required" to true, "confirm_message" to "Meadow Large is the higher-cost sample model. Review the choice before switching.")
            } else {
                if (input.id("scope") == "auxiliary") helperModels.single { it.id("task") == input.id("task") }
                    .put("model", input.raw("model")).put("provider", input.id("provider"))
                else {
                    provider = input.id("provider")
                    model = input.id("model")
                    endpoints.forEach { it.put("is_current", "custom:${it.id("id")}" == provider) }
                }
                demoOk()
            }
        }
        path == POOL -> obj("providers" to pools)
        path == OAUTH -> obj("providers" to loginOptions)
        path == CUSTOM && method == "GET" -> obj("endpoints" to endpoints)
        path == CUSTOM && method == "POST" -> {
            val id = input.id("id").ifEmpty { "workshop-${System.nanoTime()}" }
            val prior = endpoints.singleOrNull { it.id("id") == id }
            val row = prior ?: obj("id" to id, "source" to "providers").also { endpoints.add(it) }
            val existing = row.strings("models")
            demoMerge(row, input)
            val models = (existing + row.strings("models") + row.id("model")).distinct()
            row.put("models", org.json.JSONArray(models))
            if (row.flag("is_current")) model = row.id("model")
            demoOk()
        }
        path == "$CUSTOM/validate" -> obj("ok" to true, "reachable" to true, "models" to listOf("garden", "garden-fast"))
        path.startsWith("$CUSTOM/") && method == "DELETE" -> obj("ok" to endpoints.removeAll { it.id("id") == path.substringAfterLast('/') })
        path.startsWith("$CUSTOM/") && path.endsWith("/activate") -> {
            val id = path.removeSuffix("/activate").substringAfterLast('/')
            endpoints.forEach { it.put("is_current", it.id("id") == id) }
            provider = "custom:$id"
            model = endpoints.single { it.id("id") == id }.id("model")
            demoOk()
        }
        else -> demoUnavailable()
    }
}
