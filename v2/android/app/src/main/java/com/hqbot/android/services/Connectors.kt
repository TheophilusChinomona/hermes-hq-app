package com.hqbot.android.services

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*

@Composable
internal fun Connectors(ui: ServiceUi) {
    val search = ui.page.query
    val servers = readService(ui, failure = "Couldn’t list the MCP servers for this Bot.") { servers(status = true) }
    val catalog = readService(ui, failure = "The Hermes app catalog is unavailable. You can still add a server directly.") { mcpCatalog() }
    val managed = readService(ui, failure = "Couldn’t load apps managed by Nous.") { managedApps() }
    val known = catalog.value.orEmpty().associateBy { it.name }
    val configured = servers.value.orEmpty().filter {
        matches(search, it.name, it.plugin, it.transport, known[it.name]?.title.orEmpty(), it.description, it.host, it.state)
    }
    val available = catalog.value.orEmpty().filter { app ->
        !app.installed && servers.value?.none { it.name.equals(app.name, true) } == true &&
            matches(search, app.name, app.title, app.description)
    }
    val apps = managed.value.orEmpty().filter { it.matchesText(search) }
    fun show(app: McpApp) { ui.open(app.title) { CatalogApp(it, app) } }
    ServiceList(ui, "Search servers and apps") {
        feedback(servers, "Checking server status…")
        if (search.isBlank() && ui.gateway.profiles.size > 1) section("") {
            ServiceRow("Check all Bots", "Find connectors that need attention.", Icons.Outlined.MonitorHeart) {
                ui.open("Connector health") { directory ->
                    ConnectorHealth(directory) { bot, name ->
                        directory.openFor(bot, name) { scoped -> ServerDetail(scoped, name) }
                    }
                }
            }
        }
        entries("Needs attention", configured.filter { it.trouble }) { ServerRow(ui, it, known[it.name]) }
        entries("Configured for @${ui.bot}", configured.filterNot { it.trouble }) { ServerRow(ui, it, known[it.name]) }
        if (servers.value?.isEmpty() == true && search.isBlank()) item {
            Hint("No MCP servers for @${ui.bot}. Choose a Hermes app or enter a server address or command.")
        }
        if (search.isBlank()) {
            section("Hermes apps and servers") {
                if (available.isNotEmpty()) ServiceRow("Browse Hermes apps", "${available.size} available", Icons.Outlined.Apps) {
                    ui.open("Hermes apps") { HermesApps(it) }
                }
                ServiceRow("Add an MCP server", "Use a web address or command.", Icons.Outlined.Add,
                    enabled = servers.value != null && servers.error.isEmpty()) { ui.open("Add an MCP server") { AddServer(it) } }
                if (available.isNotEmpty()) AppSuggestions(available.take(6), { it.title }, ::show)
            }
        } else entries("Hermes apps", available) { app -> ServiceRow(app.title, app.description) { show(app) } }
        feedback(catalog, "Reading the Hermes catalog…")
        feedback(managed, "Loading Nous apps…")
        val shown = if (search.isBlank()) apps.filter { it.issue || it.connected || it.state == "pending" } else apps
        entries("Managed by Nous", shown) { ManagedRow(ui, it) }
        if (search.isBlank()) {
            section(if (shown.isEmpty()) "Managed by Nous" else "") {
                ServiceRow("Browse shared apps", "Bots using the same Nous account share these connections.", Icons.Outlined.Groups) {
                    ui.open("Connect Apps") { ConnectApps(it) }
                }
            }
            if (configured.isNotEmpty() && !ui.demo) section("Apply changes") {
                ServiceRow("Reload MCP servers", "Reconnect tools across the gateway.", Icons.Outlined.Refresh) {
                    ui.confirm("Reload MCP servers?", "This reload affects running MCP connections on the entire gateway. Active tools may be interrupted.", "Reload") {
                        ui.gateway.rpc("reload.mcp", obj("confirm" to true)).accepted()
                        ui.done("Requested an MCP reload.")
                    }
                }
            }
        } else if (configured.isEmpty() && available.isEmpty() && shown.isEmpty() && servers.value != null && catalog.value != null && managed.value != null) {
            section("") {
                Hint("No connectors match this search.")
                ServiceRow("Look in Composio", icon = Icons.Outlined.Hub) { ui.open("Composio") { ComposioBrowser(it) } }
            }
        }
    }
}

@Composable
private fun HermesApps(ui: ServiceUi) {
    val names = readService(ui) { servers().map { it.name }.toSet() }
    val catalog = readService(ui) { mcpCatalog() }
    val search = ui.page.query
    val visible = catalog.value.orEmpty().filter {
        !it.installed && names.value?.contains(it.name) == false && matches(search, it.name, it.title, it.description)
    }
    ServiceList(ui, "Search Hermes apps") {
        feedback(names)
        feedback(catalog)
        entries("Available · ${visible.size}", visible) { app ->
            ServiceRow(app.title, app.description, Icons.Outlined.Apps, details(app.transport, app.auth)) {
                ui.open(app.title) { CatalogApp(it, app) }
            }
        }
        if (visible.isEmpty() && names.value != null && catalog.value != null) item { Hint("No available apps match this search.") }
    }
}

@Composable
private fun ServerRow(ui: ServiceUi, server: McpServer, app: McpApp?) {
    val title = app?.title ?: server.name
    ServiceRow(title, details(server.host, server.transport, server.plugin, server.count?.let { "$it tools" }),
        Icons.Outlined.Cable, server.state, danger = server.trouble) { ui.open(title) { ServerDetail(it, server.name) } }
}

@Composable
private fun CatalogApp(ui: ServiceUi, app: McpApp) {
    val server = readService(ui) { servers().filter { it.name.equals(app.name, true) } }
    val detail = "Install and enable ${app.title} for @${ui.bot}." +
        (if (app.build || app.transport == "stdio") " This may install or run software on the gateway." else "") +
        (if (app.host.isNotEmpty()) " The server contacts ${app.host}." else "") +
        (if (app.fields.isNotEmpty()) " Hermes saves the supplied keys on the gateway." else "")
    suspend fun install(values: Map<String, String>) {
        insist(ui.gateway.mcpCatalog().singleOrNull { it.name == app.name } == app && app.editable && !app.installed &&
            ui.gateway.servers().none { it.name.equals(app.name, true) }, CHANGED)
        insist(app.fields.all { !it.required || !values[it.key].isNullOrBlank() })
        val env = obj()
        values.forEach { (name, value) -> env.put(name, value) }
        ui.gateway.action("/api/mcp/catalog/install", obj("name" to app.name, "env" to env, "enable" to true), catalog = true)
        insist(ui.gateway.servers().any { it.name == app.name }, UNCONFIRMED)
        ui.done("Installed for @${ui.bot}. Start a new chat or reload MCP servers to use the tools.")
    }
    ServiceList(ui) {
        feedback(server)
        section("Hermes catalog") {
            ServiceRow(app.title, app.description, status = details(app.host, app.transport, app.auth))
            if (app.setup.isNotEmpty()) Hint(app.setup)
            if (app.fields.isNotEmpty()) ServiceRow("Keys", app.fields.joinToString { it.key })
            if (server.value?.isNotEmpty() == true) {
                ServiceRow("Manage server") { ui.open(app.title) { ServerDetail(it, app.name) } }
            } else {
                Hint(detail)
                if (ui.demo && app.fields.isNotEmpty()) Hint("Choose an app without keys in this demo.")
                else Action("Install and enable", app.editable && server.value != null && server.error.isEmpty() && !ui.busy) {
                    if (app.fields.isEmpty()) ui.confirm("Install ${app.title}?", detail, "Install") { install(emptyMap()) }
                    else ui.secrets("Install ${app.title}?", detail, app.fields, "Install") { install(it) }
                }
            }
        }
    }
}

@Composable
private fun AddServer(ui: ServiceUi) {
    var draft by remember { mutableStateOf(McpDraft()) }
    val existing = readService(ui) { servers().map { it.name } }
    val taken = existing.value.orEmpty().any { it.equals(draft.name, true) }
    val fields = draft.keys.map { SecretField(it, it) } + if (draft.web && draft.auth == "Bearer token")
        listOf(SecretField("@bearer", "Bearer token")) else emptyList()
    ProtectEdits(ui, draft != McpDraft()) { draft = McpDraft() }
    ServiceList(ui, refresh = false) {
        feedback(existing)
        section("Server for @${ui.bot}") {
            Field("Name", draft.name, hint = "Letters, numbers, dots, underscores and dashes.", limit = 64) {
                draft = draft.copy(name = it.trim())
            }
            if (taken) Hint("A server or plugin already uses this name.", true)
            if (draft.name.equals("composio", true)) Hint("Use Composio for this server.", true)
            MenuRow("Type", if (draft.web) "Web address" else "Command", listOf("Web address", "Command")) {
                draft = draft.copy(web = it == "Web address", extraNames = "")
            }
            if (draft.web) {
                Field("HTTPS server address", draft.address, hint = "Use an address without credentials or a query.") {
                    draft = draft.copy(address = it)
                }
                MenuRow("Sign-in", draft.auth, if (ui.demo) listOf("None") else listOf("None", "OAuth", "Bearer token")) {
                    draft = draft.copy(auth = it)
                }
            } else {
                Hint("Only use a trusted program. The gateway runs it with access to its host.")
                Field("Program", draft.command, limit = 512) { draft = draft.copy(command = it) }
                Field("Arguments", draft.arguments, 3, hint = "One per line. Keep credentials out of arguments.") { draft = draft.copy(arguments = it) }
                Field("Working directory", draft.working, hint = "Optional path on the gateway.") { draft = draft.copy(working = it) }
            }
            if (!ui.demo) Field(if (draft.web) "Additional header names" else "Environment variable names", draft.extraNames,
                hint = "Optional, separated by commas. Enter values securely at review.", limit = 512) { draft = draft.copy(extraNames = it) }
            Action("Review server", draft.valid && !taken && existing.value != null && !ui.busy) {
                val snapshot = draft
                val description = if (snapshot.web) "Connect @${ui.bot} to ${snapshot.address.trim()} using ${snapshot.auth}."
                    else "Run ${snapshot.command} for @${ui.bot} on the gateway.\n\n" +
                        details(snapshot.args.joinToString(" "), snapshot.working)
                suspend fun save(values: Map<String, String>) {
                    insist(ui.gateway.servers().none { it.name.equals(snapshot.name, true) }, CHANGED)
                    ui.gateway.rpc("mcp.servers.add", snapshot.payload(values)).accepted(true)
                    insist(ui.gateway.servers().singleOrNull { it.name == snapshot.name } != null, UNCONFIRMED)
                    ui.done("Added ${snapshot.name}. Start a new chat or reload MCP servers to use it.", back = true)
                }
                if (fields.isEmpty()) ui.confirm("Add ${snapshot.name}?", description, "Add server") { save(emptyMap()) }
                else ui.secrets("Add ${snapshot.name}?", "$description Hermes stores these values on the gateway.", fields, "Add server") { save(it) }
            }
        }
    }
}

internal class McpOAuth(val id: String, val link: String)
@Composable
private fun ServerDetail(ui: ServiceUi, name: String) {
    val data = readService(ui, name) { servers(status = true).singleOrNull { it.name == name } ?: problem(CHANGED) }
    val server = data.value
    var flow by remember { mutableStateOf<McpOAuth?>(null) }
    var probe by remember(name, ui.version, data.attempt) { mutableStateOf<Probe?>(null) }
    val pending = flow
    val inspected = probe
    var changes by remember(server?.name, inspected) { mutableStateOf<Map<String, String>>(emptyMap()) }
    var recheck by remember(server?.name, inspected) { mutableStateOf(false) }
    val toolsReady = inspected?.filter != null && server?.editable == true && data.error.isEmpty() &&
        !data.loading && !ui.busy && pending == null && !recheck
    ProtectEdits(ui, changes.isNotEmpty()) { changes = emptyMap() }
    fun reviewChanges() {
        val saved = inspected?.filter ?: return
        if (server == null || !toolsReady || changes.isEmpty()) return
        val edits = changes
        val summary = edits.entries.joinToString("\n") { (tool, value) ->
            "$tool   ${human(saved.level(tool))} → ${human(value)}"
        }
        ui.confirm("Change tool access?", "$name · @${ui.bot}\n\n$summary\n\nOther tool rules stay in place.",
            "Save access", edits.values.any { it == "always_allow" }) {
            insist(probe === inspected && server == data.value && changes == edits && !recheck, CHANGED)
            // A timeout can mean the gateway did save. Require a new read and review
            // before posting another change, including after Stop waiting.
            recheck = true
            val updated = ui.gateway.saveFilter(server, inspected, edits)
            val confirmed = ui.gateway.servers(status = true).singleOrNull { it.name == name }
                ?: problem(UNCONFIRMED)
            insist(confirmed.copy(revision = server.revision, status = server.status, count = server.count) == server, CHANGED)
            data.value = confirmed
            changes = emptyMap()
            probe = inspected.copy(filter = updated)
            ui.done("Verified tool access. Start a new chat or reload MCP servers.", refresh = false)
        }
    }
    val batch: @Composable () -> Unit = {
        if (changes.isNotEmpty()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                TextButton(onClick = { changes = emptyMap() }, enabled = !ui.busy) { Text("Reset changes") }
                Button(onClick = ::reviewChanges, enabled = toolsReady) {
                    Text(if (changes.size == 1) "Review 1 change" else "Review ${changes.size} changes")
                }
            }
            if (recheck && !ui.busy) Hint("Reset the draft, then test the connection again to check the saved rules.", error = true)
        }
    }
    val search = if ((inspected?.tools?.size ?: 0) > 8) "Search tools" else null
    ServiceList(ui, search = search, controls = if (changes.isEmpty()) null else batch) {
        feedback(data)
        if (server != null) {
            val canChange = server.editable && data.error.isEmpty() && !data.loading && !ui.busy && pending == null && changes.isEmpty()
            section("For @${ui.bot}") {
                ServiceRow(server.name, server.description, status = details(server.state, server.transport, server.host, server.auth))
                if (server.plugin.isNotBlank()) ServiceRow("Provided by ${server.plugin}") { ui.openPlugin(server.plugin) }
                if (name == "composio") {
                    ServiceRow("Review access in Composio", icon = Icons.Outlined.Hub) { ui.open("Composio") { ComposioBrowser(it) } }
                } else SwitchRow("Allow server", server.enabled, "Applies to new chats.", canChange) { on ->
                    val verb = if (on) "Enable" else "Disable"
                    ui.confirm("$verb $name?", "$verb the server’s tools for @${ui.bot}.", verb) {
                        ui.gateway.sameServer(server)
                        ui.gateway.request(server.path + "/enabled", "PUT", obj("enabled" to on)).accepted()
                        insist(ui.gateway.servers().singleOrNull { it.name == name }?.enabled == on, UNCONFIRMED)
                        ui.done("Changed server access. Start a new chat or reload MCP servers.")
                    }
                }
                if (server.auth == "oauth" && pending == null && !ui.demo) ServiceRow("Sign in", "Create a browser sign-in request.",
                    Icons.Outlined.OpenInNew, enabled = canChange && server.enabled) {
                    ui.confirm("Start sign-in?", "Ask Hermes to authorize $name for @${ui.bot}. You’ll review the browser destination next.", "Start sign-in") {
                        ui.gateway.sameServer(server)
                        val answer = ui.gateway.request(server.path + "/auth", "POST")
                        val id = answer.id("flow_id").ifEmpty { answer.id("id") }
                        val url = answer.raw("authorization_url").ifEmpty { answer.raw("auth_url") }
                        insist(id.isNotEmpty() && httpsLink(url) != null, "Hermes couldn’t start a secure browser sign-in.")
                        flow = McpOAuth(id, url)
                    }
                }
                ServiceRow("Connector logs", "Review recent events without private log text.", Icons.Outlined.History,
                    enabled = data.error.isEmpty() && !data.loading && !ui.busy && pending == null && changes.isEmpty()) {
                    ui.open("Logs · " + server.name) { ConnectorLogs(it, server) }
                }
                if (name != "composio") ServiceRow("Test connection and list tools", "Contact this server through Hermes.", Icons.Outlined.Sensors,
                    enabled = canChange && server.enabled) {
                    ui.confirm("Test $name?", "This asks the server for its tools using @${ui.bot}’s configured access. It may start the program on the gateway.", "Test connection") {
                        probe = ui.gateway.discover(server)
                        recheck = false
                        ui.notify("Server connected.")
                    }
                }
            }
            if (pending != null) section("Browser sign-in") {
                val path = "/api/mcp/oauth/flows/${segment(pending.id)}"
                ServiceRow("Open browser", httpsLink(pending.link)?.host.orEmpty()) { ui.website(pending.link) }
                ServiceRow("Check sign-in") {
                    ui.runTask("Checking sign-in…") {
                        val answer = ui.gateway.request(path)
                        insist(!answer.has("flow_id") || answer.id("flow_id") == pending.id, CHANGED)
                        when (answer.raw("status").lowercase()) {
                            "pending", "waiting", "started" -> ui.notify("Still waiting for sign-in.")
                            "completed", "approved", "success", "connected" -> { flow = null; ui.done("Sign-in completed.") }
                            else -> { flow = null; ui.notify("Sign-in ended. Refresh and try again.", true) }
                        }
                    }
                }
                ServiceRow("Cancel sign-in", danger = true) {
                    ui.confirm("Cancel sign-in?", "Close the pending request for $name.", "Cancel sign-in", true) {
                        ui.gateway.request(path, "DELETE").accepted()
                        flow = null
                        ui.done("Sign-in cancelled.")
                    }
                }
            }
            if (inspected != null) {
                val filter = inspected.filter
                section("Discovered tools") {
                    Hint(inspected.summary)
                    if (filter == null) Hint("Access rules are unavailable. Review the server’s filters on your gateway.")
                    else Hint(if (filter.asks) "Choose when the Bot must ask for approval." else "This gateway supports allowing or blocking individual tools.")
                }
                val visible = if (search == null) inspected.tools
                    else inspected.tools.filter { matches(ui.page.query, it.name, it.description, it.hints) }
                if (visible.isEmpty() && inspected.tools.isNotEmpty()) section("") { Hint("No matching tools.") }
                entries("", visible) { tool ->
                    Group {
                        ServiceRow(tool.name, details(tool.description, tool.hints))
                        if (filter != null && server.editable) {
                            val original = filter.level(tool.name)
                            val current = changes[tool.name] ?: original
                            val choices = if (toolsReady) filter.choices(tool.name) else emptyList()
                            MenuRow("Tool access", current, choices, { human(it) }) { next ->
                                changes = if (next == original) changes - tool.name else changes + (tool.name to next)
                            }
                            if (current != original) Hint("Saved · " + human(original))
                        }
                    }
                }
            }
            if (server.config) section("") {
                ServiceRow("Remove server", "This removes the server configuration for this Bot.", Icons.Outlined.DeleteOutline,
                    danger = true, enabled = canChange) {
                    ui.confirm("Remove $name?", "Remove the server and its tools from @${ui.bot}. External accounts remain connected at their provider.", "Remove", true) {
                        ui.gateway.sameServer(server)
                        val answer = ui.gateway.rpc("mcp.servers.remove", obj("name" to name))
                        insist(answer.flag("removed") && ui.gateway.servers().none { it.name == name }, UNCONFIRMED)
                        ui.done("Server removed. Start a new chat or reload MCP servers.", back = true)
                    }
                }
            }
        }
    }
}
