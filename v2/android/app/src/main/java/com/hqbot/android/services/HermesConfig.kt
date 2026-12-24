package com.hqbot.android.services

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
internal fun HermesConfig(ui: ServiceUi, expandFromBrain: (() -> Unit)? = null) {
    val data = readService(ui) { settings() }
    val book = data.value
    val edits = remember { mutableStateMapOf<String, String>() }
    val layer = ui.page
    val groups = book?.entries.orEmpty().map { it.group }.distinct()
    val choices = listOf("All", "Changed") + groups
    val selected = layer.choice("section", choices)
    val targeted = if (expandFromBrain != null) "agent.reasoning_effort" else layer.choices["field"]
    val visible = book?.entries.orEmpty().filter { item ->
        val field = item.field
        if (targeted != null) return@filter field.key == targeted
        (selected == "All" || selected == item.group || selected == "Changed" && field.key in edits) &&
            matches(layer.query, item.group, field.key.replace('_', ' '), field.key, field.label, field.description)
    }
    val dirty = edits.isNotEmpty()
    val valid = book != null && ui.gateway.writable && data.error.isEmpty() && !data.loading &&
        edits.all { (key, value) -> book.item(key)?.parse(value) != null }
    ProtectEdits(ui, dirty) { edits.clear() }
    fun stage(entry: ConfigEntry, value: String) {
        if (value == entry.field.value) edits.remove(entry.field.key) else edits[entry.field.key] = value
    }
    fun save() {
        val snapshot = book ?: return
        val pending = edits.toMap()
        val risk = pending.keys.any { snapshot.item(it)?.group in listOf("Safety", "Workspace", "Terminal", "Browser", "Subagents") }
        val summary = pending.entries.joinToString("\n\n") { (key, value) ->
            val entry = snapshot.item(key)
            fun short(s: String) = publicText(s, 180).replace('\n', ' ').ifEmpty { "Empty" }
            "${entry?.field?.label}\n${short(entry?.field?.value.orEmpty())} → ${short(value)}"
        }
        val warning = if (risk) "Review any changes to approvals, network, files or command access carefully.\n\n" else ""
        ui.confirm("Save ${pending.size} ${if (pending.size == 1) "change" else "changes"} for @${ui.bot}?",
            "These are shared Hermes settings for this Bot. Some changes take effect in a new chat or after a restart.\n\n$warning$summary", "Save to Hermes") {
            ui.gateway.saveSettings(snapshot, pending)
            edits.clear()
            if (selected == "Changed") layer.choices["section"] = "All"
            ui.done("Hermes settings saved.")
        }
    }
    ServiceList(ui, if (targeted == null) "Search Hermes settings" else null, controls = {
        if (expandFromBrain != null) {
            Row(Modifier.fillMaxWidth().padding(start = 18.dp, end = 6.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Text(if (ui.demo) "Demo · @${ui.bot}" else "@${ui.bot}",
                    Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                TextButton({
                    layer.choices.remove("field")
                    expandFromBrain()
                }, enabled = !ui.busy) { Text("All Hermes settings") }
                IconButton(ui::refresh, enabled = !ui.busy) { Icon(Icons.Outlined.Refresh, "Refresh page") }
            }
        } else if (targeted == null) Filters(ui, choices)
        else Action("All Hermes settings") { layer.choices.remove("field") }
        if (dirty) Action("Review and save (${edits.size})", enabled = valid && !ui.busy) { save() }
    }) {
        feedback(data, "Loading Hermes settings…")
        if (book != null) {
            if (!book.schemaAvailable) item { Hint("Hermes didn’t supply its schema. Only known settings with readable values are listed.") }
            if (targeted == null && selected == "All" && layer.query.isEmpty()) {
                entries("Gateway notices", book.issues) { issue ->
                    ServiceRow(issue.title, issue.detail, Icons.Outlined.Info, danger = issue.error)
                }
                if (!dirty) section("For @${ui.bot}") {
                    ServiceRow("Models and providers", "Default model, helper models and provider accounts", Icons.Outlined.Memory) {
                        ui.open("Models and providers") { Providers(it) }
                    }
                    ServiceRow("Instructions", "Edit how this Bot works.", Icons.Outlined.Description) {
                        ui.open("Instructions") { Instructions(it) }
                    }
                    ServiceRow("Check-ins", "Schedule, sources and proactive suggestions", Icons.Outlined.Schedule) {
                        ui.open("Check-ins") { it.checkIns(it.bot) }
                    }
                    ServiceRow("Capabilities", "Manage toolsets, skills and plugins.", Icons.Outlined.Extension) {
                        ui.open("Capabilities") { Capabilities(it) }
                    }
                }
            }
            if (dirty) section("Unsaved settings") {
                ServiceRow(if (edits.size == 1) "Discard 1 change" else "Discard ${edits.size} changes",
                    "Restore the values from this page.", Icons.Outlined.Restore, danger = true) {
                    ui.confirm("Discard changes?", "Clear these unsaved edits for @${ui.bot}.", "Discard", true) {
                        edits.clear()
                        if (selected == "Changed") layer.choices["section"] = "All"
                    }
                }
                if (!valid) Hint("Review the changed fields before saving. Refresh if a gateway setting changed.", true)
            }
            for (group in groups) {
                val rows = visible.filter { it.group == group }
                // Keep focus, selection and IME state bound to the field when the
                // unsaved-changes section appears above the first edited row.
                val title = when {
                    expandFromBrain != null -> ""
                    targeted != null -> rows.firstOrNull()?.field?.label.orEmpty()
                    else -> group
                }
                keyedEntries(title,
                    rows, { _, entry -> entry.field.key }) { entry ->
                    val field = entry.field
                    val value = edits[field.key] ?: field.value
                    val ready = ui.gateway.writable && !data.loading && data.error.isEmpty() && !ui.busy
                    val efforts = if (targeted == field.key) field.effortChoices() else emptyList()
                    if (efforts.isNotEmpty()) {
                        ReasoningChoices(efforts, value, ready && field.editable) { stage(entry, it) }
                    } else EditField(if (ready) field else field.copy(editable = false), value) { stage(entry, it) }
                    if (field.key == "model_context_length" && contextSize(value) == null)
                        Hint("Use 0 or a size from 64,000 to 100,000,000 tokens.", true)
                    if (!field.editable) Hint("Managed on the gateway.")
                    else if (expandFromBrain != null && efforts.isNotEmpty()) {
                        val reset = entry.default?.takeIf { entry.parse(it) != null }
                        if (reset != null) {
                            ServiceRow("Reset to default", icon = Icons.Outlined.Restore, enabled = ready && reset != value) {
                                stage(entry, reset)
                            }
                        }
                        if (field.key in edits)
                            ServiceRow("Undo change", icon = Icons.Outlined.Undo, enabled = ready) { edits.remove(field.key) }
                    }
                    else if (!ready) Unit
                    else if (field.key in edits) ServiceRow("Undo change", icon = Icons.Outlined.Undo) { edits.remove(field.key) }
                    else {
                        val default = entry.default
                        if (default != null && default != value && entry.parse(default) != null) {
                            ServiceRow("Use default", publicText(default, 140).ifEmpty { "Empty" }, Icons.Outlined.Restore) {
                                stage(entry, default)
                            }
                        }
                    }
                }
            }
            if (visible.isEmpty()) item { Hint(when {
                targeted != null -> "This gateway didn’t provide the reasoning effort setting for this Bot."
                selected == "Changed" && !dirty -> "No pending changes."
                book.entries.isEmpty() -> "This gateway has no supported Hermes settings. Try refreshing or check your access."
                else -> "No settings match your search."
            }) }
        }
    }
}
