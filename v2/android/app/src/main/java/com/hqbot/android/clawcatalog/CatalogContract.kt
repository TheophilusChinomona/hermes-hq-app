package com.hqbot.android.clawcatalog

import org.json.JSONObject

internal const val SKILLS_ROUTE = "openclaw:skills"
internal const val PLUGINS_ROUTE = "openclaw:plugins"

// These are requirements for already advertised methods. No scope is requested here.
internal enum class CatalogRead(val method: String) {
    Skills("skills.status"),
    Verdicts("skills.securityVerdicts"),
    SkillCard("skills.skillCard"),
    Health("skills.curator.status"),
    Search("skills.search"),
    SkillDetail("skills.detail"),
    Library("skills.library.list"),
    LibraryDetail("skills.library.read"),
    Tools("tools.catalog"),
    Plugins("plugins.list"),
    Inspect("plugins.inspect"),
    Categories("plugins.catalog.categories"),
    Browse("plugins.catalog.browse"),
    PluginDetail("plugins.catalog.get"),
    BundledSkill("plugins.skills.read"),
}

internal enum class CatalogWrite(val method: String) {
    InstallSkill("skills.install"),
    ToggleSkill("skills.update"),
    InstallPlugin("plugins.install"),
    TogglePlugin("plugins.setEnabled"),
}

internal val catalogReadScopes: Map<String, String> =
    CatalogRead.entries.associate { it.method to "operator.read" }

internal val catalogWriteScopes: Map<String, String> =
    CatalogWrite.entries.associate { it.method to "operator.admin" }

internal enum class CatalogSection(
    val route: String,
    val title: String,
    val read: CatalogRead,
    val searchLabel: String,
    val remote: Boolean = false,
) {
    Skills(SKILLS_ROUTE, "Installed", CatalogRead.Skills, "Search skills"),
    ClawHub(SKILLS_ROUTE, "ClawHub", CatalogRead.Search, "Search ClawHub", true),
    Library(SKILLS_ROUTE, "Library", CatalogRead.Library, "Search library"),
    Tools(SKILLS_ROUTE, "Tools", CatalogRead.Tools, "Search tools and groups"),
    Plugins(PLUGINS_ROUTE, "On gateway", CatalogRead.Plugins, "Search plugins"),
    Catalog(PLUGINS_ROUTE, "Catalog", CatalogRead.Browse, "Search catalog", true),
}

internal enum class CollectionFilter(val label: String) {
    All("All"), Featured("Featured"), Trending("Trending"), Official("Official"), Bundled("Bundled")
}

internal enum class LibraryScope(val label: String) { All("All"), Mine("Mine"), Team("Team") }

internal data class CatalogQuery(
    val term: String = "",
    val collection: CollectionFilter = CollectionFilter.All,
    val category: String? = null,
    val cursor: String? = null,
    val scope: LibraryScope = LibraryScope.All,
) {
    fun skillParams(): JSONObject {
        verifyCatalog(validCatalogSearch(term), CatalogProblem.Search)
        return JSONObject().put("limit", 30).apply { if (term.isNotEmpty()) put("query", term) }
    }

    fun pluginParams(): JSONObject {
        verifyCatalog(validCatalogSearch(term), CatalogProblem.Search)
        verifyCatalog(category == null || safeKey(category) != null)
        verifyCatalog(cursor == null || (term.isEmpty() && validCursor(cursor)))
        return JSONObject().put("pageSize", 40).put("intent", collection.name.lowercase()).apply {
            if (term.isNotEmpty()) put("query", term)
            if (category != null) put("category", category)
            if (cursor != null) put("cursor", cursor)
        }
    }
}

internal data class CatalogOwner(
    val account: String,
    val profile: String,
    val profiles: List<String>,
    val readOnly: Boolean,
    val sample: Boolean = false,
) {
    val valid: Boolean get() = account.isNotBlank() && safeAgent(profile)
    val knownAgent: Boolean get() = valid && profiles.count { it == profile } == 1

    // Avoid putting opaque account identifiers, addresses or endpoints into the UI.
    val accountLabel: String get() = when {
        sample -> "Sample gateway"
        safeKey(account) != null && account.length <= 28 && '.' !in account -> account
        uuid.matches(account) -> "Gateway ending in ${account.takeLast(6)}"
        else -> "Connected OpenClaw gateway"
    }

    fun agentParams(): JSONObject = JSONObject().put("agentId", profile)

    fun matches(reply: JSONObject): Boolean =
        reply.agrees("accountId", account) && reply.agrees("gatewayAccountId", account) &&
            reply.agrees("agentId", profile) && reply.agrees("effectiveAgentId", profile) &&
            reply.agrees("requestedAgentId", profile) && reply.agrees("profileId", profile)

    override fun toString(): String = "CatalogOwner"

    private companion object {
        val uuid = Regex("[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}")
    }
}

internal enum class CatalogProblem(val message: String) {
    Access("Access changed. Check the active gateway, agent and permissions."),
    Incomplete("OpenClaw returned incomplete information. Refresh to check again."),
    Private("This item contains private information and can’t be shown."),
    Changed("This item changed. Refresh and review its details again."),
    Search("Use a short name or keyword without addresses, commands or private information."),
    Failed("Couldn’t read this information. Check the gateway connection and refresh."),
    TimedOut("OpenClaw took too long to respond. Refresh to check again."),
    NoDocument("No readable document was returned for this item."),
}

internal class CatalogFailure(val problem: CatalogProblem) : Exception()

internal fun verifyCatalog(condition: Boolean, problem: CatalogProblem = CatalogProblem.Incomplete) {
    if (!condition) throw CatalogFailure(problem)
}

internal data class CatalogCard(
    val id: String,
    val name: String,
    val summary: String?,
    val publisher: String?,
    val source: String,
    val version: String?,
    val state: String,
    val keywords: List<String> = emptyList(),
) {
    fun matches(term: String): Boolean = term.isBlank() ||
        (listOfNotNull(id, name, summary, publisher, source, version, state) + keywords)
            .any { it.contains(term.trim(), ignoreCase = true) }
}

internal sealed interface CatalogEntry {
    val card: CatalogCard
}

internal data class CatalogDirectory(
    val rows: List<CatalogEntry>,
    val complete: Boolean = true,
    val mutationsAllowed: Boolean = true,
    val categories: List<Pair<String, String>> = emptyList(),
    val nextCursor: String? = null,
    val note: String? = null,
)

internal typealias CatalogFacts = List<Pair<String, String>>

internal fun facts(vararg values: Pair<String, String?>): CatalogFacts =
    values.mapNotNull { (title, value) -> value?.takeIf(String::isNotBlank)?.let { title to it } }

internal fun List<String>.joined(): String? = takeIf { it.isNotEmpty() }?.joinToString(", ")

internal fun Boolean?.yesNo(): String? = this?.let { if (it) "Yes" else "No" }

internal sealed interface CatalogPanel {
    val title: String

    data class ListPanel(override val title: String, val rows: CatalogFacts) : CatalogPanel
    data class Article(override val title: String, val text: String) : CatalogPanel
    data object SkillCard : CatalogPanel { override val title = "Skill card" }
    data class BundledSkill(val skill: String) : CatalogPanel { override val title = "Read $skill" }
}

internal class CatalogBinding

internal data class CatalogDetail(
    val entry: CatalogEntry,
    val card: CatalogCard = entry.card,
    val overview: CatalogFacts = emptyList(),
    val panels: List<CatalogPanel> = emptyList(),
    val versions: List<String> = emptyList(),
    val installed: CatalogEntry? = null,
    val change: CatalogChange? = null,
    val restriction: String? = null,
    val evidence: CatalogFacts = emptyList(),
    val binding: CatalogBinding? = null,
) {
    val activeVersion: String? get() = card.version
}

// The only possible destinations of an approval. No untyped parameter map or JSON is retained.
internal sealed class CatalogChange(
    val operation: CatalogWrite,
    val reads: Set<CatalogRead>,
    val enabled: Boolean? = null,
) {
    val verb: String get() = when (enabled) {
        true -> "Enable"
        false -> "Disable"
        null -> if (operation == CatalogWrite.InstallPlugin) "Install and enable" else "Install"
    }

    data class InstallSkill(val reference: String, val version: String, val agent: String) :
        CatalogChange(CatalogWrite.InstallSkill, setOf(CatalogRead.Search, CatalogRead.SkillDetail, CatalogRead.Skills))

    data class ToggleSkill(val key: String, val turnOn: Boolean, val checkVerdict: Boolean) :
        CatalogChange(CatalogWrite.ToggleSkill, buildSet {
            add(CatalogRead.Skills)
            if (checkVerdict) add(CatalogRead.Verdicts)
        }, turnOn)

    data class InstallPlugin(val source: String, val pluginId: String, val packageName: String?, val version: String) :
        CatalogChange(CatalogWrite.InstallPlugin,
            setOf(CatalogRead.Browse, CatalogRead.PluginDetail, CatalogRead.Inspect, CatalogRead.Plugins))

    data class TogglePlugin(val pluginId: String, val turnOn: Boolean) :
        CatalogChange(CatalogWrite.TogglePlugin, setOf(CatalogRead.Plugins, CatalogRead.Inspect), turnOn)
}
