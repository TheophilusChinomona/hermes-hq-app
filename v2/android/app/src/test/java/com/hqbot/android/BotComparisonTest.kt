package com.hqbot.android

import com.hqbot.android.library.LibraryFixture
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class BotComparisonTest {
    private val ivy = Bot("ivy", "Ivy", "Studio design", "Sample", "Fictional")
    private val otto = Bot("default", "Otto")

    @Test fun directoryRoutesThroughBotProfilesAndExcludesOpenClaw() {
        val pages = Directory.shown(Engine.HERMES, obj())
        for (query in listOf("Compare Bots", "compare profiles", "skills folders")) {
            val link = searchControls(query, pages, Engine.HERMES).single()
            assertEquals("compareBots", link.key)
            assertEquals("profiles", link.page)
            assertTrue(searchControls(query, Directory.shown(Engine.OPENCLAW, obj()), Engine.OPENCLAW).isEmpty())
        }
        val profiles = Navigation().select("more").direct("profiles")
        assertEquals(listOf("settings", "profiles"), profiles.stack)
        assertEquals(profiles, profiles.direct("compare-bots").back())
        assertFalse(pages.any { it.id == "compare-bots" })
        assertFalse(Directory["profiles"]!!.pinnable)
    }

    @Test fun identicalNamesStayDistinctAndHiddenBotsNeverAppear() {
        val bots = listOf(otto, ivy.copy(key = "ivys"), ivy, ivy.copy(key = "shadow", hidden = true),
            ivy.copy(key = "local"))
        val visible = comparableBots(bots, "default", listOf("local"), "Ivy")
        assertEquals(listOf("ivys", "ivy"), visible.map { it.key })
        assertEquals("ivy", comparableBots(bots, "default", emptyList(), "@ivy").first().key)
        assertEquals(2, comparableBots(bots, "default", listOf("local"), "design").size)
    }

    @Test fun onlyDisplayFieldsAndEnabledResourcesAreIncluded() {
        val details = obj("name" to "ivy", "model" to obj("default" to "New", "provider" to "Example"),
            "instructions" to "never render", "skills" to JSONArray().put(obj("name" to "Notes"))
                .put(obj("name" to "Disabled", "enabled" to false)).put(obj("name" to "Calendar"))
                .put(obj("name" to "Calendar")), "mcp_servers" to JSONArray())
        val projects = obj("projects" to JSONArray().put(obj("primary_path" to "/Studio",
            "folders" to JSONArray().put(obj("path" to "/Studio")).put(obj("path" to "/Art"))))
            .put(obj("archived" to true, "primary_path" to "/Old project")))
        val result = botComparison(ivy, details, projects)
        assertEquals("New", result.model)
        assertEquals("Example", result.provider)
        assertEquals(listOf("Calendar", "Notes"), result.skills)
        assertNull(result.tools)
        assertTrue(result.servers!!.isEmpty())
        assertEquals(listOf("/Art", "/Studio"), result.folders)
        assertFalse(result.toString().contains("Studio"))
        assertNull(botComparison(ivy, details, projects.put("profile_name", "default")).folders)
    }

    @Test fun absentFieldsAreDistinctFromEmptyAndMalformedFields() {
        val details = obj("name" to "ivy", "skills" to JSONArray().put(obj("name" to "old", "enabled" to "false")),
            "toolsets" to JSONArray().put(obj("name" to "two\nlines")),
            "mcp_servers" to JSONArray().put(obj("name" to "https://example.invalid/path")))
        val result = botComparison(ivy, details, null)
        assertEquals("Sample", result.model)
        assertEquals("Fictional", result.provider)
        assertNull(result.skills)
        assertNull(result.tools)
        assertNull(result.servers)
        assertNull(result.folders)
        assertTrue(runCatching { botComparison(otto, details, null) }.isFailure)
        assertTrue(runCatching { botComparison(ivy, details.put("hidden", true), null) }.isFailure)
    }

    @Test fun eachRequestUsesTheChosenBotAndMissingProjectsDegradeIndependently() = runBlocking {
        val api = LibraryFixture().apply {
            profile = "default"
            profiles = listOf("default", "ivy")
        }
        val selected = LibraryFixture().apply {
            accountId = api.accountId
            profile = "ivy"
            post = { method, params ->
                if (method == "profiles.describe") {
                    assertEquals(setOf("name"), params.keys().asSequence().toSet())
                    assertEquals("ivy", params.text("name"))
                    obj("name" to "ivy")
                } else {
                    assertEquals("projects.list", method)
                    assertEquals(0, params.length())
                    throw statusError(404)
                }
            }
        }
        val reader = ProfileTools(api) { assertEquals("ivy", it); selected }
        assertNull(reader.inspectForComparison(ivy).folders)
        assertEquals(listOf("profiles.describe", "projects.list"), selected.calls)
        assertTrue(api.calls.isEmpty())
        selected.post = { _, _ -> obj("name" to "default") }
        assertTrue(runCatching { reader.inspectForComparison(ivy) }.isFailure)
        assertEquals("profiles.describe", selected.calls.last())
        selected.accountId = "different"
        assertTrue(runCatching { reader.inspectForComparison(ivy) }.isFailure)
        assertEquals(3, selected.calls.size)
    }
}
