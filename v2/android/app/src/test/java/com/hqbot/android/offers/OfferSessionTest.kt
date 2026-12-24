package com.hqbot.android.offers

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OfferSessionTest {
    @Test fun keepOpenIsASeparateReviewedPatchAndNeverChangesStatus() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.api.write = { chat.api.patch(it) }
        chat.load(closeRow())
        assertEquals(OfferStatus.PROPOSED, chat.only.status)
        assertTrue(chat.invalidations.isEmpty())
        val review = requireNotNull(chat.session.review(chat.only, OfferAction.KEEP_OPEN))
        assertEquals(1, chat.api.requests.size)
        assertNull(chat.session.review(chat.only, OfferAction.MARK_DONE))
        chat.session.confirm(review)
        chat.api.writes.single().exact("PATCH", "$BASE/desk", "rev" to 3, "keep_open" to true)
        assertEquals(listOf("GET", "GET", "PATCH", "GET"), chat.api.requests.map { it.method })
        assertEquals("open", chat.api.data.first("tasks").getString("status"))
        assertTrue(chat.api.data.first("tasks").getJSONObject("offer").getBoolean("kept"))
        assertEquals(OfferStatus.KEPT_OPEN, chat.only.status)
        assertTrue(chat.only.actions.isEmpty())
        assertEquals(listOf(studioScope), chat.invalidations)
        chat.session.confirm(review)
        chat.session.refresh()
        assertEquals(OfferStatus.KEPT_OPEN, chat.only.status)
        assertEquals(1, chat.api.writes.size)
    }

    @Test fun completionAndUndoUseOnlyTheTwoReviewedRevisions() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.api.write = { obj("task" to chat.api.patch(it)) }
        chat.load(closeRow())
        val done = chat.decide(OfferAction.MARK_DONE)
        chat.api.writes.single().exact("PATCH", "$BASE/desk", "rev" to 3, "status" to "done")
        assertEquals(OfferStatus.DONE, chat.only.status)
        assertEquals(listOf(OfferAction.UNDO_COMPLETION), chat.only.actions)
        chat.session.confirm(done)
        val undo = chat.decide(OfferAction.UNDO_COMPLETION)
        chat.api.writes.last().exact("PATCH", "$BASE/desk", "rev" to 4, "status" to "open")
        assertEquals(OfferStatus.REOPENED, chat.only.status)
        assertEquals("open", chat.api.data.first("tasks").getString("status"))
        chat.session.confirm(undo)
        chat.session.confirm(done)
        chat.session.refresh()
        assertTrue(chat.only.actions.isEmpty())
        assertEquals(2, chat.api.writes.size)
    }

    @Test fun askedCompletionCanBeReopenedButANewerEditCannotBecomeAnUndo() = runBlocking<Unit> {
        val done = task().put("status", "done").put("asked", true)
        val result = tool("tasks_update", done, obj("id" to "desk", "status" to "done"))
        val chat = ChatFixture(FakeApi(snapshot(tasks = arr(done.duplicate()))))
        chat.api.write = { chat.api.patch(it) }
        chat.load(result)
        assertEquals(listOf(OfferAction.UNDO_COMPLETION), chat.only.actions)
        chat.decide(OfferAction.UNDO_COMPLETION)
        assertEquals(OfferStatus.REOPENED, chat.only.status)
        val later = ChatFixture(FakeApi(snapshot(tasks = arr(done.duplicate().put("rev", 4)))))
        later.load(result)
        assertEquals(OfferStatus.DONE, later.only.status)
        assertTrue(later.only.actions.isEmpty())
    }

    @Test fun undoCannotUseAFresherRevisionEvenWhenTheTitleAndStateMatch() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.api.write = { chat.api.patch(it) }
        chat.load(closeRow())
        chat.decide(OfferAction.MARK_DONE)
        val undo = requireNotNull(chat.session.review(chat.only, OfferAction.UNDO_COMPLETION))
        chat.api.data.first("tasks").put("rev", 5)
        chat.api.bump()
        chat.session.confirm(undo)
        assertEquals(OfferStatus.DONE, chat.only.status)
        assertTrue(chat.only.actions.isEmpty())
        assertEquals(1, chat.api.writes.size)
    }

    @Test fun dismissedOrReplacedReviewsCannotDispatch() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.load(closeRow())
        val initial = chat.only
        val canceled = requireNotNull(chat.session.review(initial, OfferAction.MARK_DONE))
        chat.session.cancel(canceled)
        chat.session.confirm(canceled)
        val replaced = requireNotNull(chat.session.review(initial, OfferAction.MARK_DONE))
        chat.session.refresh()
        assertNull(chat.state.review)
        chat.session.confirm(replaced)
        assertNull(chat.session.review(initial, OfferAction.MARK_DONE))
        assertNull(chat.session.review(chat.only, OfferAction.UNDO_COMPLETION))
        val removed = requireNotNull(chat.session.review(chat.only, OfferAction.KEEP_OPEN))
        chat.session.setReplies(emptyList())
        chat.session.confirm(removed)
        assertTrue(chat.api.writes.isEmpty())
        assertTrue(chat.state.cards.isEmpty())
    }

    @Test fun anIdenticalReplayDeduplicatesButAnAmbiguousOrOlderCardCannotAct() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.load(closeRow(), closeRow().put("tool_call_id", "copy"))
        assertEquals(OfferStatus.PROPOSED, chat.only.status)
        chat.load(closeRow(), closeRow(closing().put("title", "New title")))
        assertEquals(OfferStatus.CHANGED, chat.only.status)
        assertTrue(chat.only.actions.isEmpty())
        val second = closing().put("rev", 5)
        chat.load(closeRow(), closeRow(second))
        assertEquals(2, chat.state.cards.size)
        assertTrue(chat.state.cards.values.all { it.actions.isEmpty() })
        chat.api.data.put("tasks", arr(second))
        chat.api.bump()
        chat.session.refresh()
        assertEquals("closure:desk:5", chat.state.cards.values.single { it.actions.isNotEmpty() }.source.key)
    }

    @Test fun staleOwnershipMissingTargetsAndCapabilitiesBlockWritesBeforeDispatch() = runBlocking<Unit> {
        val edits: List<(org.json.JSONObject) -> Unit> = listOf(
            { it.first("tasks").put("rev", 4) },
            { it.first("tasks").put("title", "Changed") },
            { it.first("tasks").put("who", "bot") },
            { it.first("tasks").put("bot", "research") },
            { it.first("tasks").put("chat", obj("profile" to PROFILE, "session_id" to "other")) },
            { it.first("tasks").getJSONObject("offer").put("at", "2031-03-05T09:00:00Z") },
            { it.first("tasks").getJSONObject("offer").put("text", "A different reason") },
            { it.first("tasks").getJSONObject("offer").put("by", "research") },
            { it.first("tasks").getJSONObject("offer").put("kept", true) },
            { it.first("tasks").put("status", "working") },
            { it.first("tasks").put("read_only", true) },
            { it.put("tasks", arr()) },
            { it.put("tasks", arr(closing(), closing())) },
            { it.put("readOnly", true) },
            { it.put("can_write", false) },
            { it.remove("lists") },
            { it.put("lists", false) },
            { it.getJSONObject("settings").put("enabled", false) },
            { it.put("rev", 19) },
            { it.put("unchanged", true) },
        )
        for (edit in edits) {
            val chat = ChatFixture()
            chat.load(closeRow())
            val review = requireNotNull(chat.session.review(chat.only, OfferAction.MARK_DONE))
            edit(chat.api.data)
            chat.session.confirm(review)
            assertTrue(chat.api.writes.isEmpty())
            assertTrue(chat.only.actions.isEmpty())
            assertFalse(chat.state.busy)
        }
    }

    @Test fun aRejectedWriteShowsTheCurrentTaskAndOnlyAnExplicitNewReviewMayRetry() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.load(closeRow())
        chat.api.write = { obj("success" to false, "error" to "private wording") }
        val rejected = chat.decide(OfferAction.MARK_DONE)
        assertEquals(OfferStatus.PROPOSED, chat.only.status)
        assertTrue(chat.only.notice.orEmpty().contains("still open"))
        assertFalse(chat.only.notice.orEmpty().contains("private wording"))
        chat.session.confirm(rejected)
        assertEquals(1, chat.api.writes.size)
        chat.api.write = { chat.api.patch(it) }
        chat.decide(OfferAction.MARK_DONE)
        assertEquals(OfferStatus.DONE, chat.only.status)
        assertEquals(2, chat.api.writes.size)
    }

    @Test fun conflictBodyAndAnAlreadyCompletedTaskAreNotOurUndoProof() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.load(closeRow())
        chat.api.write = {
            val other = task(rev = 6).put("status", "done")
            chat.api.data.put("tasks", arr(other))
            chat.api.bump()
            obj("detail" to obj("task" to other))
        }
        chat.decide(OfferAction.MARK_DONE)
        assertEquals(OfferStatus.DONE, chat.only.status)
        assertTrue(chat.only.actions.isEmpty())
        assertTrue(chat.only.notice.orEmpty().contains("declined"))
    }

    @Test fun aLostResponseAndUnchangedReadCannotBeResubmitted() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.load(closeRow())
        chat.api.write = { error("fictional transport detail") }
        val token = chat.decide(OfferAction.MARK_DONE)
        repeat(2) { chat.session.refresh() }
        assertEquals(OfferStatus.UNCONFIRMED, chat.only.status)
        assertTrue(chat.only.notice.orEmpty().contains("still shows this open"))
        assertFalse(chat.only.notice.orEmpty().contains("transport detail"))
        assertTrue(chat.only.actions.isEmpty())
        chat.session.confirm(token)
        assertEquals(1, chat.api.writes.size)
        // A late commit is reflected, but a missing PATCH acknowledgement did not prove its revision.
        chat.api.patch(chat.api.writes.single())
        chat.session.refresh()
        assertEquals(OfferStatus.DONE, chat.only.status)
        assertTrue(chat.only.actions.isEmpty())
    }

    @Test fun aBadAcknowledgementNeverEnablesUndoEvenIfTheChangeLanded() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.load(closeRow())
        chat.api.write = { chat.api.patch(it).put("id", "other-task") }
        chat.decide(OfferAction.MARK_DONE)
        assertEquals(OfferStatus.UNCONFIRMED, chat.only.status)
        chat.session.refresh()
        assertEquals(OfferStatus.DONE, chat.only.status)
        assertTrue(chat.only.actions.isEmpty())
    }

    @Test fun anUnexpectedSecondTaskEditCannotBecomeAProofForUndo() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.load(closeRow())
        chat.api.write = {
            chat.api.patch(it)
            chat.api.data.first("tasks").put("due", "2031-04-08").put("edited", true).duplicate()
        }
        chat.decide(OfferAction.MARK_DONE)
        chat.session.refresh()
        assertEquals(OfferStatus.UNCONFIRMED, chat.only.status)
        assertTrue(chat.only.actions.isEmpty())
        assertTrue(chat.only.notice.orEmpty().contains("Tasks shows this done"))
        assertEquals(1, chat.api.writes.size)
    }

    @Test fun lostVerificationReadIsRepairedByReadOnlyRefresh() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.load(closeRow())
        chat.api.beforeRead = { if (it == 3) error("Connection interrupted") }
        chat.api.write = { chat.api.patch(it) }
        chat.decide(OfferAction.MARK_DONE)
        assertEquals(OfferStatus.UNCONFIRMED, chat.only.status)
        assertTrue(chat.only.actions.isEmpty())
        chat.session.refresh()
        assertEquals(OfferStatus.DONE, chat.only.status)
        assertEquals(listOf(OfferAction.UNDO_COMPLETION), chat.only.actions)
        assertEquals(1, chat.api.writes.size)
    }

    @Test fun aFailedPreflightDoesNotSendAndDoesNotExposeTheException() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.load(closeRow())
        chat.api.beforeRead = { if (it == 2) error("private exception") }
        chat.decide(OfferAction.MARK_DONE)
        assertEquals(OfferStatus.UNAVAILABLE, chat.only.status)
        assertTrue(chat.api.writes.isEmpty())
        assertTrue(chat.only.notice.orEmpty().contains("No change was sent"))
        assertFalse(chat.only.notice.orEmpty().contains("private"))
        chat.session.refresh()
        assertEquals(OfferStatus.PROPOSED, chat.only.status)
    }

    @Test fun foregroundAccountProfileConnectionAndGenerationAreCheckedAfterSuspension() = runBlocking<Unit> {
        val changes: List<(ChatFixture) -> Unit> = listOf(
            { it.api.accountId = "other-studio" },
            { it.api.profile = "research" },
            { it.connection = it.connection?.copy(generation = 5) },
            { it.connection = it.connection?.copy(connected = false) },
            { it.connection = it.connection?.copy(active = false) },
            { it.connection = it.connection?.copy(writable = false) },
            { it.connection = it.connection?.copy(scope = studioScope.copy(sessionId = "other")) },
            { it.connection = it.connection?.copy(api = FakeApi()) },
            { it.connection = null },
            { it.session.setReplies(emptyList()) },
            { it.session.close() },
        )
        for (change in changes) {
            val chat = ChatFixture()
            chat.load(closeRow())
            chat.api.beforeRead = { if (it == 2) change(chat) }
            chat.decide(OfferAction.MARK_DONE)
            assertTrue(chat.api.writes.isEmpty())
            assertFalse(chat.state.busy)
            assertNull(chat.state.review)
        }
    }

    @Test fun offlineAndReadOnlyHaveNoWriteRoutesOrPendingReplay() = runBlocking<Unit> {
        val chat = ChatFixture()
        val live = requireNotNull(chat.connection)
        chat.connection = live.copy(connected = false)
        chat.load(closeRow())
        assertEquals(0, chat.api.reads)
        assertTrue(chat.only.actions.isEmpty())
        chat.connection = live.copy(writable = false)
        chat.session.refresh()
        assertEquals(1, chat.api.reads)
        assertTrue(chat.only.actions.isEmpty())
        chat.connection = live
        chat.session.refresh()
        val review = requireNotNull(chat.session.review(chat.only, OfferAction.MARK_DONE))
        chat.connection = live.copy(generation = 1)
        chat.session.confirm(review)
        chat.session.refresh()
        chat.session.confirm(review)
        assertTrue(chat.api.writes.isEmpty())
        assertEquals(OfferStatus.PROPOSED, chat.only.status)
    }

    @Test fun duplicateTapsDoNotEnqueueBehindAnInFlightRequest() = runBlocking<Unit> {
        withTimeout(5_000) {
            val chat = ChatFixture()
            chat.load(closeRow())
            val started = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            chat.api.write = { call -> started.complete(Unit); release.await(); chat.api.patch(call) }
            val token = requireNotNull(chat.session.review(chat.only, OfferAction.MARK_DONE))
            val first = launch { chat.session.confirm(token) }
            started.await()
            assertTrue(chat.state.busy)
            assertEquals(OfferStatus.PROPOSED, chat.only.status)
            chat.session.confirm(token)
            assertNull(chat.session.review(chat.only, OfferAction.MARK_DONE))
            release.complete(Unit)
            first.join()
            assertEquals(OfferStatus.DONE, chat.only.status)
            assertEquals(1, chat.api.writes.size)
        }
    }

    @Test fun cancellationAfterDispatchIsAmbiguousAndNeverReplayed() = runBlocking<Unit> {
        val chat = ChatFixture()
        chat.load(closeRow())
        chat.api.write = { throw CancellationException("Simulated cancellation") }
        val review = requireNotNull(chat.session.review(chat.only, OfferAction.MARK_DONE))
        var canceled = false
        try { chat.session.confirm(review) } catch (_: CancellationException) { canceled = true }
        assertTrue(canceled)
        assertFalse(chat.state.busy)
        assertEquals(OfferStatus.UNCONFIRMED, chat.only.status)
        chat.session.refresh()
        chat.session.confirm(review)
        assertEquals(1, chat.api.writes.size)
    }
}
