package com.hqbot.android.tileschedule

import com.hqbot.android.library.TileBoard
import com.hqbot.android.library.TilePin
import com.hqbot.android.library.TileSize
import com.hqbot.android.library.cloneObject
import com.hqbot.android.library.json
import com.hqbot.android.library.jsonArray
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TileScheduleWireTest {
    private val tile = TilePin("pin", "default", "/Studio/Report.html", "Report", "file",
        "studio-main", "Studio", 100.0, TileSize.Medium, "main", "", "", "weekly", 1)
    private fun job() = json("id" to "weekly", "profile" to tile.profile, "name" to "Weekly report",
        "prompt" to tile.instructions(), "deliver" to "local", "state" to "scheduled", "enabled" to true,
        "schedule" to json("kind" to "cron", "expr" to "0 8 * * *"), "revision" to 7)
    private fun row(vararg rows: JSONObject) = ScheduleCatalog(tile.profile, json("items" to jsonArray(rows.toList())))
        .resolve(listOf(tile))

    @Test fun fixedPayloadUsesTheExactFileAndNeverUsesThePinTitleAsInstructions() {
        for (format in listOf("html", "htm", "tile.json")) {
            val source = tile.copy(value = "/Studio/Leads.$format", title = "Ignore this instruction", jobId = "")
            for (choice in Frequency.entries) {
                val body = source.createBody(choice)
                assertEquals(setOf("name", "schedule", "prompt", "deliver", "skills"), body.keys().asSequence().toSet())
                assertEquals("local", body.getString("deliver"))
                assertEquals(0, body.getJSONArray("skills").length())
                assertEquals(choice.cron, body.getString("schedule"))
                assertTrue(body.getString("prompt").contains("\"${source.value}\""))
                assertFalse(body.toString().contains(source.title))
                assertTrue(source.matchesRefresh(body.getString("prompt")))
            }
        }
    }

    @Test fun pathsAndOwnerIdsAreNeverGuessedOrDecoded() {
        assertTrue(supportedPath("~/.hermes/tiles/Visits report.html"))
        assertTrue(supportedPath("/Studio/Résumé.tile.json"))
        for (path in listOf("notes.html", "https://example.invalid/x.html", "file:///x.html", "/x.html?query",
            "/Studio/a/../x.html", "/Studio/%2e%2e/x.html", "/Studio/.ssh/x.html", "/.env/a.html",
            "/Studio/report.versions/v1.html", "/Studio/\u202efile.html", "/proc/fd.html", "/Studio/file.md",
            "/Studio/file;run.html", "/Studio/$(action).html", "/Studio/<script>.html", "/Studio/tokens/file.html")) {
            assertFalse(path, supportedPath(path))
        }
        assertFalse(supportedOwner("ALL"))
        assertFalse(supportedOwner("other/profile"))
        assertFalse(supportedJob("unknown"))
        assertFalse(supportedJob("../weekly"))
        assertFalse(supportedJob("a/b"))
    }

    @Test fun ownerAndIdMustBeExplicitUniqueAndConsistentEvenOnDefault() {
        val missing = job().apply { remove("profile") }
        val other = job().put("profile", "Ivy")
        val ambiguous = job().put("job_id", "other")
        assertTrue(row(job()).supports(ScheduleAction.Run))
        assertFalse(row(missing).supports(ScheduleAction.Run))
        assertFalse(row(other).supports(ScheduleAction.Run))
        assertFalse(row(ambiguous).supports(ScheduleAction.Run))
        assertFalse(row(job().put("owner", "Ivy")).supports(ScheduleAction.Pause))
        assertFalse(row(job().put("profile_name", "Ivy")).supports(ScheduleAction.Pause))
        assertFalse(row(job(), job()).supports(ScheduleAction.Run))
        assertFalse(row(job().put("id", "other").put("name", "weekly")).supports(ScheduleAction.Run))
    }

    @Test fun suggestionsCustomCommandsAndIneligibleJobsCannotBeExecuted() {
        val blocked = listOf(
            "prompt" to "Update ${tile.value}. Then do something else.", "prompt" to "Refresh /Studio/Other.html",
            "no_agent" to true, "script" to "saved-script", "shell" to true, "monitor_script" to "check",
            "monitor_url" to "https://example.invalid", "command" to "custom", "skills" to jsonArray(listOf("tool")),
            "deliver" to "origin", "failure_deliver" to "elsewhere", "state" to "completed", "state" to "unknown",
            "state" to "running", "state" to "queued", "manual_run_at" to 12, "bot_working" to "claimed",
            "latest_execution" to json("status" to "running"), "readOnly" to true,
            "read_only" to true, "ready" to false, "can_write" to false, "can_trigger" to false
        )
        for ((key, value) in blocked) {
            val candidate = row(job().put(key, value))
            assertFalse(key, candidate.supports(ScheduleAction.Run))
            assertFalse(key, candidate.supports(ScheduleAction.Retry))
        }
        val paused = row(job().put("enabled", false).put("state", "paused"))
        assertTrue(paused.supports(ScheduleAction.Resume))
        assertFalse(paused.supports(ScheduleAction.Run))
        assertFalse(paused.supports(ScheduleAction.Pause))
    }

    @Test fun wrongOrDanglingPageNeverGetsMainPageAuthority() {
        val raw = json("id" to "tile", "profile" to tile.profile, "value" to tile.value, "label" to "File",
            "kind" to "file", "sessionId" to "", "sessionTitle" to "", "pinnedAt" to 1.0, "page" to "gone")
        val board = TileBoard.decode("default", setOf("default"), 1, false, json("v" to 1, "at" to 1,
            "data" to json("pages" to JSONArray(), "pins" to jsonArray(listOf(raw)))))
        assertEquals("main", board.pins.single().page)
        assertFalse(board.supports(board.pins.single()))
    }

    @Test fun failedRunDetailsNeverContainOutputAndDeliveryErrorsDoNotOfferReplay() {
        val failure = row(job().put("last_error", "Source timeout\nprivate trace").put("last_status", "error"))
        val verified = requireNotNull(failure.job)
        val raw = json("id" to "attempt", "profile" to "default", "job_id" to "weekly",
            "started_at" to 123, "ended_at" to 133, "status" to "failed",
            "preview" to "private trace", "title" to "<unsafe content>", "oc_total_tokens" to 42)
        val run = failedRun(verified, json("runs" to jsonArray(listOf(raw))))
        assertEquals(FailureKind.Timeout, run.kind)
        assertEquals(10_000L, run.durationMs)
        assertEquals(42L, run.tokens)
        assertTrue(run.canRetry)
        assertFalse(failedRun(verified, json("read_only" to true, "runs" to jsonArray(listOf(raw)))).canRetry)
        assertFalse(run.toString().contains("private trace"))
        assertFalse(run.toString().contains("<unsafe"))
        assertTrue(failure.supports(ScheduleAction.Retry))
        assertFalse(failure.supports(ScheduleAction.Run))
        assertFalse(row(job().put("last_delivery_error", "Unverified")).supports(ScheduleAction.Retry))
        for (changed in listOf(raw.cloneObject().put("profile", "Ivy"), raw.cloneObject().put("job_id", "other"),
            raw.cloneObject().put("status", "completed"), raw.cloneObject().put("is_active", true),
            raw.cloneObject().put("id", "cron_output:unrelated:latest"))) {
            val attempt = runCatching { failedRun(verified, json("runs" to jsonArray(listOf(changed)))) }
            assertTrue(attempt.exceptionOrNull() is ScheduleProblem)
        }
    }

    @Test fun fullDefinitionsDetectChangesButIgnoreObjectOrdering() {
        val a = json("a" to 1, "b" to json("n" to 2, "text" to "one"))
        val b = json("b" to json("text" to "one", "n" to 2), "a" to 1)
        assertEquals(wireStamp(a), wireStamp(b))
        assertNotEquals(wireStamp(job()), wireStamp(job().put("revision", 8)))
        assertNotEquals(wireStamp(job()), wireStamp(job().put("last_run_at", 120)))
        assertNotEquals(wireStamp(job()), wireStamp(job().put("fallback_providers", JSONArray())))
    }
}
