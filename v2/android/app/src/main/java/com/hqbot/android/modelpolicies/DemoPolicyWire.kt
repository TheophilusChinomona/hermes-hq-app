package com.hqbot.android.modelpolicies

// One instance per open page. There is no network delegate, persistent store,
// task runner, provider invocation or access to the signed-in account.
internal class DemoPolicyWire(
    profile: String = "ivy",
    private val shared: DemoPolicyWire? = null,
    override val profiles: List<String> = listOf("default", "ivy", "wren"),
) : PolicyWire {
    override val owner = Owner("orchard-demo", profile, true)

    private val small = Pick("orchard", "sprout")
    private val large = Pick("orchard", "canopy")
    private val fast = Pick("quarry", "pebble")
    private val premium = Pick("quarry", "summit")
    private var main = large
    internal var config: Fields = mapOf(
        "model_context_length" to 0L, "compression" to mapOf("enabled" to true, "threshold" to 0.7),
        "fallback_providers" to listOf(fast.wire() + ("region" to "garden")),
        "fallback_model" to "orchard:sprout",
        "delegation" to mapOf("backend" to "research_pool", "max_concurrent_children" to 4L,
            "max_spawn_depth" to 2L, "retained" to true),
    )
    private var tasks: List<Fields> = listOf(
        mapOf("task" to "vision", "label" to "Vision", "provider" to "main", "model" to "",
            "hint" to "Read images attached to a message."),
        mapOf("task" to "compression", "label" to "Compression", "provider" to "auto", "model" to "",
            "hint" to "Summarize older messages."),
        mapOf("task" to "title_generation", "label" to "Chat titles", "hint" to "Name new chats.") + small.wire(),
        mapOf("task" to "review", "label" to "Review", "provider" to "auto", "model" to "", "inherit_from" to "vision"),
    )
    private var mixture: Fields = MixturePolicy(listOf(Mixture(
        name = "daily", aggregator = Slot(large), references = listOf(Slot(small), Slot(fast)),
        extras = mapOf("layout" to "compact"),
    )), "daily", "daily").wire()
    private var routes: Fields = mapOf("options" to listOf(
        large.wire() + mapOf("name" to "research", "description" to "Compare several sources.",
            "fallback_providers" to listOf(fast.wire()), "format" to "brief"),
        fast.wire() + mapOf("name" to "notes", "description" to "Sort short notes."),
    ), "default" to "notes")
    private var teams: Fields = mapOf("profiles" to listOf(
        mapOf("name" to "wren", "description" to "Summarize project notes."),
    ), "default" to "wren")
    private val saved = linkedMapOf("Daytime" to routes)
    private var active = "Daytime"
    private var mapAvailable = true

    private fun pin(id: String, title: String, profile: String, job: String): Fields = mapOf(
        "id" to id, "title" to title, "profile" to profile, "jobId" to job,
        "kind" to "file", "value" to "$id.html", "pinnedAt" to 100L,
    )
    private fun envelope(data: Fields): Fields = mapOf("v" to 1, "at" to 10L, "data" to data, "by" to "Demo")
    private val startPrefs = TilePrefs(
        overrides = mapOf("wren|daily" to small),
        applied = mapOf("wren|daily" to AppliedModel(small, null)),
    )
    internal val documents: MutableMap<String, Fields> = shared?.documents ?: mutableMapOf(
        MENU_DOC to envelope(mapOf("providers" to mapOf("quarry" to "Quarry Lab"),
            "models" to mapOf("orchard::sprout" to "Quick notes"), "hidden" to emptyList<String>())),
        SETTINGS_DOC to envelope(tileData(emptyMap(), TilePrefs(), startPrefs, 10L)),
        PINS_DOC to envelope(mapOf("pages" to listOf(mapOf("id" to "main", "name" to "Main")), "pins" to listOf(
            pin("calendar", "Calendar", "ivy", "daily"),
            pin("week", "This week", "ivy", "daily"),
            pin("grove", "Garden journal", "wren", "daily"),
            pin("inbox", "Notebook", "wren", "notes"),
            pin("chart", "Rain chart", "ivy", "chart"),
        ))),
    )
    internal val revisions: MutableMap<String, Long> = shared?.revisions ?: documents.keys.associateWith { 1L }.toMutableMap()
    private fun job(profile: String, id: String, pick: Pick? = null): Fields = mapOf(
        "id" to id, "profile" to profile, "enabled" to true, "state" to "scheduled",
        "prompt" to "Update the sample report", "fallback_providers" to null,
    ) + pick?.wire().orEmpty()
    internal var jobs: List<Fields>
        get() = shared?.jobs ?: localJobs
        set(value) { if (shared == null) localJobs = value else shared.jobs = value }
    private var localJobs = listOf(
        job("ivy", "daily"), job("wren", "daily", small), job("wren", "notes", fast),
        job("ivy", "chart") + ("no_agent" to true), job("ivy", "unlinked"),
    )

    fun modelMenus() = readMenus(documents[MENU_DOC].fields()["data"].fields()).menus
    fun switchDefault() { main = if (main == large) small else large }
    fun toggleMap() { mapAvailable = !mapAvailable }
    private fun providers(): Fields {
        val enabled = readMixture(mixture).presets.filter { it.enabled }.map { it.name }
        val rows: List<Fields> = listOf(
            mapOf("slug" to "orchard", "name" to "Orchard", "models" to listOf("sprout", "canopy"),
                "capabilities" to mapOf("canopy" to mapOf("reasoning_efforts" to listOf("low", "medium", "high")),
                    "sprout" to mapOf("reasoning" to false))),
            mapOf("slug" to "quarry", "name" to "Quarry", "models" to listOf("pebble", "summit")),
        )
        return mapOf("providers" to if (enabled.isEmpty()) rows else
            rows + mapOf("slug" to "moa", "name" to "Mixture of Agents", "models" to enabled))
    }
    private fun routing(): Fields {
        val configured = config["delegation"].fields().text("backend")
        return mapOf(
            "configured" to configured, "model_map" to routes, "profile_routes" to teams, "profiles" to profiles,
            "blocked_reason" to when {
                configured == "research_pool" -> "The previous backend is no longer installed. Choose Default to recover."
                configured == "model_map" && !mapAvailable -> "Model routes are unavailable. Choose Default to recover."
                else -> ""
            },
            "backends" to listOf(
                mapOf("name" to "default", "label" to "Default", "description" to "Use subagent defaults."),
                mapOf("name" to "model_map", "label" to "Model routes", "available" to mapAvailable,
                    "description" to "Choose models by task.", "reason" to "This demo backend is offline."),
                mapOf("name" to "profile_routes", "label" to "Profile routes", "description" to "Delegate to another Bot."),
            ),
        )
    }
    private fun presets(): Fields = mapOf("names" to saved.keys.toList(), "active" to active)

    override suspend fun request(path: String, method: String, body: Fields?, profile: String): Fields {
        ensure(profile in profiles)
        if (method == "GET") return when (path) {
            CONFIG -> config
            INFO -> main.wire() + mapOf("auto_context_length" to if (main == large) 400_000L else 128_000L,
                "config_context_length" to config["model_context_length"])
            OPTIONS -> providers()
            HELPERS -> mapOf("main" to main.wire(), "tasks" to tasks.map { t ->
                val choice = if (t["model"] == "") main else t.pick()
                t + ("effective" to choice.wire())
            })
            MOA -> mixture
            ROUTING -> routing()
            PRESETS -> presets()
            JOBS -> mapOf("jobs" to jobs.filter { it["profile"] == profile })
            else -> problem(UNREADABLE)
        }
        if (path.startsWith("$JOBS/")) {
            val id = path.removePrefix("$JOBS/").substringBefore('/')
            val index = jobs.indexOfFirst { it["id"] == id && it["profile"] == profile }
            ensure(index >= 0)
            val update: Fields = when {
                path.endsWith("/pause") && method == "POST" -> mapOf("state" to "paused", "enabled" to false)
                path.endsWith("/resume") && method == "POST" -> mapOf("state" to "scheduled", "enabled" to true)
                method == "PUT" -> body.fields()["updates"].fields()
                else -> problem(UNREADABLE)
            }
            jobs = jobs.replacing(index, jobs[index] + update)
            return jobs[index]
        }
        val data = body.fields()
        ensure(profile == owner.profile)
        when (path to method) {
            CONFIG to "PUT" -> {
                val patch = data["config"].fields()
                val previous = config["delegation"].fields()
                config = config + patch
                if ("delegation" in patch) config = config + ("delegation" to (previous + patch["delegation"].fields()))
                if (data["unset"] == listOf(listOf("fallback_model"))) config = config - "fallback_model"
            }
            SET_MODEL to "POST" -> {
                ensure(data["scope"] == "auxiliary" && data["task"] != "__reset__")
                if (data.pick() == premium && data["confirm_expensive_model"] != true) return mapOf(
                    "ok" to false, "confirm_required" to true, "confirm_message" to "Summit costs more in this sample. Use it for this helper?",
                )
                val index = tasks.indexOfFirst { it["task"] == data["task"] }
                ensure(index >= 0)
                tasks = tasks.replacing(index, tasks[index] + (data - setOf("scope", "confirm_expensive_model")))
            }
            MOA to "PUT" -> mixture = data
            BACKEND to "PUT" -> config = config + ("delegation" to (config["delegation"].fields() + data))
            MODEL_MAP to "PUT" -> {
                routes = data + ("options" to data["options"].items().map { it.fields() - "original_name" })
                active = saved.entries.find { it.value == routes }?.key.orEmpty()
            }
            PROFILE_ROUTES to "PUT" -> teams = data
            PRESETS to "POST" -> {
                val name = data.text("name")
                when (data["action"]) {
                    "save" -> {
                        ensure(name !in saved || data.flag("overwrite"))
                        saved[name] = routes
                        active = name
                    }
                    "use" -> { routes = saved.getValue(name); active = name }
                    "rename" -> {
                        val next = data.text("new_name")
                        saved[next] = saved.remove(name) ?: problem(STALE)
                        if (active == name) active = next
                    }
                    "delete" -> { saved.remove(name); if (active == name) active = "" }
                    else -> problem(UNREADABLE)
                }
            }
            else -> problem(UNREADABLE)
        }
        return mapOf("ok" to true)
    }
    override suspend fun rpc(method: String, params: Fields): Fields = when (method) {
        ROSTER -> mapOf("profiles" to listOf(mapOf("name" to "default",
            "ui_meta" to documents.toMap(), "ui_meta_revisions" to revisions.toMap())))
        CONFIGURE -> {
            val changes = params["ui_meta"].fields()
            val key = changes.keys.single()
            ensure(params["name"] == "default" && key in listOf(SETTINGS_DOC, MENU_DOC))
            val version = revisions.getValue(key)
            if (params["ui_meta_expected_revisions"].fields()[key] != version) {
                mapOf("applied" to mapOf("ui_meta_conflicts" to mapOf(key to true)))
            } else {
                documents[key] = changes[key].fields()
                revisions[key] = version + 1
                mapOf("ok" to true, "applied" to mapOf("ui_meta" to true))
            }
        }
        else -> problem(UNREADABLE)
    }
}
