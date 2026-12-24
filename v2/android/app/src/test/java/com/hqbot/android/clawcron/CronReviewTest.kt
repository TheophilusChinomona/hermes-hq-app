package com.hqbot.android.clawcron

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CronReviewTest {
    @Test fun creationRequiresAnAcknowledgedCurrentReviewAndNeverChainsAnotherWrite() = runBlocking<Unit> {
        val g = CronFixture()
        val session = g.session(open = false)
        session.edit(CronAction.Create, null)
        session.changeDraft {
            copy(name = "Morning paper", prompt = "Review the paper sample", timing = Timing("every 6h", anchor = "127"))
        }
        val review = session.prepare(CronAction.Create)
        assertTrue(review.fields.any { it.name == "Delivery" && it.after == "Run history only" })
        session.confirm(review)
        assertTrue(g.writes.isEmpty())
        assertNull(g.last)
        session.acknowledge(review, true)
        g.respond = { method, params ->
            assertEquals("cron.add", method)
            assertEquals(setOf("agentId", "name", "schedule", "enabled", "payload", "wakeMode",
                "deleteAfterRun", "sessionTarget", "delivery"), params.fields())
            assertEquals("ivy", params.getString("agentId"))
            assertFalse(params.getBoolean("enabled"))
            assertEquals("none", params.getJSONObject("delivery").getString("mode"))
            assertEquals(setOf("mode"), params.getJSONObject("delivery").fields())
            assertEquals(21_600_000L, params.getJSONObject("schedule").getLong("everyMs"))
            assertEquals("isolated", params.getString("sessionTarget"))
            assertEquals("agentTurn", params.getJSONObject("payload").getString("kind"))
            g.jobs.add(params.cloneJson().put("id", "new"))
            JSONObject().put("id", "new")
        }
        session.confirm(review)
        assertEquals("Job created.", session.display.notice)
        assertEquals(CronScreen.Jobs, session.display.screen)
        assertEquals("Morning paper", session.display.directory?.find("new")?.title)
        session.confirm(review)
        cannotConsume(checkNotNull(g.last))
        assertEquals(1, g.writes.size)
        assertTrue(g.reads.none { it.first in cronWriteScopes })
    }

    @Test fun editSendsOnlyChangedKeysExplicitNullClearsAndExpectedRevision() = runBlocking<Unit> {
        val g = CronFixture()
        val session = g.session()
        session.edit(CronAction.Edit, session.display.selected)
        session.review(CronAction.Edit, session.display)
        assertNull(session.display.review)
        session.changeDraft { copy(model = "", thinking = "", timeout = "", description = "") }
        val review = session.prepare(CronAction.Edit)
        assertEquals(setOf("Description", "Model", "Thinking", "Timeout in seconds"), review.fields.map { it.name }.toSet())
        assertTrue(g.writes.isEmpty())
        g.job.getJSONObject("state").put("lastRunAtMs", FIXED_NOW)
        g.respond = { method, params ->
            assertEquals("cron.update", method)
            assertEquals("12", params.getString("expectedConfigRevision"))
            assertEquals(setOf("id", "patch", "expectedConfigRevision"), params.fields())
            val patch = params.getJSONObject("patch")
            assertEquals(setOf("payload", "description"), patch.fields())
            assertTrue(patch.isNull("description"))
            val payload = patch.getJSONObject("payload")
            assertEquals(setOf("kind", "model", "thinking", "timeoutSeconds"), payload.fields())
            assertEquals("agentTurn", payload.getString("kind"))
            for (key in listOf("model", "thinking", "timeoutSeconds")) {
                assertTrue(payload.has(key) && payload.isNull(key))
                g.job.getJSONObject("payload").remove(key)
            }
            g.job.remove("description")
            g.job.put("configRevision", "13")
            JSONObject().put("job", g.job)
        }
        session.acknowledge(review, true)
        session.confirm(review)
        assertEquals("Job saved.", session.display.notice)
        assertEquals("13", session.display.selected?.revision)
        assertNull(session.display.selected?.model)
        assertEquals(1, g.writes.size)
    }

    @Test fun zoneOnlyEditRetainsExpressionAndStaggerAndSystemEventsUseText() = runBlocking<Unit> {
        val g = CronFixture()
        g.job.put("sessionTarget", "main").put("configRevision", 42)
            .put("payload", JSONObject().put("kind", "systemEvent").put("text", "Check the proof"))
        val session = g.session()
        session.edit(CronAction.Edit, session.display.selected)
        session.changeDraft { copy(timing = timing.copy(zone = "Europe/Lisbon"), prompt = "Check the cover") }
        g.respond = { _, body ->
            val patch = body.getJSONObject("patch")
            assertEquals("42", body.getString("expectedConfigRevision"))
            assertEquals(setOf("schedule", "payload"), patch.fields())
            val timing = patch.getJSONObject("schedule")
            assertEquals("0 9 * * 1-5", timing.getString("expr"))
            assertEquals("Europe/Lisbon", timing.getString("tz"))
            assertEquals(0L, timing.getLong("staggerMs"))
            val payload = patch.getJSONObject("payload")
            assertEquals(setOf("kind", "text"), payload.fields())
            assertEquals("systemEvent", payload.getString("kind"))
            g.job.put("schedule", timing).put("payload", payload)
            JSONObject().put("updated", true)
        }
        session.approve(CronAction.Edit)
        assertEquals("Job saved.", session.display.notice)
        assertEquals("Check the cover", session.display.selected?.prompt)
        assertEquals(1, g.writes.size)
    }

    @Test fun pauseResumeForceRunAndDeleteEachNeedANewReview() = runBlocking<Unit> {
        val g = CronFixture()
        val session = g.session()
        g.respond = { method, params ->
            assertEquals("proof", params.getString("id"))
            when (method) {
                "cron.update" -> {
                    val patch = params.getJSONObject("patch")
                    assertEquals(setOf("enabled"), patch.fields())
                    assertEquals("12", params.raw("expectedConfigRevision"))
                    g.job.put("enabled", patch.getBoolean("enabled"))
                    JSONObject().put("updated", true)
                }
                "cron.run" -> {
                    assertEquals(setOf("id", "mode"), params.fields())
                    assertEquals("force", params.raw("mode"))
                    JSONObject().put("queued", true)
                }
                "cron.remove" -> {
                    assertEquals(setOf("id"), params.fields())
                    g.jobs.remove(g.job)
                    JSONObject().put("removed", true)
                }
                else -> error("Unexpected write")
            }
        }
        session.approve(CronAction.Pause)
        assertFalse(checkNotNull(session.display.selected).enabled)
        session.approve(CronAction.Run)
        assertFalse(checkNotNull(session.display.selected).enabled)
        assertEquals(2, g.writes.size)
        session.approve(CronAction.Resume)
        assertTrue(checkNotNull(session.display.selected).enabled)
        val review = session.prepare(CronAction.Delete)
        session.acknowledge(review, true)
        session.dismiss(review)
        session.confirm(review)
        assertEquals(3, g.writes.size)
        session.approve(CronAction.Delete)
        assertEquals(CronScreen.Jobs, session.display.screen)
        assertEquals("Job deleted.", session.display.notice)
        assertNull(session.display.directory?.find("proof"))
        assertEquals(listOf("cron.update", "cron.run", "cron.update", "cron.remove"), g.writes.map { it.first })
    }

    @Test fun scratchpadUsesUtf8LimitsRevisionChecksAndExplicitNullForClear() = runBlocking<Unit> {
        val g = CronFixture()
        val session = g.session()
        session.openNotes()
        session.updateNotes(checkNotNull(session.display.notes), "🍃".repeat(17))
        session.review(CronAction.SaveNotes, session.display)
        assertNull(session.display.review)
        assertTrue(g.writes.isEmpty())
        session.updateNotes(checkNotNull(session.display.notes), "Revised sample")
        g.respond = { method, params ->
            assertEquals("cron.scratch.set", method)
            assertEquals(setOf("id", "content", "expectedRevision"), params.fields())
            assertEquals("proof", params.raw("id"))
            val revision = g.scratch.getLong("currentRevision")
            assertEquals(revision, params.getLong("expectedRevision"))
            val content = params.raw("content")
            g.scratch.put("currentRevision", revision + 1)
                .put("scratch", if (content == null) JSONObject.NULL else
                    JSONObject().put("content", content).put("revision", revision + 1))
            JSONObject().put("ok", true).put("currentRevision", revision + 1)
        }
        session.approve(CronAction.SaveNotes)
        assertFalse(session.display.dirty)
        assertEquals("Revised sample", session.display.notes?.text)
        assertEquals(4L, session.display.notes?.original?.revision)
        session.approve(CronAction.ClearNotes)
        assertTrue(g.writes.last().second.isNull("content"))
        assertEquals(2, g.writes.size)
        assertEquals("", session.display.notes?.text)
        assertFalse(session.display.dirty)
    }

    @Test fun savedScratchNeedsANewerRevisionEvenIfTheTextMatches() = runBlocking<Unit> {
        for (revision in listOf(null, 2L, 3L)) {
            val g = CronFixture()
            val session = g.session()
            session.openNotes()
            session.updateNotes(checkNotNull(session.display.notes), "Revised sample")
            g.respond = { _, _ ->
                g.scratch = JSONObject().put("maxBytes", 64)
                    .put("scratch", JSONObject().put("content", "Revised sample"))
                if (revision != null) g.scratch.put("currentRevision", revision)
                JSONObject().put("ok", true)
            }
            session.approve(CronAction.SaveNotes)
            assertTrue(session.display.uncertain)
            assertEquals(UNCERTAIN, session.display.notice)
            assertEquals("Revised sample", session.display.notes?.text)
            assertEquals(1, g.writes.size)
        }
    }

    @Test fun scratchConflictsKeepTheDraftAndRequireFreshReviewAgainstLatestNotes() = runBlocking<Unit> {
        val g = CronFixture()
        val session = g.session()
        session.openNotes()
        session.updateNotes(checkNotNull(session.display.notes), "Local sample")
        val review = session.prepare(CronAction.SaveNotes)
        session.acknowledge(review, true)
        g.scratch.put("currentRevision", 4).put("scratch", JSONObject().put("revision", 4).put("content", "Other edit"))
        session.confirm(review)
        assertTrue(g.writes.isEmpty())
        assertTrue(session.display.stale)
        assertEquals(NOTES_CHANGED, session.display.notice)
        session.refresh()
        assertEquals("Local sample", session.display.notes?.text)
        assertEquals("Other edit", session.display.notes?.original?.content)
        session.confirm(review)
        assertTrue(g.writes.isEmpty())
        g.respond = { _, _ -> JSONObject().put("ok", false).put("reason", "revision-conflict") }
        session.approve(CronAction.SaveNotes)
        assertTrue(session.display.stale)
        assertEquals(1, g.writes.size)
        assertEquals("Local sample", session.display.notes?.text)
        assertFalse(session.display.uncertain)
    }

    @Test fun deletedAgentOrRosterRevocationBeforeCreateLeavesDraftLocal() = runBlocking<Unit> {
        val g = CronFixture()
        val session = g.session(open = false)
        session.edit(CronAction.Create, null)
        session.changeDraft { copy(prompt = "New sample") }
        g.roster.put("agents", JSONArray().put(JSONObject().put("id", "otto")))
        session.approve(CronAction.Create)
        assertNull(g.last)
        assertTrue(g.writes.isEmpty())
        assertTrue(session.display.stale)
        assertTrue(session.display.dirty)
        assertTrue(session.back())
        assertEquals(CronScreen.Editor, session.display.screen)
        assertTrue(session.back(discard = true))
        assertEquals(CronScreen.Jobs, session.display.screen)
    }
}
