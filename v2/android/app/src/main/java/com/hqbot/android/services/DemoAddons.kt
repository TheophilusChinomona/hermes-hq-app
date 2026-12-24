package com.hqbot.android.services

import org.json.JSONObject

internal val sampleListings = listOf(
    Listing(AddonKind.Skill, "Meeting notes", "garden/meeting-notes", "Turn meeting notes into decisions and action items.",
        "Productivity", "official", "Official", "Garden Workshop", listOf("writing", "planning"), featured = 1),
    Listing(AddonKind.Skill, "Release brief", "garden/release-brief", "Draft a release summary from a short list of changes.",
        "Development", "optional", "Official", "Garden Workshop", listOf("release", "writing"), featured = 2),
    Listing(AddonKind.Skill, "Trip planner", "garden/trip-planner", "Group stops into a day-by-day itinerary.",
        "Planning", "community", "Community", "North Trail", listOf("travel")),
    Listing(AddonKind.Skill, "Research outline", "garden/research-outline", "Organize reading notes and questions by topic.",
        "Research", "community", "Community", "Orchard Club", listOf("reading", "notes")),
    Listing(AddonKind.Plugin, "paper-garden", "paper-garden", "Find and organize notes in the sample workspace.",
        "Workspace", "https://workshop.example.test/paper-garden", "Community", "Orchard Club", listOf("find_notes"), version = "1.2"),
    Listing(AddonKind.Plugin, "timeline", "timeline", "Group project milestones by month.",
        "Planning", "https://workshop.example.test/timeline", "Community", "Garden Workshop", listOf("list_milestones"), version = "1.0"),
    Listing(AddonKind.Plugin, "workshop-index", "workshop-index", "Search titles across small project collections.",
        "Research", "https://workshop.example.test/index", "Official", "Garden Workshop", listOf("search"), version = "1.0"),
)
private fun sampleSkill(listing: Listing) = obj("name" to listing.name, "description" to listing.description, "category" to listing.category,
    "enabled" to true, "provenance" to "hub", "usage" to 5, "locked" to false)
private fun samplePlugin(name: String, update: Boolean = false): JSONObject {
    val listing = sampleListings.firstOrNull { it.name == name }
    return obj("name" to name, "key" to "plugin-$name", "source" to "catalog", "catalog_name" to name,
        "description" to (listing?.description ?: "A sample plugin in this demo."), "version" to if (update) "1.1" else listing?.version ?: "1.0",
        "installed_sha" to (if (update) "a" else "b").repeat(40), "catalog_sha" to "b".repeat(40),
        "update_available" to update, "catalog_version" to listing?.version, "enabled" to true, "tools" to listing?.tags.orEmpty(),
        "settings_schema" to listOf(obj("key" to "include_archived", "label" to "Include archived items", "type" to "boolean", "value" to false),
            obj("key" to "format", "label" to "Result format", "type" to "enum", "choices" to listOf("Summary", "Full"), "value" to "Summary")))
}
internal fun sampleServer(name: String, description: String): JSONObject = obj("name" to name, "description" to description,
    "source" to "config", "enabled" to true, "transport" to "http", "url" to "https://studio.example.test/mcp")
internal open class DemoAddons {
    private val installedSkills = mutableListOf(sampleSkill(sampleListings.first()))
    private var skillUpdate = true
    private val installedPlugins = mutableListOf(samplePlugin("paper-garden", true))
    private var automatic = false
    private val sets = mutableListOf(
        obj("name" to "notes", "label" to "Notes", "description" to "Look up project notes.", "enabled" to true,
            "tools" to listOf("search_notes", "open_note")),
        obj("name" to "web", "label" to "Web search", "description" to "Find pages and extract readable text.", "enabled" to true,
            "tools" to listOf("find_pages", "read_page")),
        obj("name" to "terminal", "label" to "Terminal", "description" to "Run commands on the gateway.", "enabled" to false,
            "tools" to listOf("terminal")))
    private var search = "orchard"
    private var extract = "orchard"
    private var backend = "local"
    private var toolModel = "meadow-small"
    val servers = linkedMapOf("library" to sampleServer("library", "Browse workshop references and notes."))
    val filters = mutableMapOf<String, JSONObject>()
    private val catalog = linkedMapOf("library" to "Workshop Library", "calendar" to "Garden Calendar",
        "catalog" to "Studio Index", "field-notes" to "Field Notes", "tasks" to "Trail Tasks", "press" to "Paper Press")

    fun skills(path: String, body: JSONObject, params: Map<String, String>): JSONObject {
        val name = body.id("name")
        return when (path.removePrefix("/api/skills")) {
            "" -> obj("items" to installedSkills)
            "/hub/search", "/hub/official" -> {
                val query = params["q"].orEmpty()
                val rows = sampleListings.filter { it.kind == AddonKind.Skill && matches(query, it.name, it.description) &&
                    (!path.endsWith("official") || it.tier == "Official") }.map { listing ->
                    obj("name" to listing.name, "identifier" to listing.identifier, "description" to listing.description,
                        "category" to listing.category, "source" to listing.source, "trust_level" to listing.tier,
                        "installed" to installedSkills.any { it.id("name") == listing.name })
                }
                obj((if (path.endsWith("official")) "skills" else "results") to rows)
            }
            "/content" -> {
                val item = installedSkills.single { it.id("name") == params["name"] }
                obj("content" to "# ${item.id("name")}\n\n${item.text("description")}\n\nAsk for missing details. Group tasks by owner and include any dates the user provides.")
            }
            "/toggle", "/lock" -> {
                val key = if (path.endsWith("toggle")) "enabled" else "locked"
                installedSkills.single { it.id("name") == name }.put(key, body.getBoolean(key))
                demoOk()
            }
            "/hub/updates" -> obj("updates" to if (skillUpdate) installedSkills.take(1) else emptyList<JSONObject>())
            "/hub/install", "/hub/uninstall", "/hub/update" -> {
                when {
                    path.endsWith("/install") -> installedSkills.add(sampleSkill(sampleListings.single { it.identifier == body.id("identifier") }))
                    path.endsWith("/uninstall") -> installedSkills.removeAll { it.id("name") == name }
                    else -> skillUpdate = false
                }
                obj("name" to "sample-skill-operation", "ok" to true)
            }
            else -> demoUnavailable()
        }
    }

    fun plugins(params: JSONObject): JSONObject {
        fun find() = installedPlugins.single { it.id("name") == params.id("name") || it.id("key") == params.id("key") }
        return when (params.id("action")) {
            "list" -> obj("plugins" to installedPlugins)
            "inspect" -> obj("ok" to true, "agent" to true, "sha" to "b".repeat(40), "capabilities" to
                obj("declared" to listOf("read_notes"), "hash" to "sample-permission-review", "descriptions" to obj("read_notes" to "Read project notes.")))
            "install" -> {
                val name = params.id("catalog_name").ifEmpty { params.id("identifier").substringAfterLast('/') }
                insist(params.id("inspected_sha") == "b".repeat(40) && !installedPlugins.any { it.id("name") == name })
                installedPlugins.add(samplePlugin(name))
                demoOk()
            }
            "auto_update" -> {
                if (params.has("enable")) automatic = params.getBoolean("enable")
                obj("auto_apply" to automatic, "check_hours" to 24)
            }
            "check" -> obj("check_results" to installedPlugins.map {
                obj("name" to it.id("name"), "current" to it.id("version"), "latest" to it.id("catalog_version"))
            })
            "toggle", "remove", "update", "settings" -> {
                val row = find()
                when (params.id("action")) {
                    "toggle" -> row.put("enabled", params.flag("enable"))
                    "remove" -> installedPlugins.remove(row)
                    "update" -> row.put("version", row.id("catalog_version")).put("installed_sha", row.id("catalog_sha")).put("update_available", false)
                    "settings" -> {
                        val values = params.nested("values")
                        row.rows("settings_schema").forEach {
                            val key = it.id("key")
                            if (values.has(key)) it.put("value", values.opt(key))
                        }
                    }
                }
                demoOk()
            }
            else -> demoUnavailable()
        }
    }

    fun tools(path: String, body: JSONObject, params: Map<String, String>): JSONObject {
        val name = path.substringAfter("/api/tools/toolsets/").substringBefore('/')
        return when {
            path == "/api/tools/toolsets" -> obj("items" to sets)
            path == "/api/tools/terminal/backends" -> obj("active" to backend, "backends" to listOf(
                obj("name" to "local", "description" to "Gateway host"), obj("name" to "docker", "description" to "Isolated container")))
            path == "/api/tools/terminal/backend" -> {
                backend = body.id("backend")
                demoOk()
            }
            path.endsWith("/config") -> obj("name" to name, "active_search_backend" to search, "active_extract_backend" to extract,
                "providers" to if (name == "web") listOf("orchard", "lookout").map { provider ->
                    obj("name" to provider, "status" to "ready", "web_backend" to provider, "is_active" to (provider == search),
                        "capabilities" to listOf("search", "extract"))
                } else emptyList<JSONObject>())
            path.endsWith("/provider") -> {
                if (body.id("capability") == "extract") extract = body.id("provider") else search = body.id("provider")
                demoOk()
            }
            path.endsWith("/models") && params["provider"] != null -> obj("provider" to params["provider"], "current" to toolModel,
                "models" to listOf(obj("id" to "meadow-small", "display" to "Quick search"), obj("id" to "meadow-large", "display" to "Deep search")))
            path.endsWith("/model") -> {
                toolModel = body.id("model")
                demoOk()
            }
            path == "/api/tools/toolsets/$name" -> {
                sets.single { it.id("name") == name }.put("enabled", body.getBoolean("enabled"))
                demoOk()
            }
            else -> demoUnavailable()
        }
    }

    fun mcp(method: String, params: JSONObject): JSONObject {
        val name = params.id("name")
        return when (method) {
            "mcp.servers.list" -> obj("servers" to servers.values.toList())
            "mcp.servers.status" -> obj("servers" to servers.values.map { obj("name" to it.id("name"),
                "status" to if (it.flag("enabled")) "connected" else "disabled", "tools" to 2) })
            "mcp.servers.add" -> {
                val config = params.nested("config")
                insist(!config.has("headers") && !config.has("env") && name !in servers)
                servers[name] = sampleServer(name, "Custom sample server").put("url", config.raw("url"))
                    .put("transport", if (config.has("command")) "stdio" else "http")
                demoOk()
            }
            "mcp.servers.remove" -> {
                filters.remove(name)
                obj("removed" to (servers.remove(name) != null))
            }
            "mcp.servers.test" -> obj("ok" to true, "tools" to listOf(
                obj("name" to "list_notes", "description" to "List notebook titles.", "annotations" to obj("readOnlyHint" to true)),
                obj("name" to "edit_note", "description" to "Edit a project note.")), "prompts" to 1, "resources" to 4)
            else -> demoUnavailable()
        }
    }
    fun mcpHttp(path: String, body: JSONObject): JSONObject {
        val name = path.substringAfter("/api/mcp/servers/").substringBeforeLast('/')
        return when {
            path == "/api/mcp/catalog" -> obj("entries" to catalog.map { (slug, title) ->
                obj("name" to slug, "title" to title, "description" to "Browse sample content from $title.",
                    "transport" to "http", "installed" to (slug in servers), "url" to "https://studio.example.test/$slug")
            })
            path == "/api/mcp/catalog/install" -> {
                val slug = body.id("name")
                insist(slug in catalog && body.nested("env").length() == 0)
                servers[slug] = sampleServer(slug, catalog.getValue(slug))
                demoOk()
            }
            path == "/api/mcp/servers" -> obj("servers" to servers.keys.map { slug ->
                obj("source" to "config", "name" to slug, "tools" to (filters[slug] ?: obj()))
            })
            path.endsWith("/enabled") -> {
                servers.getValue(name).put("enabled", body.getBoolean("enabled"))
                demoOk()
            }
            path.endsWith("/tools") -> {
                demoMerge(filters.getOrPut(name) { obj() }, body)
                demoOk()
            }
            else -> demoUnavailable()
        }
    }
}
