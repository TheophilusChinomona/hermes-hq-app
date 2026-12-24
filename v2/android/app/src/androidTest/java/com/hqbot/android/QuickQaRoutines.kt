package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.junit.Assert.*

internal fun QuickQaFlows.linkedPrompt() {
    seed()
    more()
    option("Prompt library")
    button("New")
    enter(hasText("Title (optional)"), "Paper check")
    enter(hasText("Prompt"), "List {{stock}}.")
    button("Save")
    val add = hasText("Add to Favorites") and hasClickAction()
    await(hasScrollToIndexAction()).performScrollToNode(add)
    tap(add)
    await(hasTestTag("quick.setup.name") and hasText("Paper check"))
    await(hasText("Open as a draft only") and isOn())
    button("Add")
    favorites()
    val tile = board().rows("tiles").single()
    val id = tile.getString("id")
    val source = read { prefs.rows("snippets").single().copyObject() }
    assertEquals(source.getString("id"), tile.getString("promptId"))
    relaunch()

    search()
    open(id, "Paper check")
    await(hasTestTag("quick.review.open")).assertIsNotEnabled()
    enter(hasText("stock"), "red paper")
    await(hasText("List red paper."))
    ui.onNodeWithTag("quick.ask.send").assertDoesNotExist()
    // Simulate the library changing between review and use. Nothing should append the old preview.
    source.put("text", "Compare {{stock}} with the last {{stock}} sample.")
    read { set("snippets", JSONArray().put(source)) }
    await(hasText("The action, prompt or target changed. Close and review the latest version."))
    ui.onNodeWithTag("quick.review.open").assertDoesNotExist()
    preserved()
    icon("Close Review action")
    open(id, "Paper check")
    await(hasText("This prompt changed. Review its current text below."))
    await(hasTestTag("quick.review.open")).assertIsNotEnabled()
    ui.onNodeWithText("red paper").assertDoesNotExist()
    enter(hasText("stock"), "blue paper")
    val preview = "Compare blue paper with the last blue paper sample."
    await(hasText(preview))
    ui.onNodeWithTag("quick.ask.send").assertDoesNotExist()
    formTap(hasTestTag("quick.review.open"))
    appended(preview)
    relaunch()
    assertEquals("List {{stock}}.", record(id).text("message"))
    assertFalse(board().toString().contains("blue paper"))
    assertEquals(source.text("text"), read { prefs.rows("snippets").single().text("text") })
    wire.verify()
}

internal fun QuickQaFlows.editRoutine() {
    val first = obj("id" to "note", "kind" to "send", "bot" to "default",
        "message" to "Set aside the rough proof.")
    val second = obj("id" to "visit", "kind" to "open-chat", "bot" to "ivy")
    seed(quickQaTile("pair", "routine", "Proof review", "gatewayId" to account,
        "steps" to JSONArray().put(first).put(second)))
    relaunch()
    fromComposer()
    open("pair", "Proof review")
    await(hasText("0 of 2 steps reviewed on this device."))
    await(hasText("2. Open Bot chat"))
    formTap(hasTestTag("quick.review.open") and hasText("Open draft"))
    appended(first.getString("message"))
    assertEquals(1, board().child("routineReviews").child("pair").getInt("count"))
    relaunch()

    fromComposer()
    edit("pair", "Proof review")
    formTap(hasContentDescription("Move step 2 up"))
    await(hasText("Step 1 · Only the last step can open a destination."))
    await(hasText("Save") and hasClickAction()).assertIsNotEnabled()
    formTap(hasContentDescription("Move step 1 down"))
    formTap(hasText("Bot") and hasText("@ivy"))
    menu("@default")
    button("Save")
    favorites()
    val steps = record("pair").rows("steps")
    assertTrue(sameJson(first, steps.first()))
    assertEquals("default", steps.last().text("bot"))
    open("pair", "Proof review")
    await(hasText("1. Message · Added to draft"))
    await(hasText("1 of 2 steps reviewed on this device."))
    ui.onNodeWithTag("quick.ask.send").assertDoesNotExist()
    formTap(hasTestTag("quick.review.open") and hasText("Open chat"))
    mapleChat()
    back()
    favorites()
    open("pair", "Proof review")
    await(hasText("2. Open Bot chat · Opened"))
    await(hasText("Review complete. Check drafts and job status in their original screens."))
    ui.onNodeWithTag("quick.review.open").assertDoesNotExist()
    icon("Close Review routine")

    // Editing an already completed step invalidates the receipt for that prefix.
    edit("pair", "Proof review")
    enter(hasText("Message"), "Set aside the final proof.")
    button("Save")
    favorites()
    open("pair", "Proof review")
    await(hasText("0 of 2 steps reviewed on this device."))
    await(hasText("Set aside the final proof."))
    formTap(hasText("Stop review"))
    returnToMaple()
    wire.verify()
}

internal fun QuickQaFlows.readOnlySchedule() {
    wire.locked = true
    seed(quickQaTile("proofs", "run-job", "Print review", "job" to "ivy|proof",
        "jobName" to "Print digest", "gatewayId" to account))
    more()
    val before = wire.ivyReads
    open("proofs", "Print review")
    await(hasText("Read-only · Open Jobs to view this schedule.", substring = true))
    assertTrue(wire.ivyReads > before)
    ui.onNodeWithTag("quick.review.job").assertDoesNotExist()
    await(hasTestTag("quick.review.open") and isEnabled()).assertExists()
    preserved()
    wire.verify()
    formTap(hasText("Close"))
    returnToMaple()
}

internal fun QuickQaFlows.ambiguousRoutine() {
    val words = "List the new paper proofs."
    val steps = JSONArray()
        .put(obj("kind" to "send", "id" to "ask", "bot" to "ivy", "message" to words))
        .put(obj("kind" to "run-job", "id" to "run", "job" to "ivy|proof", "jobName" to "Print digest"))
    wire.duplicateJob = true
    seed(quickQaTile("proofs", "routine", "Print review", "steps" to steps, "gatewayId" to account))
    more()
    val before = wire.ivyReads
    open("proofs", "Print review")
    await(hasText("Step 2 · The schedule could not be verified", substring = true))
    assertTrue(wire.ivyReads > before)
    listOf("quick.ask.send", "quick.review.job", "quick.review.open").forEach {
        ui.onNodeWithTag(it).assertDoesNotExist()
    }
    wire.verify()
    assertFalse(board().has("routineReviews"))
    val failed = wire.ivyReads
    wire.duplicateJob = false
    formTap(hasTestTag("quick.review.retry"))
    await(hasText("0 of 2 steps reviewed on this device."))
    assertTrue(wire.ivyReads > failed)
    await(hasText("Print digest · @ivy", substring = true))
    await(hasText(words))
    ui.onNodeWithTag("quick.review.job").assertDoesNotExist()
    await(hasTestTag("quick.ask.send") and isEnabled()).performScrollTo()
    wire.expect(QuickQaWrite.SEND, words)
    tag("quick.ask.send")
    await(hasText("1. Message · Message accepted"))
    wire.verify(QuickQaWrite.SEND)
    wire.reply("The proof list is ready.")
    until { read { chats[threadKey("ivy", "room")]?.rows?.lastOrNull()?.text == "The proof list is ready." } }
    preserved()
    formTap(hasTestTag("quick.review.job"))
    await(dialog and hasText("Bot · @ivy"))
    await(dialog and hasText("Delivery · local"))
    wire.verify(QuickQaWrite.SEND)
    wire.expect(QuickQaWrite.RUN)
    tag("quick.confirm")
    await(hasText("2. Review a job · Run requested"))
    await(hasText("2 of 2 steps reviewed on this device."))
    wire.verify(QuickQaWrite.SEND, QuickQaWrite.RUN)
    formTap(hasText("Close"))
    open("proofs", "Print review")
    await(hasText("Review complete. Check drafts and job status in their original screens."))
    ui.onNodeWithTag("quick.ask.send").assertDoesNotExist()
    ui.onNodeWithTag("quick.review.job").assertDoesNotExist()
    icon("Close Review routine")
    returnToMaple()
    wire.verify(QuickQaWrite.SEND, QuickQaWrite.RUN)
}
