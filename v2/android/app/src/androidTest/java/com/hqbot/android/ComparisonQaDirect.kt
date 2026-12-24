package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import com.hqbot.android.ComparisonQaData as Data
import org.junit.Assert.*

/** A self-contained loopback Bot. No external payment page or checkout is opened. */
internal fun ComparisonQaChat.reviewDirect() {
    val scenario = wire.scenario
    val source = when (scenario) {
        ComparisonQaCase.WATCH -> "catalog-10"
        ComparisonQaCase.FARE -> "air-10"
        ComparisonQaCase.RATE -> "stays-10"
        else -> "checkout-20"
    }
    val answer = when (scenario) {
        ComparisonQaCase.WATCH -> "[Hermes HQ shopping ${Data.BIRCH}: watch price]"
        ComparisonQaCase.FARE -> "[Hermes HQ travel ${Data.CONNECTING}: watch price]"
        ComparisonQaCase.RATE -> "[Hermes HQ travel ${Data.DRIFT}: watch price]"
        ComparisonQaCase.DECLINE -> "[Hermes HQ order ${Data.FOLIO}: cancel]"
        else -> "[Hermes HQ order ${Data.FOLIO}: pay]"
    }
    val itemAction = when (scenario) {
        ComparisonQaCase.WATCH -> "shopping.price"
        ComparisonQaCase.FARE -> "flights.fare"
        ComparisonQaCase.RATE -> "hotels.rate"
        else -> null
    }

    val record = when (scenario) {
        ComparisonQaCase.WATCH -> Data.catalog()
        ComparisonQaCase.FARE -> Data.assistant(10, Data.call(source, "show_flights", Data.flights()))
        ComparisonQaCase.RATE -> Data.assistant(10, Data.call(source, "show_hotels", Data.stays()))
        else -> Data.order(20, Data.folio().apply { remove("approve_url") })
    }
    history(listOf(record), source)
    val prior = read { draft() }
    // session.resume can paint the transcript before the authenticated replay
    // has settled. Draft review already works then, delivery must still be gated.
    fun attached(): Boolean = read {
        val transport = api as? HermesGateway ?: return@read false
        val saved = chat ?: return@read false
        val row = saved.rows.singleOrNull { bubble -> bubble.comparisons.any { it.callId == source } }
            ?: return@read false
        val offer = row.comparisons.single { it.callId == source }
        sending[saved.thread.key] != true && comparisonReady(transport, saved, row.key, offer)
    }
    until { attached() }
    if (itemAction != null) open(itemAction.substringBefore('.') + ".item.0")
    fun review() {
        if (itemAction != null) action(itemAction)
        else open(if (scenario == ComparisonQaCase.DECLINE) "orders.cancel" else "orders.order")
        tag("comparison.review").assertIsDisplayed()
        val direct = try { tag("comparison.direct") } catch (e: AssertionError) {
            val dialog = ui.onAllNodesWithTag("comparison.review").fetchSemanticsNodes().size
            throw AssertionError("Direct review for " + scenario + " missing. Attached=" + attached() +
                ", dialogs=" + dialog + ", replay reads=" + wire.reads(), e)
        }
        direct.performScrollTo().assertIsDisplayed().performSemanticsAction(SemanticsActions.OnClick)
        tag("comparison.confirm").assertIsDisplayed()
        assertEquals(prior, read { draft() })
        noRawData(reviewingListing = itemAction != null)
    }
    review()
    click(hasAnyAncestor(hasTestTag("comparison.confirm")) and hasText("Cancel"))
    until { ui.onAllNodesWithTag("comparison.confirm").fetchSemanticsNodes().isEmpty() }
    assertTrue(read { sending.isEmpty() && unconfirmed.isEmpty() && draft() == prior })
    review()
    val words = tag("comparison.exactMessage").performScrollTo().assertIsDisplayed()
        .fetchSemanticsNode().config[SemanticsProperties.Text].single().text
    val body = when (scenario) {
        ComparisonQaCase.WATCH -> "Tell me when the price of this drops below \$47.25: Birch lamp at Folded Leaf.\n" +
            "https://example.com/p/birch\nSet up a scheduled job that checks every 6 hours (use your price watch job if you have one) " +
            "and tells me once when it drops below \$47.25, then removes the job."
        ComparisonQaCase.FARE -> "Watch the fare on this flight and tell me if it drops below \$218.00: " +
            "Cirrus Finch QAX → QBX (07:10 – 12:30) for \$218.00.\nTrip: Studio trip in May.\nhttps://example.com/f/cf14"
        ComparisonQaCase.RATE -> "Watch the nightly rate for this hotel and tell me if it drops: " +
            "Drift House at \$138.00/night (14 May – 16 May, 2 adults, \$312.00 total).\nhttps://example.com/h/drift"
        ComparisonQaCase.DECLINE -> "Don't place this order. Nothing should be charged."
        else -> "Place this order now: Skyline Paper, total \$35.50. Pay exactly this total. " +
            "If the total on the page is different now, stop and show me a new order card."
    }
    assertEquals("$answer\n$body", words)
    if (scenario == ComparisonQaCase.PAY || scenario == ComparisonQaCase.PRICE_CHANGE) {
        tag("comparison.confirmSend").assertTextEquals("Authorize USD 35.50")
    }
    val receipt = when (scenario) {
        ComparisonQaCase.WATCH -> "Notify me of a price drop: Birch lamp"
        ComparisonQaCase.FARE -> "Watch price: Cirrus Finch QAX → QBX (07:10 – 12:30) for \$218.00"
        ComparisonQaCase.RATE -> "Watch price: Drift House at \$138.00/night (14 May – 16 May, 2 adults, \$312.00 total)"
        ComparisonQaCase.DECLINE -> "Cancel order"
        else -> "Pay \$35.50"
    }
    wire.expectDecision(words)
    tag("comparison.confirmSend").performSemanticsAction(SemanticsActions.OnClick) { activate ->
        activate()
        activate()
    }
    until { wire.checked() && read { sending.isEmpty() && unconfirmed.isEmpty() } }
    if (scenario == ComparisonQaCase.PRICE_CHANGE) {
        assertTrue(read { chat!!.rows.none { it.rowId == 80L } })
        assertEquals(prior, read { draft() })
        return
    }
    assertTrue(read { chat!!.rows.single { it.rowId == 80L }.let { it.text == receipt && it.protectedTurn && it.comparisonReply != null } })
    wire.replyToQuestion()
    until { read { chat?.running == false && chat?.rows?.lastOrNull()?.text == Data.CHAT_REPLY } }
    if (itemAction != null) closeDetails()
    restartAndRead(source)
    assertEquals(prior, read { draft() })
    assertEquals(1, read { chat!!.rows.count { it.text == receipt && it.protectedTurn && it.comparisonReply != null } })
    if (itemAction == null) {
        if (scenario == ComparisonQaCase.DECLINE) inline("orders.status").assertTextEquals("Cancellation requested in chat.")
        else inline("orders.status").assertTextContains("You approved", substring = true)
        absent("orders.order")
        absent("orders.cancel")
    } else {
        open(itemAction.substringBefore('.') + ".item.0")
        shown("Alert requested in chat")
        absent(itemAction)
        closeDetails()
    }
}
