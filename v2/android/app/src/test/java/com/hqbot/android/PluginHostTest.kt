package com.hqbot.android

import com.hqbot.android.pluginpages.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PluginHostTest {
    private fun catalog(account: String, roster: List<String>) = runBlocking {
        val scope = PageScope(account, "default", roster, true)
        PluginPageReader({ scope }, { _, _ -> error("No transport") }, { _, _ -> error("No network") }).discover(scope)
    }

    @Test fun exactOwnerSurvivesSearchAndTabEdits() {
        val index = catalog("demo", listOf("default", "ivy"))
        val both = index.pages.map { it.place() }
        val ivy = Directory.search("Field notes @ivy", both).single()
        assertEquals("ivy", index.resolve(ivy.id)?.profile)
        assertTrue(Directory.validPin(ivy.id))
        assertFalse(Directory.validPin(ivy.id + "?owner=otto"))
        assertEquals(2, Directory.path(ivy).size)
        assertEquals(1, index.more.count { it.primary.title == ivy.label })
        val other = catalog("other", listOf("default", "ivy")).pages.map { it.place() }
        val saved = Directory.defaults + ivy.id
        assertTrue(ivy.id in Directory.visible(saved, both))
        assertFalse(ivy.id in Directory.visible(saved, other))
        assertFalse(ivy.id in Directory.visible(saved, Directory.shown(Engine.OPENCLAW, JSONObject())))
        val hidden = catalog("demo", listOf("default"))
        assertNull(hidden.resolve(ivy.id))
        assertTrue(ivy.id in Directory.layout(saved, Directory.defaults, listOf("sessions", "bots")))
    }
}
