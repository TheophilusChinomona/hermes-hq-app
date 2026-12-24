package com.hqbot.android.clawimport

import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ImportVerificationTest {
    @Test fun partialReportsKeepTheOfferedRecoveryPathsWithoutAnInventedUndo() = runBlocking<Unit> {
        val api = migrationFixture()
        api.reply(IMPORT, """{
            "summary":{"migrated":1,"conflicts":0,"errors":1,"skipped":0},
            "reportDir":"/reports/paint","backupPath":"/reports/before",
            "warnings":["Check the conflicting file","Bearer fictional-marker"],
            "items":[{"id":"h","status":"error","message":"Not enough space",
              "details":{"relativePath":"lilac.md","recoveryPath":"/reports/lilac",
                "recoveryRecordPath":"/reports/record","backupPath":"/reports/old"}}]
        }""")
        val page = api.page()
        val review = page.fileReview()
        page.confirm(review)
        val run = requireNotNull(page.snapshot.run)
        assertEquals(RunStatus.Issues, run.status)
        val report = requireNotNull(run.report)
        assertEquals(1, report.migrated)
        assertEquals(1, report.errors)
        assertEquals("/reports/paint", report.directory)
        assertEquals("/reports/before", report.backup)
        assertEquals(listOf("Check the conflicting file", "Content hidden"), report.warnings)
        val item = report.files.single()
        assertEquals("Not enough space", item.note)
        assertEquals("/reports/lilac", item.recovery)
        assertEquals("/reports/record", item.journal)
        assertEquals("/reports/old", item.backup)
        page.reviewRollback()
        assertNull(page.snapshot.review)
        api.methods[PLAN] = { throw IOException("fictional-not-for-display") }
        page.recheck()
        assertSame(run, page.snapshot.run)
        assertEquals(Problem.Connection, page.snapshot.problem)
        assertEquals(listOf(IMPORT), api.writes())
    }

    @Test fun safeVerificationUsesOnlyAnExactReviewedPathAndNeverRetainsTheBody() = runBlocking<Unit> {
        val api = migrationFixture(READ_FILE, SEARCH)
        api.reply(READ_FILE, """{"agentId":"wren","file":{"path":"memory/brush.md","content":"fictional-file-body"}}""")
        val page = api.page()
        val review = page.fileReview("wren")
        page.confirm(review)
        assertFalse(page.canOpenMemory())
        val file = review.files.first()
        page.verifyFile(file.copy(target = "memory/unselected.md"))
        assertFalse(READ_FILE in api.names())
        page.verifyFile(file)
        val params = api.last(READ_FILE)
        assertEquals(setOf("agentId", "path"), params.fields())
        assertEquals("wren", params.getString("agentId"))
        assertEquals("memory/brush.md", params.getString("path"))
        assertEquals(setOf("memory/brush.md"), page.snapshot.present)
        assertFalse(page.snapshot.toString().contains("fictional-file-body"))
        api.reply(READ_FILE, """{"file":{"agentId":"ivy","content":"other"}}""")
        page.verifyFile(file)
        assertEquals(Problem.Target, page.snapshot.problem)
        assertTrue(page.snapshot.present.isEmpty())
        api.reply(READ_FILE, """{"file":{"path":"memory/other.md","content":"other"}}""")
        page.verifyFile(file)
        assertEquals(Problem.Missing, page.snapshot.problem)
        assertTrue(page.snapshot.present.isEmpty())
        assertEquals(listOf(IMPORT), api.writes())
    }

    @Test fun unsafeOrUnrelatedPathsCannotBecomeWorkspaceReads() {
        val root = "/studio/ivy"
        assertEquals("memory/ink.md", memoryPath("$root/memory/ink.md", root))
        assertEquals("MEMORY.md", memoryPath("MEMORY.md", null))
        for (path in listOf(null, "", "/studio/other/memory/a.md", "$root/../memory/a.md",
            "memory//a.md", "memory/../outside.md", "memory/./a.md", "memory/.env",
            "memory/logs/private.md", "memory/secret.md", "memory/token.md", "sessions/a.md",
            "memory/unsafe\\other.md", "memory/line\nbreak.md", "memory/a.html", "memory/%2e%2e/a.md",
            "memory/a.md?x=y", "https://example.invalid/memory/a.md", "MEMORY.md/more.md",
        )) assertNull(path, memoryPath(path, root))
    }

    @Test fun memorySearchIsScopedEvenWhenTheLocalDestinationDiffersFromChat() = runBlocking<Unit> {
        val api = migrationFixture(SEARCH)
        api.reply(SEARCH, """{"hits":[
            {"agentId":"wren","source":"memory","title":"Paint","excerpt":"Use violet.",
                "reference":{"providerId":"notes","id":"paint"},"citations":[{"startLine":3}]},
            {"source":"sessions","snippet":"session-content"},
            {"source":"memory","sessionKey":"agent:wren:session","excerpt":"session-content"},
            {"source":"memory","path":"memory/brush.md","snippet":"api_key=fictional-marker"}
        ]}""")
        val page = api.page()
        page.confirm(page.fileReview("wren"))
        page.search("violet")
        val request = api.last(SEARCH)
        assertEquals(setOf("agentId", "query", "maxResults", "version", "sources"), request.fields())
        assertEquals("wren", request.getString("agentId"))
        assertEquals("violet", request.getString("query"))
        assertEquals(2, request.getInt("version"))
        assertEquals(30, request.getInt("maxResults"))
        assertEquals("""["memory"]""", request.getJSONArray("sources").toString())
        val result = requireNotNull(page.snapshot.matches)
        assertTrue(result.partial)
        assertEquals(2, result.hits.size)
        assertEquals(MemoryHit("Paint", "Use violet.", 3), result.hits.first())
        assertFalse(result.toString().contains("session-content"))
        assertFalse(result.toString().contains("fictional-marker"))
        assertFalse(page.canOpenMemory())
        api.reply(SEARCH, """{"hits":[{"agentId":"ivy","source":"memory","title":"Other"}]}""")
        page.search("another")
        assertEquals(Problem.Target, page.snapshot.problem)
        assertNull(page.snapshot.matches)
        assertEquals(listOf(IMPORT), api.writes())
    }

    @Test fun legacySearchFallbackOnlyFollowsAProtocolRejectionAndNeverAConnectionFailure() = runBlocking<Unit> {
        val api = migrationFixture(SEARCH)
        val page = api.page()
        page.confirm(page.fileReview())
        assertTrue(page.canOpenMemory())
        api.methods[SEARCH] = { params ->
            if (params.has("version")) throw IOException("INVALID_PARAMS")
            JSONObject("""{"results":[{"path":"memory/brush.md","snippet":"Clean the palette."}]}""")
        }
        page.search("palette")
        assertEquals(setOf("agentId", "query", "maxResults"), api.last(SEARCH).fields())
        assertEquals("memory/brush.md", page.snapshot.matches?.hits?.single()?.label)
        assertEquals(2, api.names().count { it == SEARCH })
        api.methods[SEARCH] = { throw IOException("offline") }
        page.search("palette")
        assertNull(page.snapshot.matches)
        assertEquals(3, api.names().count { it == SEARCH })
        page.search("Bearer fictional-marker")
        assertEquals(Problem.Search, page.snapshot.problem)
        assertEquals(3, api.names().count { it == SEARCH })
        api.grants.remove(SEARCH)
        assertFalse(page.canOpenMemory())
        page.search("violet")
        assertEquals(3, api.names().count { it == SEARCH })
    }
}
