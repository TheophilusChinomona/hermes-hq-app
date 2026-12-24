package com.hqbot.android.modelpolicies

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

// These fixtures never instantiate HqApi, org.json, Android, or a network client.
private data class Seen(val path: String, val method: String, val profile: String, val body: Fields?)
private class RecordingWire(val demo: DemoPolicyWire = DemoPolicyWire()) : PolicyWire {
    override var owner = demo.owner
    override var profiles = demo.profiles
    val calls = mutableListOf<Seen>()
    val rpcCalls = mutableListOf<Pair<String, Fields>>()
    val writes get() = calls.filter { it.method != "GET" }
    var onRequest: suspend (Seen) -> Fields? = { null }
    var onRpc: suspend (String, Fields) -> Fields? = { _, _ -> null }
    override suspend fun request(path: String, method: String, body: Fields?, profile: String): Fields {
        val call = Seen(path, method, profile, body)
        calls += call
        return onRequest(call) ?: demo.request(path, method, body, profile)
    }
    override suspend fun rpc(method: String, params: Fields): Fields {
        rpcCalls += method to params
        return onRpc(method, params) ?: demo.rpc(method, params)
    }
}

class PolicyRepositoryTest {
    private val other = Pick("quarry", "pebble")
    private val large = Pick("orchard", "canopy")
    private val premium = Pick("quarry", "summit")
    private val wire = RecordingWire()
    private val repository = PolicyRepository(wire)
    private suspend fun windowPlan(repo: PolicyRepository = repository): Review {
        val base = repo.load(Area.WINDOW)
        return prepare(base, (base.policy as WindowPolicy).copy(input = "160K"))
    }
    private suspend fun vision(repo: PolicyRepository = repository, model: Pick = premium): Review {
        val base = repo.load(Area.TASKS)
        val value = base.policy as HelperPolicy
        return prepare(base, value.copy(tasks = value.tasks.replacing(0, value.tasks.first().select(model))))
    }
    private suspend fun tilePlan(): Review {
        val base = repository.load(Area.TILES)
        val original = base.policy as TilePolicy
        return prepare(base, original.copy(prefs = original.prefs.copy(primary = large, fallback = other)))
    }

    @Test fun demoHasEverySectionAndNoReadsCauseWrites() = runBlocking {
        for (section in Area.entries) assertEquals(section, repository.load(section).area)
        val catalog = repository.catalog()
        assertTrue(catalog.choices(Pick.Empty).contains(Pick("moa", "daily")))
        assertTrue(wire.writes.isEmpty())
        assertTrue(wire.rpcCalls.all { it.first == ROSTER && it.second == mapOf("include_sessions" to false) })
        assertTrue(wire.calls.all { it.profile == "ivy" || (it.path == JOBS && it.profile == "wren") })
        assertTrue(wire.calls.all { it.path in setOf(CONFIG, INFO, OPTIONS, HELPERS, MOA, ROUTING, PRESETS, JOBS) })
    }
    @Test fun contextReviewDoesNotWriteUntilSavedAndReopensAtNewSize() = runBlocking {
        val plan = windowPlan()
        assertTrue(wire.writes.isEmpty())
        val result = repository.save(plan) as SaveResult.Saved
        assertEquals(160000L, parseWindow((result.snapshot.policy as WindowPolicy).input))
        assertEquals(Seen(CONFIG, "PUT", "ivy", mapOf("config" to mapOf("model_context_length" to 160000L))), wire.writes.single())
        assertEquals(result.snapshot, repository.load(Area.WINDOW))
        assertEquals(0L, parseWindow((PolicyRepository(DemoPolicyWire()).load(Area.WINDOW).policy as WindowPolicy).input))
        rejected(STALE) { repository.save(plan) }
        assertEquals(1, wire.writes.size)
    }
    @Test fun unrelatedConfigChangesDoNotOverwriteOrBlockAWindowPatch() = runBlocking {
        val plan = windowPlan()
        wire.demo.config = wire.demo.config + ("unrelated" to mapOf("future" to "keep"))
        repository.save(plan)
        assertEquals(mapOf("future" to "keep"), wire.demo.config["unrelated"])
        val fresh = repository.load(Area.WINDOW)
        val automatic = prepare(fresh, (fresh.policy as WindowPolicy).copy(input = "Automatic"))
        repository.save(automatic)
        wire.demo.switchDefault()
        val changed = repository.load(Area.WINDOW).policy as WindowPolicy
        assertEquals(128000L, changed.own)
        assertEquals("Automatic", changed.input)
    }
    @Test fun newDefaultModelInvalidatesExistingWindowReview() = runBlocking {
        val plan = windowPlan()
        wire.demo.switchDefault()
        rejected(STALE) { repository.save(plan) }
        assertTrue(wire.writes.isEmpty())
    }
    @Test fun switchingBotAccountOrMembershipBeforeSaveBlocksAllWrites() = runBlocking {
        val plan = windowPlan()
        val initial = wire.owner
        for (wrong in listOf(initial.copy(account = "other"), initial.copy(profile = "wren"),
            initial.copy(profile = "all"), initial.copy(demo = false))) {
            wire.owner = wrong
            rejected(WRONG_BOT) { repository.save(plan) }
        }
        wire.owner = initial
        wire.profiles = listOf("default")
        rejected(WRONG_BOT) { repository.save(plan) }
        assertTrue(wire.writes.isEmpty())
    }
    @Test fun accountChangeDuringReadAbortsThePreflight() = runBlocking {
        val plan = windowPlan()
        wire.onRequest = { if (it.path == CONFIG) wire.owner = wire.owner.copy(account = "other"); null }
        rejected(WRONG_BOT) { repository.save(plan) }
        assertTrue(wire.writes.isEmpty())
    }
    @Test fun anAckWithoutChangedValuesIsNotSuccess() = runBlocking {
        val plan = windowPlan()
        wire.onRequest = { if (it.method == "PUT") mapOf("ok" to true) else null }
        rejected(UNVERIFIED) { repository.save(plan) }
        assertEquals(1, wire.writes.size)
    }
    @Test fun missingAcknowledgementAndTransportFailuresNeverLeakGatewayMessages() = runBlocking {
        val plan = windowPlan()
        wire.onRequest = { if (it.method == "PUT") mapOf("error" to "internal fixture details") else null }
        rejected(UNVERIFIED) { repository.save(plan) }
        wire.onRequest = { if (it.method == "PUT") error("fictional internal failure") else null }
        rejected(UNVERIFIED) { repository.save(plan) }
        assertEquals(2, wire.writes.size)
    }
    @Test fun duplicateSavesAreExcludedWhileTheWriteIsInFlight() = runBlocking {
        val plan = windowPlan()
        val started = CompletableDeferred<Unit>()
        val finish = CompletableDeferred<Unit>()
        wire.onRequest = {
            if (it.method == "PUT") {
                started.complete(Unit)
                finish.await()
            }
            null
        }
        val first = async { repository.save(plan) }
        started.await()
        try { rejected { repository.save(plan) } } finally { finish.complete(Unit) }
        assertTrue(first.await() is SaveResult.Saved)
        assertEquals(1, wire.writes.size)
    }
    @Test fun costConsentIsOneUseAndBoundToTheExactReview() = runBlocking {
        val plan = vision()
        val warning = repository.save(plan) as SaveResult.Cost
        assertEquals(false, wire.writes.single().body?.get("confirm_expensive_model"))
        assertEquals(plan.base, repository.load(Area.TASKS))
        val replacement = vision(model = other)
        rejected { repository.save(replacement, warning) }
        rejected { repository.save(plan, warning) }
        assertEquals(1, wire.writes.size)
        val second = repository.save(plan) as SaveResult.Cost
        val saved = repository.save(plan, second) as SaveResult.Saved
        assertEquals(premium, (saved.snapshot.policy as HelperPolicy).tasks.first().pick)
        assertEquals(true, wire.writes.last().body?.get("confirm_expensive_model"))
        assertTrue(wire.writes.all { it.path == SET_MODEL && it.method == "POST" && it.body?.get("task") == "vision" })
        rejected { repository.save(plan, second) }
        assertEquals(3, wire.writes.size)
    }
    @Test fun newlyUnavailableHelperDoesNotConsumeAnApprovedWrite() = runBlocking {
        val plan = vision()
        val consent = repository.save(plan) as SaveResult.Cost
        wire.onRequest = {
            if (it.path == OPTIONS) mapOf("providers" to listOf(mapOf(
                "slug" to premium.provider, "models" to listOf(premium.model),
                "unavailable_models" to listOf(premium.model)))) else null
        }
        rejected { repository.save(plan, consent) }
        assertEquals(1, wire.writes.size)
        wire.onRequest = { null }
        rejected { repository.save(plan, consent) }
        assertTrue(wire.writes.none { it.body?.get("confirm_expensive_model") == true })
    }
    @Test fun costMessagesAreScreenedBeforeDisplay() = runBlocking {
        val plan = vision()
        wire.onRequest = {
            if (it.path == SET_MODEL) mapOf("confirm_required" to true,
                "confirm_message" to "https://billing.example.com/fixture") else null
        }
        val ticket = repository.save(plan) as SaveResult.Cost
        assertFalse(ticket.message.contains("example.com"))
        assertTrue(ticket.message.contains("cost"))
    }
    @Test fun cancelledOrExpiredConsentNeverReplays() = runBlocking {
        var clock = 1L
        val repo = PolicyRepository(wire, elapsed = { clock })
        val plan = vision(repo)
        val first = repo.save(plan) as SaveResult.Cost
        repo.cancelCost()
        rejected { repo.save(plan, first) }
        val second = repo.save(plan) as SaveResult.Cost
        clock += 120_001L
        rejected { repo.save(plan, second) }
        assertTrue(wire.writes.none { it.body?.get("confirm_expensive_model") == true })
    }
    @Test fun slowReadCannotExtendCostApproval() = runBlocking {
        var clock = 0L
        val repo = PolicyRepository(wire, elapsed = { clock })
        val plan = vision(repo)
        val ticket = repo.save(plan) as SaveResult.Cost
        wire.onRequest = { request ->
            if (request.path == HELPERS) clock = 120_001L
            null
        }
        rejected { repo.save(plan, ticket) }
        assertEquals(1, wire.writes.size)
        assertTrue(wire.writes.none { it.body?.get("confirm_expensive_model") == true })
    }
    @Test fun helperCanFollowMainAgainWithoutChangingOtherAssignments() = runBlocking {
        val plan = vision(model = other)
        val old = plan.base.policy as HelperPolicy
        val snapshot = (repository.save(plan) as SaveResult.Saved).snapshot
        val current = snapshot.policy as HelperPolicy
        assertEquals(old.tasks.drop(1), current.tasks.drop(1))
        val first = current.tasks.first().select(Pick("main", ""))
        repository.save(prepare(snapshot, current.copy(tasks = current.tasks.replacing(0, first))))
        wire.demo.switchDefault()
        val fresh = repository.load(Area.TASKS).policy as HelperPolicy
        assertEquals(fresh.main, fresh.tasks.first().effective)
        assertTrue(fresh.tasks.first().follows)
    }
    @Test fun orderedFallbacksReopenWithMetadataAndLegacyUnset() = runBlocking {
        val base = repository.load(Area.FALLBACKS)
        val policy = (base.policy as FallbackPolicy).includeLegacy()
        val edit = policy.copy(entries = (policy.entries + Backup(large)).move(2, 0))
        val first = (repository.save(prepare(base, edit)) as SaveResult.Saved).snapshot
        val after = first.policy as FallbackPolicy
        assertNull(after.legacy)
        assertEquals(large, after.entries.first().pick)
        assertEquals("garden", after.entries[1].source.fields()["region"])
        val remove = after.copy(entries = after.entries.without(0))
        repository.save(prepare(first, remove))
        assertEquals(remove, repository.load(Area.FALLBACKS).policy)
        assertFalse("fallback_model" in wire.demo.config)
    }
    @Test fun copiedPresetAppearsInTheCatalogThenDeletionRemovesOnlyOldPreset() = runBlocking {
        val base = repository.load(Area.MIXTURES)
        val old = base.policy as MixturePolicy
        val next = old.add("Evening Review", old.presets.first())
        val clone = next.presets.last().copy(aggregator = Slot(other), references = listOf(Slot(large)))
        val update = next.copy(presets = next.presets.replacing(1, clone), primary = clone.name, active = clone.name)
        val saved = (repository.save(prepare(base, update)) as SaveResult.Saved).snapshot
        assertTrue(Pick("moa", "evening_review") in repository.catalog().choices(Pick.Empty))
        repository.save(prepare(saved, (saved.policy as MixturePolicy).remove("daily")))
        val list = repository.catalog().choices(Pick.Empty)
        assertFalse(Pick("moa", "daily") in list)
        assertTrue(Pick("moa", "evening_review") in list)
        assertTrue(wire.writes.all { it.path == MOA })
    }
    @Test fun unavailableBackendReturnsToDefaultAndLimitsDoNotEraseRouting() = runBlocking {
        val state = repository.load(Area.BACKENDS)
        val old = state.policy as BackendPolicy
        assertFalse(old.available(old.configured))
        repository.save(prepare(state, old.copy(configured = "default")))
        val base = repository.load(Area.LIMITS)
        val limits = base.policy as SubagentPolicy
        val edit = limits.copy(pick = large, fallbacks = listOf(Backup(other)),
            limits = limits.limits + (Limit.CHILDREN to "6"))
        repository.save(prepare(base, edit))
        val row = wire.demo.config["delegation"].fields()
        assertEquals("default", row["backend"])
        assertEquals(true, row["retained"])
        assertEquals(6L, row["max_concurrent_children"])
        assertEquals(listOf(BACKEND, CONFIG), wire.writes.map { it.path })
    }
    @Test fun savedRoutesAreReusableAndPluginRequestsAreScoped() = runBlocking {
        suspend fun action(op: PresetAction, name: String, next: String = "") {
            val state = repository.load(Area.SAVED)
            val data = state.policy as SavedRoutes
            repository.save(prepare(state, data.copy(action = op, name = name, replacement = next)))
        }
        action(PresetAction.SAVE, "Weekend")
        val start = repository.load(Area.MODELS)
        val original = start.policy as ModelRoutes
        assertEquals(2, original.routes.size)
        assertTrue(original.routes.first().chain.orEmpty().isNotEmpty())
        repository.save(prepare(start, original.remove(0)))
        assertEquals(1, (repository.load(Area.MODELS).policy as ModelRoutes).routes.size)
        action(PresetAction.USE, "Weekend")
        assertEquals(original, repository.load(Area.MODELS).policy)
        action(PresetAction.RENAME, "Weekend", "Evening")
        action(PresetAction.DELETE, "Evening")
        assertEquals(listOf("Daytime"), (repository.load(Area.SAVED).policy as SavedRoutes).names)
        assertEquals(4, wire.writes.count { it.path == PRESETS && it.method == "POST" && it.profile == "ivy" })
    }
    @Test fun missingRoutingEndpointIsDistinctFromAnAccessOrConnectionFailure() = runBlocking {
        wire.onRequest = { if (it.path == ROUTING) throw java.io.IOException("offline fixture") else null }
        try {
            repository.load(Area.BACKENDS)
            fail("An outage must not enable the legacy write path")
        } catch (_: java.io.IOException) { }
        assertTrue(wire.calls.none { it.path == CONFIG })
        wire.onRequest = { if (it.path == ROUTING) throw java.io.FileNotFoundException() else null }
        val base = repository.load(Area.BACKENDS)
        val old = base.policy as BackendPolicy
        assertTrue(old.legacy)
        repository.save(prepare(base, old.copy(configured = "default")))
        assertEquals(mapOf("config" to mapOf("delegation" to mapOf("backend" to "default"))), wire.writes.single().body)
    }
    @Test fun emptyProfileEligibilityDoesNotExpandToTheAccountRoster() = runBlocking {
        wire.onRequest = {
            if (it.path == ROUTING) mapOf("configured" to "default", "profiles" to emptyList<String>(),
                "backends" to listOf(mapOf("name" to "profile_routes")),
                "profile_routes" to mapOf("profiles" to emptyList<Any>()))
            else null
        }
        val base = repository.load(Area.TEAMS)
        val team = base.policy as ProfileRoutes
        assertTrue(team.options.isEmpty())
        rejected { prepare(base, team.copy(routes = listOf(TeamRoute("ivy")))) }
        assertTrue(wire.writes.isEmpty())
    }
    @Test fun unavailableModelMapCannotBeWrittenFromAnOldReview() = runBlocking {
        val base = repository.load(Area.MODELS)
        val plan = prepare(base, (base.policy as ModelRoutes).remove(0))
        wire.demo.toggleMap()
        rejected { repository.save(plan) }
        assertTrue(wire.writes.isEmpty())
    }
    @Test fun gatewayMenusSaveByRevisionWithoutChangingModelIdsOrBotSettings() = runBlocking {
        val snapshot = repository.load(Area.MENUS)
        val old = snapshot.policy as MenuPolicy
        val edit = old.rename("orchard", null, "Grove").rename("orchard", "canopy", "Research")
            .show("quarry", listOf("*"), false)
        repository.save(prepare(snapshot, edit))
        val catalog = repository.catalog()
        assertEquals("Research · Grove", catalog.display(large))
        assertTrue(large in catalog.choices(Pick.Empty))
        assertFalse(other in catalog.choices(Pick.Empty))
        assertTrue(other in catalog.choices(other))
        assertTrue(wire.writes.isEmpty())
        val params = wire.rpcCalls.single { it.first == CONFIGURE }.second
        assertEquals("default", params["name"])
        assertEquals(setOf(MENU_DOC), params["ui_meta"].fields().keys)
        assertEquals(mapOf(MENU_DOC to 1L), params["ui_meta_expected_revisions"])
    }
    @Test fun conflictingGatewayWriteIsNeverRetriedOrOverwritten() = runBlocking {
        val base = repository.load(Area.MENUS)
        val edit = (base.policy as MenuPolicy).rename("orchard", null, "Grove")
        wire.onRpc = { name, _ ->
            if (name == CONFIGURE) mapOf("applied" to mapOf("ui_meta_conflicts" to mapOf(MENU_DOC to 2L))) else null
        }
        rejected(STALE) { repository.save(prepare(base, edit)) }
        assertEquals(1, wire.rpcCalls.count { it.first == CONFIGURE })
        assertEquals(base, repository.load(Area.MENUS))
    }
    @Test fun tileDefaultsApplyToTwoBotsPreservingOverrideManualAndUnlinkedJobs() = runBlocking {
        val plan = tilePlan()
        val result = repository.save(plan) as SaveResult.Saved
        val saved = result.snapshot.policy as TilePolicy
        assertEquals(2, wire.writes.size)
        assertEquals(setOf("ivy", "wren"), wire.writes.map { it.profile }.toSet())
        assertTrue(wire.writes.all { it.path == "$JOBS/daily" && it.method == "PUT" })
        assertEquals(large, saved.jobs.single { it.key == "ivy|daily" }.model)
        assertEquals(Pick("orchard", "sprout"), saved.jobs.single { it.key == "wren|daily" }.model)
        assertEquals(other, saved.jobs.single { it.key == "wren|notes" }.model)
        assertTrue(saved.jobs.filter { it.link.jobId == "daily" }.all { it.chain == listOf(other) })
        assertEquals(2, saved.prefs.applied.size)
        assertEquals(1, wire.rpcCalls.count { it.first == CONFIGURE })
        assertEquals(result.snapshot, repository.load(Area.TILES))
    }
    @Test fun eachTileOverridePickerUsesOnlyItsOwnBotCatalog() = runBlocking {
        val base = repository.load(Area.TILES).policy as TilePolicy
        val selected = repository.catalog()
        wire.onRequest = {
            if (it.path == OPTIONS && it.profile == "wren") mapOf("providers" to listOf(
                mapOf("slug" to "hillside", "models" to listOf("meadow"))))
            else null
        }
        val pools = repository.tileCatalogs(base, selected)
        assertEquals(selected, pools["ivy"])
        assertEquals(listOf(Pick("hillside", "meadow")), pools.getValue("wren").choices(Pick.Empty))
        assertEquals(1, wire.calls.count { it.path == OPTIONS && it.profile == "wren" })
        wire.onRequest = { if (it.path == OPTIONS) error("unavailable fixture") else null }
        val missing = repository.tileCatalogs(base, selected)
        assertTrue(missing.getValue("wren").choices(Pick.Empty).isEmpty())
        assertTrue(wire.writes.isEmpty())
    }
    @Test fun aFallbackUnavailableForOneTileOwnerStopsTheEntireBatchBeforeWrites() = runBlocking {
        val plan = tilePlan()
        wire.onRequest = {
            if (it.path == OPTIONS && it.profile == "wren") mapOf("providers" to listOf(
                mapOf("slug" to other.provider, "models" to listOf(other.model),
                    "unavailable_models" to listOf(other.model)))) else null
        }
        rejected { repository.save(plan) }
        assertTrue(wire.writes.isEmpty())
        assertTrue(wire.rpcCalls.none { it.first == CONFIGURE })
        assertTrue(wire.calls.any { it.path == OPTIONS && it.profile == "wren" })
    }
    @Test fun changingOrRemovingThePinAfterReviewRefusesAllJobWrites() = runBlocking {
        val plan = tilePlan()
        wire.demo.revisions[PINS_DOC] = 2L
        rejected(STALE) { repository.save(plan) }
        assertTrue(wire.writes.isEmpty())
        assertTrue(wire.rpcCalls.none { it.first == CONFIGURE })
    }
    @Test fun jobDriftAfterReviewAndMissingOwnersDoNotTriggerNameMatching() = runBlocking {
        val plan = tilePlan()
        wire.demo.jobs = wire.demo.jobs.map { it + ("schedule" to "every 3 hours") }
        rejected(STALE) { repository.save(plan) }
        assertTrue(wire.writes.isEmpty())
        wire.profiles = listOf("default", "ivy")
        val subset = repository.load(Area.TILES).policy as TilePolicy
        assertTrue(subset.unavailable.all { it.profile == "wren" })
        assertEquals(2, subset.unavailable.size)
    }
    @Test fun partialTileFailureDoesNotClaimUnverifiedWritesOrRepeatThem() = runBlocking {
        val plan = tilePlan()
        wire.onRequest = {
            if (it.method == "PUT" && it.profile == "wren") mapOf("id" to "daily", "profile" to "wren") else null
        }
        try {
            repository.save(plan)
            fail("Expected missing readback")
        } catch (failure: PolicyProblem) {
            assertTrue(failure.reason.startsWith("1 of 2 jobs confirmed"))
        }
        assertEquals(2, wire.writes.size)
        assertTrue(wire.rpcCalls.none { it.first == CONFIGURE })
        rejected(STALE) { repository.save(plan) }
        assertEquals(2, wire.writes.size)
    }
    @Test fun anUnwritableSettingsEnvelopeCannotLeaveHalfAppliedTileChoices() = runBlocking {
        val before = wire.demo.documents.getValue(SETTINGS_DOC)
        wire.demo.documents[SETTINGS_DOC] = before + ("data" to
            (before["data"].fields() + ("other" to mapOf("credentials" to "not available"))))
        val plan = tilePlan()
        rejected(PROTECTED) { repository.save(plan) }
        assertTrue(wire.writes.isEmpty())
        assertTrue(wire.rpcCalls.none { it.first == CONFIGURE })
    }
    @Test fun aMidBatchManualEditIsNeverAdoptedAsAnAppPin() = runBlocking {
        val plan = tilePlan()
        wire.onRequest = { call ->
            if (call.method == "PUT" && call.profile == "wren") {
                wire.demo.jobs = wire.demo.jobs.map { job ->
                    if (job["profile"] == "ivy" && job["id"] == "daily") job + premium.wire() else job
                }
            }
            null
        }
        rejected { repository.save(plan) }
        assertEquals(2, wire.writes.size)
        assertTrue(wire.rpcCalls.none { it.first == CONFIGURE })
        val current = repository.load(Area.TILES).policy as TilePolicy
        assertEquals(premium, current.jobs.single { it.key == "ivy|daily" }.model)
        assertFalse("ivy|daily" in current.prefs.applied)
    }
    @Test fun pauseAndResumeAffectOnlyLinkedSchedulesAndNoRunEndpoint() = runBlocking {
        for (pause in listOf(true, false)) {
            val base = repository.load(Area.TILES)
            val edit = (base.policy as TilePolicy).copy(pause = pause)
            val saved = repository.save(prepare(base, edit)) as SaveResult.Saved
            assertTrue((saved.snapshot.policy as TilePolicy).jobs.all { it.paused == pause })
        }
        assertEquals(8, wire.writes.size)
        assertTrue(wire.writes.all {
            it.method == "POST" && (it.path.endsWith("/pause") || it.path.endsWith("/resume")) &&
                "unlinked" !in it.path && it.body == null
        })
        assertTrue(wire.rpcCalls.none { it.first == CONFIGURE })
    }
}
