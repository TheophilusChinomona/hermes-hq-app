package com.hqbot.android.suggestions

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SuggestionDemoTest {
    @Test fun fictionalChatSupportsOfflineUndoStartElsewhereAndLocalStartWithoutTouchingItsDraft() = runBlocking<Unit> {
        val demo = SuggestionDemo()
        assertEquals(listOf("otto", "herald", "ivy", "wren", "juno"), demo.profiles)
        val deck = demo.deck
        val session = SuggestionSession(demo.scope, demo.store, demo::connection)
        fun bind() = session.setReplies(listOf(deck))
        bind()
        session.announceCards()
        session.refresh()
        val (first, second, third, fourth) = deck.tasks
        assertEquals(4, session.state.value.pending.size)
        demo.setConnected(false)
        bind()
        session.hide(deck, first)
        assertEquals(3, session.state.value.pending.size)
        assertTrue(demo.state.value.shared.isEmpty())
        session.undo(deck, first)
        assertEquals(4, session.state.value.pending.size)
        session.hide(deck, second)
        demo.changeElsewhere(second.id, SuggestionStatus.STARTED)
        demo.setConnected(true)
        bind()
        session.refresh()
        assertEquals(SuggestionStatus.STARTED, session.state.value.items[1].status)
        assertNull(session.review(deck, second))
        val review = requireNotNull(session.review(deck, first))
        var draft = "Keep the afternoon free."
        assertTrue(session.draft(review) { draft = it.appendTo(draft); true })
        session.confirm(review)
        assertTrue(demo.state.value.sentTitles.isEmpty())
        session.confirm(requireNotNull(session.review(deck, third)))
        assertEquals(listOf(third.title), demo.state.value.sentTitles)
        assertEquals("Keep the afternoon free.\n\nWhat would you do for “${first.title}”?", draft)
        session.hide(deck, fourth)
        assertEquals(fourth.id, session.state.value.undoId)
        demo.changeElsewhere(fourth.id, SuggestionStatus.PENDING)
        session.refresh()
        assertEquals(listOf(first, fourth), session.state.value.pending.map { it.task })
        demo.setReadOnly(true)
        bind()
        assertFalse(session.state.value.canChange)
        session.hide(deck, first)
        assertEquals(SuggestionStatus.PENDING, session.state.value.items.first().status)
    }

    @Test fun aDemoBindingCannotForwardAnythingIntoAnotherApi() = runBlocking<Unit> {
        val demo = SuggestionDemo()
        val transport = StudioApi(accountId = demo.accountId, profile = demo.profile, demo = true)
        val wrong = demo.connection().copy(api = transport)
        val session = SuggestionSession(demo.scope, demo.store, { wrong })
        session.setReplies(listOf(demo.deck))
        session.announceCards()
        session.refresh()
        assertNull(session.state.value.deck)
        assertTrue(transport.requests.isEmpty())
        assertTrue(transport.prompts.isEmpty())
    }
}
