package com.hqbot.android

import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import com.hqbot.android.ComparisonQaData as Data
import com.hqbot.android.ComparisonQaWords as Words
import org.junit.Assert.*
import java.math.BigDecimal
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale

internal fun ComparisonQaChat.exerciseComparisons() {
    if (!wire.scenario.sample) begin()
    when (wire.scenario) {
        ComparisonQaCase.PRODUCTS -> products()
        ComparisonQaCase.STREAM -> recoverCatalog()
        ComparisonQaCase.SEND -> sendQuestion()
        ComparisonQaCase.WATCH, ComparisonQaCase.PAY, ComparisonQaCase.DECLINE, ComparisonQaCase.PRICE_CHANGE,
        ComparisonQaCase.FARE, ComparisonQaCase.RATE -> reviewDirect()
        ComparisonQaCase.PRODUCT_GALLERY -> gallery("shopping", "Pebble 18 L day pack", listOf("front", "back", "detail"))
        ComparisonQaCase.CANCEL -> cancelOrder()
        ComparisonQaCase.APPROVAL -> approvalSteps()
        ComparisonQaCase.STALE -> staleReview()
        ComparisonQaCase.TOTAL -> correctTotal()
        ComparisonQaCase.OWNERS -> separateOwners()
        ComparisonQaCase.FLIGHTS -> flights()
        ComparisonQaCase.HOTELS -> hotels()
        ComparisonQaCase.HOTEL_GALLERY -> gallery("hotels", "Lark & Lantern", listOf("facade", "room", "terrace"))
    }
    checkChat()
    wire.verify()
}

private fun usd(amount: String): String = NumberFormat.getCurrencyInstance(Locale.getDefault()).apply {
    currency = Currency.getInstance("USD")
    maximumFractionDigits = if ('.' in amount) 2 else 0
    minimumFractionDigits = maximumFractionDigits
}.format(BigDecimal(amount))

private fun ComparisonQaChat.table(route: String, first: String, second: String) {
    open("$route.compare")
    shown("2 of 2 options")
    action("$route.table")
    node(detail and hasContentDescription(first))
    node(detail and hasContentDescription(second))
    action("$route.table")
}

private fun ComparisonQaChat.reviewPhotos() {
    absent("comparison.gallery")
    assertTrue(wire.photoRequests.isEmpty())
    action("comparison.photos")
    node(hasText("example.com"))
    noRawData()
    click(hasText("Cancel") and hasClickAction())
    assertTrue(wire.photoRequests.isEmpty())
    action("comparison.photos")
    click(hasTestTag("comparison.photos.confirm"))
    node(hasText("Enlarge · 1 of 2")).performScrollTo()
    action("comparison.next")
    click(hasText("Enlarge · 2 of 2"))
    node(hasText("2 of 2")).assertIsDisplayed()
    click(hasContentDescription("Close Image gallery"))
    action("comparison.previous")
    node(hasText("Enlarge · 1 of 2")).performScrollTo()
    assertEquals(2, wire.photoRequests.size)
    noRawData()
}

private fun ComparisonQaChat.products() {
    history(listOf(Data.catalog()), "catalog-10")
    table("shopping", "Birch lamp, Availability, In stock", "Dusk lamp, Availability, Out of stock")
    action("shopping.filter.available")
    shown("1 of 2 options")
    node(detail and hasTestTag("shopping.item.0")).assertTextContains("Birch lamp")
    ui.onAllNodes(detail and hasTestTag("shopping.item.1")).assertCountEquals(0)
    tag("shopping.table").assertIsNotEnabled()
    tag("shopping.search").performTextReplacement("Dusk")
    Espresso.closeSoftKeyboard()
    shown("No matching options")
    node(detail and hasText("Show all") and hasClickAction()).performScrollTo().performClick()
    shown("2 of 2 options")
    action("shopping.filter.stock_alert")
    node(detail and hasTestTag("shopping.item.1")).assertTextContains("Dusk lamp")
    ui.onAllNodes(detail and hasTestTag("shopping.item.0")).assertCountEquals(0)
    closeDetails()

    open("shopping.item.0")
    shown("Birch lamp")
    shown("In stock")
    shown("Pleated paper")
    reviewPhotos()
    absent("shopping.stock")
    action("shopping.price")
    inspect("Review price alert", Words.price)
    accept(Words.price)
    shown("Alert request drafted")
    absent("shopping.price")
    action("shopping.purchase")
    inspect("Review purchase request", Words.purchase)
    dismiss()
    action("shopping.purchase")
    inspect("Review purchase request", Words.purchase)
    accept(Words.purchase)
    shown("Purchase request drafted · Alert request drafted")
    absent("shopping.purchase")
    closeDetails()

    open("shopping.item.1")
    shown("Dusk lamp")
    shown("Out of stock")
    absent("shopping.purchase")
    absent("shopping.price")
    action("shopping.stock")
    inspect("Review stock alert", Words.stock)
    accept(Words.stock)
    shown("Alert request drafted")
    absent("shopping.stock")
    closeDetails()
    restartAndRead("catalog-10")
    inline("shopping.item.1").assertTextContains("Folded Leaf · Out of stock")
    assertEquals(listOf(Data.NOTE), read { chat!!.rows.filter { it.role == "user" }.map { it.text } })
}

private fun ComparisonQaChat.recoverCatalog() {
    history(Data.rejectedCatalog())
    absent("comparison.inline.shopping")
    assertTrue(read { chat!!.rows.any { it.rowId == 7L } })
    wire.failRefresh()
    node(hasText("This item changed. Refresh and review before saving.") or
        hasText("The gateway couldn’t complete this request.")).assertIsDisplayed()
    checkChat()
    reopen("Maple", "default")
    assertCalls()
    absent("comparison.inline.shopping")
    wire.startStream()
    until { read { chat?.running == true } }
    assertCalls()
    absent("comparison.inline.shopping")
    wire.completeStream()
    until { read { chat?.running == false && chat?.rows?.lastOrNull()?.text == Data.STREAM_TEXT } }
    assertCalls("catalog-10")
    inline("shopping.item.0").assertTextContains("Birch lamp")
    open("shopping.item.1")
    action("shopping.stock")
    inspect("Review stock alert", Words.stock)
    dismiss()
    closeDetails()
    restartAndRead("catalog-10")
    ui.onAllNodesWithTag("comparison.inline.shopping").assertCountEquals(1)
}

private fun ComparisonQaChat.sendQuestion() {
    history(listOf(Data.catalog()), "catalog-10")
    open("shopping.item.0")
    action("shopping.price")
    inspect("Review price alert", Words.price)
    accept(Words.price)
    closeDetails()
    // This is a plain, explicitly sent question about a proposal. It cannot create a watch.
    sendOnlyReviewedQuestion()
}

private fun ComparisonQaChat.orderDraftOnly() {
    inline("orders.status").assertTextEquals("Order request drafted. No decision has been sent.")
    absent("orders.cancel")
    absent("orders.order")
    absent("comparison.addDraft")
    assertEquals(listOf(Data.NOTE), read { chat!!.rows.filter { it.role == "user" }.map { it.text } })
    checkChat()
}

private fun ComparisonQaChat.cancelOrder() {
    history(listOf(Data.catalog(), Data.order(20, Data.lampOrder())), "catalog-10", "checkout-20")
    inline("orders.status").assertTextEquals("Pending review")
    node(hasText("Order at Folded Leaf")).performScrollTo().assertIsDisplayed()
    inline("orders.item.0").assertTextContains("2 × Birch lamp").assertTextContains("Line amount · " + usd("94.50"))
    node(hasText("Shipping · " + usd("7"))).performScrollTo().assertIsDisplayed()
    node(hasText("Discount · " + usd("-2"))).performScrollTo().assertIsDisplayed()
    node(hasText("Tax · " + usd("5.25"))).performScrollTo().assertIsDisplayed()
    inline("orders.total").assertTextEquals("Total · " + usd("104.75") + " (USD)")
    open("orders.details.0")
    shown("Quantity · 2")
    shown("Line amount · " + usd("94.50"))
    shown("Original product details")
    shown("Pleated paper")
    ui.onAllNodes(detail and hasTestTag("shopping.purchase")).assertCountEquals(0)
    closeDetails()
    reviewOrder("cancel", "Review cancellation", Words.cancel)
    dismiss()
    checkChat()
    inline("orders.status").assertTextEquals("Pending review")
    reviewOrder("cancel", "Review cancellation", Words.cancel)
    accept(Words.cancel, twice = true)
    orderDraftOnly()
    restartAndRead("catalog-10", "checkout-20")
    inline("orders.total").assertTextEquals("Total · " + usd("104.75") + " (USD)")
}

private fun ComparisonQaChat.approvalSteps() {
    history(listOf(Data.order(20, Data.folio())), "checkout-20")
    node(hasText("Order at Skyline Paper")).performScrollTo().assertIsDisplayed()
    inline("orders.item.0").assertTextContains("1 × Linen folio")
    inline("orders.total").assertTextEquals("Total · " + usd("35.50") + " (USD)")
    inline("orders.status").assertTextEquals("Pending review")
    node(hasText("Payment is unavailable. Ask for a new verified order before paying.") or
        hasText("Review only. No payment or cancellation happens here.")).performScrollTo().assertIsDisplayed()
    reviewOrder("order", "Review approval steps", Words.approval)
    absent("comparison.direct")
    accept(Words.approval, twice = true)
    orderDraftOnly()
    // Android persists the prose, not an approval or a durable deduplication receipt.
    restartAndRead("checkout-20")
    assertEquals(listOf(Data.NOTE), read { chat!!.rows.filter { it.role == "user" }.map { it.text } })
}

private fun ComparisonQaChat.staleReview() {
    val pending = Data.order(20, Data.folio())
    history(listOf(pending), "checkout-20")
    reviewOrder("order", "Review approval steps", Words.approval)
    // A new turn invalidates the visible review even though the quote itself did not change.
    history(listOf(pending, Data.user(21, "Keep the folder aside.")), "checkout-20")
    click(hasTestTag("comparison.addDraft"))
    node(review and hasText("Review again"))
    node(review and hasText("Nothing was added. Check your draft and reopen the latest card to review the choice."))
    absent("comparison.addDraft")
    click(review and hasText("Close"))
    checkChat()
    reviewOrder("order", "Review approval steps", Words.approval)
    accept(Words.approval)
    inline("orders.status").assertTextEquals("Order request drafted. No decision has been sent.")
}

private fun ComparisonQaChat.correctTotal() {
    history(listOf(Data.order(18, Data.folio(), timeNow() - 90_000_000L)), "checkout-18")
    inline("orders.status").assertTextEquals("This order expired. Ask for a fresh total.")
    absent("orders.cancel")
    absent("orders.order")
    inline("orders.refresh").assertIsEnabled()
    val issued = Data.order(19, Data.folio("38.50"))
    val running = issued.copyObject().apply {
        getJSONArray("tool_calls").getJSONObject(0).put("state", "running")
    }
    history(listOf(running), "checkout-19")
    inline("orders.status").assertTextEquals("Waiting for the order summary to finish.")
    absent("orders.order")
    absent("orders.cancel")
    absent("orders.refresh")
    history(listOf(issued), "checkout-19")
    inline("orders.status").assertTextEquals("The item amounts and charges do not match the total.")
    absent("orders.cancel")
    absent("orders.order")
    reviewOrder("refresh", "Ask for a fresh total", Words.refresh)
    accept(Words.refresh)
    node(hasText("Fresh total requested in draft")).performScrollTo().assertIsDisplayed()
    absent("orders.refresh")
    checkChat()
    // A separate later assistant call supplies a consistent quote. No refresh was sent by a tap.
    history(listOf(Data.order(20, Data.folio())), "checkout-20")
    inline("orders.total").assertTextEquals("Total · " + usd("35.50") + " (USD)")
    inline("orders.status").assertTextEquals("Pending review")
    absent("orders.refresh")
    reviewOrder("order", "Review approval steps", Words.approval)
    dismiss()
}

private fun ComparisonQaChat.separateOwners() {
    // A pre-existing native reply belongs to Maple. Ivy has the very same stored session,
    // row, call and order IDs, but her transcript contains no answer.
    val order = Data.order(20, Data.folio())
    wire.publish(listOf(order.copyObject()), profile = "ivy")
    history(listOf(order, Data.user(21, "[Hermes HQ order " + Data.FOLIO + ": cancel]\nEarlier response.")), "checkout-20")
    fun answered() {
        inline("orders.status").assertTextEquals("Cancellation requested in chat.")
        absent("orders.cancel")
        absent("orders.order")
    }
    answered()
    checkSecondBot()
    answered()
}

private fun ComparisonQaChat.switchRequest(kind: String, old: String, new: String, words: String) {
    val id = kind + "s.book"
    fun inspectSwitch() {
        action(id)
        inspect("Switch $kind request?", words, switch = true)
        node(review and hasText("Earlier choice\n" + old + "\n\nNew choice\n" + new))
            .performScrollTo().assertIsDisplayed()
    }
    node(detail and hasTestTag(id) and hasText("Request this $kind instead"))
    inspectSwitch()
    dismiss()
    inspectSwitch()
    accept(words, twice = true)
    shown("Booking request drafted")
    absent(id)
    closeDetails()
}

private fun ComparisonQaChat.flights() {
    val call = Data.call("air-10", "show_flights", Data.flights())
    val prior = Data.user(11, "[Hermes HQ travel " + Data.CONNECTING + ": book]\nEarlier itinerary request.")
    history(listOf(Data.assistant(10, call), prior), "air-10")
    table("flights", "Cirrus Finch CF 14, Stops, 1 stop", "Glider Atlas GA 28, Stops, Nonstop")
    action("flights.filter.connection")
    shown("1 of 2 options")
    node(detail and hasTestTag("flights.item.0")).assertTextContains("Booking requested in chat")
    closeDetails()
    open("flights.item.0")
    shown("Itinerary")
    shown("1. QAX → QCX")
    node(hasTestTag("flights.connection.0") and hasText("50 min at QCX"), raw = true)
        .performScrollTo().assertIsDisplayed()
    shown("2. QCX → QBX")
    shown("Bags, changes & refunds")
    shown("One small bag")
    shown("First bag costs USD 30")
    shown("USD 45 plus fare difference")
    shown("No refund after departure")
    absent("flights.book")
    action("flights.fare")
    inspect("Review fare alert", Words.fare)
    accept(Words.fare)
    shown("Booking requested in chat · Alert request drafted")
    absent("flights.fare")
    closeDetails()
    open("flights.item.1")
    switchRequest("flight", "QAX → QBX · Cirrus Finch CF 14 · 07:10 – 12:30 · 5h 20m · 1 stop",
        "QAX → QBX · Glider Atlas GA 28 · 09:25 – 12:45 · 3h 20m · Nonstop", Words.flightSwitch)
    inline("flights.item.1").assertTextContains("Booking request drafted")
    restartAndRead("air-10")
    inline("flights.item.0").assertTextContains("Booking requested in chat")
}

private fun ComparisonQaChat.hotels() {
    val call = Data.call("stays-10", "show_hotels", Data.stays())
    history(listOf(Data.assistant(10, call)), "stays-10")
    table("hotels", "Drift House, Address, Shell Court", "Paper Lodge, Address, Ribbon Steps")
    action("hotels.filter.flexible")
    shown("1 of 2 options")
    node(detail and hasTestTag("hotels.item.0")).assertTextContains("Drift House")
    closeDetails()
    open("hotels.item.0")
    shown("Drift House")
    shown("Lantern Reach · 14 May – 16 May · 2 adults")
    shown(usd("138") + " nightly · " + usd("312") + " total")
    reviewPhotos()
    shown("Free cancellation until 10 May")
    shown("Location")
    shown("Ferry Quarter")
    shown("Shell Court")
    shown("Five minutes to the pier")
    shown("Relative locations · North is up. This hotel is at the center.")
    node(detail and hasText("1. Paper Lodge") and hasText("km north", substring = true))
        .performScrollTo().assertIsDisplayed()
    val out = detail and hasContentDescription("Zoom out")
    node(out).assertIsNotEnabled()
    node(detail and hasContentDescription("Zoom in")).performScrollTo().performClick()
    node(out and isEnabled()).performScrollTo().performClick()
    node(out).assertIsNotEnabled()
    action("hotels.rate")
    inspect("Review rate alert", Words.rate)
    accept(Words.rate)
    shown("Alert request drafted")
    absent("hotels.rate")
    action("hotels.book")
    inspect("Review booking request", Words.firstStay)
    accept(Words.firstStay)
    shown("Booking request drafted · Alert request drafted")
    absent("hotels.book")
    closeDetails()
    open("hotels.item.1")
    shown(usd("121") + " nightly · " + usd("278") + " total")
    switchRequest("hotel", "Drift House · Ferry Quarter · Free cancellation",
        "Paper Lodge · East Quay", Words.hotelSwitch)
    inline("hotels.item.1").assertTextContains("Booking request drafted")
    restartAndRead("stays-10")
    inline("hotels.item.0").assertTextContains("Drift House")
}

/** The two sample-only tests enter through the normal composer. They never supply their own artwork. */
private fun ComparisonQaChat.gallery(route: String, title: String, views: List<String>) {
    node(hasText("Try a sample workspace")).performScrollTo().performClick()
    click(hasText("Otto"))
    type("/$route")
    click(hasTestTag("send"))
    tag("$route.compare")
    until { read { engine == Engine.DEMO && chat?.running == false && draft().empty } }
    begin()
    val before = read { chat!!.rows }
    assertEquals("/$route", before.last { it.role == "user" }.text)
    open("$route.item.0")
    tag("comparison.gallery")
    fun image(index: Int, enlarged: Boolean) {
        val number = index + 1
        val label = "$number of 3"
        val caption = "$title, image $label, fictional " + views[index] + " illustration"
        val control = node(hasText(if (enlarged) label else "Enlarge · $label"))
        if (!enlarged) control.performScrollTo()
        control.assertIsDisplayed()
        node(detail and hasContentDescription(caption)).assertIsDisplayed()
        if (index == 0) tag("comparison.previous").assertIsNotEnabled()
        else tag("comparison.previous").assertIsEnabled()
        if (index == 2) tag("comparison.next").assertIsNotEnabled()
        else tag("comparison.next").assertIsEnabled()
    }
    image(0, false)
    action("comparison.next")
    image(1, false)
    click(hasText("Enlarge · 2 of 3"))
    image(1, true)
    click(hasTestTag("comparison.next"))
    image(2, true)
    click(hasTestTag("comparison.previous"))
    image(1, true)
    click(hasContentDescription("Close Image gallery"))
    image(1, false)
    action("comparison.previous")
    image(0, false)
    closeDetails()
    assertEquals(before, read { chat!!.rows })
}
