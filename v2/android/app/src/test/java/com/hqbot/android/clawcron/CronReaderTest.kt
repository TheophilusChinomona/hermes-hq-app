package com.hqbot.android.clawcron

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CronReaderTest {
    @Test fun scopesAreExactAndThereIsNoCredentialOrCommandEndpoint() {
        assertEquals(mapOf(
            "cron.list" to "operator.read", "cron.get" to "operator.read", "cron.status" to "operator.read",
            "cron.runs" to "operator.read", "cron.history" to "operator.read", "cron.scratch.get" to "operator.read",
            "agents.list" to "operator.sessions.read", "models.list" to "operator.sessions.read",
        ), cronReadScopes)
        assertEquals(setOf("cron.add", "cron.update", "cron.remove", "cron.run", "cron.scratch.set"), cronWriteScopes.keys)
        assertTrue(cronWriteScopes.values.all { it == "operator.admin" })
        assertTrue(cronWriteScopes.keys.intersect(cronReadScopes.keys).isEmpty())
    }

    @Test fun ownerResolutionIncludesDisabledAndSessionJobsAndUsesVerifiedDefaultOnly() = runBlocking<Unit> {
        val gateway = CronFixture()
        gateway.roster.put("defaultId", "ivy")
        gateway.overrideRead = { read, params ->
            if (read != CronRead.Jobs) null else {
                assertTrue(params.getBoolean("includeDisabled"))
                assertEquals(200, params.getInt("limit"))
                if (!params.has("offset")) JSONObject().put("jobs", JSONArray()
                    .put(JSONObject().put("id", "a").put("agentId", "otto").put("effectiveAgentId", "ivy"))
                    .put(JSONObject().put("id", "b").put("owner", JSONObject().put("agentId", "ivy")))
                    .put(JSONObject().put("id", "mismatch").put("agentId", "ivy").put("effectiveAgentId", "otto"))
                    .put(JSONObject().put("id", "session").put("sessionKey", "agent:ivy:main")))
                    .put("hasMore", true).put("nextOffset", 4)
                else {
                    assertEquals(4, params.getInt("offset"))
                    JSONObject().put("items", JSONArray().put(JSONObject().put("id", "b").put("agentId", "ivy"))
                        .put(JSONObject().put("jobId", "c").put("enabled", false))
                        .put(JSONObject().put("id", "bad").put("effectiveAgentId", 7))
                        .put(JSONObject().put("id", "bad2").put("sessionKey", "agent::main"))
                        .put(JSONObject().put("name", "Legacy summary").put("agentId", "ivy")))
                        .put("hasMore", false)
                }
            }
        }
        val directory = CronReader(gateway.link()).directory()
        assertEquals(listOf("a", "b", "session", "c", null), directory.jobs.map { it.id })
        assertEquals(JobSection.Paused, directory.find("c")?.section(FIXED_NOW))
        assertTrue(directory.skipped)
        assertTrue(directory.jobs.last().draft == null)
        assertTrue(directory.jobs.first().restriction != null)
        assertEquals(2, gateway.reads.count { it.first == "cron.list" })
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun missingRosterNeverAssignsAnUnknownJobToTheCurrentAgent() = runBlocking<Unit> {
        val g = CronFixture()
        g.owner = g.owner.copy(grants = setOf("cron.list", "cron.runs"))
        g.jobs.add(JSONObject().put("id", "default-job"))
        val reader = CronReader(g.link())
        assertEquals(listOf("proof"), reader.directory().jobs.map { it.id })
        assertEquals("proof", reader.job("proof").id)
        assertFalse(g.reads.any { it.first == "agents.list" || it.first == "cron.get" })
        rejectedRead { reader.verifyAgent() }
        rejectedRead { reader.job("other") }
    }

    @Test fun stalledMalformedAndContradictoryPagesNeverProduceAnEditablePartialList() = runBlocking<Unit> {
        val g = CronFixture()
        val reader = CronReader(g.link())
        for (reply in listOf(
            JSONObject(), JSONObject().put("jobs", "unknown"),
            JSONObject().put("jobs", JSONArray()).put("hasMore", true),
            JSONObject().put("jobs", JSONArray().put(g.job)).put("hasMore", true).put("nextOffset", 0),
            JSONObject().put("jobs", JSONArray().put(g.job)).put("hasMore", true),
            JSONObject().put("jobs", JSONArray().put(g.job)).put("nextOffset", 1.5),
            JSONObject().put("jobs", JSONArray().put(g.job)).put("total", -1),
            JSONObject().put("jobs", JSONArray().put(g.job)).put("total", 2).put("hasMore", false),
            JSONObject().put("jobs", JSONArray().put(g.job)).put("total", 3).put("nextOffset", 3),
        )) {
            g.overrideRead = { read, _ -> if (read == CronRead.Jobs) reply else null }
            rejectedRead { reader.directory() }
        }
        g.overrideRead = { read, _ -> if (read == CronRead.Jobs) {
            JSONObject().put("jobs", JSONArray().put(g.job).put(sampleJob("proof", "otto")))
        } else null }
        val result = reader.directory()
        assertTrue(result.jobs.isEmpty())
        assertTrue(result.skipped)
    }

    @Test fun getRejectsWrongJobAndOwnerAndNeverFallsBackAfterDeniedOrMalformedReply() = runBlocking<Unit> {
        val g = CronFixture()
        val reader = CronReader(g.link())
        for (reply in listOf(
            sampleJob("other"), sampleJob(agent = "otto"), JSONObject().put("ok", false),
            sampleJob().put("profile", "otto"), sampleJob().put("sessionKey", "agent:ivy:"),
            sampleJob().put("sessionKey", "agent:otto:main"),
            JSONObject().put("id", "other").put("job", g.job),
            JSONObject().put("job", sampleJob().put("jobId", "other")), JSONObject().put("job", JSONObject.NULL),
        )) {
            g.overrideRead = { read, _ -> if (read == CronRead.Job) reply else null }
            rejectedRead { reader.job("proof") }
        }
        assertFalse(g.reads.any { it.first == "cron.list" })
        g.overrideRead = { read, _ -> if (read == CronRead.Job) g.job else null }
        assertEquals("Paper proof", reader.job("proof").title)
        assertEquals(listOf("sample/iris", "sample/leaf"), reader.models())
        assertEquals(0, g.reads.last().second.length())
    }

    @Test fun commandJobsExternalDestinationsAndHiddenFieldsNeverBecomeEditableOrRunnable() {
        val managed = listOf(
            sampleJob().put("payload", JSONObject().put("kind", "command").put("argv", JSONArray().put("sample"))),
            sampleJob().put("payload", JSONObject().put("kind", "script").put("script", "sample")),
            sampleJob().put("schedule", JSONObject().put("kind", "stream")),
            sampleJob().put("delivery", JSONObject().put("mode", "announce").put("to", "sample")),
            sampleJob().put("delivery", JSONObject().put("mode", "webhook").put("to", "https://example.com/hooks/sample")),
            sampleJob().put("delivery", JSONObject().put("mode", "none").put("to", "sample")),
            sampleJob().put("delivery", JSONObject().put("mode", "none").put("bestEffort", "maybe")),
            sampleJob().put("failureAlert", JSONObject().put("enabled", true)),
            sampleJob().put("sessionTarget", "current"),
            sampleJob().put("sessionKey", "agent:otto:main"),
            sampleJob().put("enabled", "true"),
            sampleJob().put("configRevision", false),
            sampleJob().put("state", JSONObject().put("runningAtMs", "uncertain")),
            sampleJob().put("scheduledToolPolicy", JSONObject().put("mode", "trusted")),
            sampleJob().put("description", "[REDACTED]"),
            sampleJob().put("description", "token=fictional"),
            sampleJob().put("payload", JSONObject().put("kind", "agentTurn").put("message", "Authorization: sample")),
        )
        for (raw in managed) {
            val job = readJob(raw, "ivy")
            assertNull(job.draft)
            assertNotNull(job.restriction)
            assertTrue(CronAction.entries.none { job.permits(it) })
            assertFalse(job.delivery.contains("example.com"))
        }
        assertNull(readJob(managed.first(), "ivy").prompt)
        assertEquals(PROTECTED, readJob(managed.last(), "ivy").prompt)
        assertEquals(PROTECTED, publicText("https://example.com/path?api_key=fiction"))
        assertEquals(PROTECTED, publicText("Bearer fictional"))
        assertEquals(PROTECTED, publicText("unsafe\u202eheading"))
        assertEquals("Public sample", publicText("Public sample"))
    }

    @Test fun attentionThresholdAndExecutionPrecedenceMatchNativeRows() {
        val job = sampleJob()
        val state = job.getJSONObject("state")
        state.put("nextRunAtMs", FIXED_NOW - 900_000L)
        assertEquals(JobSection.Scheduled, readJob(job, "ivy").section(FIXED_NOW))
        assertEquals(JobSection.Attention, readJob(job, "ivy").section(FIXED_NOW + 1))
        state.put("lastRunStatus", "error").put("runningAtMs", FIXED_NOW)
        assertEquals(JobSection.Running, readJob(job, "ivy").section(FIXED_NOW))
        job.put("enabled", false)
        val paused = readJob(job, "ivy")
        assertEquals(JobSection.Paused, paused.section(FIXED_NOW))
        assertFalse(paused.permits(CronAction.Run))
        assertTrue(paused.matches("notebook"))
        assertTrue(paused.matches("1-5"))
    }
}
