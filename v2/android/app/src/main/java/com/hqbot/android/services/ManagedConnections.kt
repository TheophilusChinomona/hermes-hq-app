package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import org.json.JSONObject

internal data class ManagedApp(
    val slug: String, val name: String, val description: String, val category: String,
    val enabled: Boolean, val connected: Boolean, val state: String, val available: Boolean, val editable: Boolean,
) {
    val issue get() = enabled && state in setOf("expired", "revoked", "inactive", "failed")
    val linked get() = connected && enabled && !issue && state != "pending"
    val status get() = when {
        !available -> "Nous sign-in required"
        !enabled -> "Off for this account"
        issue -> human(state) + " · Sign in again"
        state == "pending" -> "Waiting for sign-in"
        linked -> "Connected"
        else -> "No account linked"
    }
    fun matchesText(query: String) = matches(query, slug, name, description, category, status)
}

internal data class AppAccount(val id: String, val alias: String, val label: String, val state: String, val disabled: Boolean, val editable: Boolean) {
    val title get() = alias.ifEmpty { label.ifEmpty { "Connected account" } }
}
internal data class AppAccounts(val rows: List<AppAccount>, val named: Boolean, val editable: Boolean)

internal fun normalizedAlias(value: String): String? {
    val alias = value.trim().lowercase().replace(Regex("\\s+"), "-")
    return alias.takeIf { Regex("[a-z0-9][a-z0-9-]{0,31}").matches(it) }
}

internal fun accountOwner() = obj("type" to "account")
internal suspend fun ServiceGateway.managedApps(): List<ManagedApp> {
    val catalogReply = rpc("connectors.catalog")
    val directory = catalogReply.rows("connectors", true)
    val answer = rpc("connectors.list", obj("owner" to accountOwner()))
    val statuses = answer.rows("connectors", true).associateBy { it.id("connector") }
    val available = answer.flag("available", statuses.isNotEmpty())
    val slugs = (directory.map { it.id("slug") } + statuses.keys).distinct()
    val catalog = directory.associateBy { it.id("slug") }
    return slugs.filter { Regex("[a-z0-9][a-z0-9_-]{0,127}").matches(it) }.map { slug ->
        val row = catalog[slug] ?: obj()
        val account = statuses[slug] ?: obj()
        ManagedApp(slug, row.text("name").ifBlank { human(slug) }, row.text("description"), row.text("category"),
            account.flag("enabled", true), account.flag("connected"), account.text("connection_status"), available,
            catalogReply.editable() && answer.editable() && row.editable() && account.editable())
    }.sortedWith(compareByDescending<ManagedApp> { it.issue }.thenByDescending { it.linked }.thenBy { it.name })
}
internal suspend fun ServiceGateway.accounts(slug: String, target: String = profile): AppAccounts {
    val reply = rpc("connectors.accounts", target = target)
    val rows = reply.rows("accounts", true)
    val accounts = rows.filter { it.id("connector") == slug }.map {
        val id = it.id("connection_id")
        insist(id.isNotBlank())
        AppAccount(id, it.text("alias"), it.text("label"), it.text("status").ifEmpty { "unknown" }, it.flag("disabled"), reply.editable() && it.editable())
    }
    insist(accounts.map { it.id }.distinct().size == accounts.size)
    return AppAccounts(accounts, rows.all { it.has("alias") }, reply.editable())
}

internal data class AccountImpact(val using: List<String>, val unknown: List<String>)
internal suspend fun ServiceGateway.impact(slug: String, account: AppAccount): AccountImpact {
    val using = mutableListOf<String>()
    val unknown = mutableListOf<String>()
    for (bot in profiles) {
        val access = optionalRead { accounts(slug, bot) }
        if (access == null) unknown += bot
        else if (access.rows.any { it.id == account.id && !it.disabled }) using += bot
    }
    checkScope()
    insist(profile in using, CHANGED)
    return AccountImpact(using.sorted(), unknown.sorted())
}

internal data class ManagedTool(
    val slug: String, val name: String, val detail: String, val enabled: Boolean, val locked: Boolean,
    val facet: String = "unclassified", val deprecated: Boolean = false,
) {
    val editable get() = !locked && !deprecated
}
internal data class ManagedRules(
    val enabled: Boolean, val locked: Boolean, val revision: String, val disabled: Set<String>,
    val tools: List<ManagedTool>, val stale: Boolean,
) {
    fun change(slug: String, on: Boolean, tool: String? = null): JSONObject {
        insist(!locked && revision.isNotEmpty(), "Your organization manages this access.")
        val change = if (tool == null) obj("type" to "connector", "connector" to slug, "enabled" to on)
        else {
            insist(enabled && !stale && tools.singleOrNull { it.slug == tool }?.editable == true, CHANGED)
            obj("type" to "tools", "connector" to slug, "disabled_tools" to if (on) disabled - tool else disabled + tool)
        }
        return obj("change" to change, "expected_revision" to revision)
    }
}

internal fun readRules(slug: String, data: JSONObject, inventory: JSONObject?): ManagedRules {
    val layers = data.rows("layers", true)
    val member = layers.singleOrNull { it.raw("kind") == "member" }
    val others = layers.filter { it.raw("kind") != "member" }
    fun allowed(layer: JSONObject): Boolean {
        val body = layer.nested("body")
        return when (body.raw("mode")) {
            "allow" -> slug in body.strings("connectors")
            "deny", "unrestricted" -> slug !in body.strings("disabled_connectors")
            else -> false
        }
    }
    fun disabled(layer: JSONObject) = layer.nested("body").nested("tools").strings(slug).toSet()
    val off = member?.let(::disabled).orEmpty()
    val revision = member?.id("revision").orEmpty()
    val memberTools = member?.nested("body")?.nested("tools")
    val invalidMember = memberTools?.has(slug) == true &&
        (memberTools.optJSONArray(slug)?.length() != off.size || off.any { !safeId(it) })
    val locked = invalidMember || !data.editable() || member?.editable() != true || revision.isBlank() || others.any { !allowed(it) } ||
        member?.nested("body")?.raw("mode") !in listOf("unrestricted", "allow", "deny", "deny-all")
    val valid = inventory != null && inventory.id("connector") == slug && inventory.optJSONArray("tools") != null
    val tools = if (!valid || inventory == null) emptyList() else inventory.rows("tools").mapNotNull { row ->
        val id = row.id("slug").ifEmpty { return@mapNotNull null }
        val hints = row.strings("hints")
        val restricted = others.any { id in disabled(it) } || layers.any { layer ->
            val tags = layer.nested("body").nested("tags")
            tags.strings("disable").any { it in hints } ||
                (tags.strings("enable").isNotEmpty() && tags.strings("enable").none { it in hints })
        }
        val facet = row.raw("facet").takeIf { it in setOf("read", "write", "destructive") } ?: "unclassified"
        ManagedTool(id, row.text("name").ifEmpty { publicText(id) },
            details(row.text("facet").takeIf { it.isNotBlank() }?.let(::human), row.text("description"),
                if (row.flag("deprecated")) "Deprecated" else null),
            !restricted && id !in off, locked || restricted || !row.editable() || !inventory.editable(),
            facet, row.flag("deprecated"))
    }
    return ManagedRules(member != null && layers.all(::allowed), locked, revision, off, tools,
        !valid || inventory?.flag("stale") == true ||
            inventory?.optJSONArray("tools")?.length() != tools.size || tools.distinctBy { it.slug }.size != tools.size)
}

internal suspend fun ServiceGateway.rules(slug: String, refresh: Boolean = false): ManagedRules {
    val policy = rpc("connectors.policy.get")
    val inventory = optionalRead { rpc("connectors.tools", obj("slug" to slug, "refresh" to refresh)) }
    return readRules(slug, policy, inventory)
}

internal class ConnectionFlow(val op: String, val slug: String, val alias: String, val link: String, val expires: Long) {
    fun params() = obj("owner" to accountOwner(), "op_id" to op)
}
internal fun accountFlow(result: JSONObject, slug: String, alias: String, before: ConnectionFlow? = null): ConnectionFlow? {
    val target = result.rows("targets", true).singleOrNull() ?: problem(CHANGED)
    val op = result.id("op_id")
    insist((before == null || before.op == op && before.slug == slug && before.alias == alias) && target.id("name") == slug &&
        (alias.isEmpty() || target.id("alias").isEmpty() || target.id("alias") == alias), CHANGED)
    if (target.raw("state") == "connected") {
        insist(op.isNotEmpty() || before == null && result.flag("settled"), CHANGED)
        return null
    }
    insist(op.isNotEmpty() && !result.flag("settled") && target.raw("state") in listOf("pending", "initiated"),
        "Sign-in didn’t finish. Check your accounts and try again.")
    val link = target.raw("connect_url").ifEmpty { before?.link.orEmpty() }
    insist(httpsLink(link) != null, "Nous didn’t return a secure browser link.")
    return before ?: ConnectionFlow(op, slug, alias, link, System.currentTimeMillis() + 900000)
}

@Composable
internal fun ConnectApps(ui: ServiceUi) {
    val layer = ui.page
    val search = layer.query
    val apps = readService(ui, failure = "Couldn’t load Nous apps. Check your Nous sign-in and try again.") { managedApps() }
    val skills = readService(ui, failure = "Couldn’t load installed skills.") { skills() }
    val choices = listOf("All", "Connected", "Needs attention", "Skills") +
        apps.value.orEmpty().map { it.category }.filter { it.isNotBlank() }.distinct().sorted()
    val filter = layer.choice("section", choices)
    val filtered = apps.value.orEmpty().filter { app ->
        app.matchesText(search) && when (filter) {
            "All" -> true
            "Connected" -> app.linked
            "Needs attention" -> app.issue
            "Skills" -> false
            else -> app.category == filter
        }
    }
    val visible = skills.value.orEmpty().filter { filter in listOf("All", "Skills") && matches(search, it.name, it.description, it.category) }
    val showConnectors = filter == "All" && matches(search, "Connectors", "MCP servers", "integrations")
    val showComposio = filter == "All" && matches(search, "Composio", "Connected apps", "project-wide Bot access")
    ServiceList(ui, "Find apps and skills", controls = { Filters(ui, choices) },
        actionPage = com.hqbot.android.ActionPage.CONNECT) {
        if (showConnectors || showComposio) section("") {
            if (showConnectors) ServiceRow("Connectors", "MCP servers for @${ui.bot}", Icons.Outlined.Cable) { ui.open("Connectors") { Connectors(it) } }
            if (showComposio && showConnectors) DividerLine()
            if (showComposio) ServiceRow("Composio", "Connected apps and project-wide Bot access", Icons.Outlined.Hub) {
                ui.open("Composio") { ComposioBrowser(it) }
            }
        }
        if (filter != "Skills") {
            feedback(apps, "Loading managed apps…")
            if (filtered.isNotEmpty()) item { Hint("Nous accounts are shared by Bots using the same sign-in.") }
            entries("Needs attention", filtered.filter { it.issue }) { ManagedRow(ui, it) }
            entries("Connected", filtered.filter { it.linked }) { ManagedRow(ui, it) }
            entries("Available apps", filtered.filter { !it.issue && !it.linked }) { ManagedRow(ui, it) }
        }
        if (filter in listOf("All", "Skills")) {
            feedback(skills, "Checking skills…")
            entries("Installed skills · ${visible.size}", visible) { SkillRow(ui, it) }
        }
        if (!showConnectors && !showComposio && filtered.isEmpty() && visible.isEmpty() && !apps.loading && !skills.loading) section("") {
            Hint("No matching apps or skills. Try another filter or browse Composio.")
            ServiceRow("Show all apps and skills", icon = Icons.Outlined.ClearAll) {
                layer.query = ""
                layer.choices["section"] = "All"
            }
            ServiceRow("Browse Composio") { ui.open("Composio") { ComposioBrowser(it) } }
        }
    }
}

@Composable
internal fun ManagedRow(ui: ServiceUi, app: ManagedApp) {
    ServiceRow(app.name, details(app.category, app.description.take(110)), Icons.Outlined.Apps, app.status, danger = app.issue) {
        ui.open(app.name) { ManagedAppPage(it, app.slug) }
    }
}

@Composable
private fun ManagedAppPage(ui: ServiceUi, slug: String) {
    val appData = readService(ui, slug) { managedApps().singleOrNull { it.slug == slug } ?: problem(CHANGED) }
    val accounts = readService(ui, slug, "The gateway couldn’t list these accounts. Check your Nous sign-in.") { accounts(slug) }
    val rules = readService(ui, slug, "Member permissions are unavailable for this Nous account.") { rules(slug) }
    var flow by remember { mutableStateOf<ConnectionFlow?>(null) }
    var alias by remember { mutableStateOf("") }
    val app = appData.value
    val accountList = accounts.value
    val policy = rules.value
    val pending = flow
    val aliasId = normalizedAlias(alias)
    val duplicate = accountList?.rows?.any { it.alias == aliasId } == true
    fun connect(previous: AppAccount?) {
        val naming = accountList?.named == true
        val requested = previous?.alias ?: aliasId.orEmpty()
        val title = if (previous == null) "Connect" else "Reconnect"
        ui.confirm("$title ${app?.name}?", "Start sign-in through the Nous account used by @${ui.bot}. Other Bots using this account can access this connection.", title) {
            insist(accountList?.editable == true && app?.editable == true && previous?.editable != false &&
                ui.gateway.accounts(slug) == accountList && ui.gateway.managedApps().singleOrNull { it.slug == slug } == app, CHANGED)
            val body = obj("owner" to accountOwner(), "connectors" to listOf(slug), "reconnect" to (previous != null))
            if (naming && requested.isNotEmpty()) body.put("alias", requested)
            else if (naming && previous != null) body.put("connection_id", previous.id)
            val next = accountFlow(ui.gateway.rpc("connectors.connect", body), slug, requested)
            flow = next
            alias = ""
            if (next == null) ui.done("Account connected.") else ui.notify("Continue in the browser, then check sign-in.")
        }
    }
    fun changeRule(snapshot: ManagedRules, on: Boolean, tool: ManagedTool? = null) {
        val verb = if (on) "Allow" else "Block"
        ui.confirm("$verb ${tool?.name ?: app?.name}?", "Change access for the Nous account used by @${ui.bot}. This policy follows your account across Bots.", verb) {
            insist(app?.editable == true && ui.gateway.managedApps().singleOrNull { it.slug == slug } == app &&
                ui.gateway.rules(slug) == snapshot, CHANGED)
            val answer = ui.gateway.rpc("connectors.policy.set", snapshot.change(slug, on, tool?.slug))
            val current = ui.gateway.rules(slug)
            insist(answer.id("revision").isNotEmpty() && current.revision == answer.id("revision") &&
                (if (tool == null) current.enabled else current.tools.singleOrNull { it.slug == tool.slug }?.enabled) == on, UNCONFIRMED)
            ui.done("Verified Nous access.")
        }
    }

    ServiceList(ui) {
        feedback(appData)
        if (app != null) section("Managed by Nous") {
            ServiceRow(app.name, app.description, status = app.status)
            Hint("This account is shared by Bots using the same Nous sign-in.")
            if (!app.available) ServiceRow("Review provider sign-in") { ui.open("Providers") { Providers(it) } }
            if (app.linked && ui.canDraft) ServiceRow("Start a message", icon = Icons.Outlined.Edit) {
                ui.ask("What can you do with ${app.name}?")
            }
        }
        if (pending != null) section("Waiting for sign-in") {
            ServiceRow("Open sign-in", httpsLink(pending.link)?.host.orEmpty(), Icons.Outlined.OpenInNew) {
                if (pending.expires <= System.currentTimeMillis()) ui.notify("The link expired. Stop waiting and start again.", true)
                else ui.website(pending.link)
            }
            ServiceRow("Check sign-in") {
                ui.runTask("Checking sign-in…") {
                    insist(pending.expires > System.currentTimeMillis(), "The link expired. Stop waiting and start again.")
                    // Explicit status checks can wake a service that is waiting for the browser callback.
                    optionalRead { ui.gateway.rpc("connectors.operation.wake", pending.params()) }
                    val result = ui.gateway.rpc("connectors.operation.status", pending.params())
                    flow = accountFlow(result, slug, pending.alias, pending)
                    if (flow == null) ui.done("Account connected.") else ui.notify("Still waiting for sign-in.")
                }
            }
            ServiceRow("Stop waiting", danger = true) {
                ui.confirm("Stop waiting?", "Close this sign-in request for @${ui.bot}. A completed connection will remain linked.", "Stop waiting") {
                    ui.gateway.rpc("connection.respond", pending.params().put("result", obj("settled_by" to "continue"))).accepted()
                    flow = null
                    ui.done("Stopped waiting for sign-in.")
                }
            }
        }
        feedback(accounts)
        if (accountList != null && app != null) {
            val active = accountList.rows.filterNot { it.disabled }
            val canConnect = app.editable && app.available && app.enabled && accountList.editable && pending == null &&
                !ui.busy && !appData.loading && appData.error.isEmpty() && !accounts.loading && accounts.error.isEmpty()
            entries("Shared accounts", accountList.rows) { account ->
                androidx.compose.foundation.layout.Column {
                    ServiceRow(account.title, if (account.disabled) "Retired" else human(account.state))
                    if (!account.disabled && account.editable && app.editable && pending == null) {
                        if (!ui.demo && (accountList.named || active.size == 1))
                            ServiceRow(if (account.state == "active") "Reconnect" else "Sign in again", enabled = canConnect) { connect(account) }
                        ServiceRow("Manage account", enabled = app.available && !accounts.loading && accounts.error.isEmpty()) {
                            ui.open(account.title) { AccountDetail(it, slug, account, accountList) }
                        }
                    }
                }
            }
            if (!ui.demo && canConnect && (active.isEmpty() || accountList.named)) section(if (active.isEmpty()) "Connect an account" else "Add another account") {
                if (accountList.named) Field("Account name", alias, hint = "Use a short name such as work or home.", limit = 32) { alias = it }
                if (duplicate) Hint("That name is already in use.", true)
                Action("Start sign-in", !duplicate && (alias.isEmpty() && active.isEmpty() || aliasId != null)) { connect(null) }
            }
        }
        feedback(rules, "Checking permissions…")
        if (policy != null) {
            val canChangePolicy = app?.available == true && app.editable && !ui.busy && !appData.loading &&
                appData.error.isEmpty() && !rules.loading && rules.error.isEmpty()
            section("Nous permissions") {
                SwitchRow("Allow ${app?.name ?: human(slug)}", policy.enabled,
                    if (policy.locked) "Managed by your organization." else "Applies to the shared account.",
                    !policy.locked && canChangePolicy) { changeRule(policy, it) }
                if (app != null && policy.tools.any { it.editable }) {
                    ServiceRow("Quick Choices", "Review a preset or change several tools together.", Icons.Outlined.Tune,
                        enabled = canChangePolicy && policy.enabled && !policy.stale && !policy.locked) {
                        ui.open("Tool access") { ManagedToolEditor(it, app, policy) }
                    }
                }
                if (policy.stale) Hint("The tool list may be out of date. Refresh it before editing.")
                ServiceRow("Refresh available tools", icon = Icons.Outlined.Refresh) {
                    ui.confirm("Refresh tools?", "Ask Nous for the latest tool list for ${app?.name ?: slug}.", "Refresh") {
                        rules.value = ui.gateway.rules(slug, true)
                        ui.notify("Tool list refreshed.")
                    }
                }
            }
            entries("Available tools · ${policy.tools.size}", policy.tools) { tool ->
                SwitchRow(tool.name, tool.enabled, tool.detail,
                    policy.enabled && !policy.stale && tool.editable && canChangePolicy) { changeRule(policy, it, tool) }
            }
        }
    }
}

@Composable
private fun AccountDetail(ui: ServiceUi, slug: String, item: AppAccount, list: AppAccounts) {
    var alias by remember { mutableStateOf(item.alias) }
    val next = normalizedAlias(alias)
    var impact by remember { mutableStateOf<AccountImpact?>(null) }
    ProtectEdits(ui, alias != item.alias) { alias = item.alias }
    ServiceList(ui, refresh = false) {
        section("Shared Nous account") {
            ServiceRow(item.title, human(item.state))
            if (list.named) {
                Field("Account name", alias, limit = 32) { alias = it }
                Action("Rename account", next != null && next != item.alias && list.rows.none { it.alias == next }) {
                    ui.confirm("Rename this account?", "Use “$next” for this shared $slug account. This changes its name for every Bot using it.", "Rename") {
                        insist(item.editable && list.editable && ui.gateway.accounts(slug) == list, CHANGED)
                        val answer = ui.gateway.rpc("connectors.accounts.rename", obj("connection_id" to item.id, "alias" to next))
                        insist(answer.id("connection_id") == item.id && answer.id("connector") == slug && answer.id("alias") == next, UNCONFIRMED)
                        ui.done("Account renamed.", back = true)
                    }
                }
            }
        }
        section("Disconnect") {
            ServiceRow("Check affected Bots", "See which Bots share this account.") {
                ui.runTask("Checking shared access…") { impact = ui.gateway.impact(slug, item) }
            }
            val affected = impact
            if (affected != null) {
                val names = affected.using.joinToString { "@$it" }
                val unknown = affected.unknown.joinToString { "@$it" }
                Hint("Used by $names." + if (unknown.isNotEmpty()) " Couldn’t check $unknown." else "")
                Action("Disconnect account", !ui.busy && alias == item.alias, danger = true) {
                    ui.confirm("Disconnect ${item.title}?", "Remove this shared connection for $names. Other Bots using this Nous account may also lose access." +
                        if (unknown.isEmpty()) "" else " Couldn’t check $unknown.", "Disconnect", true) {
                        insist(item.editable && list.editable && ui.gateway.impact(slug, item) == affected && ui.gateway.accounts(slug) == list, CHANGED)
                        val reply = ui.gateway.rpc("connectors.accounts.remove", obj("connection_id" to item.id))
                        insist(reply.id("connection_id") == item.id && reply.id("connector") == slug && reply.raw("status") == "removed", UNCONFIRMED)
                        ui.done("Shared account disconnected.", back = true)
                    }
                }
            }
        }
    }
}
