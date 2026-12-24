package com.hqbot.android

import androidx.compose.ui.test.*
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

private fun ModelQaWorkflows.priceRows(vararg ids: String) {
    val list = await(hasTestTag("prices.list"))
    wire.verify()
    for (id in ids) {
        val row = hasTestTag("prices.row.$id")
        // The first selection changes the viewport. Scroll to the stable LazyColumn
        // item, even if its row is currently clipped by the comparison footer.
        val key = "model|" + id.replaceFirst('.', '|')
        list.performScrollToKey(key)
        await(row).assertIsDisplayed()
        tap(row)
        list.performScrollToKey(key)
        await(row and isOn()).assertIsDisplayed()
    }
}

private fun ModelQaWorkflows.openComparison() {
    // A wide screen already has the comparison beside the list.
    if (!present(hasTestTag("prices.comparison"))) tag("prices.compare")
    await(hasTestTag("prices.comparison"))
}

private fun ModelQaWorkflows.detail(matcher: SemanticsMatcher): SemanticsNodeInteraction {
    val pane = hasAnyAncestor(hasTestTag("prices.comparison"))
    await(pane and hasScrollToIndexAction()).performScrollToNode(matcher)
    return await(pane and matcher)
}

private fun ModelQaWorkflows.priceField(text: String) = detail(hasContentDescription(text))
private fun ModelQaWorkflows.choice(text: String) = detail(hasTestTag("prices.choose") and hasContentDescription(text))

// M64. A missing quote, a numeric zero and explicit free coverage are different wire facts.
internal fun ModelQaWorkflows.compareHeadroom() {
    openPicker("cedar")
    wire.expect("prices")
    tap("Prices")
    priceRows("cove.cedar", "loom.weave")
    val third = hasTestTag("prices.row.loom.grove")
    await(hasTestTag("prices.list")).performScrollToKey("model|loom|grove")
    await(third).assertIsNotEnabled()
    val check = hasTestTag("prices.check-usage")
    await(hasTestTag("prices.list")).performScrollToNode(check)
    wire.expect("usage")
    tap(check)
    await(hasTestTag("prices.refresh") and isEnabled())
    wire.verify()
    val filter = hasTestTag("prices.search")
    enter(filter, "extra")
    val empty = hasText("No matching models")
    await(hasTestTag("prices.list")).performScrollToNode(empty)
    await(empty)
    absent(hasTestTag("prices.row.loom.extra"))
    enter(filter, "")
    openComparison()
    detail(hasText("Price comparison"))
    priceField("Cedar from Cove, Pricing, Price unavailable")
    priceField("Weave from Loom, Pricing, Per million tokens")
    priceField("Weave from Loom, Input, $0.00")
    priceField("Weave from Loom, Output, $0.00")
    priceField("Cedar from Cove, Plan, Paper")
    priceField("Weave from Loom, Plan, Fabric")
    detail(hasContentDescription("Cedar from Cove, Allowance, This week · 36% left\nResets in ", substring = true))
    detail(hasContentDescription("Weave from Loom, Allowance, Weekly · 73% left\nResets in ", substring = true))
    val at = Instant.ofEpochMilli(wire.priceReset).atZone(ZoneId.systemDefault())
    val reset = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
        .withLocale(Locale.getDefault()).format(at)
    detail(hasText("This week") and hasText("36% left") and hasText(reset, substring = true))
    detail(hasText("Large models · Model limit") and hasText("2% left"))
    detail(hasText("Weekly") and hasText("73% left") and hasText(reset, substring = true))
    choice("Current model, cedar from Cove").assertIsNotEnabled()
    choice("Choose, weave from Loom").assertIsEnabled().performScrollTo().performClick()
    await(search and hasText("weave"))
    await(modelRow("weave", "loom") and hasContentDescription("Selected"))
    see("Current · cedar")
    checkOverride(null)
    tap("Apply")
    chat()
    checkOverride(ModelChoice("weave", "loom"))
}

// M64. The price catalog is independent of the selectable Bot catalog. In particular,
// Loom's grove must not be silently substituted with the same ID from Cove.
internal fun ModelQaWorkflows.foreignAndBlockedPrices() {
    openPicker("cedar")
    wire.expect("wrong prices")
    tap("Prices")
    see("Connection changed")
    see("Return to the model picker and reopen prices for this Bot.")
    absent(hasTestTag("prices.list"))
    wire.expect("prices")
    tag("prices.refresh")
    priceRows("cove.shale", "loom.grove")
    openComparison()
    priceField("Shale from Cove, Availability, Model unavailable")
    priceField("Grove from Loom, Pricing, Free")
    choice("Unavailable, shale from Cove").assertIsNotEnabled()
    choice("Choose, grove from Loom").assertIsEnabled().performScrollTo().performClick()
    see("This model isn’t available in this Bot’s menu. Refresh the menu and check model settings.")
    see("Current · cedar")
    searchModels("cedar")
    await(modelRow("cedar", "cove") and hasContentDescription("Selected"))
    checkOverride(null)
    dismissPicker()
    checkOverride(null)
}
