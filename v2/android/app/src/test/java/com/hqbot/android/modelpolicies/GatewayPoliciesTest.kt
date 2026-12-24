package com.hqbot.android.modelpolicies

import org.junit.Assert.*
import org.junit.Test

class GatewayPoliciesTest {
    private val p = Pick("orchard", "canopy")
    private val q = Pick("quarry", "pebble")
    private val r = Pick("orchard", "sprout")
    private val rawMenu: Fields = mapOf(
        "providers" to mapOf("orchard" to "Orchard Lab"),
        "models" to mapOf("orchard::Canopy" to "Summaries"),
        "hidden" to listOf("orchard::sprout"),
        "extra" to mapOf("orchard" to listOf("studio")),
        "later" to mapOf("layout" to "compact"),
    )
    private val menu = readMenus(rawMenu)
    private val ids = listOf("Canopy", "sprout", "canopy")
    @Test fun labelsFoldOnlyProviderCaseAndNeverChangeRequestIds() {
        val m = menu.menus
        assertEquals("Orchard Lab", m.providerName(" ORCHARD "))
        assertEquals("Summaries", m.modelName("Orchard", "Canopy"))
        assertNull(m.modelName("orchard", "canopy"))
        assertEquals(listOf("Canopy", "canopy", "studio"), m.visibleModels("Orchard", ids))
        assertEquals(ids + "studio", m.visibleModels("orchard", ids, "sprout"))
        val catalog = Catalog(listOf(Provider("Orchard", "Trees", ids)), m)
        assertEquals("Summaries · Orchard Lab", catalog.display(Pick("Orchard", "Canopy")))
        assertEquals(Pick("Orchard", "Canopy"), catalog.choices(Pick.Empty).first())
    }
    @Test fun hidingWholeProviderDoesNotEraseIndividualChoicesOrCurrentValue() {
        val off = menu.show("Orchard", listOf("*"), false)
        assertTrue(off.menus.providerHidden("orchard"))
        assertEquals(emptyList<String>(), off.menus.visibleModels("ORCHARD", ids))
        assertEquals(listOf("later"), off.menus.visibleModels("orchard", ids, "later"))
        val restored = off.show("orchard", listOf("*"), true)
        assertEquals(menu, restored)
        assertTrue(restored.menus.modelHidden("Orchard", "sprout"))
    }
    @Test fun extraModelRemovalClearsOnlyItsOwnLabelAndVisibility() {
        val provider = Provider("orchard", "Orchard", ids)
        val added = menu.add(provider, "small:notes").rename("orchard", "small:notes", "Notes")
            .show("orchard", listOf("small:notes"), false)
        assertEquals(menu, added.remove("orchard", "small:notes"))
        rejected { menu.add(provider, "Canopy") }
        rejected { menu.add(provider, "studio") }
        rejected { menu.add(provider, "*") }
        rejected { menu.add(provider, "https://models.example.com") }
        rejected { menu.add(provider.copy(id = "moa"), "advice") }
        rejected { menu.rename("orchard", null, "bad\nlabel") }
    }
    @Test fun providerEditPreservesUnknownDocumentKeysAndOtherNames() {
        val renamed = menu.rename("orchard", null, "  Trees  ").rename("orchard", "Canopy", "")
        val next = menuData(rawMenu, menu.menus, renamed.menus)
        assertEquals(rawMenu["later"], next["later"])
        assertEquals(rawMenu["extra"], next["extra"])
        assertEquals(rawMenu["hidden"], next["hidden"])
        assertEquals("Trees", readMenus(next).menus.providerName("orchard"))
        assertNull(readMenus(next).menus.modelName("orchard", "Canopy"))
    }
    private fun docRow(rev: Any? = 4L, v: Int = 1): Fields = mapOf(
        "name" to "default", "ui_meta_revisions" to mapOf(MENU_DOC to rev),
        "ui_meta" to mapOf(MENU_DOC to mapOf("v" to v, "at" to 100L, "by" to "Demo", "data" to rawMenu, "future" to true)),
    )
    @Test fun revisionScopedWriteTouchesOneDocumentAndAdvancesTheClock() {
        val row = docRow()
        val doc = syncDocument(row, MENU_DOC)
        val data = rawMenu + ("hidden" to emptyList<String>())
        val params = doc.params(data, 80L)
        assertEquals("default", params["name"])
        assertEquals(mapOf(MENU_DOC to 4L), params["ui_meta_expected_revisions"])
        val patch = params["ui_meta"].fields()
        assertEquals(setOf(MENU_DOC), patch.keys)
        val envelope = patch[MENU_DOC].fields()
        assertEquals(101L, envelope["at"])
        assertEquals(true, envelope["future"])
        assertEquals(data, envelope["data"])
        assertNotEquals(stamp(row), stamp(docRow(5L)))
        val first = syncDocument(mapOf("name" to "default", "ui_meta_revisions" to emptyMap<String, Any>()), MENU_DOC)
        assertEquals(0L, first.revision)
        assertEquals(mapOf(MENU_DOC to 0L), first.params(rawMenu, 100L)["ui_meta_expected_revisions"])
    }
    @Test fun iosFractionalClocksAdvanceWithoutRewritingOtherTypedEntries() {
        val at = 1_800_001_000_002.625
        val key = tileKey("default")
        val start = tileData(emptyMap(), TilePrefs(), TilePrefs(p, q), 100L)
        val data = start + (key to (start[key].fields() + ("at" to (at + 10.0))))
        val row = mapOf("name" to "default", "ui_meta_revisions" to mapOf(SETTINGS_DOC to 7),
            "ui_meta" to mapOf(SETTINGS_DOC to mapOf("at" to at, "v" to 1, "data" to data)))
        val doc = syncDocument(row, SETTINGS_DOC)
        val before = readTilePrefs(doc.data)
        assertEquals(TilePrefs(p, q), before)
        val changed = tileData(doc.data, before, before.copy(primary = r), doc.nextAt(0))
        assertTrue(changed[key].fields()["at"].integer() > at + 10.0)
        assertEquals(data[tileKey("fallback")], changed[tileKey("fallback")])
        val envelope = doc.params(changed, 0)["ui_meta"].fields()[SETTINGS_DOC].fields()
        assertTrue(envelope["at"].integer() > at)
        assertEquals(TilePrefs(r, q), readTilePrefs(envelope["data"].fields()))
        for (invalid in listOf(Double.NaN, Double.POSITIVE_INFINITY, -0.01, 1e20)) rejected { invalid.syncTime() }
    }
    @Test fun unsupportedSyncOrConflictFailsClosed() {
        rejected { syncDocument(docRow(v = 2), MENU_DOC) }
        rejected { syncDocument(docRow(rev = -1), MENU_DOC) }
        rejected { syncDocument(docRow(rev = null), MENU_DOC) }
        rejected { syncDocument(docRow(rev = 0.2), MENU_DOC) }
        rejected { syncDocument(docRow() - "ui_meta", MENU_DOC) }
        rejected { syncDocument(docRow() + ("name" to "ivy"), MENU_DOC) }
        val doc = syncDocument(docRow() - "ui_meta_revisions", MENU_DOC)
        rejected(SYNC_UNAVAILABLE) { doc.params(rawMenu + ("later" to false), 200) }
        rejected(STALE) { verifySyncReply(mapOf("applied" to mapOf("ui_meta" to true,
            "ui_meta_conflicts" to mapOf(MENU_DOC to 5))), MENU_DOC) }
        rejected(UNVERIFIED) { verifySyncReply(mapOf("ok" to true), MENU_DOC) }
        rejected(TOO_LARGE) { syncDocument(docRow(), MENU_DOC).params(
            rawMenu + ("later" to "x".repeat(61_000)), 200) }
        rejected(PROTECTED) { syncDocument(docRow(), MENU_DOC).params(
            rawMenu + ("nested" to mapOf("credentials" to "unavailable")), 200) }
    }
    @Test fun tileSettingsUseNativeTypedObjectsAndNullTombstones() {
        val prefs = TilePrefs(p, q, mapOf("ivy|a" to r), mapOf("wren|a" to AppliedModel(p, q)))
        val unrelated = mapOf("hqn.appearance" to mapOf("at" to 1, "v" to mapOf("s" to "dark")))
        val data = tileData(unrelated, TilePrefs(), prefs, 100)
        val key = "hq.tileModels.default|{account}"
        val encoded = data[key].fields()["v"].fields()["o"].fields()
        assertEquals(mapOf("s" to "canopy"), encoded["model"])
        assertEquals(prefs, readTilePrefs(data))
        val cleared = tileData(data, prefs, prefs.copy(primary = null, overrides = emptyMap()), 90)
        assertEquals(101L, cleared[key].fields()["at"])
        assertTrue("v" in cleared[key].fields())
        assertNull(cleared[key].fields()["v"])
        assertNull(cleared[tileKey("overrides")].fields()["v"])
        assertEquals(data[tileKey("applied")], cleared[tileKey("applied")])
        assertEquals(unrelated["hqn.appearance"], cleared["hqn.appearance"])
        assertEquals(prefs.copy(primary = null, overrides = emptyMap()), readTilePrefs(cleared))
    }
    @Test fun changingOneDefaultRetainsUnknownTypedFieldsAndEntryMetadata() {
        val before = TilePrefs(primary = p)
        val start = tileData(emptyMap(), TilePrefs(), before, 10)
        val key = tileKey("default")
        val entry = start[key].fields()
        val future = mapOf("future" to mapOf("b" to true))
        val initial = start + (key to (entry + mapOf("device" to "sample",
            "v" to mapOf("o" to (entry["v"].fields()["o"].fields() + future)))))
        val after = tileData(initial, before, before.copy(primary = q), 20)
        assertEquals("sample", after[key].fields()["device"])
        assertEquals(future["future"], after[key].fields()["v"].fields()["o"].fields()["future"])
        assertEquals(q, readTilePrefs(after).primary)
        rejected { readTilePrefs(mapOf(key to mapOf("at" to 1, "v" to mapOf("unknown" to true)))) }
    }
    private val link = TileLink("ivy", "notes", "Notes")
    private val rawJob: Fields = mapOf("id" to "notes", "profile" to "ivy", "state" to "scheduled",
        "enabled" to true, "fallback_providers" to null, "prompt" to "Refresh the sample")
    private fun job(raw: Fields = rawJob) = readJob(link, listOf(raw))!!
    @Test fun pinLinksAreExplicitValidatedAndDeduplicatedByOwnerAndId() {
        fun pin(id: String, profile: String, job: String = "notes") = mapOf("kind" to "file",
            "id" to id, "profile" to profile, "title" to "Sample", "value" to "$id.html", "jobId" to job)
        fun links(items: List<Fields>) = readLinks(SyncDocument(PINS_DOC,
            mapOf("v" to 1, "at" to 4L, "data" to mapOf("pins" to items)), 1))
        val linked = links(listOf(pin("a", "ivy"), pin("b", "ivy"), pin("c", "wren"),
            pin("d", "ivy") - "jobId", pin("e", "wren", "other") + ("kind" to "link")))
        assertEquals(listOf("ivy|notes", "wren|notes"), linked.map { it.key })
        rejected { links(listOf(pin("a", "ivy", "../notes"))) }
        rejected { links(listOf(pin("a", "all"))) }
        rejected { links(listOf(pin("a", "ivy"), pin("a", "wren"))) }
        assertNull(readJob(link, listOf(rawJob + ("profile" to "wren"))))
        assertNull(readJob(link, listOf(rawJob, rawJob)))
        assertNull(readJob(link, listOf(rawJob - "profile")))
    }
    @Test fun newTilePinAndFallbackAreSparseAndVerified() {
        val pick = planTile(job(), TilePrefs(), TilePrefs(p, q))
        assertEquals(p.wire() + ("fallback_providers" to listOf(q.wire())), pick.updates)
        assertEquals(AppliedModel(p, q), pick.applied)
        assertFalse(pick.confirmed(job()))
        assertFalse(pick.confirmed(job(rawJob + p.wire())))
        assertTrue(pick.confirmed(job(rawJob + pick.updates)))
        val expected = appliedPrefs(TilePrefs(), TilePrefs(p, q), listOf(pick))
        assertEquals(AppliedModel(p, q), expected.applied[link.key])
        assertFalse(planTile(job(rawJob + pick.updates), expected, expected).needed)
    }
    @Test fun foreignJobPinsAndScriptsSurviveButDeliberateOverridesWin() {
        val manual = job(rawJob + r.wire())
        assertFalse(planTile(manual, TilePrefs(), TilePrefs(p, q)).needed)
        val override = TilePrefs(p, q).overrideFor(link.key, q)
        val step = planTile(manual, TilePrefs(), override)
        assertEquals(q.wire(), step.updates)
        assertFalse(planTile(job(rawJob + ("no_agent" to true)), TilePrefs(), override).needed)
        assertFalse(planTile(job(rawJob + mapOf("prompt" to "", "script" to "sample")), TilePrefs(), override).needed)
        assertFalse(planTile(job(rawJob + ("state" to "completed")), TilePrefs(), override).needed)
        assertFalse(planTile(job(rawJob + ("base_url" to "https://models.example.com")), TilePrefs(), override).needed)
    }
    @Test fun onlyTheAppsUnmodifiedSingleFallbackMayBeCleared() {
        val owned = TilePrefs(p, q, applied = mapOf(link.key to AppliedModel(p, q)))
        val pin = rawJob + p.wire()
        val ownedJob = job(pin + ("fallback_providers" to listOf(q.wire())))
        val clear = planTile(ownedJob, owned, TilePrefs())
        assertEquals(setOf("provider", "model", "fallback_providers"), clear.updates.keys)
        assertTrue(clear.updates.values.all { it == null })
        assertTrue(clear.confirmed(job(rawJob)))
        for (chain in listOf(listOf(r.wire()), listOf(q.wire(), r.wire()), listOf(q.wire() + ("region" to "sample")))) {
            val custom = job(pin + ("fallback_providers" to chain))
            assertFalse("fallback_providers" in planTile(custom, owned, TilePrefs()).updates)
            assertFalse("fallback_providers" in planTile(custom, owned, TilePrefs(r, p)).updates)
        }
    }
    @Test fun olderSchedulerGetsNoFallbackField() {
        val noSupport = job(rawJob - "fallback_providers")
        val step = planTile(noSupport, TilePrefs(), TilePrefs(p, q))
        assertEquals(p.wire(), step.updates)
        assertNull(step.applied?.fallback)
        assertTrue(step.detail.contains("cannot"))
        assertTrue(sameTile(p, Pick("", p.model)))
        assertFalse(sameTile(p, p.copy(model = "Canopy")))
    }
    @Test fun partialProviderMetadataNeverBecomesAnImplicitReset() {
        val manual = job(rawJob + ("provider" to "orchard"))
        assertTrue(manual.customEndpoint)
        assertFalse(planTile(manual, TilePrefs(), TilePrefs(p)).needed)
        assertFalse(planTile(job(), TilePrefs(), TilePrefs(Pick("", "sprout"))).needed)
        val old = TilePolicy(TilePrefs(), listOf(job()), emptyList(), "saved", "linked")
        rejected { tileSteps(old, old.copy(prefs = TilePrefs(Pick("", "sprout")))) }
        rejected { tileSteps(old, old.copy(prefs = TilePrefs(overrides = mapOf("wren|absent" to p)))) }
    }
    @Test fun overrideReviewAndReadbackConfirmOnlyWhatWasRequested() {
        val active = job()
        val before = TilePolicy(TilePrefs(), listOf(active), emptyList(), "settings", "pins")
        val edit = before.copy(prefs = TilePrefs().overrideFor(active.key, q))
        val lines = tileChange(before, edit).lines
        assertTrue(lines.any { "Override" in it && q.title in it })
        val model = tileSteps(before, edit).single()
        val paused = tileSteps(before, before.copy(pause = true)).single()
        assertFalse(model.confirmed(active.copy(model = q, paused = true)))
        assertFalse(model.confirmed(active.copy(model = q, customEndpoint = true)))
        assertFalse(paused.confirmed(active.copy(paused = true, model = p)))
        assertTrue(paused.confirmed(active.copy(paused = true)))
        assertTrue(model.confirmed(active.copy(model = q)))
    }
    @Test fun pauseAndResumeAreSeparateReviewedOperations() {
        val active = job()
        val paused = active.copy(link = TileLink("wren", "notes", "Notebook"), paused = true)
        val done = active.copy(link = TileLink("ivy", "old", "Archive"), completed = true)
        val policy = TilePolicy(TilePrefs(), listOf(active, paused, done), emptyList(), "settings", "pins")
        assertEquals(active, tileSteps(policy, policy.copy(pause = true)).single().job)
        assertEquals(paused, tileSteps(policy, policy.copy(pause = false)).single().job)
        rejected { tileSteps(policy, policy.copy(pause = true, prefs = TilePrefs(p))) }
        rejected { tileSteps(policy, policy.copy(prefs = TilePrefs(p, p))) }
    }
}
