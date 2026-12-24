package com.hqbot.android.clawcatalog

import org.json.JSONObject

internal data class GatewayPlugin(
    override val card: CatalogCard,
    val installed: Boolean?,
    val enabled: Boolean?,
    val origin: String?,
    val installSource: String?,
    val installId: String?,
    val catalogId: String?,
    val packageName: String?,
    val state: String?,
    val runtime: String?,
    val latest: String?,
    val consistent: Boolean,
    val dependencies: List<String>,
) : CatalogEntry {
    val source: String? get() = installSource ?: origin
}

internal data class ListedPlugin(
    override val card: CatalogCard,
    val query: CatalogQuery,
    val pluginId: String?,
    val packageName: String?,
    val source: String?,
    val localAction: String?,
    val installed: Boolean?,
    val official: Boolean?,
    val tier: String?,
    val categories: List<String>,
    val downloads: Long?,
    val verifiedListing: Boolean,
    val localState: String?,
    val localEnabled: Boolean?,
) : CatalogEntry {
    fun identifies(plugin: GatewayPlugin): Boolean =
        plugin.card.id.equals(pluginId, true) || plugin.installId?.equals(pluginId, true) == true ||
            plugin.catalogId.equals(card.id, true) || plugin.card.id.equals(card.id, true) ||
            packageName != null && packageName == plugin.packageName
}

internal fun pluginCategories(result: JSONObject): List<Pair<String, String>> {
    if (result.optJSONArray("categories") == null) return emptyList()
    return result.records("categories", 100).mapNotNull {
        val id = safeKey(it.raw("slug")) ?: return@mapNotNull null
        if (it.hiddenRecord()) null else id to (it.label("label") ?: id)
    }.distinctBy { it.first }
}

private fun pluginSource(value: String?): String = when (value) {
    "official" -> "Official"
    "bundled" -> "Bundled with OpenClaw"
    "clawhub" -> "ClawHub"
    else -> value ?: "Source unknown"
}

private fun gatewayPlugin(item: JSONObject, owner: CatalogOwner): GatewayPlugin? {
    val id = safeKey(item.raw("id")) ?: return null
    val install = item.visibleObject("install")
    val runtime = item.visibleObject("runtime")
    verifyCatalog(listOfNotNull(install, runtime).all(owner::matches), CatalogProblem.Access)
    val origin = safeKey(item.raw("origin"))
    val installSource = safeKey(install?.raw("source"))
    val installId = safeKey(install?.raw("pluginId"))
    val packageName = pluginPackage(item.raw("clawhubPackage") ?: install?.raw("packageName") ?: item.raw("packageName"))
    val catalog = catalogId(item.raw("catalogId"))
    if (!item.agrees("catalogId", catalog) || !item.agrees("pluginId", id) ||
        !item.isNull("install") && (install == null || !install.agrees("pluginId", installId))) return null
    val installed = item.flag("installed")
    val enabled = item.flag("enabled")
    val version = validVersion(item.raw("version"))
    val state = item.label("state")
    val live = runtime?.label("state")
    val error = item.hasContent("error") || runtime?.hasContent("error") == true ||
        state == "error" || live == "error"
    val dependencies = item.dependencyList()
    val status = when {
        error -> "Needs attention"
        installed == false -> "Available"
        installed == null -> "Installation unknown"
        state == "needs-setup" || live == "needs-setup" -> "Needs setup"
        enabled == true -> "Enabled"
        enabled == false -> "Disabled"
        else -> "State unknown"
    }
    val consistent = !error && !item.hasWarning() && dependencies != null &&
        version != null && installed != null && enabled != null &&
        item.noContraryAudit(version) && item.agrees("source", installSource ?: origin) &&
        item.agrees("registry", "clawhub") && item.agrees("packageName", packageName) &&
        (item.isNull("author") || item.label("author") != null) &&
        (item.isNull("runtime") || runtime != null && !runtime.hasWarning()) &&
        (item.isNull("install") || install != null && !install.hasWarning() && !install.hasOverride() &&
            install.noContraryAudit(version) && install.agrees("registry", "clawhub") &&
            install.agrees("source", installSource) && install.agrees("pluginId", id) &&
            install.agrees("packageName", packageName) && install.agrees("version", version)) &&
        item.agrees("catalogId", catalog) && item.agrees("clawhubPackage", packageName) &&
        item.agrees("origin", origin) && item.agrees("pluginId", id) &&
        (origin == null || installSource == null || origin == installSource) &&
        (installSource ?: origin) in setOf("bundled", "official", "clawhub") &&
        ((installSource ?: origin) != "clawhub" || packageName != null) &&
        (state != "enabled" || enabled) && (state != "disabled" || !enabled) &&
        (state != "not-installed" || !installed) && (installed || !enabled)
    return GatewayPlugin(
        CatalogCard(id, item.label("name") ?: id, item.prose("description"), item.label("author"),
            pluginSource(origin ?: installSource), version, status,
            listOfNotNull(catalog, packageName, state, live) + item.names("categories")),
        installed, enabled, origin, installSource, installId, catalog, packageName, state, live,
        validVersion(item.raw("latestVersion")), consistent, dependencies.orEmpty(),
    )
}

internal suspend fun CatalogReader.plugins(): CatalogDirectory {
    val result = read(CatalogRead.Plugins)
    val directory = parseDirectory(result, if (result.has("plugins")) "plugins" else "items",
        owner, inventory = true) { gatewayPlugin(it, owner) }
    val known = directory.rows.all { it is GatewayPlugin && it.installed != null }
    val writable = directory.mutationsAllowed && result.flag("mutationAllowed") == true && known
    return directory.copy(mutationsAllowed = writable,
        note = directory.note ?: if (!writable) "OpenClaw didn’t confirm that plugin changes are allowed." else null)
}

private fun listedPlugin(item: JSONObject, query: CatalogQuery, pageClean: Boolean, owner: CatalogOwner): ListedPlugin? {
    val id = catalogId(item.raw("id")) ?: return null
    val catalog = item.visibleObject("catalog") ?: return null
    val local = item.visibleObject("local")
    val install = local?.visibleObject("install")
    verifyCatalog(listOfNotNull(catalog, local, install).all(owner::matches), CatalogProblem.Access)
    val source = safeKey(install?.raw("source"))
    val pluginId = safeKey(install?.raw("pluginId") ?: local?.raw("pluginId"))
        ?: if (source == "official") safeKey(id) else null
    val packageName = pluginPackage(install?.raw("packageName") ?: catalog.raw("packageName"))
    val action = local?.label("action")
    val installed = local?.flag("installed")
    val official = catalog.flag("official")
    val tier = catalog.label("verificationTier")
    val version = validVersion(catalog.raw("latestVersion"))
    val publisher = catalog.label("author")
    val categories = catalog.names("categories")
    val trustedSource = when (source) {
        "official" -> official == true && pluginId != null
        "clawhub" -> packageName != null && catalog.agrees("packageName", packageName) &&
            (catalog.isNull("publishedToClawHub") || catalog.flag("publishedToClawHub") == true)
        else -> false
    }
    val verified = pageClean && trustedSource && !item.hasWarning() && !catalog.hasWarning() &&
        local != null && !local.hasWarning() && install != null && !install.hasWarning() &&
        !install.hasOverride() && item.agrees("source", source) && local.agrees("source", source) &&
        catalog.agrees("source", source) && local.agrees("catalogId", id) &&
        local.onlyIfReported("state", setOf("not-installed", "available", "uninstalled", "disabled")) &&
        version != null && action == "install" && installed == false &&
        (local.isNull("enabled") || local.flag("enabled") == false) &&
        local.agrees("pluginId", pluginId) && install.agrees("pluginId", pluginId) &&
        install.agrees("version", version) && install.agrees("packageName", packageName) &&
        item.agrees("catalogId", id) && catalog.agrees("id", id) &&
        catalog.agrees("version", version) && catalog.agrees("pluginId", pluginId) &&
        (catalog.isNull("author") || publisher != null) && catalog.agrees("verificationTier", tier) &&
        listOf(item, local, install, catalog).all { record ->
            record.agrees("registry", "clawhub") && record.noContraryAudit(version) &&
                !record.hasContent("command") && !record.hasContent("path") && !record.hasContent("installUrl")
        }
    val status = when {
        installed == true -> "Installed"
        action == "unavailable" -> "Unavailable"
        verified -> "View release"
        else -> "View only"
    }
    return ListedPlugin(CatalogCard(id, catalog.label("name") ?: id, catalog.prose("summary"), publisher,
        pluginSource(source), version, status, listOfNotNull(pluginId, packageName, tier) + categories),
        query, pluginId, packageName, source, action, installed, official, tier, categories,
        (catalog.opt("downloads") as? Number)?.toLong()?.takeIf { it >= 0 }, verified,
        local?.label("state"), local?.flag("enabled"))
}

internal suspend fun CatalogReader.browsePlugins(query: CatalogQuery): CatalogDirectory {
    val data = read(CatalogRead.Browse, query.pluginParams())
    val page = parseDirectory(data, "items", owner) { listedPlugin(it, query, !data.hasWarning(), owner) }
    val cursor = data.raw("nextCursor")?.takeIf { query.term.isEmpty() && validCursor(it) && it != query.cursor }
    return page.copy(categories = pluginCategories(data), nextCursor = cursor)
}

internal data class PluginInspection(
    val id: String,
    val version: String?,
    val installed: Boolean?,
    val enabled: Boolean?,
    val name: String?,
    val description: String?,
    val publisher: String?,
    val source: String?,
    val packageName: String?,
    val catalogId: String?,
    val trust: String?,
    val reasons: List<String>,
    val capabilities: CatalogFacts,
    val grants: CatalogFacts,
    val skills: List<String>,
    val dependencies: List<String>,
    val unavailable: List<String>,
    val readme: String?,
    val verified: Boolean,
)

private fun JSONObject.safeDeclarations(): CatalogFacts? {
    if (length() > 40 || hiddenRecord()) return null
    val entries = mutableListOf<Pair<String, String>>()
    for (key in keys().asSequence().sorted()) {
        if (isNull(key)) continue
        val array = optJSONArray(key) ?: return null
        if (array.length() > 100 || (0 until array.length()).any { array.opt(it) !is String }) return null
        val names = names(key)
        if (names.size != array.length() || names.distinct().size != names.size) return null
        val title = when (key) {
            "tools" -> "Tools"
            "providers" -> "Model providers"
            "skills" -> "Skills"
            else -> safeKey(key)?.replaceFirstChar { it.uppercase() } ?: return null
        }
        names.joined()?.let { entries += title to it }
    }
    return entries
}

private fun JSONObject.grant(hook: String): Boolean? =
    visibleObject("hooks")?.visibleObject(hook)?.flag("effective")

// The page can report existing access, never widen it or acknowledge a challenge.
private fun JSONObject.noNewAccess(): Boolean {
    if (hasWarning() || keys().asSequence().any { it !in setOf("hooks", "llm", "subagent") }) return false
    val hooks = visibleObject("hooks")
    if (!isNull("hooks") && (hooks == null || hooks.hasWarning() || hooks.keys().asSequence().any {
            it !in setOf("allowPromptInjection", "allowConversationAccess") || grant(it) != false
        })) return false
    for (name in listOf("llm", "subagent")) {
        if (isNull(name)) continue
        val group = visibleObject(name) ?: return false
        if (group.hasWarning() || group.keys().asSequence().any { it != "allowModelOverride" || group.flag(it) != false })
            return false
    }
    return true
}

internal suspend fun CatalogReader.inspectPlugin(pluginId: String?, catalog: String?): PluginInspection? =
    optional(CatalogRead.Inspect) {
        val params = when {
            pluginId != null -> JSONObject().put("pluginId", pluginId)
            catalog != null -> JSONObject().put("catalogId", catalog)
            else -> throw CatalogFailure(CatalogProblem.Changed)
        }
        val info = read(CatalogRead.Inspect, params)
        val plugin = info.visibleObject("plugin") ?: throw CatalogFailure(CatalogProblem.Incomplete)
        val id = safeKey(plugin.raw("id")) ?: throw CatalogFailure(CatalogProblem.Changed)
        verifyCatalog(owner.matches(plugin) && (pluginId == null || id == pluginId) &&
            info.agrees("pluginId", id) && (catalog == null || plugin.agrees("catalogId", catalog) &&
                info.agrees("catalogId", catalog)), CatalogProblem.Access)
        val trust = info.visibleObject("trust")
        val declared = info.visibleObject("declared")
        val declarations = declared?.safeDeclarations()
        val grants = info.visibleObject("grants")
        val llm = grants?.visibleObject("llm")?.flag("allowModelOverride")
        val sub = grants?.visibleObject("subagent")?.flag("allowModelOverride")
        val overrides = if (llm == null && sub == null) null else llm == true || sub == true
        val components = info.visibleObject("components")
        val unavailable = components?.visibleObject("unavailable")
        verifyCatalog(listOfNotNull(trust, grants, declared, components, unavailable).all(owner::matches),
            CatalogProblem.Access)
        val version = validVersion(plugin.raw("version"))
        val installed = plugin.flag("installed") ?: info.flag("installed")
        val enabled = plugin.flag("enabled") ?: info.flag("enabled")
        val disposition = trust?.label("disposition")
        val packageName = pluginPackage(plugin.raw("packageName"))
        val source = safeKey(plugin.raw("source") ?: plugin.raw("origin"))
        val catalogKey = catalogId(plugin.raw("catalogId") ?: info.raw("catalogId"))
        val pluginDependencies = plugin.dependencyList()
        val dependencies = info.dependencyList()
        val verified = version != null && disposition == "clean" && declarations != null &&
            pluginDependencies != null && dependencies != null &&
            !info.hasWarning() && !plugin.hasWarning() && trust != null && !trust.hasWarning() &&
            listOf(info, plugin, trust).all { it.noContraryAudit(version) && it.agrees("registry", "clawhub") } &&
            listOf(info, plugin).all { record ->
                (record.isNull("installed") || installed != null && record.flag("installed") == installed) &&
                    (record.isNull("enabled") || enabled != null && record.flag("enabled") == enabled) &&
                    !record.hasContent("command") && !record.hasContent("installUrl") &&
                    !record.hasContent("registryUrl") && !record.hasContent("installCommand")
            } &&
            (info.isNull("components") || components != null && !components.hasWarning() &&
                (components.isNull("unavailable") || unavailable != null && !unavailable.hasWarning())) &&
            !trust.hasContent("reasons") && !trust.hasContent("findings") &&
            !info.hasContent("challenge") && unavailable?.hasContent("capabilities") != true &&
            (info.isNull("grants") || grants?.noNewAccess() == true) &&
            plugin.agrees("source", source) && plugin.agrees("origin", source) &&
            plugin.agrees("packageName", packageName) && (plugin.isNull("author") || plugin.label("author") != null) &&
            plugin.agrees("catalogId", catalogKey) && info.agrees("catalogId", catalogKey) &&
            info.agrees("source", source) && info.agrees("packageName", packageName) &&
            info.agrees("version", version)
        PluginInspection(
            id, version, installed, enabled, plugin.label("name"), plugin.prose("description"), plugin.label("author"), source,
            packageName, catalogKey, disposition, trust?.names("reasons").orEmpty(),
            declarations.orEmpty(), facts(
                "Prompt context" to grants?.grant("allowPromptInjection").yesNo(),
                "Conversation access" to grants?.grant("allowConversationAccess").yesNo(),
                "Model overrides" to overrides.yesNo(),
            ), declared?.names("skills").orEmpty(),
            (pluginDependencies.orEmpty() + dependencies.orEmpty()).distinct(),
            unavailable?.names("capabilities").orEmpty(), info.visibleObject("overview")?.documentText("readme"),
            verified,
        )
    }
