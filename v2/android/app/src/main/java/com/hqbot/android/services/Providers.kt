package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*

private val providerTabs = listOf("Models", "Sign-ins", "Accounts", "Custom", "Keys")

@Composable
internal fun Providers(ui: ServiceUi) {
    when (ui.page.choice("section", providerTabs)) {
        "Sign-ins" -> ProviderLogins(ui)
        "Accounts" -> ProviderPools(ui)
        "Custom" -> CustomProviders(ui)
        "Keys" -> ProviderKeys(ui)
        else -> ModelProviders(ui)
    }
}

@Composable
internal fun ProviderTabs(ui: ServiceUi) = Filters(ui, providerTabs)

@Composable
private fun ModelProviders(ui: ServiceUi, helper: ModelAssignment? = null) {
    val catalog = readService(ui) { modelCatalog() }
    val main = readService(ui, helper?.task) {
        if (helper == null) defaultModel() else auxiliary().singleOrNull { it.task == helper.task } ?: problem(CHANGED)
    }
    val selected = main.value
    val layer = ui.page
    val filtered = catalog.value.orEmpty().filter { provider ->
        matches(layer.query, provider.slug, provider.name, provider.auth) || provider.models.any { matches(layer.query, it.id) }
    }.sortedWith(compareByDescending<ModelProvider> { it.slug == selected?.provider }.thenByDescending { it.ready }.thenBy { it.name })
    ServiceList(ui, "Search providers and models", controls = { if (helper == null) ProviderTabs(ui) }) {
        feedback(main, "Checking the current model…")
        if (helper == null) section("Models for @${ui.bot}") {
            if (selected != null) ServiceRow("Default model", selected.summary, Icons.Outlined.SmartToy)
            ServiceRow("Helper models", "Set separate models for vision, compression and other tasks.", Icons.Outlined.Tune) {
                ui.open("Helper models") { HelperAssignments(it) }
            }
            ServiceRow("Fallback models", "Choose which models to try if the default fails.", Icons.Outlined.SwapVert) {
                ui.open("Fallback models") { FallbackModels(it) }
            }
            if (ui.bot == "default") ServiceRow("Mixture of Agents", "Combine several models into a single response.", Icons.Outlined.Hub) {
                ui.open("Mixture of Agents") { MixtureModels(it) }
            }
            ServiceRow("Add a provider", "Sign in, add a key or connect an endpoint.", Icons.Outlined.Add) {
                ui.open("Add a provider") { ProviderSetup(it) }
            }
        } else if (selected != null) section("${human(helper.task)} model") {
            ServiceRow("Current choice", selected.summary)
            if (!selected.follows) ServiceRow("Follow the main model", icon = Icons.Outlined.Link, enabled = selected.editable && main.error.isEmpty()) {
                ui.confirm("Follow the main model?", "Use @${ui.bot}’s default model for ${human(helper.task)}. Usage and cost may change.", "Use main model") {
                    val warning = ui.gateway.changeModel(ModelRequest(selected, "main", ""))
                    insist(warning == null, "Hermes requires an additional cost review for this change. Check the main model on the gateway.")
                    ui.done("Updated the helper model.", back = true)
                }
            }
        }
        feedback(catalog, "Loading providers…")
        entries("Providers · ${filtered.size}", filtered) { provider ->
            val current = provider.slug == selected?.provider || helper == null && provider.current
            ServiceRow(provider.name, details("${provider.models.size} models", human(provider.auth)), Icons.Outlined.Memory,
                when { current -> "Current"; !provider.ready -> "Needs setup"; else -> "Ready" }) {
                ui.open(provider.name) { ProviderModels(it, provider.slug, helper?.task.orEmpty()) }
            }
        }
        if (catalog.value != null && filtered.isEmpty()) item { Hint("No providers match this search. Check Sign-ins, Keys or Custom for more options.") }
    }
}

@Composable
private fun HelperAssignments(ui: ServiceUi) {
    val data = readService(ui) { auxiliary() }
    val rows = data.value.orEmpty().filter { matches(ui.page.query, it.task, it.summary) }
    ServiceList(ui, "Search tasks") {
        feedback(data)
        entries("Tasks for @${ui.bot}", rows) { item ->
            ServiceRow(human(item.task), item.summary, Icons.Outlined.Tune, if (!item.editable) "Managed on gateway" else "",
                enabled = item.editable) {
                ui.open(human(item.task)) { ModelProviders(it, item) }
            }
        }
        if (rows.isEmpty() && data.value != null) item { Hint("No matching helper tasks.") }
    }
}

@Composable
private fun ProviderSetup(ui: ServiceUi) {
    ServiceList(ui, refresh = false) {
        section("For @${ui.bot}") {
            ServiceRow("Sign in", "Use an existing subscription.", Icons.Outlined.AccountCircle) {
                ui.open("Provider sign-ins") { ProviderLogins(it, standalone = true) }
            }
            ServiceRow("API key", "Set up a supported provider.", Icons.Outlined.Key) {
                ui.open("Provider keys") { EnvironmentKeys(it, "Providers") }
            }
            ServiceRow("Custom endpoint", "Connect your own compatible service.", Icons.Outlined.Dns) {
                ui.open("New endpoint") { EndpointEditor(it, null) }
            }
        }
    }
}

@Composable
private fun ProviderModels(ui: ServiceUi, slug: String, task: String) {
    val catalog = readService(ui, slug) {
        modelCatalog().singleOrNull { it.slug == slug } ?: problem("This provider is no longer listed.")
    }
    val selection = readService(ui, task) {
        if (task.isEmpty()) defaultModel() else auxiliary().singleOrNull { it.task == task } ?: problem(CHANGED)
    }
    val provider = catalog.value
    val before = selection.value
    val label = if (task.isEmpty()) "default model" else "${human(task)} model"
    var custom by remember { mutableStateOf("") }
    var warning by remember(ui.version) { mutableStateOf<CostReview?>(null) }
    val pending = warning
    val scroll = ui.page.scroll
    val canSet = provider?.ready == true && provider.editable && before?.editable == true && pending == null &&
        !selection.loading && !catalog.loading && selection.error.isEmpty() && catalog.error.isEmpty()
    fun set(model: String, review: CostReview? = null) {
        val choice = ModelRequest(before ?: return, slug, model)
        val cost = review?.warning ?: "The provider may charge for requests. Existing conversations keep their model."
        ui.confirm("Change $label?", "Use $model from ${provider?.name ?: slug} for @${ui.bot}.\n\n$cost",
            if (review == null) "Use model" else "Accept cost") {
            warning = null
            val result = ui.gateway.changeModel(choice, review)
            if (result == null) ui.done("Changed @${ui.bot}’s $label.", back = task.isNotEmpty())
            else {
                warning = result
                scroll.scrollToItem(0)
            }
        }
    }
    ServiceList(ui, "Search models") {
        if (pending != null) section("Review cost") {
            ServiceRow(pending.request.model, pending.warning, Icons.Outlined.Info)
            Action("Review and continue") { set(pending.request.model, pending) }
            ServiceRow("Keep current model") { warning = null }
        }
        feedback(catalog)
        feedback(selection, "Checking the selected model…")
        if (provider != null) {
            section("Provider") {
                ServiceRow(provider.name, details(human(provider.auth), if (provider.ready) "Ready" else "Needs setup"), Icons.Outlined.Memory)
                if (provider.key.isNotEmpty()) ServiceRow("Provider key", provider.key, Icons.Outlined.Key) { ui.openKey(provider.key) }
                if (providerId(slug)) {
                    ServiceRow("Accounts and rotation", "Review keys in this provider’s pool.", Icons.Outlined.PeopleOutline) {
                        ui.open("${provider.name} accounts") { PoolDetail(it, slug) }
                    }
                }
                if (!provider.ready) ServiceRow("Set up a provider", icon = Icons.Outlined.Add) {
                    ui.open("Provider setup") { ProviderSetup(it) }
                }
            }
            val models = provider.models.filter { matches(ui.page.query, it.id) }
            entries("Choose $label", models) { model ->
                val selected = before != null && before.provider == slug && before.model == model.id
                val detail = details(model.context?.let { "$it tokens" }, "Reasoning".takeIf { model.reasoning }, "Fast".takeIf { model.fast })
                ServiceRow(model.id, detail, status = if (selected) "Selected" else "",
                    enabled = canSet && !selected) { set(model.id) }
            }
            if (provider.models.isEmpty() && provider.ready) section("Model ID") {
                Field("Model ID", custom, limit = 512, hint = "Use the exact ID supplied by the provider.") { custom = it }
                Action("Review model", enabled = canSet && modelId(custom.trim())) { set(custom.trim()) }
            } else if (models.isEmpty()) item { Hint("This provider has no matching models.") }
        }
    }
}

@Composable
private fun ProviderKeys(ui: ServiceUi) {
    val data = readService(ui) { environmentKeys() }
    val rows = data.value.orEmpty().filter {
        !it.channel && it.category == "provider" && matches(ui.page.query, it.key, it.provider, it.label, it.detail)
    }.sortedByDescending { it.set }
    ServiceList(ui, "Search provider keys", controls = { ProviderTabs(ui) }) {
        feedback(data)
        entries("Provider keys · ${rows.size}", rows) { row ->
            ServiceRow(row.label.ifEmpty { row.key }, details(row.key.takeIf { row.label.isNotEmpty() }, row.detail), Icons.Outlined.Key,
                if (row.set) "Configured" else "Not set") { ui.openKey(row.key) }
        }
        if (data.value != null && rows.isEmpty()) item { Hint("No matching provider keys on this gateway.") }
    }
}

@Composable
private fun ProviderPools(ui: ServiceUi) {
    val data = readService(ui) { poolEntries() }
    val grouped = data.value.orEmpty().filter { matches(ui.page.query, it.provider, it.label) }.groupBy { it.provider }
    ServiceList(ui, "Search account pools", controls = { ProviderTabs(ui) }) {
        feedback(data)
        item { Hint("Hermes can rotate accounts when a provider reaches its limit. Open a provider in Models to start a pool.") }
        entries("Credential pools", grouped.keys.sorted()) { provider ->
            val accounts = grouped.getValue(provider)
            ServiceRow(human(provider), accounts.joinToString { it.label.ifEmpty { "Account ${it.index}" } }, Icons.Outlined.PeopleOutline) {
                ui.open(human(provider)) { PoolDetail(it, provider) }
            }
        }
        if (data.value != null && grouped.isEmpty()) item { Hint("No matching accounts in the gateway’s pools.") }
    }
}

private suspend fun ServiceGateway.rotation(provider: String): String {
    val data = request(CONFIG)
    insist(data.editable(), "The gateway manages account rotation.")
    return data.nested("credential_pool_strategies").id(provider).ifEmpty { "fill_first" }
}

@Composable
internal fun PoolDetail(ui: ServiceUi, provider: String) {
    val data = readService(ui, provider) { pool(provider) }
    val rows = data.value.orEmpty()
    val policy = if (rows.isNotEmpty()) readService(ui, provider) { rotation(provider) } else null
    val ready = data.value != null && data.error.isEmpty() && !data.loading
    var label by remember { mutableStateOf("") }
    val name = label.trim()
    ServiceList(ui) {
        feedback(data, "Checking accounts…")
        if (policy != null) {
            feedback(policy, "Reading rotation policy…")
            val current = policy.value
            if (current != null) section("Account rotation") {
                MenuRow("Strategy", current, rotations.keys.toList(), { rotations[it] ?: human(it) }) { choice ->
                    if (choice != current) ui.confirm("Change account rotation?", "For @${ui.bot}, use “${rotations[choice]}” with $provider.", "Change strategy") {
                        insist(choice in rotations && ui.gateway.rotation(provider) == current, CHANGED)
                        ui.gateway.checkPool(provider, rows)
                        val patch = obj("credential_pool_strategies" to obj(provider to choice))
                        ui.gateway.request(CONFIG, "PUT", obj("config" to patch)).accepted()
                        insist(ui.gateway.rotation(provider) == choice, UNCONFIRMED)
                        ui.done("Account rotation updated.")
                    }
                }
            }
        }
        entries("Accounts", rows) { row ->
            val title = row.label.ifEmpty { "Account ${row.index}" }
            ServiceRow(title, human(row.status), Icons.Outlined.AccountCircle,
                if (row.removable) "Manual API key" else "Managed by provider")
            if (row.removable) ServiceRow("Remove $title", icon = Icons.Outlined.DeleteOutline, danger = true, enabled = ready) {
                ui.confirm("Remove $title?", "Remove this account from @${ui.bot}’s $provider pool. Hermes will stop using it.", "Remove", true) {
                    ui.gateway.removePoolEntry(row)
                    ui.done("Account removed.")
                }
            }
        }
        if (ready && rows.isEmpty()) item { Hint("No pooled accounts for this provider.") }
        if (ready && !ui.demo) section("Add an API key") {
            Field("Account label", label, hint = "Choose a unique label. Enter the key in the next step.", limit = 80) { label = it }
            val unique = modelId(name) && rows.none { it.label.equals(name, true) }
            Action("Add account", enabled = unique) {
                ui.secrets("Add $name?", "Save a key on the gateway for @${ui.bot}’s $provider pool. Requests can be billed to this account.",
                    listOf(SecretField("key", "API key")), "Add account") { values ->
                    val secret = values.getValue("key").trim()
                    insist(safeCredential(secret) && name != secret && providerId(provider), CHANGED)
                    ui.gateway.checkPool(provider, rows)
                    val result = ui.gateway.request(POOL, "POST", obj("provider" to provider, "api_key" to secret, "label" to name)).accepted(true)
                    insist(result.id("provider") == provider && ui.gateway.pool(provider).any { it.label == name }, UNCONFIRMED)
                    label = ""
                    ui.done("Account added.")
                }
            }
        }
    }
}
