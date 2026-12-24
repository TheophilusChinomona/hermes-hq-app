package com.hqbot.android.modelpolicies

import java.util.Locale

internal enum class Limit(val field: String, val title: String, val minimum: Long, val fallback: String) {
    CHILDREN("max_concurrent_children", "Concurrent subagents", 1, "10"),
    DEPTH("max_spawn_depth", "Maximum depth", 1, "1"),
    ITERATIONS("max_iterations", "Iterations per subagent", 1, ""),
    TIMEOUT("child_timeout_seconds", "Timeout in seconds", 0, "0"),
    SUMMARY("max_summary_chars", "Summary characters", 0, "24000"),
    COMPRESS("compression_threshold_tokens", "Compress after tokens", 0, "0");

    fun number(input: String): Long? {
        if (this == ITERATIONS && input.isEmpty()) return null
        val n = input.toLongOrNull()
        ensure(n != null && n in minimum..9007199254740991L && input.all { it in '0'..'9' },
            "${title} needs a whole number of at least $minimum.")
        return n
    }
}

internal data class SubagentPolicy(
    val pick: Pick, val effort: String, val protocol: String, val fallbacks: List<Backup>?,
    val limits: Map<Limit, String>, val inheritTools: Boolean, val separate: Boolean,
    val backend: String, val fixedProvider: Boolean, val protectedChain: Boolean,
) : Policy

internal fun readSubagents(config: Fields): SubagentPolicy {
    val row = config["delegation"].fieldsOrEmpty()
    val chain = try {
        readChain(row["fallback_providers"])
    } catch (_: PolicyProblem) {
        null
    }
    val protectedChain = chain == null && row["fallback_providers"] != null
    val effort = row.effort()
    val protocol = row.plain("api_mode", 64)
    return SubagentPolicy(
        row.pick(), effort, protocol, chain,
        Limit.entries.associateWith { row[it.field]?.integer()?.toString() ?: it.fallback },
        row.flag("inherit_mcp_toolsets", true), row.flag("independent_completions"),
        checkedId(row.text("backend").ifEmpty { "default" }),
        !row["api_key"].let { it == null || it == "" } || row.text("base_url").isNotEmpty(), protectedChain,
    )
}

internal fun subagentChange(old: SubagentPolicy, edit: SubagentPolicy): Change {
    val patch = mutableMapOf<String, Any?>()
    val lines = mutableListOf<String>()
    if (old.pick != edit.pick) {
        ensure(old.backend == "default", "The active backend controls the model. Select Default first.")
        ensure(!old.fixedProvider || old.pick.provider == edit.pick.provider,
            "This model uses a saved provider connection. Keep its provider or use the full Hermes editor.")
        if (!edit.pick.empty) edit.pick.check(allowModelOnly = old.fixedProvider)
        patch.putAll(edit.pick.wire())
        lines += "Model · ${if (edit.pick.empty) "Follow parent" else edit.pick.title}"
    }
    if (old.effort != edit.effort) {
        ensure(edit.effort in effortLevels)
        patch["reasoning_effort"] = edit.effort
        lines += "Reasoning effort · ${edit.effort.ifBlank { "Inherit" }}"
    }
    if (old.protocol != edit.protocol) {
        ensure(edit.protocol in protocols)
        patch["api_mode"] = edit.protocol
        lines += "API mode · ${pretty(edit.protocol).ifBlank { "Automatic" }}"
    }
    if (old.fallbacks != edit.fallbacks) {
        ensure(!old.protectedChain, PROTECTED)
        patch["fallback_providers"] = chainWire(edit.fallbacks)
        lines += "Subagent fallbacks\n${chainSummary(edit.fallbacks)}"
    }
    for (limit in Limit.entries) {
        val text = edit.limits.getValue(limit)
        if (text == old.limits[limit]) continue
        val n = limit.number(text)
        patch[limit.field] = n
        lines += "${limit.title} · ${n ?: "Inherit"}"
    }
    if (old.inheritTools != edit.inheritTools) {
        patch["inherit_mcp_toolsets"] = edit.inheritTools
        lines += "Inherit MCP tools · ${flagWord(edit.inheritTools)}"
    }
    if (old.separate != edit.separate) {
        patch["independent_completions"] = edit.separate
        lines += "Report each completion · ${flagWord(edit.separate)}"
    }
    ensure(patch.isNotEmpty(), "Choose at least one change.")
    val fallbackChanged = "fallback_providers" in patch
    val dropped = fallbackChanged && edit.fallbacks.orEmpty().size < old.fallbacks.orEmpty().size
    return Change(lines, Call(CONFIG, mapOf("config" to mapOf("delegation" to patch))), destructive = dropped) { saved ->
        saved is SubagentPolicy && saved.pick == edit.pick && saved.protocol == edit.protocol &&
            saved.effort == edit.effort && saved.inheritTools == edit.inheritTools && saved.separate == edit.separate &&
            Limit.entries.all { saved.limits[it]?.toLongOrNull() == edit.limits[it]?.toLongOrNull() } &&
            saved.backend == old.backend && saved.protectedChain == old.protectedChain &&
            (if (fallbackChanged) saved.fallbacks?.map { it.source } == patch["fallback_providers"]
             else saved.fallbacks == old.fallbacks)
    }
}

internal data class Backend(
    val name: String, val title: String, val available: Boolean, val detail: String,
    val supportsDaybreak: Boolean = false,
)
internal data class BackendPolicy(
    val configured: String, val options: List<Backend>, val blocked: String, val legacy: Boolean = false,
) : Policy {
    fun title(id: String) = options.find { it.name == id }?.title ?: pretty(id)
    fun available(id: String) = id == "default" || options.any { it.name == id && it.available }
    fun requireBackend(id: String) = options.firstOrNull { it.name == id && it.available }
        ?: problem("This Bot does not offer ${pretty(id)}. Check Advanced Delegation in Hermes.")
}

internal fun readBackends(raw: Fields): BackendPolicy {
    val configured = checkedId(raw.text("configured").ifEmpty { "default" })
    val options = raw["backends"].items().map { item ->
        val row = item.fields()
        val id = checkedId(row.text("name"))
        val available = id == "default" || row.flag("available", true)
        Backend(id, label(row["label"], pretty(id)), available,
            if (available) label(row["description"], "", 400) else label(row["reason"], "Unavailable", 400),
            "daybreak" in row["route_keys"].itemsOrEmpty())
    }.toMutableList()
    ensure(options.distinctBy { it.name }.size == options.size)
    if (options.none { it.name == "default" }) options.add(0, Backend("default", "Default", true, "Use subagent defaults"))
    if (options.none { it.name == configured }) options += Backend(configured, pretty(configured), false, "Unavailable")
    return BackendPolicy(configured, options, label(raw["blocked_reason"], "", 400))
}
internal fun legacyBackend(config: Fields): BackendPolicy {
    val delegation = config["delegation"].fields()
    val current = checkedId(delegation.text("backend").ifEmpty { "default" })
    if (current == "default") return BackendPolicy(current, listOf(Backend("default", "Default", true, "Use subagent defaults")),
        "This gateway does not expose routing controls.", legacy = true)
    return BackendPolicy(current, listOf(
        Backend("default", "Default", true, "Use subagent defaults"),
        Backend(current, pretty(current), false, "Availability unknown"),
    ), "The routing service is unavailable. Only a return to Default through Bot settings is available.", legacy = true)
}
internal fun backendChange(old: BackendPolicy, edit: BackendPolicy): Change {
    val id = edit.configured
    ensure(old.available(id) && (!old.legacy || id == "default"), "Choose an available backend.")
    val choice = mapOf("backend" to id)
    val call = if (old.legacy) Call(CONFIG, mapOf("config" to mapOf("delegation" to choice))) else Call(BACKEND, choice)
    return Change(listOf("Backend · ${old.title(old.configured)} → ${old.title(id)}",
        "This changes how future delegated work is routed. Saved routes stay in place."), call) {
        it is BackendPolicy && it.configured == id
    }
}

internal data class Route(
    val name: String = "", val description: String = "", val pick: Pick = Pick.Empty,
    val effort: String = "", val protocol: String = "", val speed: String = "",
    val daybreak: Boolean = false, val chain: List<Backup>? = null, val endpoint: String = "",
    val original: String? = null, val extras: Fields = emptyMap(),
) {
    fun wire(before: Route?, supportsDaybreak: Boolean, catalog: Catalog): Fields {
        ensure(validId(name, 256), "Give each route a name without spaces.")
        ensure(description.isNotBlank() && safeText(description, 2048), "Describe when to use each route without private information.")
        pick.check(allowModelOnly = endpoint.isNotEmpty())
        ensure(endpoint == before?.endpoint.orEmpty() && (endpoint.isEmpty() || pick.provider == before?.pick?.provider),
            "Keep the provider for a route with a custom endpoint.")
        ensure(effort in effortLevels && speed in speeds && protocol in protocols,
            "Check this route’s effort, API mode and speed.")
        if (daybreak) {
            ensure(supportsDaybreak && pick.provider.lowercase(Locale.ROOT) in setOf("openai-codex", "codex") &&
                catalog.capabilities(pick)?.daybreak != false, "Choose a supported Codex route for Daybreak.")
        }
        return extras.toMutableMap().apply {
            put("name", name)
            put("description", description)
            put("model", pick.model)
            if (pick.provider.isNotEmpty()) put("provider", pick.provider)
            if (original != null && original != name) put("original_name", original)
            if (endpoint.isNotEmpty()) put("base_url", endpoint)
            if (effort.isNotEmpty()) put("reasoning_effort", effort)
            if (speed.isNotEmpty()) put("service_tier", speed)
            if (protocol.isNotEmpty()) put("api_mode", protocol)
            if (daybreak) put("daybreak", true)
            if (chain != null) put("fallback_providers", chainWire(chain))
        }
    }
}
private val routeKeys = setOf("name", "description", "provider", "model", "base_url", "reasoning_effort",
    "api_mode", "service_tier", "daybreak", "original_name", "fallback_providers")
internal data class ModelRoutes(
    val routes: List<Route>, val primary: String, val daybreak: Boolean, val extras: Fields = emptyMap(),
) : Policy {
    fun update(index: Int, route: Route): ModelRoutes {
        val old = routes[index]
        return copy(routes = routes.replacing(index, route),
            primary = if (primary.isNotEmpty() && old.name == primary) route.name else primary)
    }
    fun remove(index: Int): ModelRoutes = copy(routes = routes.without(index),
        primary = primary.takeUnless { it == routes[index].name }.orEmpty())
}
private fun routeRows(raw: Fields, field: String): List<*> {
    if (field in raw) return raw[field].items()
    ensure((raw - "default").isEmpty() && raw.text("default").isEmpty(), UNREADABLE)
    return emptyList<Any>()
}
internal fun readModelRoutes(raw: Fields, daybreak: Boolean): ModelRoutes {
    protectReplacement(raw)
    val rows = routeRows(raw, "options").map { item ->
        val row = item.fields()
        val name = checkedId(row.text("name"), 256)
        ensure(safeEndpoint(row.text("base_url")), PROTECTED)
        Route(name, row.plain("description", 2048), row.pick(), row.effort(), row.plain("api_mode", 64),
            row.plain("service_tier", 48), row.flag("daybreak"), readChain(row["fallback_providers"]),
            row.text("base_url"), name, row - routeKeys)
    }
    ensure(rows.distinctBy { it.name }.size == rows.size)
    return ModelRoutes(rows, raw.optionalId("default"), daybreak, raw - setOf("options", "default"))
}
internal fun modelRoutesChange(old: ModelRoutes, edit: ModelRoutes, catalog: Catalog): Change {
    val names = edit.routes.map { it.name }
    ensure(names.map { it.lowercase(Locale.ROOT) }.distinct().size == names.size,
        "Give each model route a different name.")
    ensure(edit.primary.isEmpty() || edit.primary in names, "Choose a default from the remaining routes.")
    val originals = old.routes.associateBy { it.name }
    val linked = mutableSetOf<String>()
    val options = edit.routes.map { route ->
        val oldRoute = route.original?.let { key ->
            ensure(linked.add(key) && key in originals, STALE)
            originals.getValue(key)
        }
        ensure(oldRoute != null || route.name !in originals,
            "Use a new name for this route, or edit the existing route to keep its metadata.")
        route.wire(oldRoute, old.daybreak, catalog)
    }
    val patch = old.extras + mapOf("options" to options, "default" to edit.primary.ifEmpty { null })
    val expected = readModelRoutes(patch, old.daybreak)
    val removed = originals.keys - linked
    val shortensChain = edit.routes.any { route ->
        route.chain.orEmpty().size < route.original?.let { originals[it] }?.chain.orEmpty().size
    }
    val lines = buildList {
        add("Default route · ${edit.primary.ifEmpty { "None" }}")
        removed.forEach { add("Remove route · $it") }
        edit.routes.forEachIndexed { i, r ->
            val optional = listOf(r.effort, r.speed, pretty(r.protocol), if (r.daybreak) "Daybreak" else "",
                if (r.endpoint.isNotEmpty()) "Custom endpoint" else "").filter(String::isNotEmpty)
            val name = if (r.original != null && r.original != r.name) "${r.original} → ${r.name}" else r.name
            add((listOf("${i + 1}. $name · ${r.pick.title}", r.description) + optional + chainSummary(r.chain)).joinToString("\n"))
        }
        add("Editing the routes does not switch the active backend.")
    }
    return Change(lines, Call(MODEL_MAP, patch), destructive = removed.isNotEmpty() || shortensChain) { it == expected }
}

internal data class TeamRoute(val name: String, val description: String = "", val extras: Fields = emptyMap())
internal data class ProfileRoutes(
    val options: List<String>, val routes: List<TeamRoute>, val primary: String, val extras: Fields = emptyMap(),
) : Policy
internal fun readProfileRoutes(raw: Fields, profiles: List<String>): ProfileRoutes {
    protectReplacement(raw)
    val rows = routeRows(raw, "profiles").map { value ->
        val row = value.fields()
        val name = row.text("name")
        ensure(validProfile(name))
        TeamRoute(name, row.plain("description", 2048), row - setOf("name", "description"))
    }
    ensure(rows.distinctBy { it.name }.size == rows.size)
    return ProfileRoutes(profiles.filter(::validProfile).distinct(), rows, raw.optionalId("default"), raw - setOf("profiles", "default"))
}
internal fun teamChange(old: ProfileRoutes, edit: ProfileRoutes): Change {
    val names = edit.routes.map { it.name }
    ensure(names.distinct().size == names.size && names.all { it in old.options },
        "Remove duplicate or unavailable Bots before saving.")
    ensure(edit.primary.isEmpty() || edit.primary in names, "Choose a default from the allowed Bots.")
    val originals = old.routes.associateBy { it.name }
    val rows = edit.routes.map {
        ensure(safeText(it.description, 2048), "Use short descriptions without addresses or private values.")
        // Removing then re-adding a Bot in one draft still means the same Bot.
        originals[it.name]?.extras.orEmpty() + mapOf("name" to it.name, "description" to it.description)
    }
    val patch = old.extras + mapOf("profiles" to rows, "default" to edit.primary.ifEmpty { null })
    val removed = old.routes.map { it.name } - names.toSet()
    val lines = listOf("Default Bot · ${edit.primary.ifEmpty { "None" }}") +
        removed.map { "Remove Bot · $it" } +
        edit.routes.map { "Allow ${it.name} · ${it.description.ifBlank { "No description" }}" }
    val expected = readProfileRoutes(patch, old.options)
    return Change(lines, Call(PROFILE_ROUTES, patch), destructive = removed.isNotEmpty()) { it == expected }
}

internal enum class PresetAction(val id: String) { SAVE("save"), USE("use"), RENAME("rename"), DELETE("delete") }
internal data class SavedRoutes(
    val names: List<String>, val active: String, val routes: List<String>,
    val action: PresetAction? = null, val name: String = "", val replacement: String = "",
    val overwrite: Boolean = false,
) : Policy
internal fun validPresetName(name: String) = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,63}").matches(name) &&
    validId(name, 64)
internal fun readSaved(raw: Fields, map: Fields): SavedRoutes {
    val names = raw["names"].items().map { it.string() }
    ensure(names.all(::validPresetName) && names.distinct().size == names.size)
    val active = raw.text("active")
    ensure(active.isEmpty() || active in names)
    return SavedRoutes(names, active, routeRows(map, "options").map { checkedId(it.fields().text("name")) })
}
internal fun savedChange(old: SavedRoutes, edit: SavedRoutes): Change {
    val op = edit.action ?: problem("Choose an action for a preset.")
    val name = edit.name
    val next = edit.replacement
    val exists = name in old.names
    ensure(validPresetName(name), "Start with a letter or digit. Use up to 64 letters, digits, periods, underscores or hyphens.")
    ensure(if (op == PresetAction.SAVE) exists == edit.overwrite else exists,
        "Choose a different name or explicitly replace the saved preset.")
    val body = mutableMapOf<String, Any?>("action" to op.id, "name" to name)
    val summary = when (op) {
        PresetAction.SAVE -> {
            ensure(old.routes.isNotEmpty(), "Save at least one model route first.")
            body["overwrite"] = edit.overwrite
            "${if (exists) "Replace" else "Save"} $name with the current model routes.\n${old.routes.joinToString(" · ")}"
        }
        PresetAction.USE -> "Apply $name and replace this Bot’s current model routes. The plugin does not preview the saved models."
        PresetAction.RENAME -> {
            ensure(validPresetName(next) && next !in old.names, "Enter a new, valid preset name.")
            body["new_name"] = next
            "Rename $name to $next."
        }
        PresetAction.DELETE -> "Delete $name from this Bot’s saved presets."
    }
    return Change(listOf(summary), Call(PRESETS, body, "POST"),
        action = when (op) { PresetAction.USE -> "Apply preset"; PresetAction.DELETE -> "Delete preset"; else -> "Save preset" },
        destructive = op == PresetAction.DELETE || op == PresetAction.USE || edit.overwrite,
    ) { value ->
        value is SavedRoutes && when (op) {
            PresetAction.SAVE -> name in value.names && (!edit.overwrite || value.active == name)
            PresetAction.USE -> value.active == name
            PresetAction.RENAME -> next in value.names && name !in value.names
            PresetAction.DELETE -> name !in value.names
        }
    }
}
