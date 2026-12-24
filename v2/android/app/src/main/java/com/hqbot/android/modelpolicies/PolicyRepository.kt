package com.hqbot.android.modelpolicies

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex

internal interface PolicyWire {
    val owner: Owner
    val profiles: List<String>
    suspend fun request(path: String, method: String, body: Fields?, profile: String): Fields
    suspend fun rpc(method: String, params: Fields): Fields
}

internal sealed interface SaveResult {
    class Saved(val snapshot: Snapshot, val text: String) : SaveResult
    class Cost(val message: String, internal val review: Review, internal val issuedAt: Long) : SaveResult
}

internal fun prepare(base: Snapshot, edit: Policy, catalog: Catalog = Catalog()): Review {
    base.locked?.let { problem(it) }
    ensure(base.policy != edit, "Choose a change before reviewing.")
    val old = base.policy
    val change = when (edit) {
        is WindowPolicy -> windowChange(old as WindowPolicy, edit)
        is FallbackPolicy -> fallbackChange(old as FallbackPolicy, edit)
        is HelperPolicy -> helperChange(old as HelperPolicy, edit)
        is MixturePolicy -> mixtureChange(old as MixturePolicy, edit)
        is BackendPolicy -> backendChange(old as BackendPolicy, edit)
        is SubagentPolicy -> subagentChange(old as SubagentPolicy, edit)
        is ModelRoutes -> modelRoutesChange(old as ModelRoutes, edit, catalog)
        is ProfileRoutes -> teamChange(old as ProfileRoutes, edit)
        is SavedRoutes -> savedChange(old as SavedRoutes, edit)
        is MenuPolicy -> menuChange((old as MenuPolicy).menus, edit.menus)
        is TilePolicy -> tileChange(old as TilePolicy, edit)
    }
    change.call?.let { protectReplacement(it.body) }
    return Review(base, edit, change)
}

// A reordered chain or a limits-only edit must not require reselecting
// an older model. Check newly assigned IDs and any newly written job pins.
private fun Policy.assignments(): List<Pick> = when (this) {
    is FallbackPolicy -> entries.map { it.pick }
    is HelperPolicy -> tasks.filterNot { it.follows }.map { it.pick }
    is MixturePolicy -> presets.flatMap { p -> listOf(p.aggregator.pick) + p.references.map { it.pick } }
    is SubagentPolicy -> listOf(pick) + fallbacks.orEmpty().map { it.pick }
    is ModelRoutes -> routes.flatMap { r -> listOf(r.pick) + r.chain.orEmpty().map { it.pick } }
    else -> emptyList()
}
private fun Review.assignmentsByProfile(): Map<String, Set<Pick>> {
    val result = linkedMapOf<String, MutableSet<Pick>>()
    fun add(profile: String, value: Pick?) {
        if (value != null && value.model.isNotEmpty() && value.provider.isNotEmpty()) {
            result.getOrPut(profile) { linkedSetOf() }.add(value)
        }
    }
    if (edit is TilePolicy) {
        val previous = base.policy as TilePolicy
        if (edit.prefs.primary != previous.prefs.primary) add(base.owner.profile, edit.prefs.primary)
        if (edit.prefs.fallback != previous.prefs.fallback) add(base.owner.profile, edit.prefs.fallback)
        for (step in tileSteps(previous, edit)) {
            val target = step.job.link.profile
            if ("model" in step.updates) add(target, step.applied?.pick)
            if ("fallback_providers" in step.updates) add(target, step.applied?.fallback)
        }
    } else {
        (edit.assignments() - base.policy.assignments().toSet()).forEach { add(base.owner.profile, it) }
        if (edit is ModelRoutes) edit.routes.filter { it.daybreak }.forEach { add(base.owner.profile, it.pick) }
    }
    return result
}

private suspend fun <T> optional(read: suspend () -> T): T? = try {
    read()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: PolicyProblem) {
    if (error.reason == WRONG_BOT) throw error
    null
} catch (_: Exception) { null }

// REST exposes no conditional-write token for these documents. Re-read the
// exact reviewed projection immediately before writing, send only its patch,
// require acknowledgement and read it back. ui_meta additionally supports CAS.
internal class PolicyRepository(
    private val wire: PolicyWire,
    private val wallClock: () -> Long = { System.currentTimeMillis() },
    private val elapsed: () -> Long = { System.nanoTime() / 1_000_000L },
) {
    val owner = wire.owner
    private val writing = Mutex()
    private var pendingCost: SaveResult.Cost? = null

    private suspend fun guard(profile: String = owner.profile) {
        currentCoroutineContext().ensureActive()
        ensure(wire.owner == owner && (owner.demo || owner.account.isNotBlank()) &&
            validProfile(owner.profile) && validProfile(profile) &&
            owner.profile in wire.profiles && profile in wire.profiles, WRONG_BOT)
    }
    private suspend fun http(
        path: String, method: String = "GET", body: Fields? = null, profile: String = owner.profile,
    ): Fields {
        guard(profile)
        val reply = wire.request(path, method, body, profile)
        guard(profile)
        if (reply["profile"] is String) ensure(reply["profile"] == profile, WRONG_BOT)
        return if (method == "GET") reply.checked() else reply
    }
    private suspend fun rpc(method: String, params: Fields): Fields {
        guard()
        val reply = wire.rpc(method, params)
        guard()
        return reply
    }
    private suspend fun defaultRow() = ownerRow(rpc(ROSTER, rosterParams))
    private suspend fun config(): Fields {
        val raw = http(CONFIG)
        ensure(raw.keys.any { it in setOf("model", "model_context_length", "agent", "delegation",
            "fallback_providers", "fallback_model", "compression", "auxiliary") })
        return raw
    }

    suspend fun catalog(knownMenus: ModelMenus? = null): Catalog {
        val providers = parseProviders(http(OPTIONS))
        val menus = knownMenus ?: optional { readMenus(syncDocument(defaultRow(), MENU_DOC).data).menus }
        guard()
        return Catalog(providers, menus ?: ModelMenus(), menus != null)
    }

    // An override targets the job's Bot. Never fill its picker with another
    // Bot's private provider list when that catalog can't be loaded.
    suspend fun tileCatalogs(tiles: TilePolicy, selected: Catalog): Map<String, Catalog> {
        val catalogs = linkedMapOf<String, Catalog>()
        for (job in tiles.jobs) {
            if (job.script || job.completed || job.customEndpoint) continue
            val id = job.link.profile
            if (id in catalogs) continue
            catalogs[id] = if (id == owner.profile) selected else {
                val providers = optional { parseProviders(http(OPTIONS, profile = id)) }
                Catalog(providers.orEmpty(), selected.menus, selected.menusAvailable)
            }
        }
        guard()
        return catalogs
    }

    suspend fun load(area: Area): Snapshot {
        guard()
        fun snapshot(policy: Policy, watched: Any?, locked: String? = null) =
            Snapshot(owner, area, policy, stamp(watched), locked)
        return when (area) {
            Area.WINDOW -> {
                val config = config()
                val info = optional { http(INFO) }.orEmpty()
                guard()
                val policy = readWindow(config, info)
                snapshot(policy, listOf(config["model_context_length"], config["model"],
                    info["provider"], info["model"], info["auto_context_length"], info["config_context_length"]))
            }
            Area.FALLBACKS -> {
                val raw = config()
                snapshot(readFallbacks(raw), listOf(raw["fallback_providers"], raw["fallback_model"]))
            }
            Area.TASKS -> {
                val raw = http(HELPERS)
                snapshot(readHelpers(raw), listOf(raw["main"], raw["tasks"]))
            }
            Area.MIXTURES -> {
                val raw = http(MOA)
                snapshot(readMixture(raw), raw)
            }
            Area.LIMITS -> {
                val raw = config()
                snapshot(readSubagents(raw), raw["delegation"])
            }
            Area.BACKENDS -> {
                // An access failure or timeout is not evidence of an older gateway.
                val raw = try { http(ROUTING) } catch (_: java.io.FileNotFoundException) { null }
                if (raw != null) snapshot(readBackends(raw), raw)
                else {
                    val cfg = config()
                    snapshot(legacyBackend(cfg), listOf("legacy", cfg["delegation"]))
                }
            }
            Area.MODELS, Area.TEAMS, Area.SAVED -> {
                val raw = http(ROUTING)
                val state = readBackends(raw)
                if (area == Area.TEAMS) {
                    state.requireBackend("profile_routes")
                    // The account roster says who exists. Only routing specifies who is eligible.
                    val profiles = raw["profiles"].items().map { it.string() }.filter { it in wire.profiles }
                    val routes = readProfileRoutes(raw["profile_routes"].fields(), profiles)
                    snapshot(routes, listOf(raw, profiles))
                } else {
                    val backend = state.requireBackend("model_map")
                    val map = raw["model_map"].fields()
                    if (area == Area.MODELS) snapshot(readModelRoutes(map, backend.supportsDaybreak), raw)
                    else {
                        val saved = http(PRESETS)
                        snapshot(readSaved(saved, map), listOf(raw, saved))
                    }
                }
            }
            Area.MENUS -> {
                val doc = syncDocument(defaultRow(), MENU_DOC)
                snapshot(readMenus(doc.data), doc.version, SYNC_UNAVAILABLE.takeIf { doc.revision == null })
            }
            Area.TILES -> {
                val row = defaultRow()
                val settings = syncDocument(row, SETTINGS_DOC)
                val pins = syncDocument(row, PINS_DOC)
                val links = readLinks(pins)
                val jobs = mutableListOf<TileJob>()
                val unavailable = mutableListOf<TileLink>()
                for ((profile, group) in links.groupBy { it.profile }) {
                    val rows = if (profile in wire.profiles) optional { jobRows(http(JOBS, profile = profile)) } else null
                    for (link in group) {
                        val job = if (rows == null) null else optional { readJob(link, rows) }
                        if (job == null) unavailable += link else jobs += job
                    }
                }
                guard()
                val value = TilePolicy(readTilePrefs(settings.data), jobs, unavailable, settings.version, pins.version)
                snapshot(value, listOf(settings.version, pins.version, jobs.map { it.revision }),
                    SYNC_UNAVAILABLE.takeIf { settings.revision == null })
            }
        }
    }

    private suspend fun checkBase(review: Review) {
        val base = review.base
        ensure(base.owner == owner && base.locked == null, WRONG_BOT)
        val fresh = load(base.area)
        ensure(fresh.stamp == base.stamp && fresh.policy == base.policy && fresh.locked == null, STALE)
    }
    private suspend fun checkChoices(review: Review) {
        ensure(review.base.owner == owner, WRONG_BOT)
        val special = (review.edit as? ModelRoutes)?.routes.orEmpty().filter { it.daybreak }
        for ((profile, choices) in review.assignmentsByProfile()) {
            // IDs can be entered manually on gateways without an options list.
            // A Daybreak route additionally requires a successful capabilities read.
            val providers = if (special.isNotEmpty()) parseProviders(http(OPTIONS, profile = profile))
            else optional { parseProviders(http(OPTIONS, profile = profile)) }.orEmpty()
            val catalog = Catalog(providers)
            ensure(choices.none { catalog.unavailable(it) },
                "A selected model is unavailable for $profile. Reload to choose another model.")
            ensure(special.none { catalog.capabilities(it.pick)?.daybreak == false },
                "This model is unavailable for Daybreak.")
        }
    }
    fun cancelCost() { pendingCost = null }

    suspend fun save(review: Review, accepted: SaveResult.Cost? = null): SaveResult {
        ensure(writing.tryLock(), "A save is already in progress.")
        try {
            val call = review.change.call
            val ticket = pendingCost
            pendingCost = null
            if (accepted != null) {
                ensure(accepted === ticket && accepted.review === review && call?.path == SET_MODEL &&
                    elapsed() - accepted.issuedAt in 0..120_000L, "Review the model cost again.")
            }
            checkChoices(review)
            checkBase(review)
            if (accepted != null) {
                ensure(elapsed() - accepted.issuedAt in 0..120_000L, "Review the model cost again.")
            }
            return when (val edit = review.edit) {
                is TilePolicy -> saveTiles(review, edit)
                is MenuPolicy -> saveMenus(review, edit)
                else -> saveBot(review, call ?: problem(UNREADABLE), accepted != null)
            }
        } finally {
            writing.unlock()
        }
    }

    private suspend fun saveBot(review: Review, call: Call, accepted: Boolean): SaveResult {
        val body = if (accepted) call.body + ("confirm_expensive_model" to true) else call.body
        protectReplacement(body)
        val reply = optional { http(call.path, call.method, body) } ?: problem(UNVERIFIED)
        if (call.path == SET_MODEL && reply["confirm_required"] == true) {
            val message = label(reply["confirm_message"], "Hermes warns that this model may cost more.", 480)
            return SaveResult.Cost(message, review, elapsed()).also { pendingCost = it }
        }
        ensure(reply["ok"] == true && !reply.hasError(), UNVERIFIED)
        val after = optional { load(review.base.area) } ?: problem(UNVERIFIED)
        ensure(review.change.verify(after.policy), UNVERIFIED)
        val detail = if (review.edit is MixturePolicy) " Refresh model lists to see enabled presets." else ""
        return SaveResult.Saved(after, savedText() + detail)
    }
    private fun savedText() = if (owner.demo) "Saved in this demo only." else "Saved and verified."
    private suspend fun configure(doc: SyncDocument, data: Fields, now: Long) {
        val params = doc.params(data, now)
        val reply = optional { rpc(CONFIGURE, params) } ?: problem(UNVERIFIED)
        verifySyncReply(reply, doc.key)
        val current = optional { syncDocument(defaultRow(), doc.key) } ?: problem(UNVERIFIED)
        ensure(current.revision != null && current.revision > (doc.revision ?: -1L) && stamp(current.data) == stamp(data), UNVERIFIED)
    }
    private suspend fun saveMenus(review: Review, edit: MenuPolicy): SaveResult.Saved {
        val doc = syncDocument(defaultRow(), MENU_DOC)
        ensure(stamp(doc.version) == review.base.stamp, STALE)
        val old = review.base.policy as MenuPolicy
        configure(doc, menuData(doc.data, old.menus, edit.menus), wallClock())
        val after = optional { load(Area.MENUS) } ?: problem(UNVERIFIED)
        ensure(review.change.verify(after.policy), UNVERIFIED)
        return SaveResult.Saved(after, savedText())
    }

    private suspend fun currentSettings(before: TilePolicy): SyncDocument {
        val row = defaultRow()
        val doc = syncDocument(row, SETTINGS_DOC)
        ensure(doc.version == before.settingsVersion && syncDocument(row, PINS_DOC).version == before.pinsVersion, STALE)
        return doc
    }
    private suspend fun currentJob(link: TileLink): TileJob {
        val rows = jobRows(http(JOBS, profile = link.profile))
        return readJob(link, rows) ?: problem(STALE)
    }
    private suspend fun saveTiles(review: Review, edit: TilePolicy): SaveResult.Saved {
        val old = review.base.policy as TilePolicy
        val steps = tileSteps(old, edit).filter { it.needed }
        val prefs = appliedPrefs(old.prefs, edit.prefs, steps)
        val initial = currentSettings(old)
        val now = wallClock()
        val data = tileData(initial.data, old.prefs, prefs, initial.nextAt(now))
        val savePrefs = prefs != old.prefs
        if (savePrefs) initial.params(data, now) // Check format and size before touching any jobs.
        var completed = 0
        try {
            for (step in steps) {
                currentSettings(old)
                val link = step.job.link
                ensure(currentJob(link) == step.job, STALE)
                val path = "$JOBS/${link.jobId}"
                val reply = optional {
                    when (step.pause) {
                        true -> http("$path/pause", "POST", profile = link.profile)
                        false -> http("$path/resume", "POST", profile = link.profile)
                        null -> http(path, "PUT", mapOf("updates" to step.updates), link.profile)
                    }
                } ?: problem(UNVERIFIED)
                val acknowledged = reply["id"] == link.jobId ||
                    (step.pause != null && reply["id"] == null && reply["ok"] == true)
                ensure(!reply.hasError() && acknowledged, UNVERIFIED)
                ensure(optional { step.confirmed(currentJob(link)) } == true, UNVERIFIED)
                completed++
            }
            if (savePrefs) {
                // Recheck earlier jobs before recording ownership after a batch.
                // A newer manual choice must never be claimed as one of ours.
                for (step in steps) ensure(step.confirmed(currentJob(step.job.link)), STALE)
                configure(currentSettings(old), data, now)
            }
            val after = optional { load(Area.TILES) } ?: problem(UNVERIFIED)
            val saved = after.policy as TilePolicy
            ensure(saved.prefs == prefs && steps.all { step ->
                saved.jobs.singleOrNull { it.key == step.job.key }?.let(step::confirmed) == true
            }, UNVERIFIED)
            return SaveResult.Saved(after, "${savedText()} $completed ${if (completed == 1) "job" else "jobs"} updated.")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            if (completed > 0) {
                val confirmed = steps.take(completed).joinToString(", ", limit = 5) { step ->
                    "${step.job.link.profile} · ${step.job.link.jobId}"
                }
                problem("$completed of ${steps.size} jobs confirmed. $confirmed. " +
                    "The remaining jobs or shared choices could not be verified. Reload before making another change.")
            }
            throw failure
        }
    }
}
