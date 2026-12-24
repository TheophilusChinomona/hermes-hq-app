package com.hqbot.android

import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import org.junit.Assert.*
import java.util.concurrent.atomic.AtomicInteger

private fun DashboardDeviceFlows.openControls() {
    more()
    await(card("Press review") and hasText("Show preview"), boardList)
    wire.live.expectPreview()
    tap(card("Press review"))
    await(card("Press review") and hasText("Proof count 12", substring = true), boardList)
    wire.gate.verify()
    tap(card("Press review"))
    await(hasText("Static page · Scripts and external resources are off"))
    await(hasTestTag("tile.controls.toggle"), hasScrollToIndexAction())
    ui.onNodeWithTag("tile.control.0").assertDoesNotExist()
}

private fun DashboardDeviceFlows.controls() {
    tapTag("tile.controls.toggle", hasScrollToIndexAction())
    await(hasTestTag("tile.control.0") and hasText("Prepare proof note"))
    await(hasTestTag("tile.control.1") and hasText("Read counts"))
    // A slash command, disabled button, script and compound handler must add no native action.
    val action = hasAnyAncestor(hasTestTag("tile.controls")) and hasClickAction() and !hasTestTag("tile.controls.toggle")
    ui.onAllNodes(action).assertCountEquals(2)
}

private fun DashboardDeviceFlows.draftReview() {
    tapTag("tile.control.0")
    await(dialog and hasText("Review tile request"))
    await(dialog and hasText(" · default", substring = true))
    await(dialog and hasText("Source chat · room"))
    await(dialog and hasText(QA_CHAT_FILE))
    await(dialog and hasText(QA_CONTROL_WORDS))
    wire.gate.verify()
    scope()
}

private fun DashboardDeviceFlows.acceptDraft() {
    wire.live.expectReview()
    tapTag("tile.review.confirm")
    expectedDraft = if (draft.isEmpty()) QA_CONTROL_WORDS else "$draft\n\n$QA_CONTROL_WORDS"
    chat()
    wire.gate.verify()
    ui.runOnIdle {
        assertTrue(model().chat!!.rows.none { it.text.contains(QA_CONTROL_WORDS) })
        assertTrue(model().draft().files.isEmpty())
    }
}

private fun findDashboardWebView(view: View): WebView? {
    if (view is WebView) return view
    if (view is ViewGroup) for (i in 0 until view.childCount) {
        findDashboardWebView(view.getChildAt(i))?.let { return it }
    }
    return null
}

internal fun DashboardDeviceFlows.reviewControl() {
    // The attachment is not a grant, even though this exact file is already on the board.
    wire.live.attachment(true)
    await(hasTestTag("chat-media")).performClick()
    await(hasTestTag("chat.page.layout"))
    // The remote fixture can finish after the page container first enters the composition.
    ui.waitUntil(10_000) {
        wire.gate.checkRequests()
        ui.runOnIdle {
            findDashboardWebView(activity.window.decorView)?.let { it.progress == 100 && it.contentHeight > 0 } == true
        }
    }
    val matches = AtomicInteger(-1)
    ui.runOnIdle {
        val web = checkNotNull(findDashboardWebView(activity.window.decorView))
        assertFalse(web.settings.javaScriptEnabled)
        assertTrue(web.settings.blockNetworkLoads)
        web.setFindListener { _, count, done ->
            if (done) { matches.set(count); web.clearMatches() }
        }
        web.findAllAsync("Proof count 12")
    }
    ui.waitUntil(10_000) { wire.gate.checkRequests(); matches.get() >= 0 }
    assertTrue(matches.get() > 0)
    ui.onNodeWithTag("tile.controls.toggle").assertDoesNotExist()
    ui.onNodeWithTag("tile.review.confirm").assertDoesNotExist()
    Espresso.pressBack()
    gone(hasTestTag("chat.page.layout"))
    wire.live.attachment(false)
    chat()

    openControls()
    controls()
    draftReview()
    tap(dialog and hasText("Cancel"))
    gone(hasTestTag("tile.review.confirm"))
    scope()
    draftReview()
    wire.live.expectReview(stale = true)
    tapTag("tile.review.confirm")
    await(hasText("The file changed. Refresh the preview and review the control again."), hasScrollToIndexAction())
    wire.gate.verify()
    scope()
    wire.live.expectPreview()
    icon("Refresh tile")
    await(hasText("Proof count 13", substring = true), hasScrollToIndexAction())
    controls()
    tapTag("tile.control.1")
    await(dialog and hasText("Refresh this tile?"))
    wire.live.expectReview(refresh = true)
    tapTag("tile.review.confirm")
    await(hasText("Proof count 19", substring = true), hasScrollToIndexAction())
    wire.gate.verify()
    scope()
    controls()
    draftReview()
    acceptDraft()

    // The same path on Ivy stays unapproved. Turning off Maple's permission survives a cold model.
    wire.live.expectPreview()
    search()
    await(card("Press review") and hasText("Proof count 19", substring = true), boardList)
    await(card("Ivy proof") and hasText("Show preview"), boardList)
    actions("Press review", "Hide preview")
    await(card("Press review") and hasText("Show preview"), boardList)
    relaunch()
    more()
    await(card("Press review") and hasText("Show preview"), boardList)
}

internal fun DashboardDeviceFlows.sendControl() {
    openControls()
    controls()
    draftReview()
    acceptDraft()
    // A separate, deliberate chat action is the only authorization to submit.
    wire.gate.allow("send reviewed note")
    tapTag("send")
    val answer = "The gallery opens on Friday."
    ui.waitUntil(15_000) { ui.runOnIdle {
        model().sending.isEmpty() && model().draft().text.isEmpty() && model().chat?.rows?.lastOrNull()?.text == answer
    } }
    // Rich replies can use a native TextView, which has no Compose Text semantics.
    await(hasTestTag("bubble-assistant"), hasTestTag("transcript")).assertIsDisplayed()
    expectedDraft = ""
    scope()
    wire.live.expectPreview()
    search()
    await(card("Press review") and hasText("Proof count 27", substring = true), boardList)
    await(card("Ivy proof") and hasText("Show preview"), boardList)
}

internal fun DashboardDeviceFlows.restore(picker: DashboardPngPicker) {
    val versions = hasScrollToIndexAction() and hasAnyAncestor(hasTestTag("tile.versions.sheet"))
    fun select(number: Int, expected: String) {
        tapTag("tile.version.$number", versions)
        await(hasText("Static preview · Scripts and external resources are off"), versions)
        await(hasText(expected), versions)
        ui.onNodeWithTag("tile.controls.toggle").assertDoesNotExist()
    }
    fun rollback() {
        tapTag("tile.version.restore", versions)
        await(dialog and hasText("Replace the tile with version 1?"))
        await(dialog and hasText(" · ivy", substring = true))
        await(dialog and hasText(QA_VERSION_FILE))
        await(dialog and hasText("HQ will keep a copy of the current design", substring = true))
    }
    more()
    await(card("Print editions") and hasText("Show preview"), boardList)
    wire.history.allowPreview()
    tap(card("Print editions"))
    await(card("Print editions") and hasText("Copper edition") and hasText("53"), boardList)
    tap(card("Print editions"))
    icon("Report actions")
    menu("Versions")
    select(2, "Amber edition\n42")
    tap(hasText("All versions"), versions)
    select(1, "Blue edition\n31")
    rollback()
    tap(dialog and hasText("Cancel"))
    gone(hasTestTag("tile.review.confirm"))
    rollback()
    wire.history.reviseLiveData()
    tapTag("tile.review.confirm")
    await(hasText("This tile or its history changed. Refresh and review it again."))
    wire.gate.verify()
    icon("Refresh versions")
    select(1, "Blue edition\n31")
    rollback()
    wire.history.allowRestore()
    tapTag("tile.review.confirm")
    await(hasText("Restored version 1."))
    await(hasTestTag("tile.version.1") and hasText("Version 1 · Current"), versions)
    await(hasTestTag("tile.version.3"), versions)
    wire.history.finish()
    icon("Go back")
    await(hasText("Blue edition"), hasScrollToIndexAction())
    await(hasText("31"))
    ui.onNodeWithText("Copper edition").assertDoesNotExist()
    icon("Report actions")
    menu("Tile details")
    await(hasText("Last checked version"), hasScrollToIndexAction())
    await(hasText("1"))
    icon("Go back")
    await(hasText("Blue edition"), hasScrollToIndexAction())

    fun snapshot() {
        icon("Report actions")
        menu("Save tile as PNG")
        val face = hasAnyAncestor(hasTestTag("tile.snapshot"))
        await(face and hasText("Blue edition"))
        await(face and hasText("31"))
        ui.onNode(face and hasText("Copper edition")).assertDoesNotExist()
        await(hasTestTag("tile.snapshot.save") and isEnabled()).performScrollTo()
    }
    snapshot()
    tap(dialog and hasText("Cancel"))
    gone(hasTestTag("tile.snapshot"))
    snapshot()
    picker.allowSave()
    tapTag("tile.snapshot.save")
    notice("Tile image saved")
    picker.verifyPng()
    icon("Go back")
    relaunch()
    search()
    await(card("Print editions") and hasText("Blue edition") and hasText("31"), boardList)
    await(card("Maple edition") and hasText("Show preview"), boardList)
    actions("Print editions", "Versions")
    await(hasTestTag("tile.version.1") and hasText("Version 1 · Current"), versions)
    wire.history.finish()
    icon("Go back")
}

/** Losing the reviewed identity invalidates the control even if another Bot still owns that path. */
internal fun DashboardDeviceFlows.ownerRemoved() {
    openControls()
    controls()
    draftReview()
    val reads = wire.reads()
    wire.removeReviewedPin()
    tapTag("tile.review.confirm")
    await(hasText("This tile or its history changed. Refresh and review it again."), hasScrollToIndexAction())
    assertTrue(wire.reads() > reads)
    wire.gate.verify() // No post-removal file read was granted, including a read through the other Bot.
    scope()
    icon("Go back")
    relaunch()
    search()
    await(card("Ivy proof") and hasText("Show preview"), boardList)
    ui.onNode(card("Press review")).assertDoesNotExist()
}
