package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import kotlinx.coroutines.delay

private val popularToolkits = listOf("gmail", "googlecalendar", "googledrive", "slack", "github", "notion", "outlook",
    "googlesheets", "linear", "dropbox", "hubspot", "googledocs", "jira", "asana", "trello", "zoom")
private val toolkitCategories = linkedMapOf(
    "Email & Calendar" to listOf("gmail", "googlecalendar", "outlook", "calendly", "cal", "mailchimp", "sendgrid"),
    "Docs & Files" to listOf("googledrive", "googledocs", "googlesheets", "notion", "dropbox", "box", "one_drive", "airtable", "confluence"),
    "Chat & Meetings" to listOf("slack", "discord", "microsoft_teams", "zoom", "telegram", "whatsapp"),
    "Developer Tools" to listOf("github", "gitlab", "linear", "jira", "sentry", "vercel", "supabase", "bitbucket"),
    "Sales & CRM" to listOf("hubspot", "salesforce", "pipedrive", "attio", "apollo", "zoho"),
    "Tasks & Projects" to listOf("asana", "trello", "todoist", "clickup", "monday", "linear", "notion"),
)

@Composable
internal fun ComposioBrowser(ui: ServiceUi) {
    val layer = ui.page
    val access = ui.composio
    SideEffect { layer.onRemoved = access::close }
    val data = readService(ui) { access.snapshot() }
    val state = data.value
    if (state != null && state.record != null && access.linked(state) && data.error.isEmpty() && !data.loading) {
        ToolkitBrowser(ui, state)
        return
    }
    ServiceList(ui) {
        feedback(data, "Checking the gateway project…")
        if (state != null && !data.loading && data.error.isEmpty()) section("Composio") {
            val new = state.record == null
            ServiceRow(if (new) "Set up Composio" else "Open the gateway project",
                "Connect apps once, then choose the Bots that can use them.", Icons.Outlined.Hub)
            if (ui.demo) {
                Hint("The sample project was unlinked. Open a new demo session to restore it.")
            } else {
                Hint("Enter your project API key. It stays in memory until you leave Composio. Granting a Bot access also saves a key on its gateway.")
                Action(if (new) "Set up with a key" else "Enter project key") {
                    ui.secrets(if (new) "Set up Composio?" else "Open Composio?",
                        if (new) "Create a shared session with Composio and save its reference on this gateway’s default Bot. You choose Bot access separately."
                        else "Send the key directly to Composio to verify the gateway’s current session.",
                        listOf(SecretField(PROJECT_KEY, "Project API key")), if (new) "Set up" else "Verify") {
                        access.verify(state, it.getValue(PROJECT_KEY))
                        ui.done("Project verified. Review Bot access before connecting apps.")
                    }
                }
                ServiceRow("Get a key", "In your Composio project, open Settings › API Keys.", Icons.Outlined.OpenInNew) {
                    ui.website("https://platform.composio.dev")
                }
            }
        }
    }
}

@Composable
private fun ToolkitBrowser(ui: ServiceUi, state: GatewayProject) {
    val access = ui.composio
    val layer = ui.page
    val labels = listOf("Popular", "Connected", "All apps") + toolkitCategories.keys
    val filter = layer.choice("section", labels)
    val search = layer.query.trim()
    val home = filter == "Popular" && search.isEmpty()
    val linked = readService(ui, state, "Couldn’t load connected apps.") { access.connected(state) }
    val slugs = if (home) popularToolkits else toolkitCategories[filter].orEmpty()
    val catalog = if (filter != "Connected") readService(ui, Triple(search, filter, state), "Couldn’t load the app catalog.") {
        if (search.isNotEmpty() && !demo) delay(320)
        access.page(state, search, slugs)
    } else null
    val more = remember(catalog, ui.version, catalog?.attempt) { mutableStateListOf<ToolkitPage>() }
    val current = linked.value.orEmpty().filter { matches(search, it.name, it.slug, it.description) }
    val page = catalog?.value
    val cursor = more.lastOrNull()?.next ?: page?.next.orEmpty()
    val found = (page?.items.orEmpty() + more.flatMap { it.items }).distinctBy { it.slug }
    val suggestions = found.filter { app -> !app.connected && current.none { it.slug == app.slug } }
        .sortedBy { popularToolkits.indexOf(it.slug).let { i -> if (i < 0) Int.MAX_VALUE else i } }.take(8)
    fun open(app: ComposioApp) = ui.open(app.name) { ComposioDetail(it, state, app) }
    ServiceList(ui, "Search Composio", controls = { Filters(ui, labels) }) {
        if (home || filter == "Connected") {
            section("Gateway project") {
                ServiceRow("Bot access", "Choose which Bots can use all connected accounts.", Icons.Outlined.SmartToy) {
                    ui.open("Bot access") { ProjectAccess(it, state) }
                }
                if (!ui.demo) ServiceRow("Open Composio", "Manage the project in your browser.", Icons.Outlined.OpenInNew) {
                    ui.website("https://platform.composio.dev")
                }
                if (!ui.demo) ServiceRow("Forget key on this device", "Close this browser without changing gateway access.", Icons.Outlined.Lock) {
                    access.close()
                    ui.done("The key was cleared from this browser.")
                }
            }
            feedback(linked, "Loading connections…")
            entries("Needs attention", current.filter { it.issue }) { app -> ToolkitRow(app, ui.demo) { open(app) } }
            entries("Connected", current.filterNot { it.issue }) { app -> ToolkitRow(app, ui.demo) { open(app) } }
            if (linked.value != null && current.isEmpty()) item {
                Hint(if (search.isBlank()) "No connected apps yet. Open an app to connect it." else "No connected apps match this search.")
            }
        }
        if (catalog != null) {
            feedback(catalog, "Finding apps…")
            if (home && suggestions.isNotEmpty()) {
                item { SectionTitle("Popular apps") }
                item { AppSuggestions(suggestions, { it.name }, ::open) { if (ui.demo) null else it.slug } }
            } else if (!home) {
                entries(if (search.isNotEmpty()) "Search results" else filter, found) { app -> ToolkitRow(app, ui.demo) { open(app) } }
                if (cursor.isNotEmpty()) item {
                    Action("Load more apps", enabled = !ui.busy) {
                        ui.runTask("Getting more apps…") {
                            val next = access.page(state, search, slugs, cursor)
                            insist(next.next.isEmpty() || next.next != cursor, "Composio returned the same page. Refresh the list.")
                            more.add(next)
                        }
                    }
                }
            }
            if (page != null && (if (home) suggestions.isEmpty() else found.isEmpty())) item {
                Hint(if (home) "Choose All apps to explore the catalog." else "No apps match your search. Try another category.")
            }
        }
    }
}

@Composable
private fun ToolkitRow(app: ComposioApp, demo: Boolean, open: () -> Unit) {
    val status = when {
        app.issue -> "Needs attention"
        app.connected -> "Connected"
        app.noAuth -> "No sign-in needed"
        app.custom -> "Custom OAuth"
        else -> ""
    }
    ServiceRow(app.name, app.description.take(150), Icons.Outlined.Apps, status, danger = app.issue,
        logo = if (demo) null else app.slug, onClick = open)
}

@Composable
private fun ProjectAccess(ui: ServiceUi, state: GatewayProject) {
    val access = ui.composio
    val data = readService(ui, state) { access.grants(state) }
    val rows = data.value.orEmpty()
    val future = state.record?.allBots == true
    val active = !data.loading && data.error.isEmpty()
    ServiceList(ui, "Find a Bot") {
        feedback(data, "Checking access for each Bot…")
        item { Hint("Each enabled Bot can use the project’s connected apps and accounts. Changes take effect in a new chat or after reloading connectors.") }
        if (future) section("New Bots") {
            ServiceRow("Stop automatic access", "Other devices can currently enable new Bots. Android only grants access after review.",
                Icons.Outlined.Group, enabled = active) {
                ui.confirm("Stop automatic access?", "Keep existing grants and turn off automatic access for future Bots on this gateway.", "Turn off") {
                    access.turnOffFuture(state)
                    ui.done("New Bots now need a grant.", back = true)
                }
            }
        }
        entries("Bot access", rows.filter { matches(ui.page.query, it.bot) }) { grant ->
            val bot = grant.bot
            fun change(allow: Boolean) {
                val verb = if (allow) "Grant access" else "Revoke access"
                val impact = when {
                    !allow -> "Remove the Composio server from @$bot. The gateway key stays in Passwords until you remove it separately."
                    grant.state == "disabled" -> "Re-enable the existing server for @$bot. It will use the gateway’s saved key."
                    else -> "Save this project key and install its Composio server on @$bot. This grants access to all connected accounts."
                }
                ui.confirm("$verb for @$bot?", impact, verb, !allow) {
                    access.changeAccess(state, grant, allow)
                    ui.done("Updated @$bot. Start a new chat or reload connectors to use the change.")
                }
            }
            when (grant.state) {
                "off", "on" -> SwitchRow("@$bot", grant.state == "on",
                    if (grant.state == "on" && future) "Turn off automatic access before revoking." else "",
                    active && !(future && grant.state == "on")) { change(it) }
                "disabled" -> {
                    ServiceRow("@$bot", "Composio is disabled.", enabled = active) { change(true) }
                    if (!future) ServiceRow("Remove server from @$bot", danger = true, enabled = active) { change(false) }
                }
                "conflict" -> ServiceRow("@$bot", "A different or managed server uses this name. Review it in Connectors.", status = "Needs attention")
                else -> ServiceRow("@$bot", "Can’t verify this Bot’s access.", status = "Unavailable")
            }
        }
        if (rows.isNotEmpty() && !future && rows.all { it.state == "off" } && !ui.demo) section("Project") {
            ServiceRow("Unlink project", icon = Icons.Outlined.LinkOff, danger = true, enabled = active) {
                ui.confirm("Unlink Composio?", "Remove the shared project reference from the gateway and forget this device’s key. Connected accounts remain with Composio.", "Unlink", true) {
                    access.unlink(state)
                    ui.done("Project unlinked.", back = true)
                }
            }
        }
    }
}

@Composable
private fun ComposioDetail(ui: ServiceUi, state: GatewayProject, app: ComposioApp) {
    val access = ui.composio
    val accounts = readService(ui, app.slug, "Couldn’t check these accounts.") { access.accounts(state, app.slug) }
    val tools = readService(ui, app.slug, "Couldn’t load tools for this app.") { access.tools(state, app.slug) }
    val rows = accounts.value.orEmpty()
    val active = rows.count { it.state == "ACTIVE" }
    var alias by remember { mutableStateOf("") }
    var pending by remember { mutableStateOf<AppLink?>(null) }
    val next = normalizedAlias(alias)
    val link = pending
    val canEdit = accounts.error.isEmpty() && !accounts.loading && accounts.value != null
    ServiceList(ui) {
        section("About this app") {
            ServiceRow(app.name, app.description, Icons.Outlined.Apps, if (active > 0) "Connected" else "",
                logo = if (ui.demo) null else app.slug)
            ServiceRow("Bot access", "All enabled Bots can use connected accounts.", Icons.Outlined.SmartToy) {
                ui.open("Bot access") { ProjectAccess(it, state) }
            }
        }
        feedback(accounts, "Checking accounts…")
        entries("Accounts", rows) { row ->
            val label = row.alias.ifBlank { "Account ${rows.indexOf(row) + 1}" }
            ServiceRow(label, details(human(row.state.lowercase()), row.date), Icons.Outlined.AccountCircle, enabled = canEdit && link == null) {
                ui.open(label) { ComposioAccount(it, state, app, rows, row) }
            }
        }
        if (canEdit) section("Connection") {
            when {
                app.noAuth -> Hint("This app works without signing in.")
                ui.demo -> Hint("Sign-in is off in the demo. You can review tools and manage sample accounts.")
                link != null -> {
                    Hint("Finish signing in through Composio, then return here to verify this account.")
                    ServiceRow("Continue in browser", icon = Icons.Outlined.OpenInNew) {
                        if (System.currentTimeMillis() > link.expires) {
                            pending = null
                            ui.notify("The link expired. Start a new connection.", true)
                        } else ui.website(link.url)
                    }
                    Action("Check connection") {
                        ui.runTask("Verifying account…") {
                            insist(access.snapshot() == state, CHANGED)
                            val verified = access.accounts(state, app.slug).singleOrNull { it.id == link.account }
                            insist(verified?.state == "ACTIVE", "The account isn’t active yet. Finish sign-in, then check again.")
                            pending = null
                            alias = ""
                            ui.done("Connected ${app.name}.")
                        }
                    }
                    ServiceRow("Dismiss link", "This won’t revoke access if sign-in has already finished.") { pending = null }
                }
                active > 0 && !access.multi() -> Hint("This session supports one account per app.")
                active >= 5 -> Hint("This app has reached its five-account limit.")
                else -> {
                    if (app.custom) ServiceRow("Custom OAuth setup", "Check your app’s authentication settings in Composio.", Icons.Outlined.OpenInNew) {
                        ui.website("https://platform.composio.dev")
                    }
                    if (access.multi()) Field(if (active == 0) "Account name (optional)" else "Account name", alias,
                        hint = "Use up to 32 letters, numbers or hyphens.", limit = 32) { alias = it }
                    val unique = next != null && rows.none { it.alias.equals(next, true) }
                    Action(if (active == 0) "Connect account" else "Add account", enabled = unique || active == 0 && alias.isBlank()) {
                        ui.confirm("Connect ${app.name}?", "Create a sign-in link for this gateway project. All enabled Bots can use the account once you grant access.", "Create link") {
                            pending = access.link(state, app, rows, next.orEmpty())
                        }
                    }
                }
            }
        }
        if ((active > 0 || app.noAuth) && ui.canDraft) section("Try it") {
            val prompt = when (app.slug) {
                "gmail", "outlook" -> "What’s new in my inbox today?"
                "googlecalendar" -> "What’s on my calendar tomorrow?"
                "github" -> "Which pull requests need my review?"
                else -> "What can you do with ${app.name}?"
            }
            ServiceRow(prompt, "Open as a draft for @${ui.bot}", Icons.Outlined.Edit) { ui.ask(prompt) }
        }
        feedback(tools, "Finding tools…")
        entries("Available tools", tools.value.orEmpty()) { tool -> ServiceRow(tool.first, tool.second) }
    }
}

@Composable
private fun ComposioAccount(ui: ServiceUi, state: GatewayProject, app: ComposioApp, before: List<LinkedAccount>, row: LinkedAccount) {
    var alias by remember { mutableStateOf(row.alias) }
    val next = normalizedAlias(alias)
    val title = row.alias.ifEmpty { "Account ${before.indexOf(row) + 1}" }
    ProtectEdits(ui, alias != row.alias) { alias = row.alias }
    ServiceList(ui, refresh = false) {
        section(app.name) {
            ServiceRow(title, details(human(row.state.lowercase()), row.date), Icons.Outlined.AccountCircle)
            if (ui.composio.multi()) {
                Field("Account name", alias, hint = "Use up to 32 letters, numbers or hyphens.", limit = 32) { alias = it }
                Action("Save name", enabled = next != null && before.none { it.alias.equals(next, true) }) {
                    ui.confirm("Rename $title?", "Use “$next” for this account across the whole project.", "Rename") {
                        ui.composio.editAccount(state, app, before, row, next ?: problem(CHANGED))
                        ui.done("Account renamed.", back = true)
                    }
                }
            }
            ServiceRow("Disconnect account", icon = Icons.Outlined.LinkOff, danger = true) {
                ui.confirm("Disconnect $title?", "All Bots using this project will lose access to this ${app.name} account.", "Disconnect", true) {
                    ui.composio.editAccount(state, app, before, row, null)
                    ui.done("Account disconnected.", back = true)
                }
            }
        }
    }
}
