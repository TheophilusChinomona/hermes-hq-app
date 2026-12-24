package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import org.json.JSONObject

internal data class InstalledPlugin(
    val name: String, val key: String, val version: String, val source: String, val description: String,
    val enabled: Boolean, val catalog: String, val currentSha: String, val targetSha: String, val target: String,
    val update: Boolean, val pinned: Boolean, val tools: List<String>, val fields: List<SettingField>,
    val keys: List<String>, val servers: List<Pair<String, String>>, val editable: Boolean,
) {
    val removable get() = editable && source in setOf("catalog", "git", "user")
    val updatable get() = removable && update && !pinned
}

internal fun parsePlugins(data: JSONObject): List<InstalledPlugin> {
    val items = data.rows("plugins", true)
    val names = items.groupingBy { it.id("name") }.eachCount()
    val keys = items.groupingBy { it.id("key") }.eachCount()
    return items.mapNotNull { row ->
        val name = row.id("name")
        val key = row.id("key")
        if (name.isEmpty() || publicText(name) != name) return@mapNotNull null
        val schema = row.rows("settings_schema")
        val fields = schema.mapNotNull field@{ item ->
            val id = item.id("key")
            val kind = item.raw("type").ifEmpty { "string" }
            if (!simpleName(id) || sensitiveName(id) || kind !in listOf("string", "number", "enum", "boolean") ||
                item.flag("secret") || item.has("env") && !item.isNull("env")) return@field null
            val value = fieldString(if (item.isNull("value")) item.opt("default") else item.opt("value")) ?: return@field null
            SettingField(id, item.text("label").ifEmpty { human(id) }, kind, value,
                item.text("description"), item.labels("choices"), item.flag("required"), editable = item.editable())
        }
        InstalledPlugin(name, key, row.text("version"), row.text("source"), row.text("description", 3200),
            row.raw("status") == "enabled" || row.flag("enabled"), row.id("catalog_name"), row.id("installed_sha"),
            row.id("catalog_sha").ifEmpty { row.id("update_target") }, row.text("catalog_version").ifEmpty { row.text("update_target") },
            row.flag("update_available"), row.id("pinned_sha").isNotEmpty(), row.labels("tools"), fields,
            schema.filter { it.raw("type") == "secret" }.map { it.id("env") }.filter(::envName).distinct(),
            row.rows("servers").map { it.text("name") to human(it.text("state")) },
            data.editable() && row.editable() && name.isNotBlank() && key.isNotBlank() && names[name] == 1 && keys[key] == 1)
    }
}

internal suspend fun ServiceGateway.plugins() = parsePlugins(rpc("plugins.manage", obj("action" to "list")))

internal suspend fun ServiceGateway.samePlugin(before: InstalledPlugin) {
    val after = plugins().singleOrNull { it.name == before.name || it.key == before.key }
    insist(before.editable && before == after, CHANGED)
}

internal fun ServiceUi.openPlugin(name: String) = open(name) { PluginDetail(it, name) }

@Composable
internal fun PluginRow(ui: ServiceUi, row: InstalledPlugin) {
    ServiceRow(row.name, row.description.take(130), Icons.Outlined.Extension,
        details(row.version, if (row.enabled) "Enabled" else "Disabled",
            if (row.pinned) "Pinned" else if (row.update) "Update available" else null)) {
        ui.openPlugin(row.name)
    }
}

@Composable
private fun PluginDetail(ui: ServiceUi, name: String) {
    val data = readService(ui) { plugins().singleOrNull { it.name == name } ?: problem(CHANGED) }
    val plugin = data.value
    var consent by remember(plugin, ui.version) { mutableStateOf<List<String>?>(null) }
    ServiceList(ui) {
        feedback(data, "Checking plugin…")
        if (plugin != null) {
            val canChange = plugin.editable && !ui.busy && !data.loading && data.error.isEmpty()
            section("Installed for @${ui.bot}") {
                ServiceRow(plugin.name, plugin.description, status = details(plugin.version, human(plugin.source)))
                if (plugin.currentSha.isNotEmpty()) ServiceRow("Installed revision", plugin.currentSha)
                SwitchRow("Enable $name", plugin.enabled, "Affects @${ui.bot} across devices.", canChange) { on ->
                    val verb = if (on) "Enable" else "Disable"
                    ui.confirm("$verb $name?", "$verb the plugin and its tools for @${ui.bot}.", verb) {
                        ui.gateway.samePlugin(plugin)
                        val answer = ui.gateway.rpc("plugins.manage", obj("action" to "toggle", "key" to plugin.key, "enable" to on))
                        ui.done(pluginOutcome(answer))
                    }
                }
                if (!plugin.editable) Hint("This plugin is managed or can’t be identified uniquely. Review it on the gateway.")
                if (plugin.enabled && ui.canDraft) ServiceRow("Start a message", icon = Icons.Outlined.Edit) {
                    ui.ask("What can you do with the $name plugin?")
                }
            }
            if (plugin.update || plugin.pinned) section("Plugin update") {
                ServiceRow(if (plugin.pinned) "Version pinned" else "Update available",
                    details(plugin.version, plugin.target, plugin.targetSha))
                if (plugin.updatable) {
                    val extra = consent
                    if (extra != null) ServiceRow("Additional permissions", extra.joinToString("\n"), danger = true)
                    Action(if (extra == null) "Review update" else "Review extra permissions", canChange) {
                        val target = plugin.target.ifEmpty { "the available version" }
                        ui.confirm("Update $name?", listOf("Change $name on @${ui.bot} from ${plugin.version} to $target.",
                            plugin.targetSha, extra?.joinToString("\n").orEmpty()).filter { it.isNotEmpty() }.joinToString("\n\n"),
                            if (extra == null) "Update" else "Allow and update") {
                            ui.gateway.samePlugin(plugin)
                            val params = obj("action" to "update", "name" to name)
                            if (extra != null) params.put("accept_capabilities", true)
                            val result = ui.gateway.rpc("plugins.manage", params)
                            if (result.flag("consent_required") && !result.flag("scan_blocked") && extra == null) {
                                val changes = result.labels("delta_lines")
                                val targetSha = result.id("sha")
                                insist(changes.isNotEmpty() && targetSha.isNotEmpty() && targetSha == plugin.targetSha,
                                    "Hermes couldn’t match these permissions to the reviewed version. Review on the gateway.")
                                consent = changes
                                ui.notify("No changes yet. Review the additional permissions below.")
                            } else {
                                consent = null
                                ui.done(ui.gateway.pluginUpdateReceipt(plugin, result))
                            }
                        }
                    }
                }
            }
            entries("Plugin settings", plugin.fields) { field ->
                ServiceRow(field.label, field.value.ifBlank { "Default" }, enabled = canChange && field.editable) {
                    ui.open(field.label) { PluginSetting(it, plugin, field) }
                }
            }
            entries("Keys on the gateway", plugin.keys) { key ->
                ServiceRow(key, "Manage without reading the saved value", Icons.Outlined.Key) { ui.openKey(key) }
            }
            entries("Servers", plugin.servers) { (server, state) -> ServiceRow(server, state) }
            entries("Tools", plugin.tools) { ServiceRow(it) }
            if (plugin.removable) section("") {
                ServiceRow("Remove plugin", icon = Icons.Outlined.DeleteOutline, danger = true, enabled = canChange) {
                    ui.confirm("Remove $name?", "Remove ${plugin.version} and its tools from @${ui.bot}. If it provides memory, Hermes may also clear that choice.", "Remove", true) {
                        ui.gateway.samePlugin(plugin)
                        val answer = ui.gateway.rpc("plugins.manage", obj("action" to "remove", "name" to name))
                        ui.done(pluginOutcome(answer), back = true)
                    }
                }
            }
        }
    }
}

@Composable
private fun PluginSetting(ui: ServiceUi, plugin: InstalledPlugin, field: SettingField) {
    var draft by remember { mutableStateOf(field.value) }
    ProtectEdits(ui, draft != field.value) { draft = field.value }
    ServiceList(ui, refresh = false) {
        section(plugin.name) {
            EditField(field, draft) { draft = it }
            val value = field.parse(draft)
            Action("Review change", value != null && draft != field.value && !ui.busy) {
                ui.confirm("Save to ${plugin.name}?", "Change ${field.label} to “$draft” for @${ui.bot}.", "Save") {
                    ui.gateway.samePlugin(plugin)
                    insist(value != null)
                    val result = ui.gateway.rpc("plugins.manage", obj("action" to "settings", "key" to plugin.key,
                        "values" to obj(field.key to value)))
                    ui.done(pluginOutcome(result), back = true)
                }
            }
        }
    }
}

@Composable
internal fun PluginUpdates(ui: ServiceUi) {
    val plugins = readService(ui) { plugins() }
    val automatic = readService(ui, failure = "This gateway didn’t report its automatic update policy.") {
        val answer = rpc("plugins.manage", obj("action" to "auto_update"))
        (answer.opt("auto_apply") as? Boolean ?: problem("Automatic plugin updates aren’t available here.")) to answer.count("check_hours")
    }
    val updates = plugins.value.orEmpty().filter { it.update }
    var checks by remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
    var report by remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
    ServiceList(ui) {
        feedback(plugins)
        section("Updates for @${ui.bot}") {
            ServiceRow("Check for updates", "Checks publishers for new versions. Nothing installs during this check.", Icons.Outlined.Refresh) {
                ui.confirm("Check plugin publishers?", "Ask Hermes to check installed plugins for @${ui.bot}.", "Check") {
                    val result = ui.gateway.rpc("plugins.manage", obj("action" to "check"))
                    checks = result.rows("check_results", true).map { row ->
                        row.text("name") to details(row.text("current"), row.text("latest"), row.text("reason"),
                            when (row.opt("update_available")) { true -> "Update available"; false -> "Current"; else -> "Couldn’t verify" })
                    }
                    ui.done("Checked ${checks.size} plugins.")
                }
            }
            val policy = automatic.value
            if (policy != null) SwitchRow("Install automatic updates", policy.first,
                details("Only for @${ui.bot}", policy.second?.let { "Every $it hours" }), !ui.busy) { enabled ->
                ui.confirm("Change automatic updates?", if (enabled)
                    "Allow Hermes to install eligible plugin updates for @${ui.bot} on the gateway. This can change code without another prompt."
                    else "Require manual updates for @${ui.bot}.", if (enabled) "Allow updates" else "Turn off") {
                    val before = ui.gateway.rpc("plugins.manage", obj("action" to "auto_update"))
                    insist(before.opt("auto_apply") == policy.first, CHANGED)
                    val saved = ui.gateway.rpc("plugins.manage", obj("action" to "auto_update", "enable" to enabled))
                    insist(saved.opt("auto_apply") == enabled, UNCONFIRMED)
                    ui.done("Updated the automatic install policy.")
                }
            }
        }
        feedback(automatic, "Checking update policy…")
        val eligible = updates.filter { it.updatable }
        if (eligible.size > 1) section("") {
            Action("Review ${eligible.size} updates") {
                val description = eligible.joinToString("\n") { "${it.name} · ${it.version} → ${it.target.ifEmpty { it.targetSha }}" }
                ui.confirm("Update plugins for @${ui.bot}?", "Only these versions will be attempted. Updates requiring additional permissions will wait. Completed changes stay installed.\n\n$description", "Update plugins") {
                    val result = mutableListOf<Pair<String, String>>()
                    for (entry in eligible) {
                        ui.gateway.checkScope()
                        val message = try {
                            ui.gateway.samePlugin(entry)
                            ui.gateway.pluginUpdateReceipt(entry, ui.gateway.rpc("plugins.manage", obj("action" to "update", "name" to entry.name)))
                        } catch (e: Exception) { e.words(UNCONFIRMED) }
                        result.add(entry.name to message)
                        report = result.toList()
                    }
                    ui.done("Review the result for each plugin below.")
                }
            }
        }
        entries("Update results", report) { (name, message) -> ServiceRow(name, message) }
        entries("Available · ${updates.size}", updates) { PluginRow(ui, it) }
        if (updates.isEmpty() && plugins.value != null) item { Hint("The installed list reports no pending updates.") }
        entries("Last check", checks) { (name, message) -> ServiceRow(name, message) }
    }
}
