package com.hqbot.android

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class BrowserWorkspaceTest {
    private val site = "https://studio.example.test/"
    private fun loaded(path: String = "a", title: String = "Gallery") = BrowserTabs().let {
        it.update(it.active.id, site + path, title)
    }

    @Test fun tabsAreEphemeralByDefaultButPinsPersistSeparately() {
        val group = loaded()
        assertNull(group.persisted())
        val marked = group.pin()
        val saved = BrowserTabs.restore(marked.persisted()!!)
        assertEquals("", saved.active.address)
        assertEquals(site + "a", saved.pins.single().address)
        assertTrue(saved.pins.single().resume)
        assertNull(marked.pin().persisted())
    }
    @Test fun sensitiveQueriesAndReflectedPageTitlesStayOutOfStorage() {
        val group = loaded("path?code=123#detail", "Result 123").pin().copy(rememberTabs = true)
        assertEquals("studio.example.test", group.pins.single().title)
        val raw = group.persisted()!!
        assertFalse(raw.toString().contains("123"))
        assertFalse(raw.toString().contains("detail"))
        assertEquals(site + "path", BrowserTabs.restore(raw).active.address)
        val paused = group.paused()
        assertTrue(paused.active.resume)
        assertEquals(group.active.id, paused.active.id)
        assertEquals(group.pins.single().title, paused.active.title)
    }
    @Test fun resumeOnlyOnExplicitReopenAndIndexSurvivesBlankTabs() {
        val group = loaded().open().open(BrowserTab(address = site + "b", title = "B")).copy(rememberTabs = true)
        val fresh = BrowserTabs.restore(group.persisted()!!)
        assertEquals(2, fresh.tabs.size)
        assertEquals(1, fresh.index)
        assertEquals("B", fresh.active.title)
        assertNotEquals(group.active.id, fresh.active.id)
        assertTrue(fresh.tabs.all { it.resume })
        val opened = fresh.visit(fresh.active)
        assertFalse(opened.active.resume)
        assertTrue(opened.tabs.first().resume)
    }
    @Test fun closePrefersCurrentTabAndLastCloseLeavesAnEmptyTab() {
        val group = loaded().open().open(BrowserTab(address = site + "b"))
        val smaller = group.close(group.tabs.first().id)
        assertEquals(group.active, smaller.active)
        val single = smaller.close(smaller.active.id)
        assertTrue(single.active.address.isEmpty())
        assertNotEquals(single.active.id, single.close(single.active.id).active.id)
        assertEquals(single, single.close("missing"))
    }
    @Test fun pinUsesExistingTabOrAnEmptySlot() {
        val group = loaded().pin().open()
        val older = group.visit(group.pins.first())
        assertEquals(0, older.index)
        assertEquals(2, older.tabs.size)
        val blank = group.close(group.tabs.first().id)
        assertEquals(1, blank.visit(group.pins.first()).tabs.size)
        assertEquals(site + "a", blank.visit(group.pins.first()).active.address)
    }
    @Test fun malformedStorageCannotOptInOrLoadNonHttpsContent() {
        val rows = JSONArray()
        for (url in listOf("javascript:alert(1)", "file:///tmp/notes", "http://studio.example.test/", site + "?q=1",
            "https://user@studio.example.test/", "content://example.test/", "studio.example.test"))
            rows.put(obj("url" to url))
        rows.put(obj("url" to site, "name" to "Gallery\n\u202e  notes"))
        rows.put(obj("url" to site, "name" to "Gallery"))
        val raw = obj("remember" to "true", "tabs" to rows, "pins" to rows, "index" to 200)
        val basic = BrowserTabs.restore(raw)
        assertTrue(basic.active.address.isEmpty())
        assertEquals("Gallery notes", basic.pins.single().title)
        val kept = BrowserTabs.restore(raw.put("remember", true))
        assertEquals(2, kept.tabs.size)
        assertEquals(1, kept.index)
        assertTrue(kept.tabs.all { it.resume && it.address == site })
    }
    @Test fun fullTabCollectionDoesNotReplaceTheCurrentPage() {
        var group = loaded()
        repeat(11) { group = group.open(BrowserTab(address = site + it)) }
        assertSame(group, group.open())
        assertThrows(GatewayError::class.java) { group.visit(BrowserTab(address = site + "outside")) }
        assertEquals(0, group.visit(group.tabs.first()).index)
    }
    @Test fun appProfileNamesRejectPlatformAndArbitraryNames() {
        val a = BrowserProfiles.freshName()
        assertEquals(a, BrowserProfiles.name(a))
        assertNotEquals(a, BrowserProfiles.freshName())
        listOf("Default", "hq-default", "hq-", "", a + "x", "../" + a).forEach { assertNull(BrowserProfiles.name(it)) }
    }
}
