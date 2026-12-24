package com.hqbot.android.modelpolicies

import org.junit.Assert.*
import org.junit.Test

class MixtureAndRoutingTest {
    private val model = Pick("orchard", "canopy")
    private val backup = Pick("quarry", "pebble")
    private val inputs = mapOf(
        "provider" to "orchard", "model" to "sprout", "enabled" to false, "plugin_setting" to 3,
    )
    private val preset = mapOf(
        "aggregator" to model.wire(), "reference_models" to listOf(inputs, backup.wire()),
        "reference_temperature" to 0, "reference_timeout" to 10, "fanout" to "every_n:3",
        "degraded_reference_policy" to "silent", "retained" to true,
    )
    private val mixture = readMixture(mapOf(
        "presets" to mapOf("daily" to preset), "default_preset" to "daily",
        "active_preset" to "daily", "other" to listOf("kept"),
    ))

    @Test fun copyAndReplaceDefaultKeepsMetadataAndMirrorsFlatValues() {
        val copied = mixture.add("  Long   Review! ", mixture.presets.single())
        val last = copied.presets.last()
        assertEquals("long_review", last.name)
        val edited = last.copy(aggregator = Slot(backup, "medium"), references = last.references.move(0, 1))
        val next = copied.copy(presets = copied.presets.replacing(1, edited), primary = edited.name, active = edited.name)
        val update = mixtureChange(mixture, next)
        val body = update.call!!.body
        val all = body["presets"].fields()
        val selected = all["long_review"].fields()
        assertEquals(backup.wire() + ("reasoning_effort" to "medium"), body["aggregator"])
        assertEquals(selected["reference_models"], body["reference_models"])
        assertEquals(3, body["reference_models"].items().last().fields()["plugin_setting"])
        assertEquals(true, selected["retained"])
        assertEquals(listOf("kept"), body["other"])
        assertTrue(update.verify(readMixture(body)))
        assertEquals("sprout", mixture.presets.first().references.first().pick.model)
        assertFalse(mixture.presets.first().references.first().enabled)
        assertEquals("0", mixture.presets.first().referenceTemp)
        assertEquals("long_review", next.remove("daily").primary)
        assertEquals("", next.remove("long_review").active)
    }
    @Test fun flatMixtureCanBeReadWithoutInventingProviderIds() {
        val flat = readMixture(preset)
        assertEquals("default", flat.primary)
        assertEquals(model, flat.presets.single().aggregator.pick)
        assertEquals(true, flat.wire()["retained"])
        val blank = readMixture(mapOf("presets" to emptyMap<String, Any>()))
        rejected { blank.wire() }
    }
    @Test fun mixtureRejectsCollisionsRecursionAndInvalidFanout() {
        rejected { mixture.add("DAILY") }
        rejected { mixture.add("!!!") }
        rejected { mixture.add("constructor") }
        rejected { mixture.remove("daily") }
        val original = mixture.presets.single()
        rejected { original.copy(aggregator = Slot(Pick("MoA", "daily"))).wire() }
        rejected { original.copy(references = emptyList()).wire() }
        rejected { original.copy(references = listOf(Slot())).wire() }
        for (value in listOf("every_n:1", "every_n:-2", "every_n:NaN", "unknown"))
            rejected { original.copy(fanout = value).wire() }
        rejected { original.copy(timeout = "0").wire() }
        rejected { original.copy(referenceTemp = "Infinity").wire() }
        rejected { original.copy(aggregatorTemp = "-1").wire() }
        rejected { mixture.copy(primary = "gone").wire() }
        rejected { mixture.copy(active = "gone").wire() }
    }
    @Test fun typedSettingsRejectUnsupportedEndpointsAndDoNotDisplayUrls() {
        rejected { readMixture(preset + ("aggregator" to (model.wire() + ("base_url" to 3)))) }
        rejected { readMixture(preset + ("active_preset" to "https://models.example.com")) }
        rejected { readModelRoutes(mapOf("options" to listOf(rawRoute +
            ("description" to "https://models.example.com"))), false) }
        rejected { readProfileRoutes(mapOf("profiles" to emptyList<Any>(),
            "default" to "https://models.example.com"), emptyList()) }
    }
    @Test fun disabledPresetsAndInactiveReferencesStayDisabled() {
        val disabled = mixture.presets.single().copy(enabled = false, timeout = "")
        val updated = mixture.copy(presets = listOf(disabled))
        val raw = updated.wire()
        assertEquals(false, raw["enabled"])
        assertTrue("reference_timeout" in raw && raw["reference_timeout"] == null)
        assertEquals("silent", raw["degraded_reference_policy"])
        assertEquals(updated, readMixture(raw))
        assertTrue(updated.add("sample", disabled).presets.last().enabled)
    }
    @Test fun sparseSubagentLimitsLeaveBackendAndProtectedValuesAlone() {
        val old = readSubagents(mapOf("delegation" to mapOf("backend" to "model_map", "api_key" to "unavailable",
            "max_spawn_depth" to 2, "max_iterations" to 80, "unused" to "kept",
            "fallback_providers" to listOf(backup.wire() + ("api_key" to "unavailable")))))
        assertTrue(old.protectedChain)
        val edit = old.copy(limits = old.limits + mapOf(Limit.ITERATIONS to "", Limit.DEPTH to "3"), separate = true)
        val change = subagentChange(old, edit)
        val expected: Fields = mapOf("max_spawn_depth" to 3L, "max_iterations" to null, "independent_completions" to true)
        assertEquals(mapOf("config" to mapOf("delegation" to expected)), change.call!!.body)
        assertTrue(change.verify(edit))
        rejected { subagentChange(old, old.copy(pick = backup)) }
        rejected(PROTECTED) { subagentChange(old, old.copy(fallbacks = emptyList())) }
    }
    @Test fun subagentInheritanceDiffersFromExplicitDisable() {
        val original = readSubagents(mapOf("delegation" to emptyMap<String, Any>()))
        val off = original.copy(fallbacks = emptyList())
        fun patch(before: SubagentPolicy, next: SubagentPolicy) =
            subagentChange(before, next).call!!.body["config"].fields()["delegation"].fields()
        assertEquals(mapOf("fallback_providers" to emptyList<Any>()), patch(original, off))
        assertEquals(mapOf("fallback_providers" to null), patch(off, original))
        assertEquals(listOf(model.wire()), patch(off, off.copy(fallbacks = listOf(Backup(model))))["fallback_providers"])
        assertFalse(subagentChange(original, off).verify(original))
        assertTrue(subagentChange(original, off).verify(off))
    }
    @Test fun editingLimitsDoesNotRevalidateOrRewriteUnchangedFallbacks() {
        val row = mapOf("fallback_providers" to listOf(model.wire(), model.wire()), "reasoning_effort" to false)
        val old = readSubagents(mapOf("delegation" to row))
        assertEquals("none", old.effort)
        val next = old.copy(separate = true)
        val update = subagentChange(old, next)
        val changed = update.call!!.body["config"].fields()["delegation"].fields()
        assertEquals(mapOf("independent_completions" to true), changed)
        assertTrue(update.verify(next))
        assertFalse(update.verify(next.copy(fallbacks = null)))
        assertTrue(subagentChange(old, old.copy(fallbacks = null)).destructive)
    }
    @Test fun limitValidationNeverCoercesInvalidNumbersToZero() {
        for (key in Limit.entries) {
            rejected { key.number(" ") }
            rejected { key.number("1.5") }
            rejected { key.number("-1") }
            rejected { key.number("9".repeat(24)) }
            if (key.minimum == 1L) rejected { key.number("0") }
            else assertEquals(0L, key.number("0"))
            if (key != Limit.ITERATIONS) rejected { key.number("") }
        }
        assertNull(Limit.ITERATIONS.number(""))
    }
    @Test fun backendRecoveryDoesNotRewriteStoredRoutes() {
        val state = readBackends(mapOf("configured" to "gone", "backends" to listOf(
            mapOf("name" to "model_map", "available" to false), mapOf("name" to "profile_routes", "available" to true))))
        assertFalse(state.available("gone"))
        rejected { backendChange(state, state.copy(configured = "model_map")) }
        val normal = backendChange(state, state.copy(configured = "default"))
        assertEquals(Call(BACKEND, mapOf("backend" to "default")), normal.call)
        val old = legacyBackend(mapOf("delegation" to mapOf("backend" to "gone", "backends" to mapOf("other" to 1))))
        val recovery = backendChange(old, old.copy(configured = "default"))
        assertEquals(Call(CONFIG, mapOf("config" to mapOf("delegation" to mapOf("backend" to "default")))), recovery.call)
        assertTrue(recovery.verify(legacyBackend(mapOf("delegation" to mapOf("backend" to "default")))))
    }

    private val rawRoute = model.wire() + mapOf(
        "name" to "reports", "description" to "Write reports", "request_overrides" to mapOf("format" to "short"),
        "fallback_providers" to listOf(backup.wire() + ("region" to "north"), "orchard:sprout"),
    )
    private val routes = readModelRoutes(mapOf(
        "options" to listOf(rawRoute), "default" to "reports", "other" to listOf(2, 3),
    ), false)
    @Test fun renameRetainsOpaqueFieldsOriginalNameAndDefault() {
        val old = routes.routes.single()
        val next = routes.update(0, old.copy(name = "summary", chain = old.chain!!.reversed()))
        assertEquals("summary", next.primary)
        val change = modelRoutesChange(routes, next, Catalog())
        val call = change.call!!
        assertEquals(MODEL_MAP, call.path)
        assertEquals(listOf(2, 3), call.body["other"])
        val row = call.body["options"].items().single().fields()
        assertEquals("reports", row["original_name"])
        assertEquals("summary", row["name"])
        assertEquals(rawRoute["request_overrides"], row["request_overrides"])
        assertEquals("north", row["fallback_providers"].items().last().fields()["region"])
        assertTrue(change.verify(readModelRoutes(call.body, false)))
        assertFalse(change.verify(routes))
        assertEquals("", next.remove(0).primary)
    }
    @Test fun routeFallbackModesEncodeAsOmittedEmptyOrOrderedList() {
        val route = routes.routes.single()
        val absent = route.copy(chain = null).wire(route, false, Catalog())
        assertFalse("fallback_providers" in absent)
        val none = route.copy(chain = emptyList()).wire(route, false, Catalog())
        assertEquals(emptyList<Any>(), none["fallback_providers"])
        assertEquals(2, route.wire(route, false, Catalog())["fallback_providers"].items().size)
    }
    @Test fun unsupportedOrAmbiguousRoutesAreRejected() {
        val first = routes.routes.single()
        rejected { modelRoutesChange(routes, routes.copy(primary = "absent"), Catalog()) }
        rejected { modelRoutesChange(routes, routes.copy(routes = listOf(first, first.copy(name = "REPORTS"))), Catalog()) }
        rejected { modelRoutesChange(routes, routes.copy(routes = listOf(first, first.copy(name = "other"))), Catalog()) }
        rejected { first.copy(daybreak = true).wire(first, false, Catalog()) }
        rejected { first.copy(description = "").wire(first, false, Catalog()) }
        rejected { first.copy(name = "two words").wire(first, false, Catalog()) }
        rejected(PROTECTED) { readModelRoutes(mapOf("options" to listOf(rawRoute + ("api_key" to "unavailable"))), false) }
        val endpoint = first.copy(endpoint = "https://models.example.com/v1")
        rejected { endpoint.copy(pick = backup).wire(endpoint, false, Catalog()) }
    }
    @Test fun profileRoutesRequireAvailableProfilesAndKeepMetadata() {
        val raw = mapOf("profiles" to listOf(mapOf("name" to "wren", "description" to "Notes", "other" to 4)),
            "default" to "wren", "policy" to "ordered")
        val old = readProfileRoutes(raw, listOf("ivy", "wren"))
        rejected { teamChange(old, old.copy(routes = old.routes + TeamRoute("missing"))) }
        rejected { teamChange(old, old.copy(routes = emptyList())) }
        val next = old.copy(routes = old.routes + TeamRoute("ivy", "Research"), primary = "ivy")
        val call = teamChange(old, next).call!!
        assertEquals(PROFILE_ROUTES, call.path)
        assertEquals("ordered", call.body["policy"])
        assertEquals(4, call.body["profiles"].items().first().fields()["other"])
        assertEquals(next, readProfileRoutes(call.body, old.options))
    }
    @Test fun readdingAnExistingProfileInTheSameDraftKeepsItsUnknownFields() {
        val old = readProfileRoutes(mapOf("profiles" to listOf(mapOf(
            "name" to "ivy", "description" to "Old", "mode" to "quiet"))), listOf("ivy"))
        val change = teamChange(old, old.copy(routes = listOf(TeamRoute("ivy", "New"))))
        val saved = readProfileRoutes(change.call!!.body, old.options)
        assertEquals("New", saved.routes.single().description)
        assertEquals("quiet", saved.routes.single().extras["mode"])
        assertTrue(change.verify(saved))
    }
    @Test fun presetOperationsValidateTargetsAndExplicitOverwrite() {
        val old = SavedRoutes(listOf("Daily"), "Daily", listOf("notes"))
        val save = old.copy(action = PresetAction.SAVE, name = "Daily")
        rejected { savedChange(old, save) }
        val change = savedChange(old, save.copy(overwrite = true))
        assertTrue(change.destructive)
        assertEquals(Call(PRESETS, mapOf("action" to "save", "name" to "Daily", "overwrite" to true), "POST"), change.call)
        rejected { savedChange(old, save.copy(name = "../daily")) }
        rejected { savedChange(old, old.copy(action = PresetAction.USE, name = "Gone")) }
        val rename = savedChange(old, old.copy(action = PresetAction.RENAME, name = "Daily", replacement = "Weekly"))
        assertEquals("Weekly", rename.call!!.body["new_name"])
        assertFalse(rename.verify(old))
        assertTrue(rename.verify(SavedRoutes(listOf("Weekly"), "Weekly", listOf("notes"))))
        assertFalse(validPresetName(".notes"))
        assertFalse(validPresetName("n".repeat(65)))
    }
}
