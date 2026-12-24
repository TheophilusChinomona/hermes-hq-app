package com.hqbot.android.communications

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class CommunicationDemoTest {
    private val CommunicationDemo.rows get() = session.state.value.cards

    @Test fun commandsRequireDemoModeAndMatchAWholeCommand() {
        for (sample in CommunicationSample.entries) {
            assertEquals(sample, CommunicationSample.match(" " + sample.trigger.uppercase() + " ", true))
            assertNull(CommunicationSample.match(sample.trigger, false))
            assertNull(CommunicationSample.match(sample.trigger + " extra", true))
        }
        assertEquals(listOf(CommunicationKind.DRAFT, CommunicationKind.ASK, CommunicationKind.ALERT,
            CommunicationKind.ALERT, CommunicationKind.ALERT), CommunicationDemo().rows.map { it.card.kind })
    }

    @Test fun m66AmendReplaceDiscardAndSubmitTheCurrentVersionOnlyOnce() = runBlocking {
        val demo = CommunicationDemo(CommunicationSample.DRAFT)
        val session = demo.session
        val old = demo.rows.single()
        val edit = old.choices.first()
        assertTrue(session.select(old.card, edit))
        session.edit(old.card, edit, "Earlier wording")
        val invalidated = requireNotNull(session.review(old.card))
        demo.reviseDraft()
        session.confirm(invalidated)
        val (replaced, current) = demo.rows
        assertEquals(CommunicationStatus.REPLACED, replaced.status)
        assertTrue(replaced.choices.isEmpty())
        assertTrue(replaced.canDismiss)
        session.dismiss(replaced.card)
        assertEquals(CommunicationStatus.DISMISSED, demo.rows.first().status)
        assertEquals(0, demo.state.value.attempts)
        assertTrue(session.select(current.card, current.choices.first()))
        val fresh = demo.rows.last()
        assertFalse(fresh.entry.contains("Earlier wording"))
        session.edit(fresh.card, fresh.choices.first(), "Thursday at four.")
        val review = requireNotNull(session.review(fresh.card))
        session.confirm(review)
        session.confirm(review)
        demo.reopen()
        assertEquals(CommunicationStatus.DISMISSED, demo.rows.first().status)
        assertEquals(CommunicationStatus.ACCEPTED, demo.rows.last().status)
        assertEquals("Thursday at four.", demo.rows.last().receipt?.reviewedBody)
        assertEquals(1, demo.state.value.attempts)
        assertEquals(1, demo.state.value.accepted)
    }

    @Test fun m66ExplicitSkipPostsOneDeclineAndReadOnlyInvalidatesAReview() = runBlocking {
        val demo = CommunicationDemo(CommunicationSample.DRAFT)
        val row = demo.rows.single()
        val skip = row.choices.single { it.action == CommunicationAction.DECLINE }
        assertTrue(demo.session.select(row.card, skip))
        val stale = requireNotNull(demo.session.review(row.card))
        demo.readOnly(true)
        demo.session.confirm(stale)
        assertTrue(demo.rows.single().choices.isEmpty())
        assertEquals(0, demo.state.value.attempts)
        demo.readOnly(false)
        demo.session.confirm(requireNotNull(demo.session.review(row.card)))
        demo.reopen()
        assertEquals(CommunicationStatus.DECLINED, demo.rows.single().status)
        assertEquals(1, demo.state.value.attempts)
    }

    @Test fun m67SwitchPreparedAnswerToCustomAndRestoreOnlyThisCardsSelection() = runBlocking {
        val demo = CommunicationDemo(CommunicationSample.ASK)
        val session = demo.session
        val row = demo.rows.single()
        val (first, second, ordinary, custom) = row.choices
        assertTrue(second.recommended)
        assertEquals(CommunicationAction.CHOICE, ordinary.action)
        assertTrue(session.select(row.card, first))
        session.edit(row.card, first, "How about ten?")
        assertTrue(session.select(row.card, custom))
        assertEquals("", demo.rows.single().entry)
        session.edit(row.card, custom, "Let’s meet next week.")
        assertTrue(session.select(row.card, first))
        assertEquals("How about ten?", demo.rows.single().entry)
        assertTrue(session.select(row.card, custom))
        demo.reopen()
        val resumed = demo.rows.single()
        assertEquals(CommunicationAction.OTHER, resumed.selection?.action)
        assertEquals("Let’s meet next week.", resumed.entry)
        assertEquals(0, demo.state.value.attempts)
        val review = requireNotNull(session.review(resumed.card))
        session.confirm(review)
        demo.reopen()
        assertEquals("Let’s meet next week.", demo.rows.single().receipt?.reviewedBody)
        assertTrue(demo.rows.single().choices.isEmpty())
        assertEquals(1, demo.state.value.attempts)
    }

    @Test fun m67PrivateEntriesCannotBeStagedOrSubmittedAndDismissalStaysLocal() {
        val demo = CommunicationDemo(CommunicationSample.ASK)
        val row = demo.rows.single()
        val custom = row.choices.last()
        assertTrue(demo.session.select(row.card, custom))
        demo.session.edit(row.card, custom, "password: fictional")
        assertFalse(demo.rows.single().entry.contains("fictional"))
        assertTrue(demo.rows.single().inputError)
        assertNull(demo.session.review(row.card))
        demo.session.dismiss(row.card)
        demo.reopen()
        assertEquals(CommunicationStatus.DISMISSED, demo.rows.single().status)
        assertEquals(0, demo.state.value.attempts)
    }

    @Test fun m68OriginalAndThreadArePreservedAndOnlyTheRefusedReplyCanBeRetried() = runBlocking {
        val demo = CommunicationDemo(CommunicationSample.ALERTS)
        val (first, second, last) = demo.rows
        assertTrue(first.card.content.original.contains("lighting plan"))
        assertEquals("lighting-9", first.card.destination?.thread)
        assertEquals("paint-7", second.card.destination?.thread)
        assertEquals(1, second.card.content.thread.size)
        assertEquals(CommunicationStatus.READ_ONLY, last.status)
        val session = demo.session
        assertTrue(session.select(second.card, second.choices.single()))
        val staged = demo.rows[1].entry
        assertTrue(session.select(first.card, first.choices.single()))
        session.edit(first.card, first.choices.single(), "I can review the plan today.")
        demo.nextAttempt(CommunicationDemoFault.REFUSE)
        session.confirm(requireNotNull(session.review(first.card)))
        assertEquals(CommunicationStatus.REFUSED, demo.rows.first().status)
        assertEquals(1, demo.state.value.attempts)
        assertEquals(0, demo.state.value.accepted)
        session.confirm(requireNotNull(session.review(first.card)))
        demo.reopen()
        assertEquals(CommunicationStatus.ACCEPTED, demo.rows.first().status)
        assertEquals(CommunicationStatus.OPEN, demo.rows[1].status)
        assertEquals(staged, demo.rows[1].entry)
        assertEquals(CommunicationStatus.READ_ONLY, demo.rows.last().status)
        assertEquals(2, demo.state.value.attempts)
        assertEquals(1, demo.state.value.accepted)
    }

    @Test fun m68LostReceiptIsNeverRetriedAndAReopenFindsTheSimulatedAcceptance() = runBlocking {
        val demo = CommunicationDemo(CommunicationSample.ALERTS)
        val row = demo.rows[1]
        assertTrue(demo.session.select(row.card, row.choices.single()))
        demo.nextAttempt(CommunicationDemoFault.LOSE_RECEIPT)
        val review = requireNotNull(demo.session.review(row.card))
        demo.session.confirm(review)
        assertEquals(CommunicationStatus.UNCONFIRMED, demo.rows[1].status)
        assertNull(demo.session.review(row.card))
        demo.session.confirm(review)
        demo.reopen()
        assertEquals(CommunicationStatus.ACCEPTED, demo.rows[1].status)
        assertEquals(1, demo.state.value.attempts)
    }
}
