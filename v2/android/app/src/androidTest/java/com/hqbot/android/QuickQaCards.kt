package com.hqbot.android

import androidx.compose.ui.test.*
import org.junit.Assert.*

private fun paperTray() = quickQaTile("papers", "tasks", "Paper tray", "taskView" to "inbox")
private fun proofDesk() = quickQaTile("digest", "job-card", "Proof desk",
    "job" to "ivy|proof", "jobName" to "Print digest", "bot" to "ivy")

private val changedCard = hasText("The item or its access changed. Review the latest card.")

internal fun QuickQaFlows.changedTask() {
    seed(paperTray())
    more()
    val box = inside("papers", hasTestTag("quick.task.0"))
    tap(box and isOff() and hasContentDescription("Complete Count the sheets"))
    await(dialog and hasText("Mark task done?"))
    await(dialog and hasText("Count the sheets"))
    val reads = wire.taskReads
    wire.revisedTask = true
    tag("quick.confirm")
    await(changedCard)
    val revised = box and hasContentDescription("Complete Count the blue sheets")
    await(revised and isOff() and isEnabled())
    assertTrue(wire.taskReads > reads)
    wire.verify()

    tap(revised)
    await(dialog and hasText("Count the blue sheets"))
    wire.expect(QuickQaWrite.COMPLETE)
    tag("quick.confirm")
    await(box and isOn() and hasContentDescription("Reopen Count the blue sheets"))
    wire.verify(QuickQaWrite.COMPLETE)
    tap(inside("papers", hasTestTag("quick.detail.0") and hasText("Count the blue sheets")))
    await(hasTestTag("work.pin.task"))
    await(hasText("The tray is on the left."))
    await(hasText("Reopen") and hasClickAction())
    assertEquals("tasks", read { nav.page })
    preserved()
    returnToMaple()
    wire.verify(QuickQaWrite.COMPLETE)
}

internal fun QuickQaFlows.uncertainJob() {
    seed(proofDesk())
    search()
    val detail = inside("digest", hasTestTag("quick.detail.0") and hasText("Print digest"))
    val run = inside("digest", hasTestTag("quick.job.0") and hasContentDescription("Run Print digest"))
    await(detail and hasText("@ivy · 0 8 * * *"))
    tap(run)
    await(dialog and hasText("Run job now?"))
    await(dialog and hasText("Bot · @ivy"))
    await(dialog and hasText("Delivery · local"))
    wire.revisedJob = true
    tag("quick.confirm")
    await(changedCard)
    await(detail and hasText("@ivy · 0 9 * * *"))
    wire.verify()

    tap(run)
    await(dialog and hasText("Bot · @ivy"))
    await(dialog and hasText("Delivery · inbox"))
    wire.expect(QuickQaWrite.LOST_RUN)
    tag("quick.confirm")
    await(hasText("Couldn’t confirm the change. Check the item before trying again."))
    await(run and !isEnabled())
    wire.verify(QuickQaWrite.LOST_RUN)
    val reads = wire.ivyReads
    option("Refresh cards")
    until { wire.ivyReads > reads }
    await(run and !isEnabled())
    tap(detail)
    await(hasTestTag("work.pin.job"))
    await(hasText("Count the blue proofs."))
    ui.onNodeWithText("Count the frames.").assertDoesNotExist()
    val result = hasText("Evening proof run") and hasText("All 24 proofs checked.", substring = true)
    await(hasText("Run history"))
    val history = await(hasScrollToIndexAction())
    until {
        try {
            history.performScrollToNode(result)
            present(result)
        } catch (missing: AssertionError) {
            if ("No node found that matches" !in missing.message.orEmpty()) throw missing
            false
        }
    }
    await(result and hasClickAction()).assertIsDisplayed()
    assertEquals("jobs", read { nav.page })
    preserved()
    returnToMaple()
    wire.verify(QuickQaWrite.LOST_RUN)
}

internal fun QuickQaFlows.cardRecovery() {
    wire.tasksDown = true
    wire.locked = true
    seed(paperTray(), proofDesk())
    more()
    val task = inside("papers", hasTestTag("quick.task.0"))
    val job = inside("digest", hasTestTag("quick.job.0"))
    val detail = inside("digest", hasTestTag("quick.detail.0") and hasText("@ivy · 0 8 * * *"))
    // The feed loads tasks first. Jobs must still be readable after that request fails.
    reveal(tile("digest"))
    await(detail and isEnabled())
    assertTrue(wire.taskReads > 0)
    ui.onNode(job).assertDoesNotExist()
    reveal(tile("papers"))
    await(inside("papers", hasText("Open Tasks for details.", substring = true)))
    ui.onNode(task).assertDoesNotExist()

    wire.tasksDown = false
    option("Refresh cards")
    await(task and isOff() and !isEnabled())
    await(inside("papers", hasTestTag("quick.detail.0") and hasText("Count the sheets") and isEnabled()))
    wire.verify()
    wire.locked = false
    option("Refresh cards")
    await(task and isOff() and isEnabled())
    reveal(tile("digest"))
    await(job and isEnabled())
    await(detail)
    returnToMaple()
    wire.verify()
}

internal fun QuickQaFlows.owningRequest() {
    wire.approval = true
    seed(quickQaTile("pending", "approvals", "Requests"),
        quickQaTile("ivy-chat", "bot-card", "Ivy desk", "bot" to "ivy"),
        quickQaTile("maple", "approvals", "Maple only", "bot" to "default"))
    fromComposer()
    open("ivy-chat", "Ivy desk")
    ivyChat()
    await(hasText("Review request") and hasClickAction())
    back()
    favorites()
    reveal(tile("maple"))
    await(inside("maple", hasText("No pending requests")))
    reveal(tile("pending"))
    await(inside("pending", hasText("Waiting for you")))
    val row = inside("pending", hasTestTag("quick.detail.0"))
    tap(row and hasText("Paper proofs") and hasText("@ivy"))
    ivyChat()
    button("Review request")
    await(dialog and hasText("Read the paper sample list"))
    await(dialog and hasText("Allow once") and isEnabled())
    confirm("Cancel")
    assertTrue(wire.approval)
    wire.verify()

    button("Review request")
    await(dialog and hasText("Read the paper sample list"))
    wire.expect(QuickQaWrite.DENY)
    confirm("Deny")
    until { read { chat?.questions?.isEmpty() == true && answering.isEmpty() } }
    assertFalse(wire.approval)
    wire.verify(QuickQaWrite.DENY)
    back()
    favorites()
    reveal(tile("pending"))
    await(inside("pending", hasText("No pending requests")))
    ui.onNode(row).assertDoesNotExist()
    assertFalse(board().toString().contains("proof-request"))
    returnToMaple()
    wire.verify(QuickQaWrite.DENY)
}
