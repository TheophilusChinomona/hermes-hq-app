package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import org.json.JSONObject

internal data class Toolset(
    val name: String, val label: String, val description: String, val enabled: Boolean, val configured: Boolean,
    val tools: List<String>, val editable: Boolean,
)
internal data class ToolKey(
    val name: String, val configured: Boolean, val prompt: String, val url: String, val editable: Boolean,
)
internal data class ToolProvider(
    val name: String, val active: Boolean, val status: String, val keys: List<ToolKey>,
    val capabilities: List<String>, val postSetup: String, val backend: String, val editable: Boolean,
)
internal data class ToolConfig(val providers: List<ToolProvider>, val search: String, val extract: String)

internal suspend fun ServiceGateway.toolsets(): List<Toolset> {
    val result = request("/api/tools/toolsets")
    return result.rows(if (result.has("items")) "items" else "toolsets", true).mapNotNull { row ->
        val name = row.id("name").ifEmpty { row.id("key") }
        if (name.isEmpty() || name in listOf("discord", "discord_admin", "yuanbao", "context_engine", "moa")) return@mapNotNull null
        Toolset(name, row.text("label").ifEmpty { human(name) }, row.text("description"), row.flag("enabled"),
            row.flag("configured", true), row.labels("tools"), result.editable() && row.editable())
    }
}
internal suspend fun ServiceGateway.toolConfig(name: String): ToolConfig {
    val result = request("/api/tools/toolsets/${segment(name)}/config")
    insist(!result.has("name") || result.id("name") == name, CHANGED)
    return ToolConfig(result.rows("providers", true).mapNotNull { row ->
        val id = row.id("name").ifEmpty { return@mapNotNull null }
        val vars = row.rows("env_vars")
        val keys = vars.filter { envName(it.id("key")) }.map { entry ->
            val key = entry.id("key")
            val link = entry.raw("url").takeIf { httpsLink(it) != null && masked(it) == it }.orEmpty()
            ToolKey(key, entry.flag("is_set"), entry.text("prompt"), link, entry.editable() && entry.opt("is_set") is Boolean &&
                !entry.flag("channel_managed") && key != "COMPOSIO_API_KEY" && vars.count { it.id("key") == key } == 1)
        }
        ToolProvider(id, row.flag("is_active"), human(row.text("status")), keys,
            row.strings("capabilities").filter { it == "search" || it == "extract" }, row.id("post_setup"), row.id("web_backend"),
            result.editable() && row.editable())
    }, result.id("active_search_backend"), result.id("active_extract_backend"))
}

internal suspend fun ServiceGateway.reviewTool(name: String, id: String, before: ToolConfig): ToolProvider {
    val provider = before.providers.singleOrNull { it.name == id } ?: problem(CHANGED)
    insist(provider.editable && toolsets().singleOrNull { it.name == name }?.editable == true && toolConfig(name) == before, CHANGED)
    return provider
}
private suspend fun ServiceGateway.toolModels(name: String, id: String): JSONObject {
    val raw = request("/api/tools/toolsets/${segment(name)}/models?provider=${segment(id)}")
    insist(!raw.has("provider") || raw.id("provider") == id, CHANGED)
    return raw
}

@Composable
internal fun Capabilities(ui: ServiceUi) {
    val layer = ui.page
    val query = layer.query
    val tabs = listOf("Tools", "Skills", "Plugins", "Connectors")
    val tab = layer.choice("section", tabs)
    if (tab == "Connectors") {
        ServiceList(ui, controls = { Filters(ui, tabs) }) {
            section("Connections") {
                ServiceRow("Connectors", "MCP servers and apps managed by Nous", Icons.Outlined.Cable) {
                    ui.open("Connectors") { Connectors(it) }
                }
                ServiceRow("Composio", "Review connected apps and Bot access", Icons.Outlined.Hub) {
                    ui.open("Composio") { ComposioBrowser(it) }
                }
            }
        }
        return
    }
    val filters = listOf("All", "Enabled", "Disabled")
    val state = layer.choice("access", filters)
    fun include(enabled: Boolean) = state == "All" || enabled == (state == "Enabled")
    val tools = if (tab == "Tools") readService(ui) { toolsets() } else null
    val skills = if (tab == "Skills") readService(ui) { skills() } else null
    val plugins = if (tab == "Plugins") readService(ui) { plugins() } else null
    ServiceList(ui, "Search ${tab.lowercase()}", controls = { Filters(ui, tabs) }) {
        section("") {
            if (tab == "Skills" || tab == "Plugins") ServiceRow("Skills & Plugins", "Browse the Marketplace", Icons.Outlined.Storefront) {
                ui.open("Skills & Plugins") { Marketplace(it) }
            }
            if (tab == "Skills") ServiceRow("Skill updates", "Check for new versions from Skills Hub", Icons.Outlined.SystemUpdateAlt) {
                ui.open("Skill updates") { SkillUpdates(it) }
            }
            if (tab == "Plugins") ServiceRow("Plugin updates",
                plugins?.value?.count { it.update }?.let { "$it updates reported" }.orEmpty(), Icons.Outlined.SystemUpdateAlt) {
                ui.open("Plugin updates") { PluginUpdates(it) }
            }
            MenuRow("Access for @${ui.bot}", state, filters) { layer.choices["access"] = it }
        }
        if (tools != null) {
            feedback(tools)
            val rows = tools.value.orEmpty().filter {
                include(it.enabled) && matches(query, it.name, it.label, it.description, it.tools.joinToString())
            }.sortedBy { !it.enabled }
            entries("Toolsets · ${rows.size}", rows) { item ->
                ServiceRow(item.label, item.description.take(140), Icons.Outlined.Build,
                    details(if (item.enabled) "Enabled" else "Disabled", if (!item.configured) "Needs setup" else "${item.tools.size} tools")) {
                    ui.open(item.label) { ToolDetail(it, item.name) }
                }
            }
            if (rows.isEmpty() && tools.value != null) item { Hint("No matching toolsets. Change the filter or search.") }
        }
        if (skills != null) {
            feedback(skills)
            val rows = skills.value.orEmpty().filter { include(it.enabled) && matches(query, it.name, it.description, it.category) }
                .sortedWith(compareByDescending<Skill> { it.enabled }.thenByDescending { it.usage }.thenBy { it.name })
            entries("Installed skills · ${rows.size}", rows) { SkillRow(ui, it) }
            if (rows.isEmpty() && skills.value != null) item { Hint("No matching skills. Browse the Marketplace to add one.") }
        }
        if (plugins != null) {
            feedback(plugins)
            val rows = plugins.value.orEmpty().filter { include(it.enabled) && matches(query, it.name, it.description, it.source) }
                .sortedWith(compareByDescending<InstalledPlugin> { it.update }.thenBy { it.name })
            entries("Installed plugins · ${rows.size}", rows) { PluginRow(ui, it) }
            if (rows.isEmpty() && plugins.value != null) item { Hint("No matching plugins. Browse the Marketplace to add one.") }
        }
    }
}

@Composable
private fun SkillUpdates(ui: ServiceUi) {
    var updates by remember { mutableStateOf<List<Pair<String, String>>?>(null) }
    suspend fun read(): List<Pair<String, String>> =
        ui.gateway.request("/api/skills/hub/updates").rows("updates", true).map { it.id("name") to it.id("identifier").ifEmpty { it.id("name") } }
            .filter { it.first.isNotEmpty() }.distinctBy { it.second }
    ServiceList(ui, refresh = false) {
        section("Skills Hub") {
            Hint("Check the installed skills for @${ui.bot} against their upstream sources. This may take a few minutes.")
            Action("Check for updates", !ui.busy) {
                ui.confirm("Contact skill sources?", "Check for updates to the skills on @${ui.bot}.", "Check") {
                    updates = read()
                }
            }
        }
        val rows = updates
        if (rows != null) {
            entries("Updates · ${rows.size}", rows) { (name, identifier) -> ServiceRow(name, identifier) }
            if (rows.isEmpty()) item { Hint("All checked skills are up to date.") }
            else item {
                Action("Review all skill updates") {
                    ui.confirm("Update all skills for @${ui.bot}?", "Hermes updates all available hub skills together. This replaces instructions from their sources.\n\n" +
                        rows.joinToString("\n") { it.first }, "Update all") {
                        insist(read() == rows, CHANGED)
                        ui.gateway.action("/api/skills/hub/update", obj())
                        updates = null
                        ui.done("Skill update completed. Check again for remaining updates.")
                    }
                }
            }
        }
    }
}

@Composable
private fun ToolDetail(ui: ServiceUi, name: String) {
    val data = readService(ui) { toolsets().singleOrNull { it.name == name } ?: problem(CHANGED) }
    val config = readService(ui, failure = "This gateway didn’t return provider setup for this toolset.") { toolConfig(name) }
    var usage by remember { mutableStateOf<Map<String, Int>?>(null) }
    val row = data.value
    ServiceList(ui) {
        feedback(data)
        if (row != null) {
            section("For @${ui.bot}") {
                ServiceRow(row.label, row.description, status = if (row.configured) "Configured" else "Needs setup")
                SwitchRow("Enable ${row.label}", row.enabled, "Applies to new chats.", row.editable && !ui.busy && !data.loading && data.error.isEmpty()) { on ->
                    val verb = if (on) "Enable" else "Disable"
                    ui.confirm("$verb ${row.label}?", "$verb this toolset and its ${row.tools.size} tools for @${ui.bot}.", verb) {
                        insist(ui.gateway.toolsets().singleOrNull { it.name == name } == row, CHANGED)
                        ui.gateway.request("/api/tools/toolsets/${segment(name)}", "PUT", obj("enabled" to on)).accepted()
                        insist(ui.gateway.toolsets().singleOrNull { it.name == name }?.enabled == on, UNCONFIRMED)
                        ui.done("Updated access for @${ui.bot}.")
                    }
                }
                if (name == "terminal") ServiceRow("Terminal backend", "Choose where commands run.", Icons.Outlined.Terminal, enabled = row.editable) {
                    ui.open("Terminal backend") { TerminalBackends(it) }
                }
            }
            feedback(config, "Loading providers…")
            val setup = config.value
            if (setup != null) entries("Providers", setup.providers) { provider ->
                ServiceRow(human(provider.name), details(provider.status,
                    if (provider.keys.isNotEmpty()) "${provider.keys.count { it.configured }} of ${provider.keys.size} keys set" else null),
                    status = details(if (provider.active) "Active" else null,
                        if (provider.backend.isNotBlank() && provider.backend == setup.search) "Search" else null,
                        if (provider.backend.isNotBlank() && provider.backend == setup.extract) "Extract" else null)) {
                    ui.open(human(provider.name)) { ToolProviderDetail(it, name, provider.name, row.editable) }
                }
            }
            if (row.tools.isNotEmpty()) section("Usage") {
                ServiceRow("Load tool usage", "Calls in the last year for @${ui.bot}", Icons.Outlined.BarChart) {
                    ui.runTask("Loading usage…") {
                        usage = ui.gateway.request("/api/analytics/usage?days=365").rows("tools", true)
                            .associate { it.id("tool") to (it.count("count") ?: 0).coerceAtLeast(0) }
                        ui.notify("Usage loaded.")
                    }
                }
            }
            entries("Tools · ${row.tools.size}", row.tools) { tool ->
                ServiceRow(tool, usage?.get(tool)?.let { "$it calls in the last year" }.orEmpty())
            }
        }
    }
}

@Composable
private fun ToolProviderDetail(ui: ServiceUi, name: String, id: String, allowChanges: Boolean) {
    val config = readService(ui) { toolConfig(name) }
    val base = "/api/tools/toolsets/${segment(name)}"
    val snapshot = config.value
    val tool = snapshot?.providers?.singleOrNull { it.name == id }
    var models by remember(ui.version) { mutableStateOf<List<Pair<String, String>>?>(null) }
    var current by remember(ui.version) { mutableStateOf("") }
    ServiceList(ui) {
        feedback(config)
        if (tool != null && snapshot != null) {
            val ready = allowChanges && tool.editable && !config.loading && config.error.isEmpty() && !ui.busy
            section("Provider for ${human(name)}") {
                ServiceRow(human(id), tool.status, status = if (tool.active) "Active" else "")
                val choices = tool.capabilities.ifEmpty { listOf("") }
                choices.forEach { capability ->
                    val selected = when (capability) {
                        "search" -> !tool.backend.isBlank() && snapshot.search == tool.backend
                        "extract" -> !tool.backend.isBlank() && snapshot.extract == tool.backend
                        else -> tool.active
                    }
                    val verb = if (capability.isEmpty()) "Use provider" else "Use for $capability"
                    ServiceRow(verb, if (selected) "Selected" else "", enabled = ready && !selected) {
                        ui.confirm("Use $id?", "Change ${capability.ifEmpty { name }} for @${ui.bot} to $id. Usage may be billed by the provider.", "Use provider") {
                            ui.gateway.reviewTool(name, id, snapshot)
                            val result = ui.gateway.request("$base/provider", "PUT", obj("provider" to id,
                                "capability" to capability.ifEmpty { null })).accepted()
                            insist(!result.has("name") || result.id("name") == name, UNCONFIRMED)
                            val after = ui.gateway.toolConfig(name)
                            val currentProvider = after.providers.singleOrNull { it.name == id } ?: problem(UNCONFIRMED)
                            insist(result.flag("needs_nous_auth") || when (capability) {
                                "search" -> currentProvider.backend.isNotBlank() && after.search == currentProvider.backend
                                "extract" -> currentProvider.backend.isNotBlank() && after.extract == currentProvider.backend
                                else -> currentProvider.active
                            }, UNCONFIRMED)
                            ui.done(if (result.flag("needs_nous_auth")) "Sign in to Nous to finish setup." else "Provider updated.")
                        }
                    }
                }
                if (tool.postSetup.isNotEmpty()) ServiceRow("Run one-time setup", "Hermes may install dependencies on the gateway.", enabled = ready) {
                    ui.confirm("Run $id setup?", "Install the required dependencies for $name on the gateway for @${ui.bot}.", "Run setup") {
                        ui.gateway.reviewTool(name, id, snapshot)
                        ui.gateway.action("$base/post-setup", obj("key" to tool.postSetup))
                        ui.done("Provider setup completed.")
                    }
                }
                ServiceRow("Browse models") {
                    ui.runTask("Loading models…") {
                        val result = ui.gateway.toolModels(name, id)
                        current = result.id("current")
                        models = result.rows("models").filter { modelId(it.id("id")) }.map {
                            it.id("id") to details(it.text("display"), it.text("speed"), it.text("strengths"), it.text("price"))
                        }
                    }
                }
            }
            entries("Provider keys", tool.keys) { entry ->
                val key = entry.name
                ServiceRow(key, entry.prompt, Icons.Outlined.Key, if (entry.configured) "Configured" else "Not set")
                if (entry.url.isNotEmpty() && !ui.demo) ServiceRow("Get a key", icon = Icons.Outlined.OpenInNew) {
                    ui.website(entry.url)
                }
                if (entry.editable && !ui.demo) {
                    val verb = if (entry.configured) "Replace" else "Set"
                    ServiceRow("$verb key", enabled = ready) {
                        ui.secrets("$verb $key?", "Save this key on the gateway for @${ui.bot}. Other tools using $key share this value.",
                            listOf(SecretField(key, "New key")), "Save key") { values ->
                            val input = values.getValue(key)
                            insist(safeCredential(input))
                            val reviewed = ui.gateway.reviewTool(name, id, snapshot)
                            insist(reviewed.keys.singleOrNull { it.name == key } == entry && entry.editable, CHANGED)
                            val result = ui.gateway.request("$base/env", "PUT", obj("env" to obj(key to input))).accepted(true)
                            insist(result.id("name") == name && key in result.strings("saved"), UNCONFIRMED)
                            ui.done("Key saved for @${ui.bot}.")
                        }
                    }
                }
            }
            entries("Models", models.orEmpty()) { (model, description) ->
                ServiceRow(model, description, status = if (model == current) "Selected" else "", enabled = ready && tool.active && model != current) {
                    ui.confirm("Use $model?", "Change the $name model for @${ui.bot}. This may change provider charges.", "Use model") {
                        ui.gateway.reviewTool(name, id, snapshot)
                        val fresh = ui.gateway.toolModels(name, id)
                        insist(tool.active && fresh.editable() && fresh.id("current") == current &&
                            fresh.rows("models").singleOrNull { it.id("id") == model }?.editable() == true, CHANGED)
                        ui.gateway.request("$base/model", "PUT", obj("provider" to id, "model" to model)).accepted()
                        insist(ui.gateway.toolModels(name, id).id("current") == model, UNCONFIRMED)
                        ui.done("Tool model changed.")
                    }
                }
            }
            if (!models.isNullOrEmpty() && !tool.active) item { Hint("Select this provider to change its model.") }
            if (models?.isEmpty() == true) item { Hint("This provider has no selectable models.") }
        } else if (config.value != null) item { Hint(CHANGED, true) }
    }
}

@Composable
private fun TerminalBackends(ui: ServiceUi) {
    suspend fun load(): List<Triple<String, String, String>> {
        val result = ui.gateway.request("/api/tools/terminal/backends")
        return result.rows("backends", true).filter { it.id("name").isNotEmpty() }.map {
            val name = it.id("name")
            Triple(name, details(it.text("label"), it.text("description"), it.text("detail")), when {
                it.flag("active") || name == result.id("active") -> "active"
                !it.editable() || !result.editable() -> "managed"
                else -> it.text("status").ifEmpty { "ready" }
            })
        }
    }
    val data = readService(ui) { load() }
    ServiceList(ui) {
        feedback(data)
        entries("Execution environment", data.value.orEmpty()) { (name, description, status) ->
            ServiceRow(human(name), description, status = human(status), enabled = status == "ready" && !data.loading && data.error.isEmpty()) {
                ui.confirm("Run commands with $name?", "Change where @${ui.bot} executes commands. This may change access to host files or incur charges.", "Use backend") {
                    insist(ui.gateway.toolsets().singleOrNull { it.name == "terminal" }?.editable == true &&
                        load() == data.value && data.value?.count { it.first == name } == 1, CHANGED)
                    ui.gateway.request("/api/tools/terminal/backend", "PUT", obj("backend" to name)).accepted()
                    insist(load().singleOrNull { it.first == name }?.third == "active", UNCONFIRMED)
                    ui.done("Terminal backend updated.")
                }
            }
        }
        if (data.value?.isEmpty() == true) item { Hint("No terminal backends were reported.") }
    }
}
