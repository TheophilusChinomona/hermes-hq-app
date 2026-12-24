package com.hqbot.android.clawcatalog

import org.json.JSONObject

private fun pluginPanels(
    inspection: PluginInspection?,
    dependencies: List<String>,
    skills: List<String>,
    readme: String?,
    canReadSkills: Boolean,
): List<CatalogPanel> = buildList {
    if (readme != null) add(CatalogPanel.Article("README", readme))
    val access = inspection?.let { it.capabilities + it.grants }.orEmpty()
    if (access.isNotEmpty()) add(CatalogPanel.ListPanel("Capabilities and access", access))
    val required = facts(
        "Dependencies" to (dependencies + inspection?.dependencies.orEmpty()).distinct().joined(),
        "Unavailable capabilities" to inspection?.unavailable?.joined(),
        "Included skills" to skills.joined(),
    )
    if (required.isNotEmpty()) add(CatalogPanel.ListPanel("Dependencies and skills", required))
    inspection?.reasons?.takeIf { it.isNotEmpty() }?.let { reasons ->
        add(CatalogPanel.ListPanel("Security findings", reasons.map { "Finding" to it }))
    }
    if (canReadSkills) inspection?.skills?.distinct()?.forEach {
        if (safeKey(it) != null) add(CatalogPanel.BundledSkill(it))
    }
}

private fun PluginInspection.agreesWith(
    pluginId: String?,
    catalog: String?,
    packageId: String?,
    version: String?,
    author: String?,
    source: String?,
): Boolean = verified && (pluginId == null || id == pluginId) && this.version == version &&
    (catalogId == null || catalog == null || catalogId == catalog) &&
    (packageName == null || packageId == null || packageName == packageId) &&
    (publisher == null || author == null || publisher == author) &&
    (this.source == null || this.source == source)

private fun PluginInspection?.evidence(): CatalogFacts = facts(
    "Plugin ID" to this?.id, "Catalog" to this?.catalogId, "Version" to this?.version,
    "Name" to this?.name, "Source" to this?.source, "Package" to this?.packageName,
    "Author" to this?.publisher, "Trust" to this?.trust,
    "Installed" to this?.installed.yesNo(), "Enabled" to this?.enabled.yesNo(),
)

internal suspend fun CatalogReader.gatewayPluginDetail(entry: GatewayPlugin): CatalogDetail {
    val inventory = plugins()
    val plugin = inventory.rows.singleOrNull { it.card.id == entry.card.id } as? GatewayPlugin
        ?: throw CatalogFailure(CatalogProblem.Changed)
    val info = inspectPlugin(plugin.card.id, plugin.catalogId)
    val reason = when {
        plugin.installed != true -> "Choose a verified release in the catalog to install this plugin."
        !inventory.mutationsAllowed -> inventory.note ?: "Plugin changes aren’t available."
        !plugin.consistent || plugin.enabled == null -> "OpenClaw couldn’t verify this plugin’s source, state and version."
        info == null -> "A gateway inspection is required to change this plugin."
        info.installed == false || info.enabled != null && info.enabled != plugin.enabled ->
            "The plugin inspection disagrees with the gateway’s current state."
        plugin.source == "clawhub" && (plugin.packageName == null || info.packageName != plugin.packageName) ->
            "The plugin inspection didn’t confirm the installed ClawHub package."
        !info.agreesWith(plugin.card.id, plugin.catalogId, plugin.packageName, plugin.card.version,
            plugin.card.publisher, plugin.source) ->
            "The plugin inspection didn’t verify its identity, release and access."
        !plugin.enabled && plugin.card.state == "Needs setup" -> "Finish setup on the gateway first."
        else -> null
    }
    val change = if (reason == null && plugin.enabled != null)
        CatalogChange.TogglePlugin(plugin.card.id, !plugin.enabled) else null
    val card = plugin.card.copy(
        summary = info?.description ?: plugin.card.summary,
        publisher = info?.publisher ?: plugin.card.publisher ?: when (plugin.source) {
            "bundled" -> "OpenClaw"
            "official", "clawhub" -> plugin.packageName?.substringBefore('/')
            else -> null
        },
    )
    return CatalogDetail(plugin, card, overview = facts(
        "Plugin ID" to plugin.card.id, "Catalog ID" to plugin.catalogId, "Package" to plugin.packageName,
        "Installed" to plugin.installed.yesNo(), "Runtime" to plugin.runtime, "Gateway state" to plugin.state,
        "Latest version" to plugin.latest, "Inspection" to info?.trust, "Inspected version" to info?.version,
        "Access" to if (info != null && info.capabilities.isEmpty() && info.grants.isEmpty())
            "No capabilities reported" else null,
    ), panels = pluginPanels(info, plugin.dependencies, info?.skills.orEmpty(), info?.readme,
        plugin.installed == true && permits(CatalogRead.BundledSkill)),
        change = change, restriction = reason, evidence = info.evidence())
}

private fun verifiedPublisher(
    entry: ListedPlugin,
    details: JSONObject,
    tier: String?,
    author: String?,
): Boolean {
    val verification = details.visibleObject("verification")
    if (author == null || !details.agrees("author", author) ||
        entry.card.publisher != null && entry.card.publisher != author ||
        !details.isNull("verification") && verification == null ||
        verification?.hasWarning() == true || !details.agrees("verificationTier", tier) ||
        verification?.agrees("tier", tier) == false || entry.tier != null && entry.tier != tier) return false
    return when (entry.source) {
        "official" -> entry.official == true && tier in setOf(null, "official", "verified", "source-linked", "trusted")
        "clawhub" -> entry.packageName != null && (tier in setOf("verified", "official", "trusted") ||
            entry.official == true && tier == "source-linked")
        else -> false
    }
}

private fun matchesListing(entry: ListedPlugin, details: JSONObject, info: PluginInspection?, author: String?): Boolean {
    if (info == null || !entry.verifiedListing || details.hasWarning() ||
        info.installed == true || info.enabled == true) return false
    val version = entry.card.version
    val security = details.visibleObject("security")
    return security?.cleanAudit(version) == true && details.noContraryAudit(version) &&
        details.dependencyList() != null &&
        (entry.pluginId != null || info.catalogId == entry.card.id ||
            entry.packageName != null && entry.packageName == info.packageName) &&
        info.agreesWith(entry.pluginId, entry.card.id, entry.packageName, version, author, entry.source) &&
        details.agrees("id", entry.card.id) && details.agrees("catalogId", entry.card.id) &&
        details.agrees("pluginId", info.id) && details.agrees("version", version) &&
        details.agrees("latestVersion", version) && details.agrees("packageName", entry.packageName) &&
        details.agrees("source", entry.source) && details.agrees("registry", "clawhub") &&
        (details.isNull("official") || details.flag("official") != null && details.flag("official") == entry.official) &&
        !details.hasContent("installUrl") && !details.hasContent("command") &&
        details.onlyIfReported("trustState", trustedStates) &&
        (details.isNull("skills") || details.optJSONArray("skills")?.length() == info.skills.size &&
            details.names("skills").toSet() == info.skills.toSet())
}

private fun matchesLocal(entry: ListedPlugin, pluginId: String, local: GatewayPlugin): Boolean =
    local.installed == false && local.enabled == false && local.card.id == pluginId &&
        (local.catalogId == null || local.catalogId == entry.card.id) &&
        (local.installId == null || local.installId == pluginId) && local.source == entry.source &&
        (local.packageName == null || entry.packageName == null || local.packageName == entry.packageName) &&
        local.card.version == entry.card.version && local.consistent

// Some gateways repeat the local install selector alongside the catalog detail.
// It may only confirm the selector the user opened, never replace it.
private fun JSONObject.matchesSelector(entry: ListedPlugin, owner: CatalogOwner): Boolean {
    if (!owner.matches(this) || hasWarning() || !agrees("registry", "clawhub") ||
        hasContent("registryUrl") || !agrees("catalogId", entry.card.id) ||
        !agrees("pluginId", entry.pluginId) || !agrees("source", entry.source) ||
        !agrees("packageName", entry.packageName) || !agrees("version", entry.card.version)) return false
    if (isNull("local")) return true
    val local = visibleObject("local") ?: return false
    if (local.hasWarning() || !owner.matches(local) || !local.agrees("pluginId", entry.pluginId) ||
        !local.agrees("registry", "clawhub") || !local.agrees("catalogId", entry.card.id) ||
        !local.agrees("packageName", entry.packageName) || !local.agrees("version", entry.card.version) ||
        !local.agrees("action", "install") || !local.agrees("source", entry.source) ||
        !local.isNull("installed") && local.flag("installed") != false ||
        !local.isNull("enabled") && local.flag("enabled") != false) return false
    if (local.isNull("install")) return true
    val install = local.visibleObject("install") ?: return false
    return owner.matches(install) && !install.hasWarning() && !install.hasOverride() &&
        install.agrees("registry", "clawhub") && install.agrees("source", entry.source) &&
        install.agrees("version", entry.card.version) &&
        install.agrees("pluginId", entry.pluginId) && install.agrees("packageName", entry.packageName)
}

internal suspend fun CatalogReader.listedPluginDetail(entry: ListedPlugin): CatalogDetail {
    val response = optional(CatalogRead.PluginDetail) {
        read(CatalogRead.PluginDetail, JSONObject().put("id", entry.card.id))
    }
    val details = if (response?.has("detail") == true) response.visibleObject("detail") else response
    if (details != null) {
        verifyCatalog(owner.matches(details) && details.agrees("catalogId", entry.card.id) &&
            details.agrees("id", entry.card.id) && response?.agrees("catalogId", entry.card.id) == true,
            CatalogProblem.Changed)
    }
    val author = details?.label("author") ?: entry.card.publisher
    val tier = details?.visibleObject("verification")?.label("tier") ?: details?.label("verificationTier") ?: entry.tier
    val security = details?.visibleObject("security")
    val info = inspectPlugin(entry.pluginId, entry.card.id)
    val inventory = optional(CatalogRead.Plugins) { plugins() }
    val matches = inventory?.rows?.filterIsInstance<GatewayPlugin>()?.filter {
        entry.identifies(it) || it.card.id.equals(info?.id, true)
    }.orEmpty()
    val local = matches.singleOrNull()
    val present = entry.installed == true || matches.any { it.installed == true }
    val reason = when {
        present -> "This plugin is already installed. Open it on the gateway to review its current state."
        entry.localAction != "install" || !entry.verifiedListing ->
            "The gateway hasn’t offered a verified installation source for this plugin."
        details == null || response?.matchesSelector(entry, owner) != true || !details.matchesSelector(entry, owner) ||
            !verifiedPublisher(entry, details, tier, author) ->
            "The catalog didn’t verify the publisher and source."
        info == null || !matchesListing(entry, details, info, author) ->
            "This release needs a matching, clean security and access review."
        inventory?.mutationsAllowed != true -> inventory?.note ?: "The gateway didn’t confirm plugin changes are allowed."
        matches.size > 1 || local != null && !matchesLocal(entry, info.id, local) ->
            "The gateway and catalog disagree about this plugin. Refresh before reviewing it."
        else -> null
    }
    val change = if (reason == null && entry.source != null && info != null && entry.card.version != null)
        CatalogChange.InstallPlugin(entry.source, info.id, entry.packageName, entry.card.version) else null
    val card = entry.card.copy(
        publisher = author, summary = details?.prose("summary") ?: entry.card.summary,
        state = when {
            present -> "Installed"
            change != null -> "Verified release"
            else -> "View only"
        },
    )
    return CatalogDetail(entry, card, overview = facts(
        "Catalog ID" to card.id, "Plugin ID" to (info?.id ?: entry.pluginId), "Package" to entry.packageName,
        "Official" to entry.official.yesNo(), "Verification" to tier,
        "Security audit" to (security?.label("verdict") ?: security?.label("status")),
        "Inspection" to info?.trust, "Inspected version" to info?.version, "Categories" to entry.categories.joined(),
        "Downloads" to entry.downloads?.toString(), "On this gateway" to (local?.card?.state ?:
            if (inventory?.complete == true && !present) "Not installed" else "Unknown"),
    ), panels = pluginPanels(info, details?.dependencyList().orEmpty(),
        details?.names("skills")?.ifEmpty { null } ?: info?.skills.orEmpty(),
        details?.documentText("readme") ?: info?.readme, false),
        versions = listOfNotNull(card.version), installed = local,
        change = change, restriction = reason, evidence = info.evidence() + facts(
            "Source" to details?.label("source"), "Tier" to tier, "Release" to details?.label("latestVersion"),
            "Status" to security?.label("status"), "Verdict" to security?.label("verdict"),
        ))
}
