package com.hqbot.android.clawcatalog

import org.json.JSONObject

private val internalSkillName = Regex("""s_[a-zA-Z0-9_-]+_[0-9a-fA-F]{20}""")

/** Optional read-only sections of the Skills page. No session content or configuration is requested. */
internal data class LibrarySkill(
    override val card: CatalogCard,
    val skillId: String?,
    val revision: String?,
    val scope: LibraryScope,
) : CatalogEntry

internal data class CatalogTool(
    override val card: CatalogCard,
    val group: String,
    val toolId: String,
    val details: CatalogFacts,
    val parameters: CatalogFacts,
    val description: String?,
) : CatalogEntry

internal suspend fun CatalogReader.library(scope: LibraryScope): CatalogDirectory {
    val reply = read(CatalogRead.Library, JSONObject().put("scope", scope.name.lowercase()))
    val directory = parseDirectory(reply, "entries", owner) { item ->
        val skillId = safeKey(item.raw("skillId"))
        val key = skillId ?: safeKey(item.raw("id")) ?: return@parseDirectory null
        val name = listOfNotNull(item.label("slug"), item.label("skillKey"), item.label("name"))
            .firstOrNull { !internalSkillName.matches(it) } ?: return@parseDirectory null
        val label = when {
            item.flag("removed") == true -> "Removed"
            item.flag("shared") == true -> "Team"
            item.flag("shared") == false -> "Personal"
            item.raw("scope") == "workspace" -> "Workspace"
            item.raw("scope") == "user" -> "Personal"
            else -> "Skill library"
        }
        val revision = item.label("revision") ?: (item.opt("version") as? Number)?.toLong()?.toString()
        val enabled = item.flag("enabled") ?: item.flag("active")
        val state = when (enabled) {
            true -> "Enabled"
            false -> "Disabled"
            else -> "In library"
        }
        LibrarySkill(CatalogCard(key, name, item.prose("description"), item.label("ownerLabel"),
            label, revision, state), skillId, revision, scope)
    }
    return directory.copy(rows = directory.rows.filter { it.card.source != "Removed" })
}

internal suspend fun CatalogReader.libraryDetail(item: LibrarySkill): CatalogDetail {
    val reply = if (item.skillId == null) null else optional(CatalogRead.LibraryDetail) {
        read(CatalogRead.LibraryDetail, JSONObject().put("skillId", item.skillId))
    }
    val entry = reply?.visibleObject("entry")
    if (reply != null) {
        verifyCatalog(entry != null && owner.matches(entry) && entry.raw("skillId") == item.skillId &&
            entry.agrees("slug", item.card.name) && entry.agrees("revision", item.revision) &&
            entry.agrees("ownerLabel", item.card.publisher) && entry.flag("removed") != true, CatalogProblem.Changed)
    }
    val panels = buildList {
        reply?.documentText("content")?.let { add(CatalogPanel.Article("Skill card", it)) }
        if (reply?.optJSONArray("revisions") != null) {
            val revisions = reply.records("revisions", 200).mapNotNull { it.label("revision") }
            if (revisions.isNotEmpty()) add(CatalogPanel.ListPanel("Revisions", revisions.map { "Revision" to it }))
        }
    }
    return CatalogDetail(item, overview = facts(
        "Library scope" to item.card.source, "Revision" to item.revision,
        "Shared" to entry?.flag("shared").yesNo(),
    ), panels = panels, restriction = if (reply == null) "Only the library listing is available." else null)
}

internal suspend fun CatalogReader.toolDirectory(): CatalogDirectory {
    val result = read(CatalogRead.Tools, owner.agentParams().put("includePlugins", true))
    val profiles = if (result.optJSONArray("profiles") == null) emptyMap() else
        result.records("profiles", 100).mapNotNull { p ->
            val id = safeKey(p.raw("id")) ?: return@mapNotNull null
            if (p.hiddenRecord()) null else id to (p.label("label") ?: id)
        }.toMap()
    val tools = mutableListOf<CatalogTool>()
    for (group in result.records("groups", 160)) {
        verifyCatalog(owner.matches(group), CatalogProblem.Access)
        if (group.hiddenRecord()) continue
        val groupId = catalogId(group.raw("id")?.removePrefix("plugin:")) ?: continue
        val groupTitle = group.label("label") ?: groupId
        for (tool in group.records("tools", 300)) {
            verifyCatalog(owner.matches(tool), CatalogProblem.Access)
            if (tool.hiddenRecord()) continue
            val id = safeKey(tool.raw("id")) ?: continue
            val pluginId = safeKey(tool.raw("pluginId") ?: group.raw("pluginId"))
            val source = tool.label("source") ?: group.label("source") ?: "Gateway"
            val risk = tool.label("risk")
            val tags = tool.names("tags")
            val params = if (tool.optJSONArray("parameters") == null) emptyList() else
                tool.records("parameters", 100).mapNotNull { field ->
                    val name = field.label("name") ?: return@mapNotNull null
                    name to listOfNotNull(field.label("type"), when (field.flag("required")) {
                        true -> "Required"
                        false -> "Optional"
                        null -> null
                    }, field.prose("description")).joinToString(" · ").ifEmpty { "Parameter" }
                }
            val card = CatalogCard("$groupId:$id", tool.label("label") ?: id, tool.prose("description"),
                pluginId, groupTitle, null, risk?.let { "Risk · $it" } ?: "Tool", tags + listOf(id, source))
            tools += CatalogTool(card, groupTitle, id, facts(
                "Tool ID" to id, "Group" to groupTitle, "Source" to source, "Plugin" to pluginId, "Risk" to risk,
                "Optional" to tool.flag("optional").yesNo(), "Tags" to tags.joined(),
                "Default profiles" to tool.names("defaultProfiles").map { profiles[it] ?: it }.joined(),
            ), params, tool.prose("fullDescription", MAX_DOCUMENT) ?: tool.prose("rawDescription", MAX_DOCUMENT))
            verifyCatalog(tools.size <= 2000)
        }
    }
    return CatalogDirectory(tools.distinctBy { it.card.id }, note = profiles.values.toList().joined()?.let {
        "Catalog profiles · $it"
    })
}

internal fun toolDetail(tool: CatalogTool): CatalogDetail =
    CatalogDetail(tool, overview = tool.details, panels = buildList {
        if (tool.parameters.isNotEmpty()) add(CatalogPanel.ListPanel("Parameters", tool.parameters))
        if (tool.description != null && tool.description != tool.card.summary)
            add(CatalogPanel.Article("Description", tool.description))
    })
