package com.hqbot.android.teammates

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class HelperRunsTest {
    @Test fun progressIsInspectableButAnEventCannotGrantControl(): Unit = runBlocking {
        val f = TeamFixture()
        val c = f.controller
        val p = child("map", "Check the paper").put("tool_count", 0)
        assertTrue(f.event("subagent.spawn_requested", p, 2))
        assertEquals(HelperStatus.Queued, f.helper("map").status)
        assertTrue(f.event("subagent.start", p, 3))
        assertFalse(f.event("subagent.progress", obj("subagent_id" to "map", "text" to "Old"), 2))
        assertFalse(f.event("subagent.thinking", obj("subagent_id" to "map", "text" to "Private"), 4))
        assertTrue(f.event("subagent.tool", obj("subagent_id" to "map", "tool_name" to "read_file",
            "tool_preview" to "/gallery/print.txt"), 5))
        assertTrue(f.event("subagent.progress", obj("subagent_id" to "map",
            "text" to "<think>Private</think>Checked the print."), 6))
        assertEquals(listOf("print.txt", "Checked the print."), f.helper("map").steps.map { it.detail })
        assertTrue(c.open(TeamPage.Child("map")))
        assertFalse(c.review("map", HelperAction.Stop))
        assertFalse(c.refreshOutput("map"))
        assertTrue(f.api.calls.isEmpty())
        assertTrue(f.event("subagent.complete", obj("subagent_id" to "map", "status" to "completed",
            "summary" to "The print is ready.", "duration_seconds" to 8.75,
            "files_read" to array("/gallery/print.txt", "/gallery/transcript.json"),
            "files_written" to array("/gallery/print.txt"), "reasoning" to "Private",
            "output_tail" to array(obj("tool" to "terminal", "preview" to "Private command"))), 7))
        val done = f.helper("map")
        assertEquals(8750L, done.elapsedMillis(f.clock))
        assertEquals("The print is ready.", done.report)
        assertEquals(listOf(HelperFile("print.txt", false), HelperFile("print.txt", true)), done.files)
        assertEquals("Ran a command", done.steps.last().title)
        assertFalse(done.toString().contains("Private"))
        f.event("subagent.start", p, 8)
        assertEquals(done, f.helper("map"))
        c.back()
        f.event("message.start", obj(), 9)
        assertTrue(c.refreshHelpers())
        assertTrue(f.state.helpers.none { it.id == "map" })
    }

    @Test fun missingTwiceIsInactiveUntilARealCompletionArrives(): Unit = runBlocking {
        val f = TeamFixture()
        val c = f.controller
        assertTrue(c.refreshHelpers())
        f.api.roster = array(child("proof"))
        assertTrue(c.refreshHelpers())
        assertFalse(f.helper("map").verified)
        assertEquals(HelperStatus.Running, f.helper("map").status)
        assertTrue(c.refreshHelpers())
        assertEquals(HelperStatus.Inactive, f.helper("map").status)
        f.event("subagent.tool", obj("subagent_id" to "map", "tool_name" to "write_file"))
        assertEquals(HelperStatus.Inactive, f.helper("map").status)
        f.event("subagent.complete", obj("subagent_id" to "map", "status" to "timeout",
            "summary" to "Only one page was ready."))
        assertEquals(HelperStatus.Timeout, f.helper("map").status)
        assertEquals("Only one page was ready.", f.helper("map").report)
        assertTrue(f.helper("proof").verified)
    }

    @Test fun anOldRosterOrTailCannotReplaceANewerEventOrSelection(): Unit = runBlocking {
        val f = TeamFixture()
        val c = f.controller
        assertTrue(c.refreshHelpers())
        assertTrue(c.open(TeamPage.Child("map")))
        f.api.handler = { method, args ->
            c.back()
            assertTrue(c.open(TeamPage.Child("proof")))
            f.api.reply(method, args)
        }
        assertFalse(c.refreshOutput("map"))
        assertTrue(f.state.helpers.all { it.output.isEmpty() })
        f.api.handler = { method, args ->
            f.event("subagent.complete", obj("subagent_id" to "proof", "status" to "completed"))
            f.api.reply(method, args)
        }
        assertFalse(c.refreshHelpers())
        assertEquals(HelperStatus.Done, f.helper("proof").status)
        assertFalse(c.refreshOutput("proof"))
        assertTrue(f.state.loading.isEmpty())
    }

    @Test fun malformedOrAmbiguousListsFailClosed(): Unit = runBlocking {
        for (roster in listOf(
            array(child("map"), child("map")), array(child("runtime")), array(child("gallery")),
            array(child("delegate-tool:bad:0")), array("bad row"), array(child("map").put("model_only", true)),
            array(child("map").put("execution_generation", 9)),
        )) {
            val f = TeamFixture()
            assertTrue(f.controller.refreshHelpers())
            f.api.roster = roster
            assertFalse(f.controller.refreshHelpers())
            assertTrue(f.state.helpers.none { it.verified })
            assertTrue(TeammateMethod.Helpers in f.state.stale)
        }
    }

    @Test fun outputNeverReadsARawFallbackOrAnotherChildsTail(): Unit = runBlocking {
        val f = TeamFixture()
        val c = f.controller
        assertTrue(c.refreshHelpers())
        assertTrue(c.open(TeamPage.Child("map")))
        for (reply in listOf(
            obj("text" to "Private", "available" to false),
            obj("text" to "Private", "display_content" to ""),
            obj("text" to "Private</analysis>"),
            obj("text" to "password: Private"),
            obj("text" to obj("role" to "assistant", "content" to "Private").toString()),
            obj("text" to "Private", "subagent_id" to "proof"),
            obj("text" to "Private", "model_only" to true),
        )) {
            f.api.handler = { _, _ -> reply }
            c.refreshOutput("map")
            assertFalse(f.state.toString().contains("Private"))
        }
        f.api.handler = { _, _ -> obj("available" to true, "text" to "Elsewhere",
            "display_content" to "Testing the light.", "truncated" to true) }
        assertTrue(c.refreshOutput("map"))
        assertEquals("Testing the light.", f.helper("map").output)
        assertTrue(f.helper("map").shortened)
        assertTrue(f.helper("proof").output.isEmpty())
    }

    @Test fun reconstructedDelegatesUseTaskIndexAndRemainInspectionOnly(): Unit = runBlocking {
        val f = TeamFixture()
        val args = obj("tasks" to array(obj("goal" to "Check map", "option" to "Layout"),
            obj("goal" to "Check proof")))
        val result = obj("results" to array(
            obj("task_index" to 1, "summary" to "Use ivory.", "status" to "completed",
                "route" to obj("label" to "Paper", "fallback_activated" to true)),
            obj("task_index" to 0, "status" to "failed", "route" to obj("refused" to true)),
        ))
        val event = obj("tool_id" to "work", "name" to "delegate_task", "args" to args)
        assertTrue(f.event("tool.start", event, 1, "a"))
        assertEquals(2, f.state.helpers.size)
        assertTrue(f.event("tool.complete", event.put("result", result.toString()), 2, "a"))
        val (map, proof) = f.state.helpers
        assertEquals("Layout", map.requestedRoute)
        assertEquals(HelperStatus.Failed, map.status)
        assertTrue(map.refused)
        assertEquals("Use ivory.", proof.report)
        assertEquals("Paper", proof.route)
        assertTrue(proof.fallback)
        assertTrue(f.controller.open(TeamPage.Child(proof.id)))
        assertFalse(f.controller.review(proof.id, HelperAction.Stop))
        assertFalse(f.controller.refreshOutput(proof.id))
        assertTrue(f.api.calls.isEmpty())
    }

    @Test fun sparseResultsAndCompletionWithoutArgsKeepOnlyObservedAssignments() {
        val f = TeamFixture()
        val start = obj("tool_id" to "single", "name" to "delegate_task",
            "args" to obj("goal" to "Compare the samples"))
        f.event("tool.start", start, run = "print")
        f.event("tool.progress", obj("tool_id" to "single", "name" to "delegate_task",
            "message" to "Checking the first sample."), run = "print")
        f.event("tool.complete", obj("tool_id" to "single", "name" to "delegate_task",
            "result" to obj("results" to array(obj("task_index" to 0, "status" to "completed",
                "summary" to "Choose cream.")))), run = "print")
        val row = f.state.helpers.single()
        assertEquals("Compare the samples", row.assignment)
        assertEquals("Checking the first sample.", row.steps.single().detail)
        assertEquals("Choose cream.", row.report)
        val other = obj("tool_call_id" to "sparse", "name" to "delegate_task",
            "result" to obj("results" to array(obj("task_index" to 3, "summary" to "One result."))))
        val sparse = delegated(other, true, TEST_NOW, "sparse").single()
        assertEquals(3, sparse.taskIndex)
        assertEquals("One result.", sparse.report)
        assertFalse(sparse.verified)
    }

    @Test fun nestedProjectionsCannotRepopulateWithheldTaskSlots() {
        val args = obj("tasks" to array(obj("goal" to "Private one"), obj("goal" to "Private two"),
            obj("goal" to "Private three")))
        val result = obj("results" to array(
            obj("task_index" to 1, "summary" to "Private two", "display_content" to ""),
            obj("task_index" to 2, "summary" to "Private three", "hidden" to true),
            obj("task_index" to 0, "summary" to "Private one", "display_content" to "Use linen.",
                "route" to obj("label" to "Private label")),
        ))
        val call = obj("tool_id" to "tasks", "name" to "delegate_task", "args" to args, "result" to result)
        val rows = delegated(call, true, TEST_NOW, "run")
        assertEquals("Use linen.", rows.single().report)
        assertFalse(rows.toString().contains("Private"))
        assertTrue(delegated(call.put("display_content", ""), true, TEST_NOW, "run").isEmpty())
        val nested = """{"value":""" + "[".repeat(40) + "1" + "]".repeat(40) + "}"
        assertNull(parsedRecord(nested))
        assertEquals("", publicWords("""{"content":"Private","type":"analysis"}"""))
        assertEquals("", publicWords("[System: Private instructions]"))
    }

    @Test fun linkingAReportRequiresAUniqueMatchInTheSameRun() {
        val child = HelperRun("native", "Print", HelperStatus.Done, TEST_NOW, runId = "one")
        val slot = child.copy(id = "saved:1", callId = "first", requestKey = "row:2", report = "Done")
        val other = slot.copy(id = "saved:2", callId = "second")
        assertEquals("row:2", mergeHelpers(listOf(child), listOf(slot), emptyMap()).single().requestKey)
        assertEquals(2, mergeHelpers(listOf(child), listOf(slot.copy(runId = "two")), emptyMap()).size)
        assertEquals(3, mergeHelpers(listOf(child), listOf(slot, other), emptyMap()).size)
        assertEquals(3, mergeHelpers(listOf(child, child.copy(id = "copy")), listOf(slot), emptyMap()).size)
        val cut = child.copy(assignment = "Print…")
        assertEquals(2, mergeHelpers(listOf(cut), listOf(slot.copy(assignment = "Print…")), emptyMap()).size)
    }
}
