package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import org.junit.Assert.*

private const val MAKE_WORDS = "Show the number of approved prints"
private const val COPY_WORDS = "Count only the second collection"
private const val CHANGE_WORDS = "Include the reprints too"
private const val WORKING = "The Bot is working. Open the chat to check for questions."

private fun DashboardDeviceFlows.reviewAndSend(words: String, lead: String, source: Pair<String, Int>? = null) {
    await(hasTestTag("tile.request.prompt") and hasText(words))
    tapTag("tile.request.details")
    val message = await(hasTestTag("tile.request.full")).fetchSemanticsNode()
        .config[SemanticsProperties.Text].single().text
    assertTrue(message.startsWith(lead))
    assertTrue(words in message && "Leave scripts, jobs and pins alone." in message)
    if (source != null) assertTrue("\"${source.first}\"" in message)
    tapTag("tile.request.details")
    scope()
    wire.maker.allowSend(message, source)
    tapTag("tile.request.send")
    await(dialog and hasText(WORKING))
    wire.maker.verify()
    scope()
}

private fun DashboardDeviceFlows.makeRequest() {
    more()
    tapTag("tile.new")
    input(hasTestTag("tile.new.what"), MAKE_WORDS)
    tapTag("tile.new.make")
    await(hasTestTag("tile.request.prompt") and hasText(MAKE_WORDS))
    tap(dialog and hasText("Edit request"))
    await(hasTestTag("tile.new.what") and hasText(MAKE_WORDS))
    wire.maker.verify()
    tapTag("tile.new.make")
    reviewAndSend(MAKE_WORDS, "Create a dashboard tile for $MAKE_WORDS.")
}

private fun DashboardDeviceFlows.closeRequest() {
    icon("Close tile request")
    gone(hasContentDescription("Close tile request"))
    await(hasText("Tile requests · 1"))
}

private fun DashboardDeviceFlows.readResult(title: String, vararg files: Pair<String, Int>) {
    await(dialog and hasText("Ready to review"))
    wire.maker.expectFiles(*files)
    tapTag("tile.request.read")
    await(hasTestTag("tile.request.apply") and isEnabled())
    await(dialog and hasText(title))
    wire.maker.verify()
    scope()
}

private fun DashboardDeviceFlows.addResult(path: String, turn: Int, original: Pair<String, Int>? = null) {
    if (original == null) wire.maker.expectFiles(path to turn)
    else wire.maker.expectFiles(path to turn, original)
    expectAdd(path, "maker-store-$turn", "Tile request")
    tapTag("tile.request.apply")
    notice("Added to Main")
    gone(hasTestTag("tile.request.inbox"))
    board()
    wire.maker.verify()
}

internal fun DashboardDeviceFlows.generateAndRevise() {
    makeRequest()
    closeRequest()
    relaunch()
    search()
    await(hasText("Tile requests · 1"))
    assertEquals(0, wire.writes())
    wire.maker.complete(QA_MADE_FILE, "Approved prints", 17)
    text("Tile requests · 1")
    readResult("Approved prints", QA_MADE_FILE to 1)
    assertEquals(0, wire.writes())
    addResult(QA_MADE_FILE, 1)
    await(card("Counts") and hasText("Show preview"), boardList)
    val first = wire.data().rows("pins").first()

    // The other Bot has the exact same path. The source proof and every download must use Maple.
    actions("Counts", "Duplicate with Bot")
    input(hasTestTag("tile.request.words"), COPY_WORDS)
    wire.maker.expectFiles(QA_MADE_FILE to 1)
    tapTag("tile.request.prepare")
    await(dialog and hasText("Approved prints"))
    reviewAndSend(COPY_WORDS, "Make a new, separate dashboard tile based on", QA_MADE_FILE to 1)
    wire.maker.complete(QA_COPY_FILE, "Second collection", 20)
    text("Check for reply")
    readResult("Second collection", QA_COPY_FILE to 2, QA_MADE_FILE to 1)
    await(dialog and hasText("The original is unchanged.", substring = true))
    addResult(QA_COPY_FILE, 2, QA_MADE_FILE to 1)
    await(card("Variation") and hasText("Show preview"), boardList)
    sameDashboardJson(wire.data().rows("pins")[1], first)
    val placement = wire.data()

    actions("Variation", "Change with Bot")
    input(hasTestTag("tile.request.words"), CHANGE_WORDS)
    wire.maker.expectFiles(QA_COPY_FILE to 2)
    tapTag("tile.request.prepare")
    await(dialog and hasText("Second collection"))
    reviewAndSend(CHANGE_WORDS, "Revise the existing dashboard tile at", QA_COPY_FILE to 2)
    wire.maker.complete(QA_COPY_FILE, "With reprints", 23)
    text("Check for reply")
    readResult("With reprints", QA_COPY_FILE to 3, QA_COPY_FILE to 2)
    await(hasTestTag("tile.request.apply") and hasText("Refresh original tile"))
    wire.maker.expectFiles(QA_COPY_FILE to 3, QA_COPY_FILE to 2)
    tapTag("tile.request.apply")
    notice("Tile checked. Refreshing the original.")
    gone(hasTestTag("tile.request.inbox"))
    board()
    sameDashboardJson(wire.data(), placement)
    actions("Variation", "Tile details")
    await(hasText("Tile request · maker-store-2"), hasScrollToIndexAction())
    icon("Go back")
    // Check actual file contents on the board via both original stored chats, not just the result dialog.
    wire.maker.expectPreview(QA_COPY_FILE, 2)
    tap(card("Variation") and hasText("Show preview"), boardList)
    await(card("Variation") and hasText("With reprints") and hasText("23"), boardList)
    wire.maker.expectPreview(QA_MADE_FILE, 1)
    tap(card("Counts") and hasText("Show preview"), boardList)
    await(card("Counts") and hasText("Approved prints") and hasText("17"), boardList)
    await(card("Ivy counts") and hasText("Show preview"), boardList)
    wire.maker.finish(3)
}

/** Reject another generation, then changed review bytes. Recover a committed write with no receipt exactly once. */
internal fun DashboardDeviceFlows.recover() {
    makeRequest()
    wire.maker.complete(QA_MADE_FILE, "Approved prints", 17, stale = true)
    text("Check for reply")
    await(dialog and hasText("HQ couldn’t verify this reply. Check the original chat."))
    ui.onNodeWithTag("tile.request.read").assertDoesNotExist()
    wire.maker.correctReceipt()
    text("Check for reply")
    readResult("Approved prints", QA_MADE_FILE to 1)
    wire.maker.replace(QA_MADE_FILE, "Recounted prints", 18)
    wire.maker.expectFiles(QA_MADE_FILE to 1)
    tapTag("tile.request.apply")
    await(dialog and hasText("The file changed. Check the reply and review the file again."))
    wire.maker.verify()
    assertEquals(0, wire.writes())
    closeRequest()
    text("Tile requests · 1")
    readResult("Recounted prints", QA_MADE_FILE to 1)
    wire.maker.expectFiles(QA_MADE_FILE to 1)
    expectAdd(QA_MADE_FILE, "maker-store-1", "Tile request", uncertain = true)
    tapTag("tile.request.apply")
    await(dialog and hasText("The save is unconfirmed.", substring = true))
    assertEquals(1, wire.writes())
    closeRequest()
    relaunch()
    search()
    text("Tile requests · 1")
    await(dialog and hasText("The reviewed files are on the requested page."))
    ui.onNodeWithTag("tile.request.apply").assertDoesNotExist()
    tapTag("tile.request.saved")
    notice("Found the saved tile on the board.")
    gone(hasTestTag("tile.request.inbox"))
    await(card("Counts") and hasText("Show preview"), boardList)
    assertEquals(1, wire.writes())
    wire.maker.finish(1)
}
