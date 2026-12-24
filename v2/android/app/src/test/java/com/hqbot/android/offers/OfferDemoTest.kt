package com.hqbot.android.offers

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OfferDemoTest {
    @Test fun twoRevisionsAndTwoCloseRequestsStayIndependentInOneConversation() = runBlocking<Unit> {
        val demo = OfferDemo()
        val session = OfferSession(demo.scope, demo::connection)
        suspend fun read() {
            session.setReplies(demo.state.value.replies)
            session.refresh()
        }
        fun card(id: String) = session.state.value.cards.values.single { it.source.id == id }
        suspend fun decide(id: String, action: OfferAction) {
            val review = requireNotNull(session.review(card(id), action))
            session.confirm(review)
            session.confirm(review)
        }

        read()
        assertEquals(4, session.state.value.cards.size)
        assertTrue(session.state.value.cards.values.all { it.status == OfferStatus.PROPOSED })
        var draft = "Keep the rehearsal short."
        assertTrue(session.insertChange(card("fit-plan"), "Try the smaller trial class.") {
            draft = it.appendTo(draft)
            true
        })
        demo.showRevision(OfferKind.PLAN)
        demo.showRevision(OfferKind.LIST)
        read()
        assertEquals("Keep the rehearsal short.\n\nTry the smaller trial class.", draft)
        assertEquals(OfferStatus.MISSING, card("tour").status)
        assertEquals(OfferStatus.MISSING, card("fit-plan").status)
        assertTrue(card("fit-revised").canRequestChange)
        decide("tour-revised", OfferAction.ACCEPT)
        decide("fit-revised", OfferAction.ACCEPT)
        assertEquals(OfferStatus.ACCEPTED, card("tour-revised").status)
        assertEquals(OfferStatus.ACCEPTED, card("fit-revised").status)
        val lines = demo.state.value.sharedItems
        assertEquals(2, lines.count { it.contains("Weekend studio tours") })
        assertEquals(3, lines.count { it.contains("Open the new studio") })
        assertEquals(1, lines.count { it.contains("Invite two neighbors") })
        assertFalse(lines.any { it.contains("Order the workshop stools") })

        decide("sign", OfferAction.KEEP_OPEN)
        assertEquals(OfferStatus.KEPT_OPEN, card("sign").status)
        decide("desk", OfferAction.MARK_DONE)
        assertEquals(OfferStatus.DONE, card("desk").status)
        decide("desk", OfferAction.UNDO_COMPLETION)
        assertEquals(OfferStatus.REOPENED, card("desk").status)
        assertEquals(OfferStatus.KEPT_OPEN, card("sign").status)
        decide("fit-revised", OfferAction.UNDO_ACCEPTANCE)
        assertEquals(OfferStatus.UNDONE, card("fit-revised").status)
        decide("tour-revised", OfferAction.UNDO_ACCEPTANCE)
        assertEquals(2, demo.state.value.sharedItems.size)
        assertEquals(OfferStatus.UNDONE, card("tour-revised").status)
        session.close()
        assertTrue(session.state.value.cards.isEmpty())
    }

    @Test fun simulatedRejectionLossAndDisconnectNeverDuplicateChanges() = runBlocking<Unit> {
        val demo = OfferDemo()
        val session = OfferSession(demo.scope, demo::connection)
        session.setReplies(demo.state.value.replies)
        session.refresh()
        fun card(id: String) = session.state.value.cards.values.single { it.source.id == id }
        val old = requireNotNull(session.review(card("desk"), OfferAction.MARK_DONE))
        demo.setConnected(false)
        demo.setConnected(true)
        session.confirm(old)
        assertEquals(OfferStatus.UNAVAILABLE, card("desk").status)
        session.refresh()
        assertEquals(OfferStatus.PROPOSED, card("desk").status)
        demo.nextWrite(OfferDemoFault.REJECT)
        session.confirm(requireNotNull(session.review(card("desk"), OfferAction.MARK_DONE)))
        assertEquals(OfferStatus.PROPOSED, card("desk").status)
        assertTrue(demo.state.value.sharedItems.any { it.startsWith("Measure") && it.endsWith("Open") })
        demo.nextWrite(OfferDemoFault.LOSE_ANSWER)
        val lost = requireNotNull(session.review(card("tour"), OfferAction.ACCEPT))
        session.confirm(lost)
        session.confirm(lost)
        session.refresh()
        assertEquals(OfferStatus.ACCEPTED, card("tour").status)
        assertTrue(OfferAction.ACCEPT !in card("tour").actions)
        assertEquals(2, demo.state.value.sharedItems.count { it.contains("Studio tours") })
    }

    @Test fun demoModeNeverForwardsReadsOrAnswersToAParentClient() = runBlocking<Unit> {
        val parent = FakeApi().apply { demo = true }
        val scope = studioScope.copy(demo = true)
        val session = OfferSession(scope, { OfferConnection(parent, scope, connected = true, writable = true) })
        session.setReplies(OfferParser(scope).history(closeRow()))
        session.refresh()
        assertTrue(parent.requests.isEmpty())
        assertTrue(session.state.value.cards.values.single().actions.isEmpty())
    }
}
