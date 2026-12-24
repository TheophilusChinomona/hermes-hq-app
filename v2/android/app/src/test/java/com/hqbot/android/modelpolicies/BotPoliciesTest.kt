package com.hqbot.android.modelpolicies

import org.junit.Assert.*
import org.junit.Test

internal inline fun rejected(reason: String? = null, block: () -> Unit) {
    try {
        block()
        fail("Expected this change to be refused")
    } catch (e: PolicyProblem) {
        if (reason != null) assertEquals(reason, e.reason)
    }
}

class BotPoliciesTest {
    private val primary = Pick("orchard", "canopy")
    private val short = Pick("orchard", "sprout")
    private val other = Pick("quarry", "pebble")
    private val own = mapOf("auto_context_length" to 256_000L) + primary.wire()

    @Test fun contextAcceptsUnitsSeparatorsDecimalsAndExplicitAuto() {
        for (text in listOf("0", "auto", " Automatic ")) assertEquals(0L, parseWindow(text))
        for (text in listOf("300000", "300,000", "300_000", "0.3m", "300K tokens", "300 k"))
            assertEquals(300_000L, parseWindow(text))
        assertEquals(1_500_000L, parseWindow("1.5M"))
        assertEquals(64_001L, parseWindow("64000.5"))
        assertEquals(100_000_000L, parseWindow("100M"))
        assertEquals("Automatic", tokens(0))
        assertEquals("1M", tokens(1_000_000))
        assertEquals("64K", tokens(64_000))
    }
    @Test fun invalidSizesNeverBecomeAutomatic() {
        for (text in listOf("", "-1", "0.1", "0,", "a_u_t_o", "63K", "1e6", "2G", "100.1M", "NaN", "5".repeat(500))) {
            assertNull(parseWindow(text))
        }
    }
    @Test fun automaticTracksTheModelAndSkipsItsOwnSize() {
        val config = mapOf("model_context_length" to 0)
        val first = readWindow(config, own)
        val second = readWindow(config, short.wire() + ("auto_context_length" to 128_000))
        assertEquals(listOf(200_000L, 128_000L, 64_000L), first.sizes)
        assertEquals(listOf(64_000L), second.sizes)
        assertNull(first.copy(input = "256K").caution)
        assertNotNull(second.copy(input = "256K").caution)
        assertNull(readWindow(config, emptyMap()).copy(input = "1M").caution)
    }
    @Test fun contextPatchIsFlatSparseAndNeverContainsOtherModelSettings() {
        val old = readWindow(mapOf("model_context_length" to 64_000L, "model" to "canopy"), own)
        val patch = windowChange(old, old.copy(input = "auto"))
        val call = patch.call!!
        assertEquals(CONFIG, call.path)
        assertEquals(mapOf("config" to mapOf("model_context_length" to 0L)), call.body)
        assertTrue(patch.verify(old.copy(input = "Automatic")))
        assertFalse(patch.verify(old.copy(input = "Automatic", main = short)))
        rejected { windowChange(old, old.copy(input = "64K")) }
        rejected { readWindow(mapOf("model_context_length" to 128000), own + ("config_context_length" to 256000)) }
        rejected { readWindow(mapOf("model" to mapOf("context_length" to 128000)), own) }
    }
    @Test fun chainMovesOriginalEntriesAndKeepsTheirOpaqueFields() {
        val original = short.wire() + mapOf("region" to "north", "options" to mapOf("format" to "brief"))
        val old = readFallbacks(mapOf("fallback_providers" to listOf(original, "quarry:pebble:v2")))
        val edit = old.copy(entries = (old.entries + Backup(primary)).move(2, 0).move(2, 1))
        val body = fallbackChange(old, edit).call!!.body
        assertEquals(setOf("config"), body.keys)
        assertEquals(listOf(primary.wire(), "quarry:pebble:v2", original), body["config"].fields()["fallback_providers"])
        assertEquals("pebble:v2", old.entries[1].pick.model)
        assertEquals(original, old.entries[0].source)
        assertEquals(listOf(original), chainWire(old.entries.without(1)))
    }
    @Test fun changingOnlyTheModelKeepsCustomMetadataAndTheSavedEndpoint() {
        val endpoint = "https://models.example.com/v1"
        val entry = readBackup(short.wire() + mapOf("base_url" to endpoint, "extra" to listOf(1, 2)))
        assertEquals(primary.wire() + mapOf("base_url" to endpoint, "extra" to listOf(1, 2)),
            entry.copy(pick = primary).wire())
        rejected { entry.copy(pick = other).wire() }
        assertEquals("solo", readBackup("solo").wire())
        rejected { readBackup(emptyMap<String, Any>()) }
    }
    @Test fun duplicateFallbackCheckFoldsOnlyProviderCase() {
        rejected { chainWire(listOf(Backup(short), Backup(short.copy(provider = "ORCHARD")))) }
        assertEquals(2, chainWire(listOf(Backup(short), Backup(short.copy(model = "SPROUT"))))!!.size)
        rejected { chainWire(listOf(Backup(Pick.Empty))) }
    }
    @Test fun legacyFallbackRequiresADeliberateChoiceBeforeUnset() {
        val old = readFallbacks(mapOf("fallback_model" to other.wire(), "fallback_providers" to listOf(short.wire())))
        rejected { fallbackChange(old, old.copy(entries = emptyList())) }
        val merged = fallbackChange(old, old.includeLegacy())
        val body = merged.call!!.body
        assertEquals(listOf(listOf("fallback_model")), body["unset"])
        assertEquals(listOf(short.wire(), other.wire()), body["config"].fields()["fallback_providers"])
        assertFalse(merged.verify(old))
        assertTrue(merged.verify(readFallbacks(body["config"].fields())))
        val retired = fallbackChange(old, old.copy(reconcile = true))
        assertTrue(retired.destructive)
        assertEquals(listOf(short.wire()), retired.call!!.body["config"].fields()["fallback_providers"])
        val duplicate = old.copy(legacy = readBackup(short.wire() + ("other" to 7)))
        rejected { duplicate.includeLegacy() }
    }
    @Test fun protectedInputsCannotBecomeReplacementBodiesOrLabels() {
        rejected(PROTECTED) { readBackup(short.wire() + ("api_key" to "unavailable")) }
        rejected(PROTECTED) { protectReplacement(mapOf("details" to mapOf("authorization" to "unavailable"))) }
        rejected(PROTECTED) { protectReplacement(mapOf("__proto__" to "unsupported")) }
        assertEquals("Hidden", label("https://models.example.com", "Hidden"))
        assertEquals("Hidden", label("Bad\u202Etext", "Hidden"))
        for (url in listOf("file:///demo", "https://a@example.com", "https://example.com?test=1", "https://example.com#info"))
            assertFalse(safeEndpoint(url))
        assertTrue(safeEndpoint("https://models.example.com/v1"))
        assertFalse(validProfile("all"))
        assertFalse(validProfile("../wren"))
        assertFalse(validId("reset"))
        assertFalse(validId("__reset__"))
        assertFalse(validId("model=private"))
        assertFalse(validId("/private/file"))
        assertFalse(validId("../path"))
        assertTrue(validId("orchard/canopy@20261220"))
    }
    @Test fun helperAssignmentTargetsOnlyTheSelectedTask() {
        val old = readHelpers(mapOf("main" to primary.wire(), "tasks" to listOf(
            mapOf("task" to "vision", "provider" to "main", "model" to ""),
            mapOf("task" to "review", "provider" to "auto", "model" to "", "inherit_from" to "vision"),
        )))
        val vision = old.tasks.first().select(other).copy(effort = "low")
        val next = old.copy(tasks = old.tasks.replacing(0, vision))
        val change = helperChange(old, next)
        val call = change.call!!
        assertEquals(SET_MODEL, call.path)
        assertEquals("POST", call.method)
        assertEquals(other.wire() + mapOf("scope" to "auxiliary", "task" to "vision", "base_url" to "",
            "confirm_expensive_model" to false, "reasoning_effort" to "low"), call.body)
        assertTrue(change.verify(next))
        assertFalse(change.verify(old))
        assertTrue(old.tasks.last().summary.contains("Vision"))
        val inherited = vision.select(Pick("main", ""))
        val follow = helperChange(next, next.copy(tasks = next.tasks.replacing(0, inherited))).call!!.body
        assertEquals("main", follow["provider"])
        assertEquals("", follow["model"])
        assertTrue("reasoning_effort" in follow && follow["reasoning_effort"] == null)
        rejected { helperChange(old, next.copy(tasks = listOf(vision, old.tasks.last().select(short)))) }
    }
    @Test fun resetAndAmbiguousTaskIdsAreNeverSent() {
        fun task(id: String) = mapOf("task" to id, "provider" to "main")
        rejected { readHelpers(mapOf("tasks" to listOf(task("__reset__")))) }
        rejected { readHelpers(mapOf("tasks" to listOf(task("vision"), task("vision")))) }
        val old = readHelpers(mapOf("tasks" to listOf(task("vision") + ("api_key" to "unavailable"))))
        assertTrue(old.tasks.single().locked)
        rejected(PROTECTED) { helperChange(old, old.copy(tasks = listOf(old.tasks.single().select(primary)))) }
    }
    @Test fun modelCapabilitiesRestrictEffortAndRespectProviderCase() {
        val providers = parseProviders(mapOf("providers" to listOf(
            mapOf("slug" to "orchard", "featured_models" to listOf("canopy"), "models" to listOf("sprout", "canopy"),
                "capabilities" to mapOf("canopy" to mapOf("reasoning_efforts" to listOf("medium"), "can_disable_reasoning" to true),
                    "sprout" to mapOf("reasoning" to false))),
            mapOf("slug" to "other", "authenticated" to false, "models" to emptyList<String>()),
        )))
        val catalog = Catalog(providers)
        assertEquals(listOf(primary, short), catalog.choices(Pick.Empty))
        assertEquals(setOf("", "none", "medium"), catalog.efforts(primary).toSet())
        assertEquals(listOf(""), catalog.efforts(short))
    }
    @Test fun unavailableOrUnsupportedCatalogEntriesAreNotOfferedAsCapabilities() {
        val row = mapOf("slug" to "orchard", "models" to listOf("canopy", "sprout"),
            "unavailable_models" to listOf("sprout"),
            "capabilities" to mapOf("canopy" to mapOf("reasoning_efforts" to emptyList<String>()),
                "additional" to mapOf("daybreak" to false)))
        val list = Catalog(parseProviders(mapOf("providers" to listOf(row))))
        assertTrue(list.unavailable(short.copy(provider = "Orchard")))
        assertFalse(list.unavailable(primary))
        assertEquals(listOf(""), list.efforts(primary))
        assertEquals(false, list.capabilities(Pick("Orchard", "additional"))?.daybreak)
    }
    @Test fun objectOrderDoesNotChangeAReviewStampButArrayOrderDoes() {
        assertEquals(stamp(mapOf("a" to 1, "b" to 2)), stamp(mapOf("b" to 2, "a" to 1)))
        assertEquals(stamp(1.0), stamp(1L))
        assertNotEquals(stamp(listOf("one", "two")), stamp(listOf("two", "one")))
        assertNotEquals(stamp(listOf("ab", "c")), stamp(listOf("a", "bc")))
    }
}
