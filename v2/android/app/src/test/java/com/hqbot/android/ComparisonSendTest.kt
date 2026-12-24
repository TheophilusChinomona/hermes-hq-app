package com.hqbot.android

import com.hqbot.android.compare.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ComparisonSendTest {
    private val now = 1_900_000_000_000L
    private val invoice = obj("store" to "Skyline Paper", "currency" to "USD", "total" to "35.50",
        "items" to JSONArray().put(obj("qty" to 1, "title" to "Blue folio", "price" to 34)),
        "charges" to JSONArray().put(obj("label" to "Tax", "amount" to "1.50")))

    private fun row(id: Int = 7, callId: String = "folio") = obj("role" to "assistant", "row_id" to id,
        "timestamp" to now / 1000, "tool_calls" to JSONArray().put(obj("id" to callId, "name" to "order_card",
            "args" to JSONObject(invoice.toString()))))
    private fun response(vararg records: JSONObject) =
        obj("profile" to "ivy", "session_id" to "live", "revision" to 8, "execution_generation" to 2,
            "rows" to JSONArray(records.toList()))

    private fun proposal(kind: Ask = Ask.ORDER, entry: JSONObject = row()): Proposal {
        val card = entry.comparisonOffers("7", now).single().card
        return requireNotNull(ReviewBook(listOf(card)).propose(card, card.optionIds.single(), kind, now))
    }

    private fun allowed(p: Proposal, result: JSONObject, at: Long = now) = comparisonStillCurrent(
        ChatSnapshot(ThreadRef("ivy", "stored", "Test"), "live", generation = 2, revision = 8),
        "folio", p, requireNotNull(p.action()), result, at)

    @Test fun explicitReviewExposesTheExactAuthorizationAndKeepsDraftTextSeparate() {
        val p = proposal()
        val direct = requireNotNull(p.action())
        assertTrue(direct.message.startsWith("[Hermes HQ order ${p.itemId}: pay]\n"))
        assertEquals("[Hermes HQ order ${p.itemId}: pay]\nPlace this order now: Skyline Paper, total \$35.50. " +
            "Pay exactly this total. If the total on the page is different now, stop and show me a new order card.", direct.message)
        assertEquals("Authorize USD 35.50", direct.label)
        assertTrue(direct.message.reservedReply())
        assertFalse(p.text.reservedReply())
        assertTrue(allowed(p, response(row())))
        assertThrows(GatewayError::class.java) { ensureOrdinaryMessage(direct.message) }
        assertTrue(proposal(Ask.CANCEL).action()!!.message.contains(": cancel]"))
    }

    @Test fun aChangedOwnerRevisionOrPendingPromptBlocksTheDecision() {
        val p = proposal()
        for ((field, value) in mapOf("session_id" to "second", "stored_session_id" to "elsewhere",
            "profile" to "wren", "profile_id" to "wren", "revision" to 9, "execution_generation" to 1,
            "running" to true, "available" to false, "queue_held" to true, "prompts" to JSONArray().put(obj()))) {
            assertFalse(field, allowed(p, response(row()).put(field, value)))
        }
    }

    @Test fun duplicateCallsSupersededOrdersExpiredTotalsAndRemoteAnswersCannotBeAuthorized() {
        val p = proposal()
        assertFalse(allowed(p, response(row(), row(8))))
        assertFalse(allowed(p, response(row(), row(8, "new-copy"))))
        assertFalse(allowed(p, response(row()), now + 86_400_000))
        assertFalse(allowed(p, response(row(), obj("role" to "user", "row_id" to 8, "content" to p.action()!!.message))))
        assertFalse(allowed(p, response(row(), obj("role" to "tool", "tool_call_id" to "folio", "is_error" to true))))
        invoice.getJSONArray("items").getJSONObject(0).put("title", "Another folio")
        assertFalse(allowed(p, response(row())))
    }

    @Test fun noDirectChargeForAnUnreviewableQuote() {
        val items = invoice.getJSONArray("items")
        invoice.remove("currency")
        assertNull(proposal().action())
        invoice.put("currency", "USD")
        items.getJSONObject(0).remove("price")
        assertNull(proposal().action())
        assertNotNull(proposal(Ask.CANCEL).action())
    }

    @Test fun approvalPathUsesOnlyTheOriginalServiceAndNeverAppearsInADraftOrPrompt() {
        val target = "https://app.link.com/activity/approve/fictional_demo_1"
        invoice.put("approve_url", target)
        val p = proposal()
        val action = requireNotNull(p.action())
        assertEquals(target, action.approval?.checkedAddress())
        assertEquals("Link", action.approval?.provider)
        assertTrue(allowed(p, response(row())))
        for (text in listOf(action.message, p.text, p.card.content.toString(), action.toString()))
            assertFalse(text.contains("fictional_demo_1"))
        invoice.put("approve_url", "https://www.paypal.com/checkoutnow?token=fictional")
        assertFalse(allowed(p, response(row())))
        assertEquals("PayPal", proposal().action()?.approval?.provider)
    }

    @Test fun invalidApprovalLinksCannotFallBackToDirectPayment() {
        for (address in listOf("http://app.link.com/activity/approve/test", "https://app.link.com.e.test/activity/approve/test",
            "https://www.paypal.com:80/checkoutnow", "https://www.paypal.com/checkoutnow/%2e%2e/",
            "https://www.paypal.com/cgi-bin/webscr/../", "https://www.paypal.com/logout", "https://example.com",
            "https://app.link.com/activity/approve/", "https://app.link.com/activity/approve/foo/bar",
            "https://www.paypal.com@other.example/checkoutnow", "https://www.paypal.com/checkoutnow#example")) {
            invoice.put("approve_url", address)
            assertNull(address, proposal().action())
        }
        invoice.put("approve_url", "https://www.paypal.com/checkoutnow")
        invoice.put("approveUrl", "https://app.link.com/activity/approve/test")
        assertNull(proposal().action())
    }

    @Test fun directDeliveryRechecksTheReviewedWordsAndCannotBeActivatedTwice() {
        val card = proposal().card
        val book = ReviewBook(listOf(card))
        val p = book.propose(card, card.optionIds.single(), Ask.ORDER, now)!!
        val action = p.action()!!
        var count = 0
        assertFalse(book.send(p, action.copy(message = "Different"), now) { ++count > 0 })
        assertFalse(book.send(p, action, now) { false })
        assertTrue(book.send(p, action, now) {
            assertFalse(book.send(p, action, now) { ++count > 0 })
            ++count > 0
        })
        assertFalse(book.send(p, action, now) { ++count > 0 })
        assertNull(book.take(p, now))
        assertEquals(1, count)
        book.update(listOf(card, comparisonUserEvent("user", action.message)!!))
        assertEquals(OrderStatus.ANSWERED, book.orderStatus(card, now))
    }

    @Test fun productTravelAndWatchActionsUseNativeReplyMarkers() {
        for ((route, asks) in mapOf("shopping" to listOf(Ask.PURCHASE, Ask.PRICE, Ask.STOCK),
            "flights" to listOf(Ask.BOOK, Ask.FARE), "hotels" to listOf(Ask.BOOK, Ask.RATE))) {
            val card = ComparisonSamples.card(route, now, 0)
            val book = ReviewBook(listOf(card))
            for (ask in asks) {
                val id = card.optionIds[if (ask == Ask.STOCK) 1 else 0]
                val p = book.propose(card, id, ask, now)!!
                val action = p.action()!!
                assertTrue(ask.name, action.message.reservedReply())
                assertFalse(p.text.reservedReply())
                val selected = card.content.items.single { it.id == id }
                assertEquals(listOf(selected.listing!!.messageLine()), action.message.lines().filter { it.startsWith("https://") })
                assertFalse(p.text.contains("https://"))
                assertFalse(action.toString().contains("https://"))
                val after = ReviewBook(listOf(card, comparisonUserEvent("user", action.message)!!))
                assertFalse(ask in after.actions(card, card.content.items.first { it.id == id }, now))
            }
        }
    }
}
