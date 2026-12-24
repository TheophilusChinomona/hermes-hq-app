package com.hqbot.android.offers

import com.hqbot.android.Bubble
import com.hqbot.android.ChatSnapshot
import com.hqbot.android.GatewayEvent
import com.hqbot.android.ThreadRef
import com.hqbot.android.WorkReplies
import com.hqbot.android.cache
import com.hqbot.android.consume
import com.hqbot.android.latestOffers
import com.hqbot.android.work.WorkDemo
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class ChatWorkTest {
    private val thread = ThreadRef(PROFILE, CHAT, "Studio")
    private val final = obj("role" to "assistant", "id" to "receipt", "text" to "Ready.")
    private val user = obj("role" to "user", "text" to "Start again")
    private val listCall = start("tasks_offer", obj("list" to "Studio tours"), "list-call")
    private val blank get() = ChatSnapshot(thread, CHAT, work = WorkReplies(studioScope))

    @Test fun theSettledAssistantOwnsTheResultAndNoRawWorkIsCached() {
        val items = Bubble.history(obj("messages" to arr(user, listCall, listRow(), final)), studioScope)
        assertEquals(listOf("user", "assistant"), items.map { it.role })
        assertEquals("tour", items.last().workOffers.single().id)
        assertTrue(items.last().protectedTurn)
        val restored = blank.copy(rows = items).cache().toString()
        assertFalse("walk-through" in restored || "tasks_offer" in restored)
    }

    @Test fun differentChatsAndUnsettledOrHiddenRowsCannotOwnDecisions() {
        for (answer in listOf(listRow(listOffer().put("session_id", "sibling")),
            listRow().put("display_kind", "hidden"), listRow().put("model_only", true))) {
            val items = Bubble.history(obj("messages" to arr(listCall, answer, final)), studioScope)
            assertTrue(items.flatMap { it.workOffers }.isEmpty())
        }
        val unrelated = Bubble.history(obj("messages" to arr(listCall, listRow(), user, final)), studioScope)
        assertTrue(unrelated.flatMap { it.workOffers }.isEmpty())
    }

    @Test fun liveStartAndEndPairByToolIdAndReplayDoesNotDrainThePreviousSnapshot() {
        val start = GatewayEvent("tool.start", CHAT,
            obj("tool_id" to "list-call", "name" to "tasks_offer", "args" to obj("list" to "Studio tours")), 1)
        val reply = GatewayEvent("tool.complete", CHAT,
            obj("tool_id" to "list-call", "result" to listRow().get("result")), 2)
        val end = GatewayEvent("message.complete", CHAT, obj("text" to "Ready.", "run_id" to "receipt"), 3)
        val begun = blank.consume(start)
        val waiting = begun.consume(reply)
        assertTrue(waiting.rows.isEmpty())
        val settled = waiting.consume(end)
        assertEquals("tour", settled.rows.single().workOffers.single().id)
        assertSame(settled, settled.consume(end))
        assertEquals(settled.rows.single().workOffers, begun.consume(reply).consume(end).rows.single().workOffers)
        assertTrue(waiting.consume(GatewayEvent("turn.interrupted", CHAT, obj())).consume(end).rows.single().workOffers.isEmpty())
    }

    @Test fun repeatedResultsOnlyRenderOnTheLastAssistantRow() {
        val rows = Bubble.history(obj("messages" to arr(listRow(), final, user, listRow(), final.duplicate().put("id", "again"))), studioScope)
        assertEquals(setOf("again"), rows.latestOffers(studioScope).keys)
        assertTrue(rows.latestOffers(studioScope.copy(sessionId = "elsewhere")).isEmpty())
    }

    @Test fun sharedSampleBoardSupportsListPlanAndClosureWithUndo() = runBlocking<Unit> {
        for (command in listOf("/list", "/plan", "/done")) {
            val work = WorkDemo.forAccount("sample-actions-" + command.drop(1), PROFILE)
            val reply = work.suggest(CHAT, command).single()
            val initial = work.request(BASE)
            val connection = OfferConnection(work, reply.scope, true, true)
            val session = OfferSession(reply.scope, { connection })
            session.setReplies(listOf(reply))
            session.refresh()
            fun state() = session.state.value.cards.values.single()
            val done = command == "/done"
            assertEquals(command + state().notice, OfferStatus.PROPOSED, state().status)
            val decision = checkNotNull(session.review(state(), if (done) OfferAction.MARK_DONE else OfferAction.ACCEPT))
            assertEquals(initial.toString(), work.request(BASE).toString())
            session.confirm(decision)
            assertEquals(command + state().notice, if (done) OfferStatus.DONE else OfferStatus.ACCEPTED, state().status)
            val accepted = work.request(BASE)
            if (!done) assertEquals(initial.getJSONArray("tasks").length() + 2, accepted.getJSONArray("tasks").length())
            if (command == "/list") assertNotNull(state().destination.sectionId)
            if (command == "/plan") assertNotNull(state().destination.goalId)
            session.confirm(checkNotNull(session.review(state(),
                if (done) OfferAction.UNDO_COMPLETION else OfferAction.UNDO_ACCEPTANCE)))
            assertEquals(command + state().notice, if (done) OfferStatus.REOPENED else OfferStatus.UNDONE, state().status)
            assertEquals(initial.getJSONArray("tasks").length(), work.request(BASE).getJSONArray("tasks").length())
            session.close()
        }
    }
}
