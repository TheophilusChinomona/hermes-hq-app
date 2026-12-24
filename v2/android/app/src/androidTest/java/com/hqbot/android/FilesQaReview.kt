package com.hqbot.android

import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import com.hqbot.android.FilesQaDocuments.LEDGER
import com.hqbot.android.FilesQaDocuments.REPORT
import org.junit.Assert.*

internal fun FilesQaWorkflows.reviewIvy() {
    more("artifacts")
    show(hasText("1 item · 1 chats checked"), shelf)
    show(hasText("Pinned"), shelf)
    reads.file(LEDGER, "stat", "read-text")
    tap(hasText("Winter schedule") and hasText("Ivy · Winter inventory"), shelf)
    show("Mount the winter prints before Friday.")
    wire.approveIvyChat()
    tap("Show in chat")
    show(composer and isEnabled())
    show("Ivy’s winter session")
    originalIntact(inIvy = true)
    ui.runOnIdle { assertEquals("winter", model().selected?.sid) }
    reads.file(LEDGER, "stat", "read-text")
    systemBack()
    show("Mount the winter prints before Friday.")
    originalIntact()
    fun request() {
        icon("File actions")
        option("Review in chat")
        show(dialog and hasText("Open a draft with ivy?"))
        originalIntact()
        ui.runOnIdle {
            assertEquals("room", model().selected?.sid)
            assertEquals("default", model().selected?.profile)
        }
    }
    request()
    dialogButton("Cancel")
    show(LEDGER)
    originalIntact()
    request()
    dialogButton("Review in chat")
    val context = "Please review this file with me.\n$LEDGER"
    show(composer and hasText(context))
    closeKeyboard()
    show("Ivy’s winter session")
    val target = ui.runOnIdle {
        val selected = checkNotNull(model().selected)
        assertEquals("ivy", selected.profile)
        assertEquals("winter", selected.sid) // Ivy's main chat is a different session.
        assertEquals("ivy", model().api?.profile)
        selected.key
    }
    val question = "$context\nWhich prints should we mount first?"
    enter(composer, question)
    originalIntact(inIvy = true)
    tap(hasTestTag("tab-bots"))
    if (ui.runOnIdle { model().nav.page == "bots" }) tap(hasText("Maple"))
    show("Saved studio note")
    ui.runOnIdle { assertEquals(question, model().drafts[target]?.text) }
}

/** Exercise the same signed-in HTML report with writable and restricted access. */
internal fun FilesQaWorkflows.ask(limited: Boolean) {
    if (limited) {
        page("Gateways")
        tap("Read-only gateway")
        tap("Use read-only")
        ui.waitUntil(15_000) { ui.runOnIdle { model().readOnly && model().online && !model().switching } }
        restart()
        show(hasTestTag("gateway.readOnlyBanner"))
        ui.onNodeWithTag("send").assertDoesNotExist()
        originalIntact()
    }
    page("Tiles", "dashboards")
    val card = hasContentDescription("Print totals") and hasClickAction()
    show(card and hasText("Show preview"))
    reads.file(REPORT, "stat", "download")
    tap(card)
    show(card and hasText("Seven frames are ready.", substring = true))
    tap(card)
    show("Static page · Scripts and external resources are off")
    show(hasText("Seven frames are ready.", substring = true))
    icon("Report actions")
    show(popup and hasText("View source file"))
    if (limited) {
        show(popup and hasText("Tile details"))
        ui.onNode(popup and hasText("Ask for a change")).assertDoesNotExist()
        Espresso.pressBack()
        ui.onNodeWithText("Comment on this page").assertDoesNotExist()
        originalIntact()
        return
    }
    option("Ask for a change")
    show("Print totals · Maple")
    val review = hasTestTag("tile.new.make") and hasText("Review in chat")
    show(review).assertIsNotEnabled()
    val question = "Which frames still need labels?"
    enter(hasText("What should change?") and hasSetTextAction(), question)
    back()
    show(dialog and hasText("Discard changes?"))
    dialogButton("Keep editing")
    show(hasSetTextAction() and hasText(question))
    originalIntact()
    tap(review)
    reviewedAppend("About my tile Print totals at $REPORT\n$question\n" +
        "Show me the proposed changes before replacing any files.")
}
