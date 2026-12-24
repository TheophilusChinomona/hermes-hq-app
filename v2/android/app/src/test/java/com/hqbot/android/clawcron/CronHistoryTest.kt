package com.hqbot.android.clawcron

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CronHistoryTest {
    @Test fun jobAndAgentHistoryExcludeUnownedRunsAndUseOnlyDocumentedParams() = runBlocking<Unit> {
        val g = CronFixture()
        val reader = CronReader(g.link())
        val selected = reader.job("proof")
        g.history.getJSONArray("entries")
            .put(JSONObject().put("jobId", "other").put("agentId", "otto"))
            .put(JSONObject().put("jobId", "proof").put("agentId", "otto"))
            .put(JSONObject().put("jobId", "proof").put("sessionKey", "agent:otto:cron:proof:run:1"))
            .put(JSONObject().put("jobId", "proof").put("sessionKey", "agent:ivy:cron:other:run:2"))
            .put(JSONObject().put("jobId", "proof").put("jobName", "Untrusted name").put("status", "error")
                .put("error", "Fictional timeout").put("sessionKey", "agent:ivy:cron:proof:run:3"))
            .put(JSONObject().put("summary", "Scoped by request"))
        val jobRuns = reader.runs(selected).entries
        assertEquals(listOf("Sample result", null, "Scoped by request"), jobRuns.map { it.summary })
        val params = g.reads.last { it.first == "cron.runs" }.second
        assertEquals(setOf("scope", "id", "limit"), params.fields())
        assertEquals("proof", params.getString("id"))
        assertEquals("job", params.getString("scope"))
        assertEquals(200, params.getInt("limit"))
        val agentRuns = reader.runs(null).entries
        assertEquals(2, agentRuns.size)
        assertTrue(agentRuns.all { it.title == "Paper proof" })
        val allParams = g.reads.last { it.first == "cron.runs" }.second
        assertEquals(setOf("scope", "limit"), allParams.fields())
        assertEquals("all", allParams.getString("scope"))
        assertEquals(100, allParams.getInt("limit"))
        g.job.put("agentId", "otto")
        val count = g.reads.count { it.first == "cron.runs" }
        rejectedRead { reader.runs(selected) }
        assertEquals(count, g.reads.count { it.first == "cron.runs" })
    }

    @Test fun runKeysSurvivePrependAndOnlyUnambiguousSelectorsEnableTranscripts() {
        val job = readJob(sampleJob(), "ivy")
        fun run(status: String) = JSONObject().put("jobId", "proof").put("status", status)
        val entry = run("ok").put("runAtMs", FIXED_NOW).put("durationMs", 2000).put("deliveryStatus", "delivered")
            .put("usage", JSONObject().put("cache_write_tokens", 120).put("total_tokens", 500))
        val second = run("skipped").put("ts", FIXED_NOW + 120_000L).put("durationMs", 1500)
            .put("deliveryStatus", "not-requested").put("error", "Already running")
        val third = run("timeout").put("runId", "sample-id").put("runAtMs", FIXED_NOW + 60_000L)
            .put("deliveryStatus", "failed").put("summary", "Sample timed out")
        fun decode(vararg records: JSONObject) =
            readRuns(JSONObject().put("items", JSONArray(records.toList())), "ivy", listOf(job), job.id)
        val rows = decode(entry, second, third)
        val after = decode(run("ok").put("runId", "new"), entry, second, third)
        assertEquals(rows.map { it.key }, after.drop(1).map { it.key })
        assertEquals(FIXED_NOW + 2000, rows.first().finish)
        assertEquals(FIXED_NOW + 118_500L, rows[1].start)
        assertFalse(rows[1].canInspect)
        assertEquals(120L, rows.first().tokens["Cache written"])
        assertEquals(500L, rows.first().tokens["Total tokens"])
        assertTrue(rows.first().canInspect)
        assertTrue(rows.last().canInspect)
        val duplicates = decode(entry, entry, third, third)
        assertEquals(4, duplicates.map { it.key }.distinct().size)
        assertTrue(duplicates.none { it.canInspect })
        assertEquals(listOf(rows.last()), RunFilter(status = RunStatus.Error, delivery = RunDelivery.Failed).apply(rows))
        assertEquals(listOf(rows[1]), RunFilter(query = "already", delivery = RunDelivery.None).apply(rows))
        assertEquals(listOf(rows.first()), RunFilter(status = RunStatus.Ok, delivery = RunDelivery.Delivered).apply(rows))
        assertEquals(rows.first(), RunFilter(newest = false).apply(rows).first())
    }

    @Test fun transcriptPagesValidateIdentityCursorAndPublicTextOnly() = runBlocking<Unit> {
        val g = CronFixture()
        val reader = CronReader(g.link())
        val run = reader.runs(reader.job("proof")).entries.single()
        g.transcript.put("runId", "r1").put("jobId", "proof").put("nextCursor", "page2")
        g.transcript.getJSONArray("messages")
            .put(JSONObject().put("role", "user").put("content", "Sample"))
            .put(JSONObject().put("role", "assistant").put("content", JSONArray()
                .put(JSONObject().put("type", "thinking").put("text", "Skip this block"))
                .put(JSONObject().put("type", "text").put("text", "Sample answer"))))
            .put(JSONObject().put("role", "tool").put("content", "Skip this message"))
            .put(JSONObject().put("role", "assistant").put("content", "token=fictional"))
            .put(JSONObject().put("role", "assistant").put("agentId", "otto").put("content", "Other agent"))
        g.transcript.put("activity", JSONArray().put("Read sample").put(JSONObject().put("title", "Wrote sample")))
        val first = reader.transcript(run, null)
        assertEquals(listOf("Sample", "Sample answer", PROTECTED), first.lines.map { it.text })
        assertEquals(listOf("Read sample", "Wrote sample"), first.activity)
        val firstParams = g.reads.last { it.first == "cron.history" }.second
        assertEquals(setOf("runId", "limit", "id"), firstParams.fields())
        assertEquals(100, firstParams.getInt("limit"))
        rejectedRead { reader.transcript(run, first) }
        g.transcript = JSONObject().put("messages", JSONArray().put(JSONObject().put("role", "assistant").put("content", "End")))
        val second = reader.transcript(run, first)
        assertEquals("page2", g.reads.last { it.first == "cron.history" }.second.getString("cursor"))
        assertNull(second.cursor)
        assertEquals(4, second.lines.size)
        g.transcript.put("jobId", "other")
        rejectedRead { reader.transcript(run, null) }
        g.transcript.put("jobId", "proof").put("runId", "other")
        rejectedRead { reader.transcript(run, null) }
        g.transcript.put("runId", "r1")
        g.job.put("agentId", "otto")
        val requests = g.reads.count { it.first == "cron.history" }
        rejectedRead { reader.transcript(run, null) }
        assertEquals(requests, g.reads.count { it.first == "cron.history" })
    }

    @Test fun runAtFallbackAndReadOnlyBrowsingNeverSubmit() = runBlocking<Unit> {
        val g = CronFixture()
        g.owner = g.owner.copy(readOnly = true)
        g.history = JSONObject().put("runs", JSONArray().put(JSONObject().put("jobId", "proof").put("runAtMs", FIXED_NOW)))
        val session = g.session()
        session.runs()
        session.inspect(checkNotNull(session.display.runs).single())
        val params = g.reads.last { it.first == "cron.history" }.second
        assertEquals(setOf("runAtMs", "limit", "id"), params.fields())
        assertEquals(FIXED_NOW, params.getLong("runAtMs"))
        assertEquals(CronScreen.Transcript, session.display.screen)
        assertTrue(session.back())
        assertEquals(CronScreen.Runs, session.display.screen)
        assertTrue(session.back())
        session.openNotes()
        val note = checkNotNull(session.display.notes)
        session.updateNotes(note, "Forbidden")
        assertFalse(session.display.dirty)
        assertEquals("Paper notes", session.display.notes?.text)
        session.review(CronAction.SaveNotes, session.display)
        assertNull(session.display.review)
        assertTrue(g.writes.isEmpty())
        assertNull(g.last)
    }

    @Test fun agentTransferDuringResponsesRemovesOldDetailsAndDropsUnscopedRecords() = runBlocking<Unit> {
        for (endpoint in listOf(CronRead.Runs, CronRead.History, CronRead.Scratch)) {
            val g = CronFixture()
            val session = g.session()
            g.beforeRead = { read, _ -> if (read == endpoint) g.job.put("agentId", "otto") }
            when (endpoint) {
                CronRead.Runs -> session.runs()
                CronRead.History -> {
                    session.runs()
                    session.inspect(checkNotNull(session.display.runs).single())
                }
                else -> session.openNotes()
            }
            assertEquals(JOB_GONE, session.display.notice)
            assertEquals(CronScreen.Jobs, session.display.screen)
            assertNull(session.display.selected)
            assertNull(session.display.directory)
            assertNull(session.display.notes)
            assertNull(session.display.runs)
            assertNull(session.display.transcript)
            assertTrue(g.writes.isEmpty())
        }
        val g = CronFixture()
        g.beforeRead = { read, _ -> if (read == CronRead.Runs) g.job.put("agentId", "otto") }
        assertTrue(CronReader(g.link()).runs(null).entries.isEmpty())
    }

    @Test fun agentHistoryOpenedFromDetailsKeepsItsScopeOnRefreshAndReturnsToThatJob() = runBlocking<Unit> {
        val g = CronFixture()
        g.jobs.add(sampleJob("second"))
        g.history.getJSONArray("entries").put(JSONObject().put("jobId", "second").put("runId", "r2"))
        val session = g.session()
        session.runs(allJobs = true)
        assertTrue(session.display.agentHistory)
        assertEquals(2, session.display.runs?.size)
        session.refresh()
        assertEquals("all", g.reads.last { it.first == "cron.runs" }.second.getString("scope"))
        assertTrue(session.back())
        assertEquals(CronScreen.Detail, session.display.screen)
        assertEquals("proof", session.display.selected?.id)
        session.runs()
        assertFalse(session.display.agentHistory)
        assertEquals(1, session.display.runs?.size)
        assertTrue(g.writes.isEmpty())
    }
}
