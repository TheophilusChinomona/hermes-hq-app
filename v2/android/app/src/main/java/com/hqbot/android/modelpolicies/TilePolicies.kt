package com.hqbot.android.modelpolicies

// Per-gateway settings and per-profile scheduler ownership are separate.
// Only explicit jobId links from the shared pins document authorize a plan.
internal fun tileKey(field: String) = "hq.tileModels.$field|{account}"
internal data class AppliedModel(val pick: Pick, val fallback: Pick?)
internal data class TilePrefs(
    val primary: Pick? = null, val fallback: Pick? = null,
    val overrides: Map<String, Pick> = emptyMap(), val applied: Map<String, AppliedModel> = emptyMap(),
) {
    fun overrideFor(key: String, model: Pick?) =
        copy(overrides = if (model == null) overrides - key else overrides + (key to model))
}
private fun Any?.typedObject(): Fields {
    val obj = fields()
    ensure(obj.keys == setOf("o"))
    return obj["o"].fields()
}
private fun Any?.typedPick(): Pick {
    val obj = typedObject()
    fun text(key: String) = obj[key]?.fields()?.let { value ->
        ensure(value.keys == setOf("s"))
        value["s"].string()
    }.orEmpty()
    return Pick(text("provider"), text("model")).also { it.check(allowModelOnly = true) }
}
internal fun readTilePrefs(data: Fields): TilePrefs {
    fun value(key: String): Any? = data[tileKey(key)]?.fields()?.let { entry ->
        ensure("v" in entry)
        entry["at"].syncTime()
        entry["v"]
    }
    val overrides = value("overrides")?.typedObject().orEmpty().mapValues { (_, v) -> v.typedPick() }
    val applied = value("applied")?.typedObject().orEmpty().mapValues { (_, v) ->
        AppliedModel(v.typedPick(), v.typedObject()["fallback"]?.typedPick())
    }
    return TilePrefs(value("default")?.typedPick(), value("fallback")?.typedPick(), overrides, applied)
}
private fun Pick.typed(existing: Any?): Fields {
    check(allowModelOnly = true)
    val old = existing?.typedObject().orEmpty()
    return mapOf("o" to (old + mapOf("model" to mapOf("s" to model), "provider" to mapOf("s" to provider))))
}
internal fun tileData(data: Fields, before: TilePrefs, after: TilePrefs, at: Long): Fields {
    val result = data.toMutableMap()
    fun update(name: String, build: (Any?) -> Any?) {
        val key = tileKey(name)
        val entry = data[key].fieldsOrEmpty()
        val timestamp = maxOf(at, (entry["at"]?.syncTime() ?: 0L) + 1)
        ensure(timestamp in 1..9007199254740991L)
        result[key] = entry + mapOf("at" to timestamp, "v" to build(entry["v"]))
    }
    if (before.primary != after.primary) update("default") { after.primary?.typed(it) }
    if (before.fallback != after.fallback) update("fallback") { after.fallback?.typed(it) }
    if (before.overrides != after.overrides) update("overrides") { previous ->
        val items = previous?.typedObject().orEmpty().toMutableMap()
        for (id in before.overrides.keys + after.overrides.keys) {
            if (before.overrides[id] == after.overrides[id]) continue
            val pick = after.overrides[id]
            if (pick == null) items.remove(id) else items[id] = pick.typed(items[id])
        }
        if (items.isEmpty()) null else mapOf("o" to items)
    }
    if (before.applied != after.applied) update("applied") { previous ->
        val items = previous?.typedObject().orEmpty().toMutableMap()
        for (id in before.applied.keys + after.applied.keys) {
            if (before.applied[id] == after.applied[id]) continue
            val applied = after.applied[id]
            if (applied == null) {
                items.remove(id)
            } else {
                val row = applied.pick.typed(items[id]).typedObject().toMutableMap()
                if (applied.fallback == null) row.remove("fallback")
                else row["fallback"] = applied.fallback.typed(row["fallback"])
                items[id] = mapOf("o" to row)
            }
        }
        if (items.isEmpty()) null else mapOf("o" to items)
    }
    return result
}

internal data class TileLink(val profile: String, val jobId: String, val title: String) {
    val key get() = "$profile|$jobId"
    val description get() = "$title · $profile"
}
internal fun readLinks(pins: SyncDocument): List<TileLink> {
    if (pins.raw.isEmpty()) return emptyList()
    val result = linkedMapOf<String, TileLink>()
    val ids = mutableSetOf<String>()
    for (item in pins.data["pins"].items()) {
        val pin = item.fields()
        ensure(pin.text("id").isNotBlank() && ids.add(pin.text("id")))
        if (pin["kind"] != "file" || pin.text("jobId").isEmpty()) continue
        val profile = pin.text("profile")
        val jobId = pin.text("jobId")
        ensure(pin.text("value").isNotEmpty() && validProfile(profile) && jobId.matches(Regex("[A-Za-z0-9_.-]{1,150}")) &&
            jobId !in setOf(".", "..", "unknown") && safeText(jobId))
        val name = label(pin["title"], label(pin["pageTitle"], "Scheduled Tile"))
        val link = TileLink(profile, jobId, name)
        if (link.key !in result) result[link.key] = link
    }
    return result.values.toList()
}

internal data class TileJob(
    val link: TileLink, val model: Pick?, val chain: List<Pick>, val supportsFallback: Boolean,
    val protectedFallback: Boolean, val script: Boolean, val completed: Boolean, val paused: Boolean,
    val revision: String, val customEndpoint: Boolean,
) {
    val key get() = link.key
    val status get() = when { completed -> "Completed"; paused -> "Paused"; else -> "Active" }
}
internal fun jobRows(reply: Fields) = (reply.checked()["items"] ?: reply["jobs"]).items().map { it.fields() }
internal fun readJob(link: TileLink, rows: List<Fields>): TileJob? {
    val job = rows.singleOrNull {
        it["id"] == link.jobId && (it["profile"] ?: it["profile_name"]) == link.profile &&
            (it["profile_name"] == null || it["profile_name"] == link.profile)
    } ?: return null
    val pick = job.pick().takeUnless { it.model.isEmpty() }
    val list = job["fallback_providers"].itemsOrEmpty()
    val chain = list.map { readBackup(it).pick }
    val opaque = list.any { row -> row is Map<*, *> && row.keys.any { it != "provider" && it != "model" } }
    val state = job.text("state")
    val scriptOnly = job.flag("no_agent") || (job.text("script").isNotBlank() && job.text("prompt").isBlank())
    val inactive = !job.flag("enabled", true) || state == "paused" || state == "disabled"
    return TileJob(link, pick, chain, "fallback_providers" in job || job["supports_fallback_providers"] == true,
        opaque, scriptOnly, state == "completed", inactive,
        stamp(job - listOf("next_run_at", "last_run_at", "last_error", "last_status", "latest_execution")),
        !job["base_url"].let { it == null || it == "" } || (pick == null && job.text("provider").isNotBlank()))
}
internal fun sameTile(a: Pick?, b: Pick?): Boolean = if (a == null || b == null) a == b else
    a.model == b.model && (a.provider.isEmpty() || b.provider.isEmpty() || a.provider.equals(b.provider, true))

internal data class TilePolicy(
    val prefs: TilePrefs,
    val jobs: List<TileJob>,
    val unavailable: List<TileLink>,
    val settingsVersion: String,
    val pinsVersion: String,
    val pause: Boolean? = null,
    val reconcile: Boolean = false,
) : Policy
internal data class TileStep(
    val job: TileJob, val detail: String, val updates: Fields = emptyMap(), val pause: Boolean? = null,
    val applied: AppliedModel? = null,
) {
    val needed get() = updates.isNotEmpty() || pause != null
    fun confirmed(after: TileJob): Boolean {
        if (job.key != after.key || after.completed) return false
        if (pause != null) return after.paused == pause && job.model == after.model && job.chain == after.chain &&
            job.script == after.script && job.customEndpoint == after.customEndpoint &&
            job.protectedFallback == after.protectedFallback
        if (after.script || after.customEndpoint || job.paused != after.paused) return false
        if (after.model != (if ("model" in updates) applied?.pick else job.model)) return false
        if ("fallback_providers" in updates && after.protectedFallback) return false
        return when {
            "fallback_providers" !in updates -> after.chain == job.chain
            updates["fallback_providers"] == null -> after.chain.isEmpty()
            else -> after.chain == listOfNotNull(applied?.fallback)
        }
    }
}

private fun Pick.validJobPick() = validId(provider, 256) && validId(model, 256)

internal fun planTile(job: TileJob, before: TilePrefs, prefs: TilePrefs): TileStep {
    if (job.completed) return TileStep(job, "Completed · No change")
    if (job.script) return TileStep(job, "Script only · No model change")
    if (job.customEndpoint) return TileStep(job, "Keep custom job connection")
    val override = prefs.overrides[job.key]
    val selectedHere = override != null && before.overrides[job.key] != override
    val previous = before.applied[job.key]
    val owned = job.model != null && previous != null && sameTile(job.model, previous.pick)
    if (job.model != null && !owned && !selectedHere) return TileStep(job, "Keep manual model · ${job.model.title}")
    val chosen = override ?: prefs.primary
    if (chosen == null && !owned) return TileStep(job, "Bot default · No change")
    if (chosen != null && !chosen.validJobPick()) return TileStep(job, "Keep job model · Check the saved provider and model")
    val requestedFallback = prefs.fallback?.takeIf { chosen != null && !sameTile(chosen, it) }
    val fallback = requestedFallback?.takeIf { it.validJobPick() }
    val ourFallback = owned && previous?.fallback != null && !job.protectedFallback &&
        job.chain.size == 1 && sameTile(previous.fallback, job.chain.single())
    val matching = fallback != null && job.chain.size == 1 && sameTile(fallback, job.chain.single())
    val updates = mutableMapOf<String, Any?>()
    if (!sameTile(chosen, job.model)) {
        updates["model"] = chosen?.model
        updates["provider"] = chosen?.provider
    }
    val extra = when {
        requestedFallback != null && fallback == null -> "Keep job fallbacks · Check the saved provider and model"
        !job.supportsFallback && fallback != null -> "Scheduler cannot set a separate fallback"
        !job.supportsFallback -> ""
        !ourFallback && job.chain.isNotEmpty() -> "Keep existing job fallbacks"
        fallback != null && !matching -> {
            updates["fallback_providers"] = listOf(fallback.wire())
            "Fallback · ${fallback.title}"
        }
        fallback == null && ourFallback -> {
            updates["fallback_providers"] = null
            "Remove previous Tile fallback"
        }
        matching -> "Keep fallback · ${fallback?.title}"
        else -> ""
    }
    val record = chosen?.let {
        AppliedModel(it, fallback.takeIf { "fallback_providers" in updates || (ourFallback && matching) })
    }
    val description = listOf(
        if (override == null) "Gateway default" else "Tile override",
        if (updates.isEmpty()) "Keep ${job.model?.title ?: "Bot default"}"
        else "${job.model?.title ?: "Bot default"} → ${chosen?.title ?: "Bot default"}",
        extra,
    ).filter { it.isNotEmpty() }.joinToString("\n")
    return TileStep(job, description, updates, applied = record)
}
internal fun tileSteps(old: TilePolicy, edit: TilePolicy): List<TileStep> {
    val pause = edit.pause
    if (pause != null) {
        ensure(old.prefs == edit.prefs, "Review the model changes before changing schedules.")
        return old.jobs.filter { !it.completed && it.paused != pause }.map {
            TileStep(it, if (pause) "Pause updates" else "Resume scheduled updates", pause = pause)
        }
    }
    ensure(edit.prefs.primary == null || !sameTile(edit.prefs.primary, edit.prefs.fallback),
        "Choose a different fallback model.")
    val changedKeys = (old.prefs.overrides.keys + edit.prefs.overrides.keys)
        .filter { old.prefs.overrides[it] != edit.prefs.overrides[it] }.toSet()
    val newChoices = listOfNotNull(
        edit.prefs.primary.takeIf { it != old.prefs.primary }, edit.prefs.fallback.takeIf { it != old.prefs.fallback },
    ) + changedKeys.mapNotNull { edit.prefs.overrides[it] }
    ensure(newChoices.all { it.validJobPick() }, "Choose a provider and model with IDs up to 256 characters.")
    val all = edit.reconcile || old.prefs.primary != edit.prefs.primary || old.prefs.fallback != edit.prefs.fallback
    ensure(changedKeys.all { key -> old.jobs.any { it.key == key && !it.script && !it.completed && !it.customEndpoint } })
    return old.jobs.filter { all || it.key in changedKeys }.map { planTile(it, old.prefs, edit.prefs) }
}
internal fun appliedPrefs(old: TilePrefs, edit: TilePrefs, steps: List<TileStep>): TilePrefs {
    val applied = old.applied.toMutableMap()
    steps.filter { it.updates.isNotEmpty() }.forEach {
        if (it.applied == null) applied.remove(it.job.key) else applied[it.job.key] = it.applied
    }
    return edit.copy(applied = applied)
}
internal fun tileChange(old: TilePolicy, edit: TilePolicy): Change {
    val steps = tileSteps(old, edit)
    val count = steps.count { it.needed }
    ensure(count > 0 || old.prefs != edit.prefs, "No linked jobs need a change.")
    val action = when (edit.pause) {
        true -> "Pause updates"
        false -> "Resume updates"
        null -> if (count == 0) "Save choices" else "Apply to $count ${if (count == 1) "job" else "jobs"}"
    }
    val lines = buildList {
        if (edit.pause == null) {
            add("Default · ${edit.prefs.primary?.title ?: "Each Bot’s own"}\nFallback · ${edit.prefs.fallback?.title ?: "Each Bot’s own"}")
            add("Shared across this gateway. An override affects all Tiles linked to the same job.")
            for (job in old.jobs) {
                val before = old.prefs.overrides[job.key]
                val after = edit.prefs.overrides[job.key]
                if (before != after) {
                    add("Override · ${job.link.description}\n${before?.title ?: "Follow Tile defaults"} → ${after?.title ?: "Follow Tile defaults"}")
                }
            }
        } else add(if (edit.pause) "Pause $count scheduled jobs. Work already running can finish."
            else "Resume $count scheduled jobs. Future updates may incur model costs.")
        if (count > 1 || count > 0 && edit.pause == null) {
            add("Jobs update one at a time. If a later change fails, earlier changes remain in place.")
        }
        steps.forEach { add("${it.job.link.description} · ${it.job.link.jobId}\n${it.detail}") }
        old.unavailable.forEach { add("${it.description}\nUnavailable · No job change") }
        if (steps.isEmpty()) add("Save these defaults for future Tile schedules.")
    }
    return Change(lines, action = action)
}
