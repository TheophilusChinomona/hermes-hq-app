package com.hqbot.android.clawcatalog

import org.json.JSONArray
import org.json.JSONObject

/** Fictional state belongs to one sample page. Never delegates a missing method to a connection. */
internal class CatalogSamples {
    val owner = CatalogOwner("sample", "otto", listOf("otto"), readOnly = false, sample = true)

    private data class Skill(
        val slug: String,
        val name: String,
        val summary: String,
        val publisher: String,
        val versions: List<String>,
        val warning: Boolean = false,
    ) {
        val reference: String get() = "@$publisher/$slug"
    }

    private data class Plugin(
        val id: String,
        val title: String,
        val author: String,
        val summary: String,
        val version: String,
        val source: String,
        val category: String,
        val skill: String,
        val warning: Boolean = false,
    ) {
        val catalog: String get() = "catalog:$id"
        val pkg: String get() = "@$author/$id"
        fun install(): JSONObject = JSONObject().put("source", source).put("pluginId", id).apply {
            if (source == "clawhub") put("packageName", pkg)
        }
    }

    private val releases = listOf(
        Skill("star-chart", "Star chart", "Map the brightest stars in a night sketch.", "ivy", listOf("2.1.0", "2.0.0")),
        Skill("sound-map", "Sound map", "Group field recordings by rhythm.", "juno", listOf("1.3.0")),
        Skill("star-chart", "Star chart", "A second publisher’s night sky guide.", "wren", listOf("1.1.0"), true),
    )
    private val installedSkills = linkedMapOf(
        "field-notes" to true,
        "leaf-press" to true,
        "color-swatches" to false,
    )
    private val additions = mutableMapOf<String, Pair<Skill, String>>()
    private val plugins = listOf(
        Plugin("paper-atlas", "Paper atlas", "openclaw", "Organize the sketchbook by subject.",
            "2.4.0", "official", "notes", "atlas-index"),
        Plugin("bird-calls", "Bird calls", "wren", "Identify repeating patterns in birdsong.",
            "1.5.2", "clawhub", "audio", "sound-patterns"),
        Plugin("old-press", "Old press", "ivy", "Find older versions of an illustration.",
            "1.2.0", "clawhub", "notes", "press-history", true),
        Plugin("gallery", "Gallery", "openclaw", "Arrange studies into a collection.",
            "3.0.0", "bundled", "notes", "exhibit-labels"),
        Plugin("sound-book", "Sound book", "juno", "Keep a journal of listening sessions.",
            "1.0.4", "clawhub", "audio", "listening-notes"),
    )
    private val installedPlugins = mutableMapOf("gallery" to true, "sound-book" to false)

    private fun skillRows(): JSONArray = JSONArray().apply {
        for ((key, enabled) in installedSkills) {
            val addition = additions[key]
            val missing = key == "leaf-press"
            val title = when (key) {
                "field-notes" -> "Field notes"
                "leaf-press" -> "Leaf press"
                "color-swatches" -> "Color swatches"
                else -> addition?.first?.name
            }
            val summary = when (key) {
                "field-notes" -> "Turn a notebook page into a short observation."
                "leaf-press" -> "Prepare a pressed leaf for the archive."
                "color-swatches" -> "Collect the colors in a sketch."
                else -> addition?.first?.summary
            }
            put(JSONObject().put("name", title).put("skillKey", key).put("description", summary)
                .put("source", if (addition == null) "openclaw-bundled" else "openclaw-workspace")
                .put("version", addition?.second ?: "1.2.0").put("eligible", !missing).put("disabled", !enabled)
                .put("skillCard", JSONObject().put("present", true))
                .put("requirements", JSONObject().put("os", JSONArray().put("linux").put("darwin"))).apply {
                    if (missing) put("missing", JSONObject().put("anyBins", JSONArray().put("press").put("roller")))
                    if (addition != null) put("clawhub", JSONObject().put("slug", addition.first.slug)
                        .put("installRef", addition.first.reference).put("installedVersion", addition.second)
                        .put("ownerHandle", addition.first.publisher).put("status", "linked"))
                })
        }
    }

    private fun skillSearch(query: String): JSONObject = JSONObject().put("results", JSONArray().apply {
        releases.filter { "${it.name} ${it.reference} ${it.summary}".contains(query, true) }.forEach { skill ->
            put(JSONObject().put("slug", skill.slug).put("installRef", skill.reference)
                .put("displayName", skill.name).put("summary", skill.summary).put("version", skill.versions.first())
                .put("ownerHandle", skill.publisher).put("registry", "clawhub").put("trustState", "verified"))
        }
    })

    private fun skillDetail(params: JSONObject): JSONObject {
        val skill = releases.single { it.reference == params.raw("slug") }
        val version = params.raw("version") ?: skill.versions.first()
        check(version in skill.versions)
        return JSONObject().put("installRef", skill.reference).put("source", "clawhub")
            .put("skill", JSONObject().put("slug", skill.slug).put("displayName", skill.name).put("summary", skill.summary))
            .put("owner", JSONObject().put("handle", skill.publisher))
            .put("versions", JSONArray(skill.versions)).put("latestVersion", JSONObject().put("version", skill.versions.first()))
            .put("selectedRelease", JSONObject().put("version", version).put("changelog",
                if (version == "2.0.0") "First edition of the star guide." else "Improved labels and clearer examples."))
            .put("security", JSONObject().put("status", if (skill.warning) "review" else "clean").put("version", version))
            .put("warnings", JSONArray().apply { if (skill.warning) put("The publisher’s review is incomplete.") })
    }

    private fun pluginRows(): JSONObject = JSONObject().put("mutationAllowed", true).put("plugins", JSONArray().apply {
        for (plugin in plugins) {
            val installed = plugin.id in installedPlugins
            val enabled = installedPlugins[plugin.id] == true
            put(JSONObject().put("id", plugin.id).put("catalogId", plugin.catalog).put("name", plugin.title)
                .put("author", plugin.author).put("description", plugin.summary).put("version", plugin.version)
                .put("origin", plugin.source).put("install", plugin.install()).put("clawhubPackage", plugin.pkg)
                .put("installed", installed).put("enabled", enabled)
                .put("state", if (!installed) "not-installed" else if (enabled) "enabled" else "disabled")
                .put("runtime", JSONObject().put("state", if (enabled) "loaded" else "unloaded")))
        }
    })

    private fun catalog(params: JSONObject): JSONObject {
        val query = params.raw("query").orEmpty()
        val selected = plugins.filter { plugin ->
            val intent = when (params.raw("intent")) {
                "official" -> plugin.source == "official"
                "bundled" -> plugin.source == "bundled"
                "featured" -> plugin.id == "paper-atlas"
                "trending" -> plugin.id == "bird-calls"
                else -> true
            }
            intent && params.agrees("category", plugin.category) &&
                "${plugin.title} ${plugin.id} ${plugin.summary} ${plugin.author}".contains(query, true)
        }
        val offset = if (params.raw("cursor") == "more") 3 else 0
        val count = if (query.isEmpty()) 3 else 40
        return JSONObject().put("items", JSONArray().apply {
            selected.drop(offset).take(count).forEach { plugin ->
                val installed = plugin.id in installedPlugins
                put(JSONObject().put("id", plugin.catalog)
                    .put("catalog", JSONObject().put("name", plugin.title).put("summary", plugin.summary)
                        .put("packageName", plugin.pkg).put("author", plugin.author).put("latestVersion", plugin.version)
                        .put("official", plugin.source != "clawhub").put("verificationTier", "verified")
                        .put("downloads", 1200).put("categories", JSONArray().put(plugin.category)))
                    .put("local", JSONObject().put("pluginId", plugin.id).put("installed", installed)
                        .put("enabled", installedPlugins[plugin.id] == true)
                        .put("action", if (installed) "manage" else "install").put("install", plugin.install())))
            }
        }).apply { if (selected.size > offset + count) put("nextCursor", "more") }
    }

    private fun inspect(plugin: Plugin): JSONObject = JSONObject()
        .put("plugin", JSONObject().put("id", plugin.id).put("version", plugin.version).put("name", plugin.title)
            .put("installed", plugin.id in installedPlugins).put("enabled", installedPlugins[plugin.id] == true)
            .put("description", plugin.summary).put("author", plugin.author).put("source", plugin.source)
            .put("packageName", plugin.pkg).put("catalogId", plugin.catalog))
        .put("trust", JSONObject().put("disposition", if (plugin.warning) "review-required" else "clean"))
        .put("declared", JSONObject().put("skills", JSONArray().put(plugin.skill))
            .put("tools", JSONArray().put("find_study")).put("providers", JSONArray()))
        .put("grants", JSONObject().put("llm", JSONObject().put("allowModelOverride", false)))
        .put("overview", JSONObject().put("readme", "${plugin.title}\n\n${plugin.summary} Start with a study in your collection."))
        .put("dependencies", JSONArray().put("Study index"))

    fun read(method: String, params: JSONObject): JSONObject = when (method) {
        "skills.status" -> JSONObject().put("agentId", owner.profile).put("skills", skillRows())
        "skills.securityVerdicts" -> JSONObject().put("items", JSONArray().apply {
            installedSkills.keys.forEach { key ->
                put(JSONObject().put("skillKey", key).put("verdict", "clean").put("securityPassed", true))
            }
        })
        "skills.skillCard" -> JSONObject().put("skillKey", params.raw("skillKey"))
            .put("content", "Field guide\n\nRecord one observation and one detail to look for next time.")
        "skills.curator.status" -> JSONObject().put("counts", JSONObject()
            .put("active", installedSkills.values.count { it }).put("archived", 0).put("stale", 0))
        "skills.search" -> skillSearch(params.raw("query").orEmpty())
        "skills.detail" -> skillDetail(params)
        "skills.library.list" -> JSONObject().put("entries", JSONArray().apply {
            if (params.raw("scope") != "team") put(libraryItem(false))
            if (params.raw("scope") != "mine") put(libraryItem(true))
        })
        "skills.library.read" -> JSONObject().put("entry", libraryItem(params.raw("skillId") == "team-ink"))
            .put("content", "Compare two prints in daylight. Note how the tones differ.")
            .put("revisions", JSONArray().put(JSONObject().put("revision", "3")).put(JSONObject().put("revision", "2")))
        "tools.catalog" -> JSONObject("""{"agentId":"otto","profiles":[{"id":"basic","label":"Basic"}],
            "groups":[{"id":"notes","label":"Study notes","tools":[{"id":"find_study","label":"Find a study",
            "description":"Find a sketch by subject.","risk":"low","defaultProfiles":["basic"],
            "parameters":[{"name":"subject","type":"Text","required":true,"description":"The subject of the drawing."}]}]}]}""")
        "plugins.list" -> pluginRows()
        "plugins.catalog.categories" -> JSONObject("""{"categories":[{"slug":"notes","label":"Notes"},{"slug":"audio","label":"Audio"}]}""")
        "plugins.catalog.browse" -> catalog(params)
        "plugins.catalog.get" -> {
            val plugin = plugins.single { it.catalog == params.raw("id") }
            JSONObject().put("detail", JSONObject().put("id", plugin.catalog).put("author", plugin.author)
                .put("latestVersion", plugin.version).put("packageName", plugin.pkg).put("source", plugin.source)
                .put("skills", JSONArray().put(plugin.skill)).put("verification", JSONObject().put("tier", "verified"))
                .put("security", JSONObject().put("verdict", if (plugin.warning) "review" else "clean"))
                .put("readme", "${plugin.title}\n\n${plugin.summary}"))
        }
        "plugins.inspect" -> inspect(plugins.single { it.id == params.raw("pluginId") || it.catalog == params.raw("catalogId") })
        "plugins.skills.read" -> JSONObject().put("skillName", params.raw("skillName"))
            .put("pluginId", params.raw("pluginId")).put("files", JSONArray().put(JSONObject()
                .put("path", "SKILL.md").put("content", "Choose one work. Give it a short title and a one-line description.")))
        else -> error("Unavailable in the sample.")
    }

    private fun libraryItem(team: Boolean): JSONObject = JSONObject()
        .put("skillId", if (team) "team-ink" else "my-ink").put("slug", if (team) "studio-proofs" else "ink-tests")
        .put("revision", "3").put("ownerLabel", if (team) "Ivy" else "Otto").put("shared", team).put("enabled", true)
        .put("description", "Compare the light and dark areas of a print.")

    fun submit(action: ReviewedCatalogAction): JSONObject {
        val params = action.consume()
        when (action.method) {
            "skills.install" -> {
                val skill = releases.single { it.reference == params.raw("slug") }
                val version = params.getString("version")
                check(!skill.warning && version in skill.versions && skill.slug !in installedSkills)
                installedSkills[skill.slug] = true
                additions[skill.slug] = skill to version
            }
            "skills.update" -> {
                val key = params.getString("skillKey")
                check(key in installedSkills)
                installedSkills[key] = params.getBoolean("enabled")
            }
            "plugins.install" -> {
                val plugin = plugins.single { it.id == params.raw("pluginId") || it.pkg == params.raw("packageName") }
                check(!plugin.warning && plugin.id !in installedPlugins)
                installedPlugins[plugin.id] = true
            }
            "plugins.setEnabled" -> {
                val id = params.getString("pluginId")
                check(id in installedPlugins)
                installedPlugins[id] = params.getBoolean("enabled")
            }
            else -> error("Unavailable in the sample.")
        }
        return JSONObject().put("ok", true)
    }
}
