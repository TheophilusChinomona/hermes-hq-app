package com.hqbot.android

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PageModelTest {
    @Test fun webPreviewRefusesNonHttpsAndDropsPrivateQueryBeforeDraft() {
        for (input in listOf("http://example.org", "file:///sdcard/photo", "javascript:alert(1)", "data:text/plain,hello",
            "content://example.org/a", "https://user:something@example.org", "https://example.org\\@other")) {
            assertNull(input, webLocation(input))
        }
        assertEquals("https://example.org/file", draftLink("example.org/file?secret=demo#hash"))
        val tabs = BrowserTabs().open().open()
        val edited = tabs.update(tabs.active.id, "https://example.org", "Example")
        assertEquals("Example", edited.close(edited.tabs[0].id).active.title)
        assertEquals("", edited.close(edited.active.id).active.title)
        assertEquals(1, BrowserTabs().let { it.close(it.active.id) }.tabs.size)
    }

    @Test fun privateFactsNeverAppearInSharedRecall() {
        val entries = obj("facts" to JSONArray().put(obj("fact" to "Private", "visibility" to "private"))
            .put(obj("fact" to "Unclassified")).put(obj("fact" to "Visible", "visibility" to "world")))
        assertEquals("Visible", gbrainFacts(entries, true).single().text("fact"))
        assertEquals(3, gbrainFacts(entries, false).size)
        for (field in listOf("readable_by" to "ivy", "visibility" to "private", "result_type" to "fact", "fact_id" to "9"))
            assertNull(KnowledgePage.parse(obj("slug" to "home", field), true))
        for (bad in listOf("..", "../page", "a%2Fb", "/a", "a//b", "a?b", "a/../page"))
            assertNull(KnowledgePage.parse(obj("slug" to bad)))
        assertEquals("pages/books/volume%3A1?source_id=example",
            KnowledgePage.parse(obj("slug" to "books/volume:1", "source_id" to "example"))!!.path)
        assertFalse(factEditable(obj("id" to "01", "visibility" to "private", "source_id" to "studio")))
        assertTrue(factEditable(obj("id" to "1", "visibility" to "private", "source_id" to "studio")))
    }
    @Test fun gbrainRequiresPrivateSupportAndRetainsAudience() = runBlocking {
        var support = false
        val calls = mutableListOf<Triple<String, String, JSONObject?>>()
        val fake = object : HqApi {
            override val accountId = "demo"
            override val profile = "ivy"
            override val profiles = listOf(profile)
            override val demo = false
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
                assertEquals("ivy", profile)
                calls.add(Triple(path, method, body))
                return obj("installed" to true, "ready" to true, "supports_private_facts" to support,
                    "supports_fact_corrections" to true, "ok" to true)
            }
            override suspend fun rpc(method: String, params: JSONObject) = error("Unexpected RPC")
            override suspend fun download(path: String, profile: String) = error("Unexpected download")
            override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String) = error("Unexpected upload")
        }
        assertTrue(runCatching { saveKnowledge(fake, "A note", false) }.isFailure)
        assertTrue(calls.all { it.second == "GET" })
        support = true
        var reviews = 0
        assertTrue(runCatching {
            saveKnowledge(fake, "Check again", false) { ++reviews == 1 }
        }.isFailure)
        assertEquals(2, reviews)
        assertTrue(calls.all { it.second == "GET" })
        saveKnowledge(fake, "  A note  ", false)
        assertEquals("POST", calls.last().second)
        assertEquals("private", calls.last().third!!.text("visibility"))
        val old = obj("id" to "42", "visibility" to "private", "source_id" to "studio", "kind" to "fact")
        assertTrue(runCatching { saveKnowledge(fake, "A correction", true, old) }.isFailure)
        assertTrue(calls.none { it.second == "PATCH" })
        saveKnowledge(fake, "A correction", false, old)
        assertEquals("PATCH", calls.last().second)
        assertTrue(calls.last().first.endsWith("/facts/42"))
        assertEquals("studio", calls.last().third!!.text("source_id"))
    }
    @Test fun usageNeverCombinesWrongProfilesOrDays() {
        val json = JSONObject("""{"profile":"ivy","daily":[{"day":"2026-01-01","input_tokens":13,"output_tokens":8},
            {"day":"2026-01-01","input_tokens":13},{"day":"invalid","input_tokens":999}],"period_days":7,
            "totals":{"total_sessions":1},"by_model":[{"model":"Sample","input_tokens":21}]}""")
        assertThrows(GatewayError::class.java) { parseUsage("wren", 7, json) }
        assertThrows(GatewayError::class.java) { parseUsage("ivy", 30, json) }
        val report = parseUsage("ivy", 7, json)
        assertEquals(21L, report.bot.tokens)
        assertEquals(1, report.daily.size)
        assertNull(report.bot.cost)
        assertEquals(42L, groupedUsage(report.daily + report.daily).single().tokens)
    }
    @Test fun usageDaysCombineSeparateBotsAndFindDifferentPeaks() {
        val one = parseUsage("ivy", 7, JSONObject("""{"period_days":7,"daily":[
            {"day":"2026-03-18","input_tokens":5,"output_tokens":7,"sessions":1},
            {"day":"2026-03-19","input_tokens":3,"output_tokens":5,"sessions":4},
            {"day":"2026-03-19","input_tokens":1234,"sessions":4}],
            "skills":{"top_skills":[{"skill":"paint","total_count":2},{"skill":"paint","total_count":2}]}}"""))
        val two = parseUsage("default", 7, JSONObject("""{"daily":[
            {"day":"2026-03-18","input_tokens":9,"output_tokens":12,"sessions":2},
            {"day":"2026-03-19","input_tokens":1,"output_tokens":3,"sessions":3}]}"""))
        val days = groupedUsage(one.daily + two.daily)
        assertEquals(2, days.size)
        assertEquals(33L, days.first().tokens)
        assertEquals(14L, days.first().input)
        assertEquals(19L, days.first().output)
        assertEquals(3L, days.first().sessions)
        assertEquals(7L, days.last().sessions)
        assertEquals(0, busiestDay(days, false))
        assertEquals(1, busiestDay(days, true))
        assertEquals(-1, busiestDay(emptyList(), true))
        assertEquals(2L, one.skills.single().second)
    }
    @Test fun starMapRejectsSelfLinksAndDuplicates() {
        val graph = learningGraph(JSONObject("""{"nodes":[{"id":"a","label":"First"},{"id":"a","label":"Duplicate"},
            {"id":"b","kind":"memory"},{}],"edges":[{"source":"a","target":"b"},{"source":"a","target":"a"},
            {"source":"b","target":"a"},{"source":"missing","target":"a"}],"memory":[{},{"body":"Note"}]}"""))
        assertEquals("First", graph.stars.first().title)
        assertEquals(2, graph.stars.size)
        assertEquals("a" to "b", graph.edges.single())
        assertEquals("Note", graph.notes.single().second)
    }
    @Test fun clawChecksAvailabilityAndOnlyListsNamedMarkdown() {
        assertTrue(clawAvailable("openclaw:files") { it == "agents.files.list" })
        assertTrue(clawAvailable("openclaw:config") { it == "config.get" })
        assertFalse(clawAvailable("openclaw:config") { it == "status" })
        val clawPages = Directory.shown(Engine.OPENCLAW, JSONObject())
        val config = Directory.search("gateway config", clawPages, settingsOnly = true).single()
        assertEquals("openclaw:config", config.id)
        val labs = Directory.search("experiments", clawPages, settingsOnly = true).single()
        assertEquals("openclaw:labs", labs.id)
        assertTrue(labs.setting)
        assertFalse(labs.pinnable)
        assertTrue(clawAvailable("openclaw:labs") { it == "config.get" })
        assertFalse(clawAvailable("openclaw:labs") { it == "health" })
        val labsNav = Navigation().select("more").direct(labs.id)
        assertEquals("openclaw:labs", labsNav.page)
        assertEquals("settings", labsNav.back().page)
        assertEquals("more", labsNav.back().back().page)
        assertFalse(clawAvailable("openclaw:approvals") { it == "health" })
        val data = JSONObject("""{"files":[{"name":"AGENTS.md"},{"name":"../note.md"},{"name":"settings.json"},
            {"name":"SOUL.md","missing":true}]}""")
        val items = clawDetails("agents.files.list", data)
        assertEquals(2, items.size)
        assertEquals("AGENTS.md", items.first().file)
        assertNull(items.last().file)
        assertFalse(maskFields("password: fictional\nHeader").contains("fictional"))
    }
    @Test fun draftScopesAreDistinctAcrossBotProjectAndWorkspace() {
        val base = ThreadRef("a", "", "New chat")
        val all = listOf(base, base.copy(hidden = true), base.copy(profile = "b"), base.copy(project = "studio"),
            base.copy(cwd = "/example"), base.copy(sid = "saved"))
        assertEquals(all.size, all.distinctBy { it.key }.size)
    }
}
