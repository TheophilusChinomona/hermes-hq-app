package com.hqbot.android.compare

import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

private class ComparisonFakeApi : HqApi {
    override var accountId = "fictional"
    override var profile = "Ivy"
    override val profiles = listOf("Ivy", "Wren")
    override var demo = false
    val reads = mutableListOf<Triple<String, String, String>>()
    var response: () -> JSONObject = { JSONObject() }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        assertNull(body)
        assertEquals("GET", method)
        assertEquals("/api/plugins/hermes-hq-push/status", path)
        reads += Triple(path, method, profile)
        return response()
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject = throw AssertionError("No RPC")
    override suspend fun download(path: String, profile: String): ByteArray = throw AssertionError("No download")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("No upload")
}

class ComparisonScopeTest {
    private val now = 1_900_000_000_000L

    @Test fun statusReadIsNarrowAndProfileBound() = runBlocking {
        val api = ComparisonFakeApi()
        api.response = {
            JSONObject().put("shoppingCards", true).put("shoppingCardsShown", true)
                .put("travelCards", true).put("travelCardsShown", false)
        }
        assertEquals(CardSupport(Support.READY, Support.UNCONFIRMED), checkCardSupport(api))
        assertEquals(listOf(Triple("/api/plugins/hermes-hq-push/status", "GET", "Ivy")), api.reads)
        api.response = { JSONObject().put("shoppingCards", false).put("travelCards", "true") }
        assertEquals(CardSupport(Support.OFF, Support.UNKNOWN), checkCardSupport(api))
        api.response = { api.profile = "Wren"; JSONObject().put("travelCards", true) }
        assertNull(checkCardSupport(api))
        api.response = { throw IllegalStateException("Fictional unavailable service") }
        assertNull(checkCardSupport(api))
    }

    @Test fun noReadsInDemoOrWithoutAnAccountAndCancellationPropagates() = runBlocking {
        val api = ComparisonFakeApi()
        api.demo = true
        assertNull(checkCardSupport(api))
        api.demo = false
        api.accountId = ""
        assertNull(checkCardSupport(api))
        assertTrue(api.reads.isEmpty())
        api.accountId = "fictional"
        api.response = { throw CancellationException("Left page") }
        try {
            checkCardSupport(api)
            fail("Cancellation must reach the caller")
        } catch (_: CancellationException) {
            assertEquals(1, api.reads.size)
        }
    }

    @Test fun navigationCannotCrossChatsProfilesAccountsOrDemo() {
        val api = ComparisonFakeApi()
        val card = ComparisonSamples.card("shopping", now)
        val session = ComparisonSession({ api }, listOf(card))
        val other = ComparisonSession({ api }, listOf(card))
        val id = card.optionIds[0]
        val target = requireNotNull(session.destination(card, id))
        assertEquals("shopping", target.route)
        assertEquals(id, target.optionId)
        assertEquals(card, session.resolve(target))
        assertNull(other.resolve(target))
        assertNull(session.destination(card, "payments"))
        val proposal = requireNotNull(session.read().propose(card, id, Ask.PRICE, now))
        val drafts = mutableListOf<String>()
        assertFalse(other.accept(proposal, now) { drafts.add(it) })
        api.profile = "Wren"
        assertNull(session.resolve(target))
        assertFalse(session.accept(proposal, now) { drafts.add(it) })
        api.profile = "Ivy"
        api.accountId = "other"
        assertFalse(session.accept(proposal, now) { drafts.add(it) })
        api.accountId = "fictional"
        api.demo = true
        assertFalse(session.accept(proposal, now) { drafts.add(it) })
        api.demo = false
        session.close()
        assertFalse(session.accept(proposal, now) { drafts.add(it) })
        assertTrue(drafts.isEmpty())
        assertTrue(api.reads.isEmpty())
    }

    @Test fun refusalAndInterruptedComposerLeaveTheProposalAvailableForReview() {
        val api = ComparisonFakeApi()
        val card = ComparisonSamples.card("orders", now)
        val session = ComparisonSession({ api }, listOf(card))
        fun review() = session.read().propose(card, card.optionIds.first(), Ask.ORDER, now)
        val original = requireNotNull(review())
        assertFalse(session.accept(original, now) { false })
        assertNotNull(review())
        assertTrue(runCatching { session.accept(original, now) { error("composer closed") } }.isFailure)
        val retry = requireNotNull(review())
        assertTrue(session.accept(retry, now) { it.isNotBlank() })
        assertFalse(session.accept(retry, now) { error("duplicate insertion") })
        assertNull(review())
        assertTrue(api.reads.isEmpty())
    }

    @Test fun aConsumedHandoffCannotReenterAndNoNetworkOperationIsNeeded() {
        val api = ComparisonFakeApi().apply { demo = true }
        val card = ComparisonSamples.card("orders", now)
        val session = ComparisonSession({ api }, listOf(card))
        val proposal = requireNotNull(session.read().propose(card, card.optionIds[0], Ask.ORDER, now))
        val drafts = mutableListOf<String>()
        assertTrue(session.accept(proposal, now) { text ->
            drafts.add(text)
            assertFalse(session.accept(proposal, now) { drafts.add(it) })
            true
        })
        assertEquals(1, drafts.size)
        assertTrue(drafts.single().startsWith("Fictional example only."))
        assertFalse(drafts.single().contains("[Hermes HQ"))
        assertTrue(api.reads.isEmpty())
        session.refresh(emptyList())
        assertNull(session.destination(card))
        session.refresh(listOf(card))
        assertEquals(OrderStatus.DRAFTED, session.read().orderStatus(card, now))
    }

    @Test fun filtersUseSuppliedFactsAndPricesWithTheSameUnit() {
        val packs = ComparisonSamples.card("shopping", now).content
        assertEquals("Wick 20 L day pack", packs.results("rain cover", setOf(Filter.STOCK_ALERT), Sort.PRICE).single().title)
        assertEquals(2, packs.results("", setOf(Filter.AVAILABLE), Sort.RATING).size)
        assertEquals(setOf(Filter.STOCK_ALERT), setOf(Filter.AVAILABLE).toggle(Filter.STOCK_ALERT))
        val flights = ComparisonSamples.card("flights", now).content
        val connection = flights.results("QXC bag", setOf(Filter.CONNECTION), Sort.PRICE).single()
        val leg = connection.kind as Kind.Flight
        assertEquals(1, leg.stops)
        assertEquals(2, leg.segments.size)
        assertTrue(leg.segments.first().layover.contains("55 min"))
        assertEquals(2, flights.results("", setOf(Filter.NONSTOP), Sort.STOPS).size)
        assertTrue(flights.results("notpresent", emptySet(), Sort.ORIGINAL).isEmpty())
        val hotels = ComparisonSamples.card("hotels", now).content
        assertEquals(2, hotels.results("", setOf(Filter.FLEXIBLE), Sort.NIGHT).size)
        assertEquals("Cinder House", hotels.results("", emptySet(), Sort.TOTAL).first().title)
        val first = hotels.items.first()
        val mixed = hotels.copy(items = hotels.items.drop(1) + first.copy(quote = first.quote.copy(currency = "EUR")))
        assertFalse(Sort.TOTAL in mixed.sorts())
        assertFalse(Sort.NIGHT in mixed.sorts())
        assertEquals(mixed.items, mixed.results("", emptySet(), Sort.TOTAL))
        val here = requireNotNull((first.kind as Kind.Hotel).coordinates)
        val others = nearbyHotels(hotels, first, here)
        assertEquals(2, others.size)
        assertTrue(others.first().km < others.last().km)
        assertEquals("southwest", others.first().direction)
    }
    @Test fun aProviderRequiresItsOwnConsentAndAOneUseReview() {
        val api = ComparisonFakeApi()
        val card = ComparisonSamples.card("orders", now, 3)
        val session = ComparisonSession({ api }, listOf(card))
        fun choose(ask: Ask) = requireNotNull(session.read().propose(card, card.optionIds.single(), ask, now))
        var attempts = 0
        var accept = false
        val sender = ComparisonSender("Ivy", "Sample", emptySet()) { p, action, consent ->
            assertTrue(consent)
            assertEquals(Ask.ORDER, p.ask)
            assertEquals("Link", action.approval?.provider)
            attempts++
            accept
        }
        fun review(proposal: Proposal) = DirectReview(proposal, requireNotNull(proposal.action()), sender, session, now)
        val first = review(choose(Ask.ORDER))
        assertFalse(first.confirm(sender, false, now))
        assertFalse(first.confirm(null, true, now))
        assertFalse(review(choose(Ask.CANCEL)).confirm(sender, true, now))
        assertEquals(0, attempts)
        assertFalse(first.confirm(sender, true, now))
        accept = true
        assertFalse(first.confirm(sender, true, now))
        assertFalse(first.current(sender, now))
        assertEquals(1, attempts)
        val retry = review(choose(Ask.ORDER))
        val companion = review(choose(Ask.ORDER))
        assertTrue(retry.confirm(sender, true, now))
        assertFalse(retry.confirm(sender, true, now))
        assertFalse(companion.confirm(sender, true, now))
        assertEquals(2, attempts)
        assertEquals(OrderStatus.PENDING, session.read().orderStatus(card, now))
        assertTrue(api.reads.isEmpty())
    }

    @Test fun aNewConnectionEvenToTheSameAccountBotOrSessionInvalidatesTheDialog() {
        val original = ComparisonFakeApi()
        var api = original
        val card = ComparisonSamples.card("flights", now)
        val session = ComparisonSession({ api }, listOf(card))
        val other = ComparisonSession({ api }, listOf(card))
        val sender = ComparisonSender("Ivy", "Sample", emptySet()) { _, _, _ -> error("stale review") }
        val rebound = ComparisonSender("Ivy", "Sample", emptySet(), sender.submit)
        fun proposal() = requireNotNull(session.read().propose(card, card.optionIds.first(), Ask.BOOK, now))
        val p = proposal()
        val review = DirectReview(p, p.action()!!, sender, session, now)
        assertTrue(review.current(sender, now))
        assertFalse(review.confirm(sender, false, now + REVIEW_LIFETIME_MS))
        assertFalse(review.confirm(sender, false, now - 1))
        assertFalse(review.confirm(rebound, false, now))
        assertFalse(review.confirm(sender, false, card.shownAtMillis!! - 1))
        assertFalse(DirectReview(p, p.action()!!, sender, other, now).confirm(sender, false, now))
        assertFalse(DirectReview(p, p.action()!!.copy(message = "Changed"), sender, session, now).confirm(sender, false, now))
        api.profile = "Wren"
        assertFalse(review.confirm(sender, false, now))
        api.profile = "Ivy"
        api.accountId = "Other"
        assertFalse(review.confirm(sender, false, now))
        api.accountId = "fictional"
        api = ComparisonFakeApi()
        assertFalse(review.confirm(sender, false, now))
        api = original
        session.refresh(listOf(card, ComparisonTurnFinished))
        assertFalse(review.confirm(sender, false, now))
        val latest = proposal()
        val fresh = DirectReview(latest, latest.action()!!, sender, session, now)
        assertTrue(fresh.current(sender, now))
        session.close()
        assertFalse(fresh.confirm(sender, false, now))
        assertTrue(original.reads.isEmpty())
    }

    @Test fun demoRehearsalsNeverAcquireASenderAndCanReset() {
        val api = ComparisonFakeApi().apply { demo = true }
        val sender = ComparisonSender("Ivy", "Sample", emptySet()) { _, _, _ -> error("demo send") }
        for ((route, asks) in mapOf(
            "orders" to listOf(Ask.ORDER, Ask.CANCEL), "shopping" to listOf(Ask.PURCHASE, Ask.PRICE, Ask.STOCK),
            "flights" to listOf(Ask.FARE, Ask.BOOK), "hotels" to listOf(Ask.BOOK, Ask.RATE),
        )) {
            val card = ComparisonSamples.card(route, now, if (route == "orders") 3 else 0)
            val session = ComparisonSession({ api }, listOf(card))
            for (ask in asks) {
                val id = card.optionIds[if (ask == Ask.STOCK) 1 else 0]
                fun proposal() = session.read().propose(card, id, ask, now)
                val p = requireNotNull(proposal())
                val action = requireNotNull(p.action())
                val consent = action.approval != null
                val dialog = DirectReview(p, action, null, session, now)
                assertFalse(DirectReview(p, action, sender, session, now).confirm(sender, consent, now))
                assertFalse(dialog.confirm(sender, consent, now))
                assertFalse(dialog.confirm(null, !consent, now))
                assertTrue(dialog.confirm(null, consent, now))
                assertFalse(dialog.confirm(null, consent, now))
                assertTrue(session.practiced(card))
                assertNull(proposal())
                session.resetPractice()
                assertFalse(session.practiced(card))
                assertNotNull(proposal())
            }
        }
        assertTrue(api.reads.isEmpty())
    }

    @Test fun aRefusedTravelSwitchDoesNotMarkTheDraftOrReplaceThePreviousSelection() {
        val api = ComparisonFakeApi()
        for (route in listOf("flights", "hotels")) {
            val card = ComparisonSamples.card(route, now)
            val session = ComparisonSession({ api }, listOf(card))
            fun proposal(index: Int) = requireNotNull(session.read().propose(card, card.optionIds[index], Ask.BOOK, now))
            assertTrue(session.accept(proposal(0), now) { true })
            val alternative = proposal(1)
            assertFalse(session.accept(alternative, now) { false })
            assertEquals(card.optionIds[0], session.read().previous(card)?.id)
            assertEquals(alternative.text, proposal(1).text)
            assertTrue(session.accept(alternative, now) { true })
            assertEquals(card.optionIds[1], session.read().previous(card)?.id)
        }
    }
}
