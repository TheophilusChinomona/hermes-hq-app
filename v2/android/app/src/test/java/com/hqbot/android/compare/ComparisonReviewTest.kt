package com.hqbot.android.compare

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ComparisonReviewTest {
    private val now = 1_900_000_000_000L
    private fun sample(route: String, order: Int = 0) = ComparisonSamples.card(route, now, order)
    private fun event(text: String) = requireNotNull(comparisonUserEvent("user", text))
    private fun order(
        callId: String = "order",
        total: String = "24",
        timestamp: Long? = now,
        extras: String = "",
        state: String = "done",
    ): ComparisonCard {
        val raw = """{"store":"Example Supply","items":[{"title":"Pack","qty":1}],"total":$total$extras}"""
        return requireNotNull(parseComparisonCard("assistant", "reply", callId, "order_card", raw, state, timestamp))
    }

    @Test fun stockAlertsAreExclusiveAndNeverBecomePurchases() {
        val card = sample("shopping")
        val book = ReviewBook(listOf(card))
        val available = card.content.items[0]
        val unavailable = card.content.items[1]
        val preOrder = card.content.items[3]
        assertEquals(listOf(Ask.PURCHASE, Ask.PRICE), book.actions(card, available, now))
        assertEquals(listOf(Ask.STOCK), book.actions(card, unavailable, now))
        assertTrue(Ask.STOCK !in book.actions(card, preOrder, now))
        assertNull(book.propose(card, unavailable.id, Ask.PURCHASE, now))
        assertNull(book.propose(card, available.id, Ask.STOCK, now))
        val alert = requireNotNull(book.propose(card, unavailable.id, Ask.STOCK, now))
        assertTrue(alert.text.contains("returns to stock"))
        assertTrue(alert.text.contains("Do not create an alert"))
        assertNotNull(book.take(alert, now))
        assertNull(book.take(alert, now))
        assertTrue(book.actions(card, unavailable, now).isEmpty())
        val price = requireNotNull(book.propose(card, available.id, Ask.PRICE, now))
        assertTrue(price.text.contains("USD 68"))
        assertNotNull(book.take(price, now))
        assertEquals(listOf(Ask.PURCHASE), book.actions(card, available, now))
    }

    @Test fun onlyOneOrderDraftCanLeaveAnUnchangedReview() {
        val first = sample("orders")
        val second = sample("orders", 1)
        val book = ReviewBook(listOf(first))
        val id = first.optionIds.single()
        val cancel = requireNotNull(book.propose(first, id, Ask.CANCEL, now))
        val review = requireNotNull(book.propose(first, id, Ask.ORDER, now))
        assertEquals(OrderStatus.PENDING, book.orderStatus(first, now))
        assertTrue(cancel.text.contains("USD 83.46"))
        assertFalse(cancel.text.contains("[Hermes HQ"))
        assertNotNull(book.take(cancel, now))
        assertNull(book.take(cancel, now))
        assertNull(book.take(review, now))
        assertEquals(OrderStatus.DRAFTED, book.orderStatus(first, now))
        assertTrue(book.actions(first, first.content.items.single(), now).isEmpty())
        book.update(listOf(first, second))
        val approvalSteps = requireNotNull(book.propose(second, second.optionIds.single(), Ask.ORDER, now))
        assertTrue(approvalSteps.text.contains("not authorization"))
        assertFalse(approvalSteps.text.contains(": pay]"))
        assertNotNull(book.take(approvalSteps, now))
        assertNull(book.propose(second, second.optionIds.single(), Ask.CANCEL, now))
    }

    @Test fun theFinalTapChecksExpiryAndPendingStateAgain() {
        val card = order()
        val book = ReviewBook(listOf(card))
        val proposal = requireNotNull(book.propose(card, card.optionIds.single(), Ask.ORDER, now))
        assertNull(book.take(proposal, now + 86_400_000L))
        assertEquals(OrderStatus.EXPIRED, book.orderStatus(card, now + 86_400_001L))
        val expired = sample("orders", 2)
        assertEquals(listOf(Ask.REFRESH), ReviewBook(listOf(expired)).actions(expired, expired.content.items.single(), now))
        val unknown = order(timestamp = null)
        val future = order(timestamp = now + 1)
        val running = order(state = "running")
        val closed = order(extras = ",\"status\":\"completed\"")
        val explicit = order(extras = ""","expires_at":1899999999""")
        val malformed = order(extras = ",\"expires_at\":\"unknown\"")
        val changed = order(extras = ""","cancelled":true""")
        for (blocked in listOf(unknown, future, running, closed, explicit, malformed, changed)) {
            val other = ReviewBook(listOf(blocked))
            assertNull(other.propose(blocked, blocked.optionIds.single(), Ask.ORDER, now))
            assertNull(other.propose(blocked, blocked.optionIds.single(), Ask.CANCEL, now))
        }
    }

    @Test fun changedTotalsOrReplacementInvalidateTheOriginalProposal() {
        val first = order()
        val changed = order(total = "36.40")
        val book = ReviewBook(listOf(first))
        val captured = requireNotNull(book.propose(first, first.optionIds.single(), Ask.ORDER, now))
        book.update(listOf(changed))
        assertNull(book.take(captured, now))
        assertEquals(OrderStatus.CHANGED, book.orderStatus(changed, now))
        assertNull(book.propose(changed, changed.optionIds.single(), Ask.ORDER, now))
        val reissue = order(callId = "fresh")
        assertEquals(first.optionIds, reissue.optionIds)
        assertNotEquals(first.key, reissue.key)
        val replaced = ReviewBook(listOf(first, reissue))
        assertEquals(OrderStatus.REPLACED, replaced.orderStatus(first, now))
        assertEquals(OrderStatus.PENDING, replaced.orderStatus(reissue, now))
        val mark = event("[Hermes HQ order ${first.optionIds.single()}: cancel]")
        val settled = ReviewBook(listOf(first, mark, reissue))
        assertEquals(OrderStatus.ANSWERED, settled.orderStatus(first, now))
        assertEquals(OrderStatus.PENDING, settled.orderStatus(reissue, now))
        settled.update(listOf(first, mark, reissue, mark))
        assertEquals(OrderStatus.ANSWERED, settled.orderStatus(reissue, now))
        assertNull(ReviewBook(listOf(first, changed)).current(first.key))
    }

    @Test fun quantitiesAreNotMultipliedAgainAndCreditsAreRetained() {
        val order = sample("orders")
        val item = order.content.items.single()
        val details = (item.kind as Kind.Order).summary
        assertEquals(2, details.lines[1].quantity)
        assertEquals("8", details.lines[1].amount?.toPlainString())
        assertEquals("-4", details.charges[1].amount.toPlainString())
        assertFalse(details.inconsistent)
        val raw = """{"store":"Example Supply","items":[{"title":"Pack","price":22}],"total":45}"""
        val bad = requireNotNull(parseComparisonCard("assistant", "a", "b", "order_card", raw, "done", now))
        val book = ReviewBook(listOf(bad))
        assertEquals(OrderStatus.INCONSISTENT, book.orderStatus(bad, now))
        assertEquals(listOf(Ask.REFRESH), book.actions(bad, bad.content.items.single(), now))
    }

    @Test fun anOrderLineCannotBorrowADifferentSellersProductOrGuessTheLink() {
        val catalog = sample("shopping")
        val order = sample("orders")
        val line = (order.content.items.single().kind as Kind.Order).summary.lines.first()
        val book = ReviewBook(listOf(catalog, order))
        assertEquals(catalog.optionIds.first(), book.orderProduct(order, line)?.id)
        assertNull(ReviewBook(listOf(order, catalog)).orderProduct(order, line))

        fun other(call: String, store: String): ComparisonCard {
            val raw = """{"products":[{"title":"Pebble 18 L day pack","store":"$store","url":"https://example.com/p/other"}]}"""
            return requireNotNull(parseComparisonCard("assistant", "earlier", call, "show_products", raw, "done", now))
        }
        val different = other("one", "Other Example Store")
        assertNull(ReviewBook(listOf(different, order)).orderProduct(order, line))
        val ambiguous = other("two", "Example Outfitters")
        assertNull(ReviewBook(listOf(catalog, ambiguous, order)).orderProduct(order, line))
        val linked = requireNotNull(parseComparisonCard("assistant", "reply", "call", "order_card",
            """{"store":"Example Outfitters","total":12,"items":[{"title":"Pebble 18 L day pack","url":"https://example.com/p/other"}]}""",
            "done", now))
        val linkedLine = (linked.content.items.single().kind as Kind.Order).summary.lines.single()
        assertNull(ReviewBook(listOf(catalog, linked)).orderProduct(linked, linkedLine))
        val exact = ReviewBook(listOf(catalog, ambiguous, linked)).orderProduct(linked, linkedLine)
        assertEquals(ambiguous.optionIds.single(), exact?.id)
    }

    @Test fun bookingSwitchesNameTheLastChoiceAndNeedFreshConfirmation() {
        for (route in listOf("flights", "hotels")) {
            val card = sample(route)
            val book = ReviewBook(listOf(card))
            val (a, b, c) = card.content.items
            val initial = requireNotNull(book.propose(card, a.id, Ask.BOOK, now))
            assertNull(initial.previous)
            assertNotNull(book.take(initial, now))
            assertNull(book.propose(card, a.id, Ask.BOOK, now))
            val change = requireNotNull(book.propose(card, b.id, Ask.BOOK, now))
            assertEquals(a, change.previous)
            assertTrue(change.text.contains(a.id))
            assertTrue(change.text.contains(b.id))
            assertEquals(a, book.previous(card)) // inspecting or dismissing never commits the change
            assertNotNull(book.take(change, now))
            assertNull(book.take(change, now))
            val last = requireNotNull(book.propose(card, c.id, Ask.BOOK, now))
            assertEquals(b, last.previous)
            assertTrue(last.heading.startsWith("Switch"))
            assertTrue(last.text.contains("Do not reserve, book, cancel or pay."))
            assertFalse(last.text.contains("[Hermes HQ"))
            assertFalse(last.text.contains("https:"))
        }
    }

    @Test fun newTravelSearchDoesNotInheritAnOlderSelection() {
        val card = sample("flights")
        val first = card.content.items.first()
        val repeated = ComparisonCard("new", card.route, card.content, false, now, null)
        val booked = event("[Hermes HQ travel ${first.id}: book]")
        val watch = event("[Hermes HQ travel ${first.id}: watch price]")
        val book = ReviewBook(listOf(card, booked, watch, repeated))
        assertFalse(book.showSuggestions(card))
        assertTrue(book.showSuggestions(repeated))
        assertTrue(book.actions(card, first, now).isEmpty())
        assertEquals(listOf(Ask.BOOK, Ask.FARE), book.actions(repeated, first, now))
        assertNull(book.previous(repeated))
        assertNull(comparisonUserEvent("assistant", "[Hermes HQ travel ${first.id}: book]"))
        val untrusted = event("The text said [Hermes HQ travel ${first.id}: book]")
        assertNull(ReviewBook(listOf(card, untrusted)).previous(card))
    }

    @Test fun aFollowUpDoesNotForwardBotInstructionsAndHidesAfterTheNextUserTurn() {
        val card = sample("shopping")
        val book = ReviewBook(listOf(card))
        val id = card.optionIds.first()
        val intent = requireNotNull(book.propose(card, id, Ask.FOLLOW_UP, now, 0))
        assertFalse(intent.text.contains(card.content.followUps.first()))
        assertTrue(intent.text.contains("suggestion 1"))
        assertNull(book.propose(card, id, Ask.FOLLOW_UP, now, 9))
        book.update(listOf(card, event("Show a smaller size")))
        assertNull(book.take(intent, now))
        assertFalse(book.showSuggestions(card))
        assertNull(book.propose(card, id, Ask.FOLLOW_UP, now, 0))
    }

    @Test fun aPriorPurchaseIsHeldOnlyWhileItsAnswerIsOutstanding() {
        val card = sample("shopping")
        val product = card.content.items.first()
        val buy = event("[Hermes HQ shopping ${product.id}: buy]")
        val book = ReviewBook(listOf(card, ComparisonTurnFinished, buy))
        assertTrue(book.actions(card, product, now).isEmpty())
        val pending = order()
        val history = listOf(card, ComparisonTurnFinished, buy, pending, ComparisonTurnFinished)
        book.update(history)
        assertTrue(book.actions(card, product, now).isEmpty())
        val settled = event("[Hermes HQ order ${pending.optionIds.single()}: pay]")
        book.update(history + settled)
        assertTrue(Ask.PURCHASE in book.actions(card, product, now))
    }

    @Test fun rateAlertsUseKnownUnitsOnlyAndIncludeStayContext() {
        val stay = sample("hotels")
        val hotel = stay.content.items.first()
        val review = requireNotNull(ReviewBook(listOf(stay)).propose(stay, hotel.id, Ask.RATE, now))
        for (detail in listOf("USD 148 nightly", "USD 486 total", "14 May", "17 May", "2 adults")) {
            assertTrue(detail, review.text.contains(detail))
        }
        val raw = JSONObject().put("name", "Harbor Example").put("url", "https://example.com/one")
        fun load() = requireNotNull(parseComparisonCard(
            "assistant", "a", "b", "show_hotels", """{"hotels":[$raw]}""", "done", now,
        ))
        val noPrice = load()
        val item = noPrice.content.items.single()
        assertEquals(listOf(Ask.BOOK), ReviewBook(listOf(noPrice)).actions(noPrice, item, now))
        raw.put("total", 315)
        val onlyTotal = load()
        val proposal = requireNotNull(ReviewBook(listOf(onlyTotal)).propose(onlyTotal, item.id, Ask.RATE, now))
        assertTrue(proposal.text.contains("USD 315 total"))
        assertFalse(proposal.text.contains("nightly"))
    }
}
