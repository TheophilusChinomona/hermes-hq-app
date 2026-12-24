package com.hqbot.android.services

import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONObject

@Composable
internal fun Marketplace(ui: ServiceUi) {
    val layer = ui.page
    val kinds = listOf("All", "Skills", "Plugins", "Installed")
    val filter = layer.choice("section", kinds)
    val search = layer.query
    val installedSkills = readService(ui, failure = "Couldn’t check installed skills.") { skills() }
    val installedPlugins = readService(ui, failure = "Couldn’t check installed plugins.") { plugins() }
    var refreshPublic by remember { mutableIntStateOf(0) }
    val plugins = readService(ui, refreshPublic, "Couldn’t refresh the public plugin catalog.") {
        if (demo) fiction!!.listings(AddonKind.Plugin) else PublicCatalog.catalog(AddonKind.Plugin, refreshPublic > 0)
    }
    val skills = readService(ui, refreshPublic, "Couldn’t refresh the public skill catalog. You can still use Skills Hub.") {
        if (demo) fiction!!.listings(AddonKind.Skill) else PublicCatalog.catalog(AddonKind.Skill, refreshPublic > 0)
    }
    val skillRows = installedSkills.value.orEmpty()
    val pluginRows = installedPlugins.value.orEmpty()
    val catalog = remember(plugins.value, skills.value, filter) {
        (if (filter == "Skills") emptyList() else plugins.value.orEmpty()) +
            (if (filter == "Plugins") emptyList() else skills.value.orEmpty())
    }
    val categories = remember(catalog) { listOf("All categories") + catalog.map { it.category }.distinct().sorted() }
    val sources = remember(catalog) { listOf("All sources") + catalog.filter { it.kind == AddonKind.Skill }.map { it.source }.distinct().sorted() }
    val tiers = listOf("All publishers", "Official", "Certified", "Community")
    val order = listOf("Featured", "Most stars", "Recent", "Name")
    val category = layer.choice("category", categories)
    val tier = layer.choice("tier", tiers)
    val sort = layer.choice("sort", order)
    val source = layer.choice("source", sources)
    val ranked = remember(catalog, filter, category, tier, sort, source, search) { mutableStateOf<List<Listing>?>(null) }
    LaunchedEffect(ranked) {
        if (filter == "Installed") return@LaunchedEffect
        ranked.value = withContext(Dispatchers.Default) {
            val words = catalogWords(search)
            val context = currentCoroutineContext()
            val filtered = catalog.asSequence().filter {
                context.ensureActive()
                (category == categories.first() || it.category == category) &&
                    (tier == tiers.first() || it.tier == tier) && (source == sources.first() || it.source == source)
            }.map { it to it.score(words) }.filter { it.second > 0 }.toList()
            val byScore = compareByDescending<Pair<Listing, Int>> { it.second }
            filtered.sortedWith(when (sort) {
                "Name" -> byScore.thenBy(String.CASE_INSENSITIVE_ORDER) { it.first.name }
                "Recent" -> byScore.thenByDescending { it.first.updated }
                "Most stars" -> byScore.thenByDescending { it.first.stars }
                else -> byScore.thenBy { it.first.featured.takeIf { rank -> rank > 0 } ?: Int.MAX_VALUE }
            }).map { it.first }
        }
    }
    val listed = ranked.value.orEmpty()
    val names = remember(skillRows, pluginRows) {
        skillRows.map { it.name }.toSet() to pluginRows.flatMap { listOf(it.name, it.catalog) }.toSet()
    }
    var filtering by remember { mutableStateOf(false) }
    ServiceList(ui, "Find skills and plugins", controls = {
        Filters(ui, kinds) {
            listOf("category", "tier", "source").forEach { key -> layer.choices.remove(key) }
        }
    }) {
        if (filter == "Installed") {
            feedback(installedSkills, "Checking installed skills…")
            feedback(installedPlugins, "Checking installed plugins…")
            val ownSkills = skillRows.filter { matches(search, it.name, it.description, it.category) }
            val ownPlugins = pluginRows.filter { matches(search, it.name, it.description, it.source) }
            entries("Skills · ${ownSkills.size}", ownSkills) { SkillRow(ui, it) }
            entries("Plugins · ${ownPlugins.size}", ownPlugins) { PluginRow(ui, it) }
            if (ownSkills.isEmpty() && ownPlugins.isEmpty() && installedSkills.value != null && installedPlugins.value != null)
                item { Hint(if (search.isEmpty()) "Browse All to install a skill or plugin." else "No installed items match this search.") }
        } else {
            section("") {
                val applied = listOfNotNull(category.takeUnless { it == categories.first() },
                    tier.takeUnless { it == tiers.first() }, source.takeUnless { it == sources.first() }, sort)
                ServiceRow("Filters and sort", applied.joinToString(" · "), Icons.Outlined.Tune) { filtering = !filtering }
                if (filtering) {
                    MenuRow("Sort by", sort, order) { layer.choices["sort"] = it }
                    MenuRow("Category", category, categories) { layer.choices["category"] = it }
                    MenuRow("Publisher", tier, tiers) { layer.choices["tier"] = it }
                    if (filter == "Skills") MenuRow("Source", source, sources) { layer.choices["source"] = it }
                    ServiceRow("Clear filters") {
                        listOf("category", "tier", "source", "sort").forEach { layer.choices.remove(it) }
                        filtering = false
                    }
                    ServiceRow("Refresh published lists", icon = Icons.Outlined.Refresh, enabled = !skills.loading && !plugins.loading) {
                        refreshPublic++
                    }
                }
                DividerLine()
                ServiceRow("Skills Hub", "Search the sources configured on your gateway", Icons.Outlined.TravelExplore) {
                    ui.open("Skills Hub") { SkillsHub(it) }
                }
                if (filter != "Skills") ServiceRow("Install from GitHub", "Review a Bot plugin from a repository", Icons.Outlined.Extension) {
                    ui.open("Install from GitHub") { PluginSource(it) }
                }
            }
            if (filter != "Skills") feedback(plugins, "Loading plugins…")
            if (filter != "Plugins") feedback(skills, "Loading skills…")
            if (ranked.value == null && !plugins.loading && !skills.loading) item { Hint("Filtering the catalog…") }
            if (ranked.value != null && listed.isEmpty() && !plugins.loading && !skills.loading) item {
                Hint("No listings match. Try a shorter search or clear the filters.")
            }
            entries("Marketplace · ${listed.size}", listed) { listing ->
                val installed = if (listing.kind == AddonKind.Skill) listing.name in names.first else listing.name in names.second
                ListingRow(ui, listing, installed)
            }
        }
    }
}

@Composable
private fun ListingRow(ui: ServiceUi, item: Listing, installed: Boolean) {
    val icon = if (item.kind == AddonKind.Skill) Icons.Outlined.AutoAwesome else Icons.Outlined.Extension
    ServiceRow(item.name, item.description.take(145), icon,
        details(item.kind.title, item.tier, if (installed || item.listedInstalled) "Installed" else item.category)) {
        ui.open(item.name) { ListingDetail(it, item) }
    }
}

@Composable
internal fun SkillsHub(ui: ServiceUi) {
    val layer = ui.page
    val submitted = layer.choices["submitted"].orEmpty()
    val result = readService(ui, submitted) { hubSkills(submitted) }
    val skills = readService(ui) { skills() }
    ServiceList(ui, "Search Skills Hub") {
        section("") {
            Hint("Official skills appear first. Searching sends these words to the hub sources on your gateway.")
            Action(if (layer.query.isBlank()) "Show official skills" else "Search hub sources") {
                if (layer.query.trim() == submitted) result.retry() else layer.choices["submitted"] = layer.query.trim()
            }
        }
        feedback(result, "Searching Skills Hub…")
        val items = result.value.orEmpty()
        entries(if (submitted.isEmpty()) "Official" else "Results for “$submitted”", items) { item ->
            ListingRow(ui, item, skills.value?.any { it.name == item.name } == true)
        }
        if (items.isEmpty() && result.value != null) item { Hint("No matching skills. Try another name.") }
    }
}

@Composable
private fun ListingDetail(ui: ServiceUi, listing: Listing) {
    val skill = listing.kind == AddonKind.Skill
    val installed = readService(ui, listing.identifier) {
        if (skill) skills().filter { it.name == listing.name }.map { it.name }
        else plugins().filter { it.catalog == listing.name || it.name == listing.name }.map { it.name }
    }
    ServiceList(ui) {
        section(details(listing.kind.title, listing.tier)) {
            ServiceRow(listing.name, listing.description, status = details(listing.category, listing.version))
            DividerLine()
            ServiceRow("Source", listing.source, status = listing.author)
            if (listing.identifier != listing.name) ServiceRow("Install identifier", listing.identifier)
            if (listing.tags.isNotEmpty()) ServiceRow(if (skill) "Tags" else "Tools", listing.tags.joinToString(", "))
            if (listing.needs.isNotEmpty()) ServiceRow("Requirements", listing.needs.joinToString(", "))
            if (listing.stars > 0) ServiceRow("Repository stars", listing.stars.toString())
            if (listing.updated.isNotEmpty()) ServiceRow("Last updated", listing.updated.take(10))
            if (!ui.demo && !skill) ServiceRow("View on Marketplace", icon = Icons.Outlined.OpenInNew) {
                ui.website("https://$MARKET_HOST/marketplace/${segment(listing.name)}")
            }
        }
        feedback(installed, "Checking @${ui.bot}…")
        val names = installed.value
        when {
            names == null || installed.error.isNotEmpty() -> Unit
            names.size == 1 -> section("Installed for @${ui.bot}") {
                ServiceRow("Manage ${names.first()}", icon = Icons.Outlined.Settings) {
                    if (skill) ui.openSkill(names.first()) else ui.openPlugin(names.first())
                }
            }
            names.size > 1 || listing.listedInstalled -> item { Hint("Review the installed items in Capabilities before making changes.") }
            skill -> section("Install for @${ui.bot}") {
                Hint(if (listing.builtIn) "This skill normally ships with Hermes. Review its source before restoring it."
                    else "Skills add instructions your Bot may follow. Install only sources you trust.")
                Action("Install skill", enabled = !ui.busy) {
                    ui.confirm("Install ${listing.name}?", "Add ${listing.identifier} from ${listing.source} to @${ui.bot}. Hermes will check the installation.", "Install") {
                        insist(ui.gateway.skills().none { it.name == listing.name }, CHANGED)
                        ui.gateway.action("/api/skills/hub/install", obj("identifier" to listing.identifier))
                        insist(ui.gateway.skills().any { it.name == listing.name }, UNCONFIRMED)
                        ui.done("Skill installed for @${ui.bot}.")
                    }
                }
            }
            else -> item { PluginInstall(ui, listing.name, true) }
        }
    }
}

@Composable
internal fun PluginSource(ui: ServiceUi) {
    var path by remember { mutableStateOf("") }
    val normalized = pluginOrigin(path)
    ServiceList(ui, refresh = false) {
        section("GitHub repository") {
            Field("Owner/repository", path, hint = "Include the plugin subfolder when needed.", limit = 512) { path = it }
            if (path.isNotBlank() && normalized == null) Hint("Enter a GitHub owner and repository without a query or revision.", true)
        }
        if (normalized != null) item { key(normalized) { PluginInstall(ui, normalized, false) } }
    }
}

@Composable
private fun PluginInstall(ui: ServiceUi, source: String, catalog: Boolean) {
    var review by remember(source, ui.version) { mutableStateOf<PluginReview?>(null) }
    val before = review
    suspend fun inspect(): PluginReview {
        val key = if (catalog) "catalog_name" else "identifier"
        insist(if (catalog) botId(source) else pluginOrigin(source) == source)
        return PluginReview.read(ui.gateway.rpc("plugins.manage", obj("action" to "inspect", key to source)))
    }
    Group {
        if (before == null) {
            Hint("Review the Bot component and the permissions it requests on the gateway.")
            Action("Inspect plugin", !ui.busy) { ui.runTask("Checking plugin…") { review = inspect() } }
        } else {
            ServiceRow("Reviewed commit", before.sha)
            if (before.permissions.isEmpty()) Hint("No host permissions were declared.")
            else ServiceRow("Requested permissions", before.permissions.joinToString("\n"))
            if (before.warnings.isNotEmpty()) Hint(before.warnings.joinToString("\n"), true)
            Action("Install and enable", !ui.busy) {
                val details = listOf("Run code from $source for @${ui.bot}.", "Commit ${before.sha}") + before.permissions + before.warnings
                ui.confirm("Install this plugin?", details.joinToString("\n\n"), "Install and enable") {
                    insist(inspect() == before, CHANGED)
                    val result = ui.gateway.rpc("plugins.manage", before.install(source, catalog))
                    ui.done(pluginOutcome(result), back = !catalog)
                }
            }
        }
    }
}

internal fun pluginOutcome(result: JSONObject): String {
    if (result.flag("scan_blocked")) problem("Hermes stopped this plugin during its safety check. Review the scan on the gateway.")
    if (result.flag("consent_required")) problem("The permissions changed. Review the new permissions before trying again.")
    result.accepted(true)
    return listOfNotNull(
        if (result.flag("unchanged")) "Already current." else "Hermes confirmed the change.",
        pluginActivation(result),
        if (result.flag("cleared_memory_provider")) "The active memory provider was cleared." else null,
        result.labels("missing_env").filter(::envName).takeIf { it.isNotEmpty() }?.let { "Set up ${it.joinToString()} in Passwords." },
        result.labels("known_issues").take(4).joinToString("\n").ifEmpty { null },
        result.labels("warnings").take(4).joinToString("\n").ifEmpty { null },
    ).joinToString(" ")
}

internal fun ServiceUi.openSkill(name: String) = open(name) { SkillDetail(it, name) }

@Composable
internal fun SkillRow(ui: ServiceUi, skill: Skill) {
    ServiceRow(skill.name, skill.description.take(130), Icons.Outlined.AutoAwesome,
        details(if (skill.enabled) "Enabled" else "Disabled", skill.category, if (skill.locked == true) "Locked" else null)) {
        ui.openSkill(skill.name)
    }
}

@Composable
private fun SkillDetail(ui: ServiceUi, name: String) {
    val data = readService(ui, name) { skills().singleOrNull { it.name == name } ?: problem(CHANGED) }
    val row = data.value
    var content by remember { mutableStateOf<String?>(null) }
    ServiceList(ui) {
        feedback(data, "Checking skill…")
        if (row != null) {
            val editable = row.editable && !ui.busy && !data.loading && data.error.isEmpty()
            section("For @${ui.bot}") {
                ServiceRow(name, row.description, status = details(row.category, row.provenance, row.usage?.let { "Used $it times" }))
                SwitchRow("Enable $name for @${ui.bot}", row.enabled, enabled = editable) { enabled ->
                    val verb = if (enabled) "Enable" else "Disable"
                    ui.confirm("$verb $name?", "$verb this skill for @${ui.bot} in new chats.", verb) {
                        val fresh = ui.gateway.skills().singleOrNull { it.name == name }
                        insist(fresh?.editable == true && fresh.enabled == row.enabled && fresh.provenance == row.provenance, CHANGED)
                        ui.gateway.request("/api/skills/toggle", "PUT", obj("name" to name, "enabled" to enabled)).accepted()
                        insist(ui.gateway.skills().singleOrNull { it.name == name }?.enabled == enabled, UNCONFIRMED)
                        ui.done("Skill ${if (enabled) "enabled" else "disabled"} for @${ui.bot}.")
                    }
                }
                if (row.locked != null) ServiceRow(if (row.locked) "Unlock skill" else "Protect from Bot edits",
                    if (row.locked) "The Bot can’t edit this skill." else "Keep the Bot from changing its instructions.",
                    icon = Icons.Outlined.Lock, enabled = editable) {
                    val verb = if (row.locked) "Unlock" else "Lock"
                    ui.confirm("$verb $name?", "Change whether @${ui.bot} can edit this skill.", verb) {
                        val fresh = ui.gateway.skills().singleOrNull { it.name == name }
                        insist(fresh?.editable == true && fresh.locked == row.locked, CHANGED)
                        ui.gateway.request("/api/skills/lock", "PUT", obj("name" to name, "locked" to !row.locked)).accepted()
                        insist(ui.gateway.skills().singleOrNull { it.name == name }?.locked == !row.locked, UNCONFIRMED)
                        ui.done("Skill protection updated.")
                    }
                }
                if (row.enabled && ui.canDraft) ServiceRow("Start a message", "Review the draft in chat.", Icons.Outlined.Edit) {
                    ui.ask("Use the $name skill to ")
                }
            }
            section("Instructions") {
                if (content == null) ServiceRow("Read skill instructions", icon = Icons.Outlined.Description) {
                    ui.runTask("Reading instructions…") {
                        val raw = ui.gateway.request("/api/skills/content?name=${segment(name)}").raw("content")
                        content = publicText(raw, 120000).ifEmpty { "No instructions were returned." }
                    }
                } else {
                    ServiceRow("Hide instructions") { content = null }
                    Hint(content.orEmpty())
                }
            }
            if (row.provenance.lowercase() !in setOf("built-in", "builtin", "bundled", "system", "plugin") && row.locked != true) section("") {
                ServiceRow("Uninstall skill", "Remove $name from @${ui.bot}.", Icons.Outlined.DeleteOutline, danger = true, enabled = editable) {
                    ui.confirm("Uninstall $name?", "This removes the skill from @${ui.bot}. Existing chats keep their history.", "Uninstall", true) {
                        val fresh = ui.gateway.skills().singleOrNull { it.name == name }
                        insist(fresh?.editable == true && fresh.locked != true && fresh.provenance == row.provenance, CHANGED)
                        ui.gateway.action("/api/skills/hub/uninstall", obj("name" to name))
                        insist(ui.gateway.skills().none { it.name == name }, UNCONFIRMED)
                        ui.done("Skill uninstalled.", back = true)
                    }
                }
            }
        }
    }
}
