package com.hqbot.android.suggestions

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SuggestionContractTest {
    @Test fun startUsesOnlyTheServerIdCleanTitleAndBoundedPlan() {
        val deck = parsed()
        val task = deck.tasks.single()
        val wire = startText(task)
        assertEquals("[Hermes HQ proactive pt-agenda: start]\nDraft the studio agenda\n" +
            "[Plan: Use the workshop times. Keep the draft here.]", wire)
        assertEquals(SuggestionMark(TASK_ID, true, TITLE), SuggestionText.mark(wire))
        assertEquals(SuggestionMark(TASK_ID, false, "Hidden suggestion"),
            SuggestionText.mark("[Hermes HQ proactive $TASK_ID: hide]"))
        assertEquals("Started task", SuggestionText.mark("[Hermes HQ proactive $TASK_ID: start]\n[Plan: Omitted]")?.label)
        assertEquals("Started task", SuggestionText.mark("[Hermes HQ proactive $TASK_ID: start]\nTitle [Plan: Omitted]")?.label)
        assertNull(SuggestionText.mark("An example\n$wire"))
        assertNull(SuggestionText.mark("[Hermes HQ proactive other/room: start]\nExample"))
        assertNull(SuggestionText.mark("[Hermes HQ proactive $TASK_ID: approve]"))
        val prompt = startParams(deck, task, running = false)
        assertEquals(setOf("profile", "session_id", "input_id", "text"), prompt.keys().asSequence().toSet())
        assertEquals(wire, prompt.getString("text"))
        assertEquals(studio.runtimeSessionId, prompt.getString("session_id"))
        assertEquals(studio.profile, prompt.getString("profile"))
        assertTrue(prompt.getString("input_id").matches(Regex("card-[0-9a-f]{32}")))
        assertEquals(inputId(deck, task), inputId(parsed(), parsed().tasks.single()))
        val changed = parsed(entry = card().put("action_prompt", "Compare two schedules."))
        assertFalse(inputId(deck, task) == inputId(changed, changed.tasks.single()))
    }

    @Test fun onlyPublicUserStartsAndScopedQueueRowsSuppressWork() {
        val parser = SuggestionParser(studio)
        val text = startText(parsed().tasks.single())
        val user = fields("role" to "user", "content" to text)
        parser.history(fields("role" to "assistant", "content" to text))
        parser.history(fields("role" to "user", "content" to text, "delivery" to "failed"))
        parser.history(fields("role" to "user", "display_content" to "", "content" to text))
        parser.history(fields("role" to "user", "content" to text, "model_only" to true))
        assertTrue(parser.decisions.isEmpty())
        val queue = parser.queue(rows(
            fields("text" to text, "ref" to fields("session_id" to "other")),
            fields("text" to text, "automation" to true),
            fields("text" to text, "display_kind" to "hidden"),
            fields("text" to text.replace(": start]", ": hide]")),
            fields("text" to text, "status" to "queued", "ref" to fields("session_id" to studio.runtimeSessionId!!)),
        ))
        assertEquals(listOf(SuggestionDecision(studio, TASK_ID, SuggestionStatus.QUEUED)), queue)
        parser.history(user)
        assertEquals(listOf(SuggestionDecision(studio, TASK_ID, SuggestionStatus.STARTED)), parser.decisions)
        parser.reset()
        assertTrue(parser.decisions.isEmpty())
    }

    @Test fun queueScopeUsesTheAuthenticatedProfileIdEvenIfTheHandleIsDifferent() {
        val scope = studio.copy(profileId = "studio-gateway-7")
        val text = startText(parsed().tasks.single())
        fun queued(profileId: Any) = fields("text" to text, "status" to "queued", "ref" to
            fields("session_id" to scope.runtimeSessionId!!, "profile_id" to profileId))
        val parser = SuggestionParser(scope)
        val invalid = rows(queued(studio.profile), queued("someone-else"), queued(JSONObject.NULL), queued(7))
        assertTrue(parser.queue(invalid).isEmpty())
        assertEquals(listOf(SuggestionDecision(scope, TASK_ID, SuggestionStatus.QUEUED)),
            parser.queue(rows(queued(scope.profileId))))
    }

    @Test fun aSingleWireFormatIsChosenBeforeDispatch() {
        val deck = parsed()
        val task = deck.tasks.single()
        val shared = setOf("profile", "session_id", "text", "queued")
        for (wire in SuggestionProtocol.entries) {
            val params = startParams(deck, task, true, wire)
            val expected = when (wire) {
                SuggestionProtocol.CANONICAL -> shared + "input_id"
                SuggestionProtocol.AUTHORITY -> shared + "submission_id"
                SuggestionProtocol.SIDECAR -> shared
            }
            assertEquals(expected, params.keys().asSequence().toSet())
            assertEquals(startText(task), params.getString("text"))
            for (key in expected - shared) assertEquals(inputId(deck, task), params.getString(key))
        }
    }

    @Test fun checkInLabelsDoNotRenameJobsOrSwallowSubstantiveReports() {
        val job = "Proactivity midday"
        assertEquals(CheckInLine(job, "Proactivity", "Midday check-in"), SuggestionText.checkIn(job, "Check-in"))
        assertEquals("Morning check-in", SuggestionText.checkIn("[Cron delivery: Proactivity]\nCheck-in")?.words)
        assertEquals("Midday check-in", SuggestionText.checkIn("Proactivity", "Proactivity Check-in (midday)")?.words)
        assertEquals("Check-in you asked for", SuggestionText.checkIn(
            "[Cronjob \"Proactivity\" output — scheduled job, not the user.]\n\nCheck-in (manual)")?.words)
        assertNull(SuggestionText.checkIn("Studio report", "Check-in"))
        assertNull(SuggestionText.checkIn("Proactivity", "Check-in\nThe workshop moved."))
        assertNull(SuggestionText.checkIn("A question about [Cron delivery: Proactivity]\nCheck-in"))
    }

    @Test fun undoRequiresAnExplicitlySupportedVersion() {
        for (v in listOf(null, "", "0.7.9", "0.8.0-alpha.1", "0.8.0-beta.0", "new", "0.8")) {
            assertFalse(v, supportsUndo(v))
        }
        for (v in listOf("0.8.0-beta.1", "0.8.0-beta.12", "0.8.0", "v0.10.0+build", "1.0.0")) {
            assertTrue(v, supportsUndo(v))
        }
    }

    @Test fun onlyCompleteValidListsCanProveAnOmittedCardPending() {
        val full = readStates(fields("states" to fields("pt-elsewhere" to "STARTED")))
        assertTrue(full.complete)
        assertTrue(full.pending(TASK_ID))
        val bad = fields("pt-elsewhere" to "unknown", "pt-deadline" to "expired")
        val crowded = JSONObject()
        repeat(500) { crowded.put("id-$it", "started") }
        for (answer in listOf(
            fields("states" to crowded), fields("states" to bad),
            fields("states" to fields("invalid/id" to "pending")),
            fields("states" to JSONObject(), "next_cursor" to "next"),
            fields("states" to JSONObject(), "truncated" to true),
            fields("states" to JSONObject(), "complete" to false),
            fields("states" to JSONObject(), "has_more" to true),
            fields("states" to fields("a" to "hidden"), "limit" to 1),
        )) {
            val page = readStates(answer)
            assertFalse(page.complete)
            assertFalse(page.pending(TASK_ID))
            assertEquals(SuggestionStatus.HIDDEN, reconcile(TASK_ID, SuggestionStatus.HIDDEN, page, true))
        }
        assertTrue(runCatching { readStates(JSONObject()) }.isFailure)
        assertTrue(runCatching { readStates(fields("ok" to false, "states" to JSONObject())) }.isFailure)
        assertTrue(runCatching { readStates(fields("states" to rows())) }.isFailure)
    }

    @Test fun startedAndUnconfirmedWorkCannotReopenFromAPendingOrHiddenReading() {
        val pending = readStates(fields("states" to JSONObject()))
        val partialPending = readStates(fields("states" to fields(TASK_ID to "pending"), "partial" to true))
        for (remote in listOf(pending, partialPending)) {
            assertEquals(SuggestionStatus.PENDING, reconcile(TASK_ID, SuggestionStatus.HIDDEN, remote, true))
            assertEquals(SuggestionStatus.HIDDEN, reconcile(TASK_ID, SuggestionStatus.HIDDEN, remote, false))
            assertEquals(SuggestionStatus.HIDDEN_HERE, reconcile(TASK_ID, SuggestionStatus.HIDDEN_HERE, remote, true))
        }
        val hidden = readStates(fields("states" to fields(TASK_ID to "hidden")))
        for (local in listOf(SuggestionStatus.UNCONFIRMED, SuggestionStatus.STARTED, SuggestionStatus.COMPLETED,
            SuggestionStatus.QUEUED, SuggestionStatus.EXPIRED, SuggestionStatus.WITHDRAWN)) {
            assertEquals(local, reconcile(TASK_ID, local, hidden, true))
            assertEquals(local, reconcile(TASK_ID, local, pending, true))
        }
        val started = readStates(fields("states" to fields(TASK_ID to "started")))
        assertEquals(SuggestionStatus.STARTED, reconcile(TASK_ID, SuggestionStatus.HIDDEN_HERE, started, true))
        assertEquals(SuggestionStatus.STARTED, reconcile(TASK_ID, SuggestionStatus.EXPIRED, started, true))
    }

    @Test fun incompleteListsNeedASingleMatchingUnexpiredOverviewRow() {
        val item = parsed().tasks.single()
        val pending = card().put("status", "pending")
        val now = 1_890_000_000_000L
        fun confirmed(vararg cards: JSONObject) =
            overviewConfirms(fields("deck_tasks" to rows(*cards)), item, studio, now)
        assertTrue(confirmed(pending))
        assertFalse(confirmed())
        assertFalse(confirmed(pending, pending))
        for ((key, invalid) in listOf(
            "card_id" to "other", "status" to "started", "title" to "Changed", "pitch" to "Changed",
            "action_prompt" to "Another plan", "session_id" to "other", "profile" to "juno",
            "expires_at" to (now - 1), "read_only" to true, "model_only" to true,
        )) assertFalse(key, confirmed(JSONObject(pending.toString()).put(key, invalid)))
    }

    @Test fun unhideRequiresPositiveEvidenceForThisCard() {
        fun answer(row: JSONObject) = taskStatus(fields("ok" to true, "task" to row), studio, TASK_ID, false)
        for (value in listOf("pending", "expired", "started", "completed", "withdrawn")) {
            assertEquals(stateOf(value), answer(fields("card_id" to TASK_ID, "status" to value)))
        }
        assertTrue(runCatching { answer(fields("card_id" to "other", "status" to "pending")) }.isFailure)
        assertTrue(runCatching { answer(fields("status" to "hidden")) }.isFailure)
        assertTrue(runCatching { answer(fields("status" to "pending", "private" to true)) }.isFailure)
        assertTrue(runCatching { answer(fields("status" to "pending", "readOnly" to true)) }.isFailure)
        assertTrue(runCatching { taskStatus(fields("ok" to true), studio, TASK_ID, false) }.isFailure)
        assertTrue(runCatching { taskPath("other/room", "start") }.isFailure)
        assertTrue(runCatching { taskPath(TASK_ID, "accept") }.isFailure)
    }
}
