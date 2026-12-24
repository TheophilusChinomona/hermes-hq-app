package com.hqbot.android.clawinfo

import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ClawInfoMemoryTest {
    @Test fun healthDistinguishesUnverifiedEmbeddingsFromFailureAndDoesNotProbeOrPlanImports() = runBlocking<Unit> {
        val api = InfoFixture("migrations.memory.plan", "doctor.memory.dreamDiary")
        val examples = listOf(
            """{"health":{"status":"ready","message":"hidden marker"}}""" to "Ready",
            """{"searchRuntimeRegistered":false,"embedding":{"ok":false}}""" to "No search engine registered",
            """{"embedding":{"checked":false,"ok":false}}""" to "Embeddings not checked",
            """{"embedding":{"checked":true,"ok":false,"error":"hidden marker"}}""" to "Embedding check failed",
            """{"embedding":{"ok":true},"dreaming":{"promotedToday":2}}""" to "Embeddings ready",
            """{"embedding":{"ok":false,"error":"hidden marker"}}""" to "Embedding check failed",
        )
        for ((json, expected) in examples) {
            api.reply("doctor.memory.status", json)
            val page = api.open(MEMORY, InfoTab.Overview)
            assertEquals(expected, page.row("Search").value)
            assertEquals(expected == "Ready", page.versionTwo)
            assertFalse(page.visibleText().contains("hidden marker"))
        }
        assertTrue(api.calls.all { it.first == "doctor.memory.status" &&
            it.second.keySetForInfo() == setOf("agentId") && it.second.opt("agentId") == "ivy" })
    }

    @Test fun settingsReadOnlyTheActiveSlotAndAnAllowlistedPluginSummary() = runBlocking<Unit> {
        val api = InfoFixture("memory.search")
        api.reply("config.get", """{"sourceConfig":{"plugins":{"slots":{"memory":"none"},
            "entries":{"active-memory":{"config":{"mode":"always","logging":true,"other":"hidden marker"}}}},
            "memory":{"citations":"auto"}},"resolved":{"plugins":{"slots":{"memory":"hidden marker"}}}}""")
        api.reply("plugins.list", """{"plugins":[{"id":"memory-wiki","enabled":true,"description":"hidden marker"},
            {"id":"other","kind":"work"},{"id":"old","kind":"memory","installed":false}]}""")
        val page = api.open(MEMORY, InfoTab.MemorySettings)
        assertEquals("Off", page.row("Memory engine").value)
        assertEquals("Automatic", page.row("Citations").value)
        assertEquals("Always", page.row("Mode").value)
        assertEquals("Enabled", page.row("Memory Wiki").value)
        assertFalse(page.visibleText().contains("hidden marker"))
        assertEquals(listOf("config.get", "plugins.list"), api.names())
    }

    @Test fun searchesAndLogCountsAreLazyAndRejectInvalidSearchInputsLocally() = runBlocking<Unit> {
        val api = InfoFixture("memory.search", "wiki.search", "logs.tail")
        api.open(MEMORY, InfoTab.Memories)
        api.open(MEMORY, InfoTab.WikiSearch)
        api.open(DEBUG, InfoTab.Logs)
        assertTrue(api.calls.isEmpty())
        for (bad in listOf("-1", "Infinity", "NaN", "1e30", ".", "0.1.5")) {
            expectInfo(InfoProblem.Score) { api.open(MEMORY, InfoTab.Memories,
                InfoOptions(search = "orchard", minimum = bad)) }
        }
        assertEquals(0.4, minimumScore(",4")!!, 0.00001)
        assertNull(minimumScore("0"))
        assertNull(minimumScore(" "))
        for (bad in listOf("   ", "a".repeat(501), "password = hidden", "multi\nline")) {
            expectInfo(InfoProblem.Search) { api.open(MEMORY, InfoTab.WikiSearch, InfoOptions(search = bad)) }
        }
        assertTrue(api.calls.isEmpty())
    }

    @Test fun providerSearchProjectsTheReferenceAndReadsNumberedLinesOnlyOnRequest() = runBlocking<Unit> {
        val api = InfoFixture()
        api.reply("memory.search", """{"coverage":"partial","hits":[
            {"source":"memory","score":0.89,"excerpt":"The orchard is quiet.",
             "reference":{"providerId":"orchard","id":"notes","revision":"r2","fragment":"leaf","extra":"hidden marker"},
             "citations":[{"startLine":27,"endLine":28,"label":"Orchard"}]},
            {"source":"sessions","excerpt":"session marker"},
            {"agentId":"wren","source":"memory","excerpt":"wrong Bot"}]}""")
        api.reply("memory.get", """{"from":27,"text":"Maple\nBranches\nSky","truncated":true}""")
        val page = api.open(MEMORY, InfoTab.Memories, InfoOptions(
            search = "  orchard  ", minimum = ".4", source = MemorySource.Memory))
        assertEquals(listOf("memory.search"), api.names())
        val query = api.params("memory.search")
        assertEquals(setOf("agentId", "query", "version", "sources", "minScore", "maxResults"), query.keySetForInfo())
        assertEquals("ivy", query.getString("agentId"))
        assertEquals(2, query.getInt("version"))
        assertEquals(30, query.getInt("maxResults"))
        assertEquals("orchard", query.getString("query"))
        assertEquals("memory", query.getJSONArray("sources").getString(0))
        assertEquals(.4, query.getDouble("minScore"), .000001)
        assertTrue(page.versionTwo)
        assertEquals(1, page.rows.size)
        val match = page.rows.single().local()
        assertEquals("The orchard is quiet.", match.excerpt?.text)
        assertFalse(page.visibleText().contains("marker"))
        val source = api.reader(MEMORY).load(match.row("Open source").target!!)
        val get = api.params("memory.get")
        assertEquals(setOf("agentId", "reference", "from", "lines"), get.keySetForInfo())
        assertEquals(17, get.getInt("from"))
        assertEquals(250, get.getInt("lines"))
        assertEquals(setOf("providerId", "id", "fragment", "revision"), get.getJSONObject("reference").keySetForInfo())
        assertEquals(listOf(true, true, false), source.rows.map { it.emphasized })
        assertEquals("Line 27 · Match", source.rows.first().title)
        assertNull(source.excerpt)
        assertTrue(source.notices.isNotEmpty())
    }

    @Test fun legacyFallbackRequiresAnExplicitParameterErrorAndRejectsUnsafeWorkspaceLookups() = runBlocking<Unit> {
        val api = InfoFixture("memory.search", "agents.workspace.get")
        api.respond = { method, params ->
            when {
                method == "agents.workspace.get" -> JSONObject("""{"file":{"path":"memory/desk.md","content":"Ink"}}""")
                params.has("version") -> JSONObject("""{"ok":false,"error":{"code":"INVALID_REQUEST"}}""")
                else -> JSONObject("""{"results":[{"path":"memory/desk.md","snippet":"Keep the ink blue."},
                    {"source":"sessions","path":"other"},{"source":"memory","path":"memory/../prefs.md",
                     "snippet":"hidden marker"}]}""")
            }
        }
        val page = api.open(MEMORY, InfoTab.Memories, InfoOptions(search = "ink", source = MemorySource.Memory))
        assertEquals(listOf("memory.search", "memory.search"), api.names())
        assertFalse(api.calls.last().second.has("sources"))
        assertFalse(api.calls.last().second.has("version"))
        assertFalse(page.visibleText().contains("hidden marker"))
        val targets = page.rows.flatMap { it.local().rows }.mapNotNull { it.target }
        assertEquals(1, targets.size)
        api.reader(MEMORY).load(targets.single())
        assertEquals("memory/desk.md", api.params("agents.workspace.get").getString("path"))
        val paths = listOf("memory/../keys.md", "/memory/desk.md", "memory/%2e%2e/file.md", "memory/.env",
            "memory//nested.md", "memory/notes.txt", "memory\\notes.md", "memory/token.md", "memory/secret.md",
            "MEMORY.md/other.md", "sessions/notes.md", "memory/line\nbreak.md")
        for (path in paths) {
            assertNull(memoryPath(path))
            expectInfo(InfoProblem.Access) { api.reader(MEMORY).load(InfoRequest.Source(path, null, null, null)) }
        }
        assertEquals(3, api.calls.size)
        api.respond = { _, _ -> throw IOException("FORBIDDEN") }
        expectInfo(InfoProblem.Access) { api.open(MEMORY, InfoTab.Memories, InfoOptions(search = "ink")) }
        assertEquals(4, api.calls.size)
    }

    @Test fun protectedMarkersAndSessionResultsCannotLeakThroughTitlesDocumentsOrDrafts() = runBlocking<Unit> {
        val api = InfoFixture("memory.search", "memory.get", "agents.workspace.get")
        val safe = fields("source" to "memory", "snippet" to "Prefer a quiet room.")
        val hits = JSONArray().put(safe)
            .put(fields("source" to "sessions", "title" to "Hidden session title", "snippet" to "Hidden transcript"))
            .put(fields("source" to "memory", "sensitive" to true, "snippet" to "Hidden private note"))
            .put(fields("source" to "memory", "snippet" to "Bearer HiddenValue"))
            .put(fields("source" to "unknown", "snippet" to "Hidden unexpected note"))
        api.replies["memory.search"] = fields("hits" to hits)
        val page = api.open(MEMORY, InfoTab.Memories, InfoOptions(search = "quiet"))
        assertFalse(page.visibleText().contains("Hidden"))
        assertEquals(1, page.rows.count { it.local().excerpt != null })
        assertTrue(page.rows.single { it.category == "Sessions" }.local().rows.none { it.target != null })
        assertEquals(listOf("memory.search"), api.names())
        expectInfo(InfoProblem.Withheld) { documentRows("Title\npassword:\ncontinuation", 1, 1) }
        expectInfo(InfoProblem.Withheld) { documentRows("Text\n-----BEGIN PRIVATE KEY-----\nexample", 1, 1) } // leak-check: ok — header-only redaction fixture.
        assertNull(MemoryExcerpt.fromHit(safe, api.access(ACTIVITY)))
        api.replies["memory.search"] = fields("stale" to true, "results" to JSONArray().put(safe))
        val stale = api.open(MEMORY, InfoTab.Memories, InfoOptions(search = "quiet"))
        assertNull(stale.rows.single().local().excerpt)
    }

    @Test fun wikiKeepsClaimGroupsAndPagesByReturnedLineCountWithoutAnyWrite() = runBlocking<Unit> {
        val api = InfoFixture()
        api.reply("wiki.overview", """{"totalPages":1,"pageCounts":{"concept":1},"clusters":[
            {"label":"Concepts","items":[{"title":"Ink","pagePath":"concept/ink.md","claimCount":1,
            "claims":["Blue ink"],"questions":["Which pen?"],"contradictions":["The pencil is green."]}]}]}""")
        api.reply("wiki.get", """{"fromLine":1,"content":"First part","lineCount":5,"totalLines":10}""")
        val page = api.open(MEMORY, InfoTab.Pages)
        assertEquals("1", page.stat("Pages"))
        val item = page.row("Ink").local()
        assertTrue(item.visibleText().contains("Which pen?"))
        val first = api.reader(MEMORY).load(item.row("Read page").target!!)
        assertEquals(1000, api.params("wiki.get").getInt("lineCount"))
        assertEquals(1, api.params("wiki.get").getInt("fromLine"))
        val next = first.row("Next lines").target!!
        api.reply("wiki.get", """{"fromLine":6,"content":"Last part","lineCount":5,"totalLines":10}""")
        val last = api.reader(MEMORY).load(next)
        assertEquals(6, api.params("wiki.get").getInt("fromLine"))
        assertFalse(last.rows.any { it.target != null })
        assertNull(last.excerpt)
        api.reply("wiki.get", """{"fromLine":1,"content":"Stalled","lineCount":0,"truncated":true}""")
        expectInfo(InfoProblem.Shape) { api.reader(MEMORY).load(next) }
        assertEquals(listOf("wiki.overview", "wiki.get", "wiki.get", "wiki.get"), api.names())
    }

    @Test fun wikiSearchVaultAndImportInsightsProjectOnlyTheIntendedFields() = runBlocking<Unit> {
        val api = InfoFixture()
        api.reply("wiki.search", """{"items":[{"lookup":"garden","title":"Garden","score":0.8}]}""")
        api.reply("wiki.importInsights", """{"clusters":[{"label":"Reports","withheldCount":2,"items":[
            {"title":"Low risk","riskLevel":"low","summary":"hidden marker","preferenceSignals":["hidden marker"]},
            {"title":"hidden marker","riskLevel":"high"}]}]}""")
        api.reply("wiki.status", """{"vaultExists":true,"vaultPath":"hidden marker",
            "warnings":[{"message":"hidden marker"}]}""")
        api.reply("wiki.importRuns", """{"runs":[{"status":"applied","updatedCount":2,"runId":"hidden marker"}]}""")
        val result = api.open(MEMORY, InfoTab.WikiSearch, InfoOptions(
            search = "garden", localIndex = true, corpus = WikiCorpus.All))
        assertEquals("Garden", result.rows.single().title)
        val request = api.params("wiki.search")
        assertEquals(25, request.getInt("maxResults"))
        assertEquals("all", request.getString("corpus"))
        assertEquals("local", request.getString("backend"))
        for (tab in listOf(InfoTab.Insights, InfoTab.Vault)) {
            val page = api.open(MEMORY, tab)
            assertFalse(page.visibleText().contains("hidden marker"))
            assertNull(page.excerpt)
        }
        assertEquals(15, api.params("wiki.importRuns").getInt("limit"))
        api.reply("wiki.overview", """{"error":{"data":{"state":"compile-required"}}}""")
        expectInfo(InfoProblem.Compile) { api.open(MEMORY, InfoTab.Pages) }
        api.reply("wiki.overview", """{"state":"rebuilding"}""")
        expectInfo(InfoProblem.Rebuilding) { api.open(MEMORY, InfoTab.Pages) }
    }
}
