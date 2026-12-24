package com.hqbot.android.teammates

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SavedUpdatesTest {
    @Test fun twoReportsAndTheirStepsKeepTranscriptOrderAcrossReloadAndPaging() {
        val f = TeamFixture()
        val c = f.controller
        val rows = listOf(
            row(1, "Check the display.", run = "ask"),
            report(12, "The paper is ready.", "paper"),
            tool(10, "Two samples.", "paper").put("duration_s", 1.25),
            report(21, "The map is ready.", "map"),
            tool(19, "Six frames.", "map").put("timestamp", TEST_NOW / 1000 + 10),
            row(22, "Both are ready.", "assistant", "map"),
        )
        val snapshot = f.snap(*rows.toTypedArray())
        assertTrue(c.snapshot(snapshot))
        val group = f.state.updates.single()
        assertEquals("2 helper reports", group.title)
        assertEquals("row:12", group.anchor)
        assertEquals(listOf("row:12", "row:10", "row:21", "row:19"), group.members.map { it.key })
        assertEquals(2, group.stepCount)
        assertTrue(group.canReplace)
        val step = group.members[1]
        assertEquals("Two samples.", step.body)
        assertEquals(1250L, step.durationMillis)
        assertEquals(TeammateStep(f.scope, "row:10", "step-10", "paper"), step.step)
        assertSame(group, f.state.groupFor("row:10"))
        assertNull(f.state.groupFor("row:22"))
        val reopened = TeamFixture()
        val restored = TeammateSnapshot(f.scope, JSONObject(snapshot.value.toString()))
        assertTrue(reopened.controller.snapshot(restored))
        assertEquals(group, reopened.state.updates.single())
        assertFalse(c.openUpdate(f.scope.copy(profile = "ivy"), "row:21"))
        assertFalse(c.openUpdate(f.scope.copy(sessionId = "other"), "row:21"))
        assertFalse(c.openUpdate(f.scope, "row:999"))
        assertTrue(c.snapshot(f.snap(*rows.drop(3).toTypedArray())))
        assertTrue(c.openUpdate(f.scope, "row:19"))
        assertEquals("row:21", f.state.groupFor("row:19")?.anchor)
        assertTrue(c.snapshot(restored))
        assertEquals(TeamPage.Updates("row:19"), c.navigation.value.page)
        assertEquals("row:12", f.state.groupFor("row:19")?.anchor)
        val placeholder = f.snap()
        placeholder.value.put("messages_omitted", true)
        assertTrue(c.snapshot(placeholder))
        assertEquals(group, f.state.groupFor("row:19"))
        assertTrue(c.snapshot(f.snap()))
        assertNull(f.state.groupFor("row:19"))
        assertTrue(f.api.calls.isEmpty())
    }

    @Test fun barriersNeverConcealPromptsActionsDirectAnswersOrFailures() {
        val f = TeamFixture()
        val barriers = listOf(
            row(2, "Actually use ivory."), row(2, "Your new proof is ready.", "assistant"),
            row(2, "Which sample?", "assistant"), row(2, "Reply", "assistant").put("streaming", true),
            row(2, "Question").put("display_kind", "side_question"),
            row(2, "Failed", "assistant").put("display_kind", "failed_turn"),
            row(2, "Group", "system").put("row_kind", "compaction"),
            report(2, "Which sample?"), report(2, "Failed to finish"),
            report(2).put("display_metadata", obj("exit_code" to -9)),
            report(2).put("voice", true), report(2).put("attachments", array("attachment")),
            report(2).put("reply_to", 1), report(2).put("reaction", "like"),
            report(2).put("display_content", ""), report(2).put("status", "waiting_on_you"),
            tool(2, name = "clarify"), tool(2, name = "request_approval"),
            tool(2).put("status", "running"), tool(2).put("is_error", true),
            tool(2).put("output_risk", true), tool(2).put("display_metadata", obj("model_only" to true))
                .put("requires_action", true),
        )
        for (boundary in barriers) {
            assertTrue(f.controller.snapshot(f.snap(report(1), boundary, report(3))))
            assertEquals(listOf("row:1", "row:3"), f.state.updates.map { it.anchor })
            assertNull(f.state.groupFor("row:2"))
        }
        val loaded = f.snap(report(1), tool(2), report(3))
        assertTrue(f.controller.snapshot(TeammateSnapshot(f.scope, loaded.value, protectedRows = setOf("row:2"))))
        assertEquals(2, f.state.updates.size)
        assertNull(f.state.groupFor("row:2"))
    }

    @Test fun activityNeverReplacesActiveChatButCanShowItsCompletedPublicSteps() {
        val f = TeamFixture()
        val c = f.controller
        val rows = arrayOf(
            row(1, "Check it.", run = "proof"), report(2, run = "proof"),
            tool(3, "Read the caption.", "proof"), tool(4, "Private", "proof").put("running", true),
            tool(5, "Private", "proof", "todo"),
            tool(6, "No match.", "proof", "todo").put("is_error", true),
            tool(7, "Wrong run", "paper"), tool(8, "No owner"),
            row(9, "Finished.", "assistant", "proof").put("display_commentary", array("Check the blue ink.", "Finished."))
                .put("reasoning", "Private"),
        )
        assertTrue(c.snapshot(f.snap(*rows, plan = todo(1), activeRun = "proof")))
        assertTrue(f.state.updates.isEmpty())
        val timeline = requireNotNull(f.state.progress).timeline
        assertEquals(listOf("row:3", "row:6", "row:9:commentary:0"), timeline.map { it.key })
        assertTrue(timeline[1].failed)
        assertEquals("Check the blue ink.", timeline.last().body)
        assertFalse(f.state.toString().contains("Private"))
        assertTrue(c.snapshot(f.snap(*rows, plan = todo(2, run = null))))
        assertTrue(f.state.progress?.timeline?.isEmpty() == true)
        val withOwner = f.snap(*rows, plan = todo(3, run = null))
        assertTrue(c.snapshot(TeammateSnapshot(f.scope, withOwner.value, todoRun = "proof")))
        assertEquals(timeline, f.state.progress?.timeline)
    }

    @Test fun onlyThePublicProjectionEntersHistoryOrProgress() {
        val f = TeamFixture()
        val assistant = row(5, "Private", "assistant", "proof")
            .put("display_content", array(obj("type" to "text", "text" to "Here is the proof."),
                obj("type" to "thinking", "text" to "Private"),
                obj("type" to "output_text", "role" to "system", "text" to "Private"),
                obj("type" to "text", "phase" to " COMMENTARY ", "text" to "Private")))
            .put("display_commentary", array("Compare in daylight."))
            .put("reasoning", "Private").put("display_reasoning", "Private")
        assertEquals("Here is the proof.", assistant.displayText())
        val snapshot = f.snap(
            report(1, "Private").put("display_content", "Printed."),
            tool(2, "Private", "proof").put("display_content", ""),
            tool(3, "Private", "proof").put("display_metadata", """{"model_only":true}"""),
            tool(4, "Private", "proof").put("channel", "analysis"),
            assistant,
            row(6, "Private", "assistant", "proof").put("commentary_withheld", true)
                .put("display_commentary", array("Private")),
            report(7, "Private").put("hidden", true),
            report(8, "Private").put("display_metadata", "malformed"),
            report(9, "Private").put("display_kind", "content_refused"),
            report(10, "Private").put("display_content", JSONObject.NULL),
            tool(11, "Private", "proof", "terminal").put("args", obj("command" to "Private")),
            tool(12, "Private", "proof", "message_agent").put("args", obj("message" to "Private", "target" to "ivy")),
            plan = todo(1),
        )
        snapshot.value.put("messages", array(report(20, "Private"))).put("prompts", array(report(22, "Private")))
        assertTrue(f.controller.snapshot(snapshot))
        assertFalse(f.state.toString().contains("Private"))
        assertEquals("Printed.", f.state.groupFor("row:1")?.members?.first()?.body)
        assertEquals("Compare in daylight.", f.state.progress?.timeline?.first()?.body)
        assertNull(f.state.groupFor("row:20"))
        assertNull(f.state.groupFor("row:22"))
    }

    @Test fun reportsKeepResultsAndRemoveScaffoldingForOneTaskAndABatch() {
        val report = "[ASYNC DELEGATION COMPLETE — deleg_7]\nOriginal goal: Private\n" +
            "--- RESULT ---\nUse ivory.\nFull live transcript (complete tool/assistant trace): Private\nPrivate"
        assertEquals("Use ivory.", reportBody(report))
        assertEquals("", reportBody("[ASYNC DELEGATION COMPLETE — deleg_7]\nOriginal goal: Private"))
        val batch = "[ASYNC DELEGATION BATCH COMPLETE — deleg_8]\n" +
            "--- ✓ TASK 1/2: First  (status=completed) ---\nWarm white.\nTranscript path: Private\nPrivate\n" +
            "--- ✓ TASK 2/2: Second  (status=completed) ---\nKeep one sample."
        assertEquals("Warm white.\n\nKeep one sample.", reportBody(batch))
        assertEquals("Six labels.", reportBody("[IMPORTANT: Background process proc_x completed (exit code 0).\n" +
            "Command: Private\nOutput: Six labels.\n]"))
        assertEquals("All set.", reportBody("Cron job Gallery\nPrivate\n--- JOB OUTPUT ---\nAll set."))
        assertEquals("Safe", publicWords("<analysis>Private<think>Private</think></analysis>Safe"))
        assertEquals("", publicWords("Private</thinking>"))
        assertEquals("", publicWords("system: Private"))
        assertEquals(HIDDEN_TEXT, publicWords("token = Private"))
        assertNull(safeGuidance("API_KEY=Private"))
        assertNull(safeGuidance("<think>Private"))
        assertNull(safeGuidance("x".repeat(GUIDANCE_LIMIT + 1)))
        assertEquals("Keep one sample.", safeGuidance("  Keep one sample.\n"))
    }

    @Test fun anInterimNeedsLaterWorkAndALaterAnswerAndNeverReplacesADirectReply() {
        val f = TeamFixture()
        val interim = row(2, "One is ready.", "assistant")
        val final = row(4, "Both are ready.", "assistant")
        f.controller.snapshot(f.snap(report(1), interim, report(3), final))
        val group = f.state.updates.single()
        assertEquals(listOf(UpdateKind.Helper, UpdateKind.Interim, UpdateKind.Helper), group.members.map { it.kind })
        assertFalse(group.canReplace)
        assertNull(f.state.groupFor("row:4"))
        f.controller.snapshot(f.snap(report(1), interim, report(3)))
        assertEquals(2, f.state.updates.size)
        assertNull(f.state.groupFor("row:2"))
        f.controller.snapshot(f.snap(report(1), row(2, "Your first sample.", "assistant"), report(3), final))
        assertEquals(2, f.state.updates.size)
        assertNull(f.state.groupFor("row:2"))
    }

    @Test fun duplicateIdentifiersDayBreaksAndMissingRowIdsCannotMisrouteASelection() {
        val f = TeamFixture()
        val c = f.controller
        c.snapshot(f.snap(report(1), tool(2), report(2), report(3)))
        assertNull(f.state.groupFor("row:2"))
        assertEquals(2, f.state.updates.size)
        c.snapshot(f.snap(report(1), report(3).put("timestamp", TEST_NOW / 1000 + 86400)))
        assertEquals(2, f.state.updates.size)
        val anonymous = report(2).apply { remove("row_id") }
        val onlyCall = tool(3).apply { remove("row_id") }
        c.snapshot(f.snap(anonymous, onlyCall))
        val group = f.state.updates.single()
        assertFalse(group.canReplace)
        assertFalse(c.openUpdate(f.scope, group.anchor))
        assertEquals("call:step-3", teammateRowKey(onlyCall))
        assertTrue(c.openUpdate(f.scope, "call:step-3"))
        assertNull(teammateRowKey(anonymous))
    }

    @Test fun savedDelegateRowsLinkOnlyToTheirOwnRequestAndNeverAuthorizeAnAction(): Unit = runBlocking {
        val f = TeamFixture()
        val c = f.controller
        val result = obj("delegation_id" to "deleg_paper", "status" to "dispatched", "goals" to array("Check the stock"))
        val call = tool(2, result.toString(), "paper", "delegate_task")
        val end = report(4, "[ASYNC DELEGATION COMPLETE — deleg_paper]\n--- RESULT ---\nCream stock.")
        assertTrue(c.snapshot(f.snap(row(1, "Check it.", run = "paper"), call, row(3, "Then wait.", run = "later"), end)))
        val saved = f.state.helpersFor("row:1").single()
        assertEquals("Cream stock.", saved.report)
        assertEquals(HelperStatus.Done, saved.status)
        assertTrue(f.state.helpersFor("row:3").isEmpty())
        assertTrue(c.open(TeamPage.Child(saved.id)))
        assertFalse(c.review(saved.id, HelperAction.Stop))
        assertFalse(c.refreshOutput(saved.id))
        c.snapshot(f.snap(row(1, "First", run = "paper"), call, row(3, "Conflicting", run = "paper")))
        assertTrue(f.state.helpers.all { it.requestKey == null })
        assertTrue(f.api.calls.isEmpty())
    }

    @Test fun oldSnapshotsAndForeignEnvelopesAreRejectedBeforeAnyReplacement() {
        val f = TeamFixture()
        val c = f.controller
        val first = f.snap(report(1))
        first.value.put("last_sequence", 11).put("revision", 3)
        assertTrue(c.snapshot(first))
        val before = f.state
        for ((key, value) in listOf("last_sequence" to 10, "revision" to 2, "execution_generation" to 7,
            "profile" to "ivy", "stored_session_id" to "other", "session_id" to "other")) {
            val bad = f.snap(report(2)).also { it.value.put(key, value) }
            assertFalse(c.snapshot(bad))
        }
        assertFalse(c.snapshot(TeammateSnapshot(f.scope.copy(connectionKey = "different"), f.snap(report(2)).value)))
        assertFalse(c.event(TeammateEvent(f.scope.copy(generation = 9), "subagent.start", child("late"), 12)))
        assertFalse(f.event("subagent.start", child("late"), 11))
        assertEquals(before, f.state)
        f.access = f.access.copy(authenticated = false)
        assertFalse(c.snapshot(f.snap(report(3))))
        assertFalse(c.openUpdate(f.scope, "row:1"))
        c.close()
        assertEquals(TeammateState(), f.state)
    }
}
