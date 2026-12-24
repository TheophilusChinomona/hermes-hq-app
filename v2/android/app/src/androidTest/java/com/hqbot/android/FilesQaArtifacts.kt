package com.hqbot.android

import androidx.compose.ui.test.*
import com.hqbot.android.FilesQaDocuments.LEDGER
import com.hqbot.android.FilesQaDocuments.ORDER
import com.hqbot.android.FilesQaDocuments.PHOTO
import com.hqbot.android.FilesQaPins.Edit

private fun FilesQaWorkflows.filter(by: String, value: String) {
    icon("Filter by $by")
    option(value)
}

private fun FilesQaWorkflows.artifactAction(name: String, action: String) {
    tap(hasContentDescription("Actions for $name"), shelf)
    option(action)
}

private fun mapleOrder(count: Int) =
    hasText("order.txt") and hasText("Maple · Latest order · ×$count") and hasClickAction()

private fun FilesQaWorkflows.total(items: Int, chats: Int = 3) {
    val noun = if (items == 1) "item" else "items"
    show(hasText("$items $noun · $chats chats checked"), shelf)
}

internal fun FilesQaWorkflows.archive() {
    more("artifacts")
    show(hasText("Older chats"), shelf)
    wire.catalog.requestOlder()
    tap(hasText("Older chats"), shelf)
    total(3)
    filter("type", "Images")
    total(1)
    reads.file(PHOTO, "stat", "download")
    tap(hasText("swatch.png") and hasText("Maple · Autumn swatches"), shelf)
    show(PHOTO)
    show(hasContentDescription("swatch.png"), hasScrollToIndexAction())
    back()

    filter("Bot", "Ivy")
    show(hasText("No matches"), shelf)
    filter("type", "Files")
    icon("Search artifacts")
    search("winter inventory")
    total(1, 1)
    show(hasText("schedule.txt") and hasText("Ivy · Winter inventory"), shelf)
    artifactAction("schedule.txt", "Add to Tiles")
    show(hasText("Ivy · Winter inventory · $LEDGER"))
    enter(hasText("Tile name (optional)") and hasSetTextAction(), "Winter schedule")
    originalIntact()
    wire.pins.approve(Edit.PIN)
    tap(hasTestTag("tile.new.make") and hasText("Add to Main"))
    show("Added to Main")
    show(hasText("Pinned"), shelf)
    show(hasText("Winter schedule") and hasText("Ivy · Winter inventory"), shelf)
    page("Tiles", "dashboards")
    show(hasTestTag("pin-card-Winter schedule"))
    icon("Actions for Winter schedule")
    option("Edit tile")
    enter(hasText("Tile name") and hasSetTextAction(), "Winter timetable")
    back()
    show(dialog and hasText("Discard changes?"))
    dialogButton("Keep editing")
    show(hasSetTextAction() and hasText("Winter timetable"))
    wire.pins.approve(Edit.RENAME)
    tap(hasTestTag("tile.new.make") and hasText("Save changes"))
    show("Tile updated")
    show(hasTestTag("pin-card-Winter timetable"))
    reads.file(LEDGER, "stat", "read-text")
    tap(hasContentDescription("Winter timetable"))
    show(LEDGER)
    show("Mount the winter prints before Friday.")
    tap("Winter inventory")
    show(hasText(" · winter", substring = true))
    show(hasContentDescription("Copy source chat ID")).assertIsEnabled()
    copy("winter") { icon("Copy source chat ID") }
    originalIntact()
}

internal fun FilesQaWorkflows.rescan() {
    more("artifacts", pin = true)
    total(2)
    show(mapleOrder(3), shelf)
    wire.catalog.changeIndex()
    icon("Refresh artifacts")
    show(hasText("1 chats unavailable"), shelf)
    total(2, 2)
    show(mapleOrder(3), shelf)
    wire.catalog.changeIndex()
    tap(hasText("Retry"), shelf)
    total(2)
    show(mapleOrder(2), shelf)
    ui.onNodeWithText("1 chats unavailable").assertDoesNotExist()
}

internal fun FilesQaWorkflows.hide() {
    page("Artifacts")
    total(2)
    show(hasText("Ivy order"), shelf)
    reads.file(ORDER, "stat", "read-text")
    tap(mapleOrder(3), shelf)
    show("Maple kept the gold order.")
    tap("2 source chats")
    show("Latest order")
    show("Early order")
    back()
    artifactAction("order.txt", "Hide on this device")
    show("Hidden in Artifacts")
    total(1)
    show(hasText("Ivy order"), shelf)
    originalIntact()
    tap(hasTestTag("tab-bots"))
    show(hasTestTag("composer"))
    restart()
    originalIntact()
    page("Artifacts")
    total(1)
    reads.file(ORDER, "stat", "read-text", ivyOrder = true)
    tap(hasText("Ivy order"), shelf)
    show("Ivy kept the violet order.")
    back()
    filter("type", "Hidden")
    total(1)
    show(mapleOrder(3), shelf)
    artifactAction("order.txt", "Show again")
    show("Restored to Artifacts")
    show(hasText("No hidden items"), shelf)
    tap(hasText("Show all"), shelf)
    total(2)
    show(mapleOrder(3), shelf)
}

internal fun FilesQaWorkflows.unpin() {
    more("artifacts")
    total(2)
    show(hasText("Maple order") and hasText("Maple · Latest order · ×3"), shelf)
    show(hasText("Ivy order"), shelf)
    artifactAction("Maple order", "Hide on this device")
    total(1)
    page("Tiles", "dashboards")
    show(hasTestTag("pin-card-Ivy order"))
    ui.onNodeWithTag("pin-card-Maple order").assertDoesNotExist()
    page("Artifacts")
    filter("type", "Hidden")
    total(1)
    artifactAction("Maple order", "Show again")
    tap(hasText("Show all"), shelf)
    total(2)
    artifactAction("Maple order", "Unpin from Tiles")
    show(dialog and hasText("Unpin “Maple order”?"))
    dialogButton("Cancel")
    show(hasText("Maple order"), shelf)
    artifactAction("Maple order", "Unpin from Tiles")
    show(dialog and hasText("Unpin “Maple order”?"))
    wire.pins.approve(Edit.REMOVE)
    dialogButton("Unpin")
    show("Unpinned from Tiles")
    // The current UI separates shared unpinning from device-local hiding.
    show(mapleOrder(3), shelf)
    artifactAction("order.txt", "Hide on this device")
    total(1)
    show(hasText("Ivy order"), shelf)
    page("Tiles", "dashboards")
    show(hasTestTag("pin-card-Ivy order"))
    ui.onNodeWithTag("pin-card-Maple order").assertDoesNotExist()
}
