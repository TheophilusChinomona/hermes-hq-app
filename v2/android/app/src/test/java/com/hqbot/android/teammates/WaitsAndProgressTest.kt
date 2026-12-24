package com.hqbot.android.teammates

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class WaitsAndProgressTest {
    @Test fun twoWaitsOpenOnlyDeclaredChatsAndDismissIndependently(): Unit = runBlocking {
        val f = TeamFixture()
        val c = f.controller
        f.access = f.access.copy(readOnly = true)
        assertTrue(c.refreshWaits())
        val (one, two) = f.state.waits
        assertEquals("ivy-main", c.destination(one)?.sessionId)
        assertEquals("wren-main", c.destination(two)?.sessionId)
        assertEquals(setOf("profile"), f.api.calls.single().second.keys().asSequence().toSet())
        assertEquals("otto", f.api.calls.single().second.getString("profile"))
        assertTrue(c.dismissWait(one))
        assertFalse(c.dismissWait(one))
        assertNull(c.destination(one))
        assertEquals(listOf(two), f.state.waits)
        assertNotNull(f.local)
        val restored = TeamFixture(restored = f.local)
        assertTrue(restored.controller.refreshWaits())
        assertEquals(listOf(two), restored.state.waits)
        restored.api.waits.put("deliveries", array(
            receipt("one", state = "waiting_on_you").put("waiting_on", "clarify"), receipt("two", "wren")))
        assertTrue(restored.controller.refreshWaits())
        assertEquals("Question for you", restored.state.waits.first().detail)
        assertEquals(2, restored.state.waits.size)
        assertFalse(restored.controller.dismissWaits(listOf(one, two)))
        assertEquals(2, restored.state.waits.size)
        assertTrue(restored.controller.dismissWaits(restored.state.waits))
        assertTrue(restored.state.waits.isEmpty())
        assertTrue((f.api.methods() + restored.api.methods()).all { it == "bot_delivery.list" })
    }

    @Test fun forgedTargetsAndConflictingRoutesNeverOpen(): Unit = runBlocking {
        val f = TeamFixture()
        f.api.waits.put("deliveries", array(
            receipt("known").put("session", "other-chat").put("target_handle", "Wren"),
            receipt("unknown", "juniper"), receipt("bad", "https://elsewhere.invalid"),
            receipt("self", "otto"), receipt("duplicate", "ivy"), receipt("duplicate", "wren"),
            receipt("hidden").put("hidden", true), receipt("bad-state", state = "unknown"),
        ))
        assertTrue(f.controller.refreshWaits())
        val (known, unknown) = f.state.waits
        assertEquals(2, f.state.waits.size)
        assertEquals("ivy-main", f.controller.destination(known)?.sessionId)
        assertNull(f.controller.destination(unknown))
        val original = f.access
        val actual = original.targets.first()
        for (targets in listOf(listOf(actual.copy(accountId = "other")),
            listOf(actual, actual.copy(sessionId = "other-chat")), emptyList())) {
            f.access = original.copy(targets = targets)
            assertNull(f.controller.destination(known))
        }
        f.access = original
        f.api.profiles = listOf("otto")
        assertNull(f.controller.destination(known))
        f.access = original.copy(authenticated = false)
        assertFalse(f.controller.dismissWait(known))
    }

    @Test fun wrongSenderAndSideChatsDoNotReceiveBotChatReceipts(): Unit = runBlocking {
        val f = TeamFixture()
        f.api.waits.put("sender", "wren")
        assertFalse(f.controller.refreshWaits())
        assertTrue(f.state.waits.isEmpty())
        for (other in listOf(f.scope.copy(mainChat = false), f.scope.copy(group = true),
            f.scope.copy(gateway = TeammateGateway.OpenClaw), f.scope.copy(demo = true))) {
            val side = TeamFixture(scope = other)
            assertFalse(side.controller.refreshWaits())
            assertTrue(side.api.calls.isEmpty())
        }
        val foreign = TeammateLocal(f.scope.localOwner().copy(accountId = "second"),
            waits = listOf(DismissedWait("one", WaitStatus.Working)))
        val clean = TeamFixture(restored = foreign)
        assertTrue(clean.controller.refreshWaits())
        assertEquals(2, clean.state.waits.size)
    }

    @Test fun failuresAreTypedPrivateStaleReceiptsDisappearAndNothingIsResent(): Unit = runBlocking {
        val f = TeamFixture()
        f.api.waits.put("deliveries", array(
            receipt("old", seconds = 86400),
            receipt("soon", seconds = 86399),
            receipt("cancel", state = "failed").put("reason", "cancelled"),
            receipt("ambiguous", "wren", "failed").put("reason", "unknown_outcome")
                .put("error", "Private transport error").put("preview", "Private text").put("display_content", ""),
            receipt("limit", state = "failed").put("reason", "provider_rate_limit"),
        ))
        assertTrue(f.controller.refreshWaits())
        val rows = f.state.waits
        assertEquals(listOf("ambiguous", "limit", "soon", "cancel"), rows.map { it.id })
        assertTrue(rows.first().unknownOutcome)
        assertEquals("Provider rate limit", rows[1].detail)
        assertFalse(rows.last().attention)
        assertEquals("2 teammates failed", rows.waitLabel())
        assertFalse(rows.toString().contains("Private"))
        f.clock += 1000
        assertNull(f.controller.destination(rows[2]))
        f.controller.expire()
        assertEquals(3, f.state.waits.size)
        assertEquals(listOf("bot_delivery.list"), f.api.methods())
    }

    @Test fun aRestoredPlanKeepsNotesAndTreeOrderWithoutRepeatingCheckboxes() {
        val f = TeamFixture()
        val steps = array(
            task("Compare", note = "Use daylight.").put("id", 2).put("parent", 1),
            task("Collect", "completed").put("id", "1"),
            task("Frame", "pending").put("parent", "missing"),
            task("Loop A", "pending").put("id", 3).put("parent", 4),
            task("Loop B", "pending").put("id", 4).put("parent", 3),
            task("Private").put("model_only", true),
        )
        val plan = todo(4).put("todos", steps).put("summary", "Prepare the gallery.")
            .put("markdown", "## Details\n- [x] Collect\n- [ ] Compare\n- [ ] Bring tape\nUse the north wall.")
            .put("updated_at", TEST_NOW / 1000)
        val snap = f.snap(plan = plan)
        assertTrue(f.controller.snapshot(snap))
        val progress = requireNotNull(f.state.progress)
        assertEquals(listOf("Collect", "Compare", "Frame", "Loop A", "Loop B"), progress.steps.map { it.title })
        assertEquals(listOf(0, 1, 0, 0, 0), progress.steps.map { it.depth })
        assertEquals("Details\n☐ Bring tape\nUse the north wall.", progress.notes)
        assertEquals("Use daylight.", progress.active?.note)
        assertEquals(1, progress.done)
        assertEquals(TEST_NOW, progress.updatedMillis)
        assertTrue(f.state.showProgress)
        assertTrue(f.controller.hideProgress(progress))
        val reopened = TeamFixture(restored = f.local)
        assertTrue(reopened.controller.snapshot(snap))
        assertEquals(progress, reopened.state.progress)
        assertFalse(reopened.state.showProgress)
        assertTrue(reopened.event("todo.updated", todo(5)))
        assertTrue(reopened.state.showProgress)
        assertFalse(reopened.controller.hideProgress(progress))
        assertTrue(reopened.api.calls.isEmpty())
    }

    @Test fun olderRevisionsCannotUndoNewerActivityOrRestoreWithdrawnNotes() {
        val f = TeamFixture()
        val c = f.controller
        c.snapshot(f.snap(plan = todo(4).put("summary", "Original").put("notes", "Bring tape.")))
        f.event("tool.complete", todo(4).put("name", "todo_list").put("summary", "Tool summary"))
        assertEquals("Original", f.state.progress?.summary)
        assertEquals("Bring tape.", f.state.progress?.notes)
        c.snapshot(f.snap(plan = todo(4).put("notes", "")))
        assertEquals("", f.state.progress?.notes)
        assertEquals("", f.state.progress?.summary)
        f.event("todo.updated", todo(3, title = "Old"))
        assertEquals("Proof", f.state.progress?.active?.title)
        f.event("todo.updated", todo(4, run = "other", title = "Other"))
        assertEquals("Proof", f.state.progress?.active?.title)
        assertFalse(f.event("todo.updated", todo(6), run = "other"))
        c.snapshot(f.snap(plan = obj("revision" to 0, "todos" to array())))
        assertNotNull(f.state.progress)
        f.event("todo.updated", obj("revision" to 7, "todos" to array()))
        assertNull(f.state.progress)
        assertFalse(f.state.showProgress)
    }

    @Test fun idleHermesRetainsAnUnfinishedPlanOnlyInInspector() {
        val f = TeamFixture()
        val snap = f.snap(plan = todo(7))
        snap.value.put("running", false)
        assertTrue(f.controller.snapshot(snap))
        assertNotNull(f.state.progress)
        assertFalse(f.state.showProgress)
        assertTrue(f.event("todo.updated", todo(8), run = "proof"))
        assertTrue(f.state.showProgress)
        assertTrue(f.event("message.complete", obj(), run = "other"))
        assertTrue(f.state.showProgress)
        assertTrue(f.event("message.complete", obj(), run = "proof"))
        assertFalse(f.state.showProgress)
        assertEquals(8L, f.state.progress?.revision)
    }

    @Test fun onlyALiveTransitionCanShowTheCompletionPill() {
        val f = TeamFixture()
        val waiting = todo(1).put("todos", array(task("Collect", "pending")))
        val done = todo(2).put("todos", array(task("Collect", "completed")))
        assertTrue(f.controller.snapshot(f.snap(plan = waiting)))
        assertTrue(f.state.showProgress)
        assertTrue(f.event("todo.updated", done))
        assertTrue(f.state.showProgress)
        f.clock += 4000L
        f.controller.expire()
        assertFalse(f.state.showProgress)
        assertTrue(f.state.progress?.completed == true)
        val reopened = TeamFixture()
        assertTrue(reopened.controller.snapshot(reopened.snap(plan = done)))
        assertFalse(reopened.state.showProgress)
        assertTrue(reopened.state.progress?.completed == true)
    }

    @Test fun hermesRefreshUsesOnlyTheBoundParentReadAndEventsWinARace(): Unit = runBlocking {
        var reads = 0
        lateinit var f: TeamFixture
        f = TeamFixture(reload = { owner ->
            assertEquals(f.scope, owner)
            reads++
            if (reads == 2) f.event("todo.updated", todo(4, title = "Latest"))
            f.snap(plan = todo(reads + 1, title = "Reading"))
        })
        f.access = f.access.copy(readOnly = true)
        f.controller.snapshot(f.snap(plan = todo(1)))
        assertTrue(f.controller.refreshProgress())
        assertEquals("Reading", f.state.progress?.active?.title)
        assertFalse(f.controller.refreshProgress())
        assertEquals("Latest", f.state.progress?.active?.title)
        assertFalse(f.state.progressError)
        f.access = f.access.copy(foreground = false)
        assertFalse(f.controller.refreshProgress())
        assertEquals(2, reads)
        assertTrue(f.api.calls.isEmpty())
    }

    @Test fun openClawOnlyReadsTheSelectedCardAndIgnoresOtherSessions(): Unit = runBlocking {
        val scope = TeamFixture().scope.copy(gateway = TeammateGateway.OpenClaw, sessionId = "agent:otto:main")
        val f = TeamFixture(scope = scope)
        f.access = f.access.copy(readOnly = true)
        val c = f.controller
        var status = "pending"
        f.api.handler = { method, args ->
            assertEquals("progressCard.get", method)
            assertEquals(setOf("agentId", "sessionKey"), args.keys().asSequence().toSet())
            assertEquals(scope.sessionId, args.getString("sessionKey"))
            assertEquals(scope.profile, args.getString("agentId"))
            obj("card" to obj("steps" to array(obj("step" to "Light the wall", "status" to status)),
                "markdown" to "Check at noon.", "updatedAt" to TEST_NOW))
        }
        assertFalse(c.refreshHelpers())
        assertFalse(c.refreshWaits())
        assertTrue(c.refreshProgress())
        assertEquals("Check at noon.", f.state.progress?.notes)
        assertFalse(f.state.showProgress)
        assertFalse(f.event("progressCard.changed", obj("sessionKey" to "agent:ivy:main")))
        assertFalse(f.event("progressCard.changed", obj()))
        status = "in_progress"
        assertTrue(f.event("progressCard.changed", obj("sessionKey" to scope.sessionId)))
        assertTrue(c.refreshProgress())
        assertTrue(f.state.showProgress)
        status = "completed"
        assertTrue(f.event("openclaw.event.progressCard.changed", obj("sessionKey" to scope.sessionId)))
        assertTrue(c.refreshProgress())
        assertTrue(f.state.showProgress)
        f.clock += 3000
        c.expire()
        assertFalse(f.state.showProgress)
        f.api.handler = { _, _ -> obj("card" to null) }
        assertTrue(c.refreshProgress())
        assertNull(f.state.progress)
        assertEquals(List(4) { "progressCard.get" }, f.api.methods())
    }
}
