package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*

@Composable
internal fun CustomProviders(ui: ServiceUi) {
    val data = readService(ui) { customProviders() }
    val rows = data.value.orEmpty().filter { matches(ui.page.query, it.name, it.id, it.url, it.model) }
    ServiceList(ui, "Search custom endpoints", controls = { ProviderTabs(ui) }) {
        feedback(data, "Checking endpoints…")
        section("Your endpoints") {
            ServiceRow("Add endpoint", "Connect a compatible service through @${ui.bot}’s gateway.", Icons.Outlined.Add,
                enabled = data.value != null && data.error.isEmpty() && !data.loading) {
                ui.open("New endpoint") { EndpointEditor(it, null) }
            }
        }
        entries("Custom providers · ${rows.size}", rows) { row ->
            ServiceRow(row.name, details(row.model, row.url), Icons.Outlined.Dns, if (row.current) "Default" else "") {
                ui.open(row.name) { EndpointDetail(it, row.id) }
            }
        }
        if (rows.isEmpty() && data.value != null) item { Hint("No matching custom endpoints.") }
    }
}

@Composable
private fun EndpointDetail(ui: ServiceUi, id: String) {
    val data = readService(ui, id) {
        customProviders().singleOrNull { it.id == id } ?: problem("The endpoint was removed or changed. Return to the provider list.")
    }
    val row = data.value
    ServiceList(ui) {
        feedback(data)
        if (row != null) {
            val canEdit = row.editable && !data.loading && data.error.isEmpty()
            section("Provider") {
                ServiceRow(row.name, row.url.ifEmpty { "Review this address on the gateway." }, Icons.Outlined.Dns,
                    if (row.current) "Default for @${ui.bot}" else "")
                ServiceRow("Model", details(row.model, row.context?.let { "$it tokens" }))
                ServiceRow("API mode", endpointModes[row.mode].orEmpty(), status = if (row.hasKey) "Key configured" else "No key")
                if (row.editable) ServiceRow("Edit or test connection", icon = Icons.Outlined.Edit, enabled = canEdit) {
                    ui.open("Edit endpoint") { EndpointEditor(it, row) }
                } else Hint("This endpoint is managed on the gateway.")
            }
            if (row.editable) section("Manage") {
                if (!row.current && row.model.isNotEmpty()) ServiceRow("Make default", "Use ${row.model} for new chats.", Icons.Outlined.CheckCircleOutline,
                    enabled = canEdit) {
                    ui.confirm("Make ${row.name} the default?", "New chats with @${ui.bot} may send data to ${row.url} and incur provider charges.", "Make default") {
                        ui.gateway.checkEndpoint(row, EndpointDraft(row))
                        val result = ui.gateway.request("$CUSTOM/${segment(id)}/activate", "POST", obj()).accepted()
                        insist(!result.flag("confirm_required"), "Review the gateway’s model cost warning in Models before selecting this endpoint.")
                        insist(ui.gateway.customProviders().singleOrNull { it.id == id }?.current == true, UNCONFIRMED)
                        ui.done("Default provider updated.")
                    }
                }
                when {
                    row.source == "direct-config" -> Hint("This address belongs to the default model. Change that model to remove it.")
                    row.current -> Hint("Select another default provider before removing this one.")
                    else -> ServiceRow("Delete endpoint", icon = Icons.Outlined.DeleteOutline, enabled = canEdit, danger = true) {
                        ui.confirm("Delete ${row.name}?", "Remove this endpoint and any saved key from @${ui.bot}. Tasks using it may stop working.", "Delete", true) {
                            ui.gateway.checkEndpoint(row, EndpointDraft(row))
                            ui.gateway.request("$CUSTOM/${segment(id)}", "DELETE").accepted()
                            insist(ui.gateway.customProviders().none { it.id == id }, UNCONFIRMED)
                            ui.done("Endpoint removed.", back = true)
                        }
                    }
                }
            }
            entries("Listed models", (listOf(row.model) + row.models).filter { it.isNotEmpty() }.distinct()) { model ->
                ServiceRow(model, status = if (model == row.model) "Endpoint default" else "")
            }
        }
    }
}

@Composable
internal fun EndpointEditor(ui: ServiceUi, before: CustomEndpoint?) {
    val initial = remember(before) { before?.let { EndpointDraft(it) } ?: EndpointDraft() }
    var form by remember { mutableStateOf(initial) }
    var useKey by remember { mutableStateOf(false) }
    var found by remember { mutableStateOf<List<String>>(emptyList()) }
    var tested by remember { mutableStateOf<Pair<String?, String>?>(null) }
    LaunchedEffect(useKey, form.removeKey) { found = emptyList(); tested = null }
    val value = form
    val problem = value.problemFor(before, false)
    val changed = value != initial || useKey
    ProtectEdits(ui, changed) { form = initial; useKey = false }
    fun send(test: Boolean) {
        val verb = if (test) "Test connection" else "Save endpoint"
        val change = if (before != null && value.address != before.url) {
            "Change the address from " + before.url + " to " + value.address + ". " +
                if (before.hasKey && !useKey) "The gateway will use the existing key at the new path. " else ""
        } else ""
        val extra = if (!test && value.additions.isNotEmpty()) " Add model IDs " + value.additions.joinToString() + "." else ""
        val action = change + (if (test) "Contact ${value.address} through the gateway for @${ui.bot}. This may use a saved key or incur provider charges."
            else "Save ${value.name.trim()} at ${value.address} for @${ui.bot}." +
                if (value.removeKey) " This also deletes its gateway key." else if (before?.current == true) " New chats will use this model." else "") + extra
        suspend fun perform(key: String?) {
            ui.gateway.checkEndpoint(before, value)
            val body = value.body(before, test, key)
            if (test) {
                val answer = ui.gateway.request("$CUSTOM/validate", "POST", body)
                insist(answer.flag("ok") && answer.flag("reachable", true), "Couldn’t verify this endpoint. Check its URL, API mode and access.")
                val resolved = answer.raw("resolved_base_url")
                if (resolved.isNotBlank()) {
                    val address = endpointAddress(resolved)
                    insist(address != null && sameEndpointOrigin(value.url, address) &&
                        (before == null || address == value.address), "The service suggested another address. Review it before testing again.")
                    if (address != null) form = form.copy(url = address)
                }
                val list = answer.strings("models").filter { modelId(it) && (key == null || key !in it) }.distinct().take(1000)
                found = list
                tested = form.address to form.mode
                if (form.model.isBlank() && list.isNotEmpty()) form = form.copy(model = list.first())
                ui.done("Endpoint reached. ${list.size} models found.", refresh = false)
            } else {
                ui.gateway.request(CUSTOM, "POST", body).accepted()
                val row = ui.gateway.customProviders().singleOrNull { it.name == value.name.trim() && it.url == value.address }
                insist(row != null && value.confirmed(before, row, key != null), UNCONFIRMED)
                ui.done("Endpoint saved.", back = true)
            }
        }
        if (useKey) ui.secrets("$verb?", "$action " +
            if (test) "Enter the key again to save it later." else "The gateway will save the new key.",
            listOf(SecretField("key", "API key")), verb) { perform(it.getValue("key")) }
        else ui.confirm("$verb?", action, verb, value.removeKey && !test) { perform(null) }
    }
    ServiceList(ui, refresh = false) {
        section("Connection") {
            Field("Provider name", value.name, limit = 512) { form = form.copy(name = it) }
            if (before?.source == "direct-config") ServiceRow("Base URL", value.url, status = "Managed by the default model.")
            else Field("Base URL", value.url, hint = if (before == null)
                "Use HTTPS or a gateway-local address such as http://localhost:11434/v1."
                else "Edit the path here. For a different server, add a separate endpoint.", limit = 2048) {
                form = form.copy(url = it)
            }
            MenuRow("API mode", value.mode, endpointModes.keys.toList(), { endpointModes[it].orEmpty() }) { form = form.copy(mode = it) }
            if (!ui.demo) {
                SwitchRow(if (before?.hasKey == true) "Replace key" else "Use an API key", useKey,
                    "Enter the key separately when testing or saving.", enabled = !value.removeKey) { useKey = it }
                if (before?.hasKey == true && !before.canClear) Hint("Choose another default before removing this key.")
                if (before?.canClear == true) SwitchRow("Remove saved key", value.removeKey, "Delete the key when you save.", enabled = !useKey) {
                    form = form.copy(removeKey = it)
                }
            }
            Action("Test connection", value.problemFor(before, true) == null && !value.removeKey) { send(true) }
        }
        section("Model") {
            Field("Default model ID", value.model, limit = 512) { form = form.copy(model = it) }
            val discovered = if (tested == (value.address to value.mode)) found else emptyList()
            val options = (discovered + before?.models.orEmpty() + value.additions.filter(::modelId)).distinct()
            if (options.isNotEmpty()) MenuRow("Known models", value.model, options) { form = form.copy(model = it) }
            Field("Additional model IDs", value.additional, lines = 2, limit = 4096,
                hint = "One per line. Hermes keeps these IDs after you save.") { form = form.copy(additional = it) }
            Field("Context window (optional)", value.context, number = true, hint = "Number of tokens. Leave blank for automatic.", limit = 10) {
                form = form.copy(context = it)
            }
            SwitchRow("Discover models", value.discover, "Let Hermes refresh the list from this provider.") {
                form = form.copy(discover = it)
            }
            if (problem != null) Hint(problem, error = value.url.isNotEmpty())
            Action("Review and save", changed && problem == null) { send(false) }
        }
    }
}
