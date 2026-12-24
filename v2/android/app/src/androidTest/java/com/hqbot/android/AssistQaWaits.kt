package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import org.junit.Assert.*

private fun deliveries(ivy: String = "working") = listOf(
    obj("delivery_id" to "cover", "target" to "ivy", "target_handle" to "Ivy",
        "state" to ivy, "waiting_on" to "clarify", "preview" to "Check the cover stock."),
    // A reported teammate need not have a declared Bot Chat on this account.
    obj("delivery_id" to "fold", "target" to "wren", "target_handle" to "Wren",
        "state" to "queued", "preview" to "Choose a fold."),
)

private fun AssistQa.twoWaits() {
    gate.waits = deliveries()
    inspect("Waiting on teammates")
    header("Waiting on teammates")
    icon("Refresh Waiting on teammates")
    item("Check the cover stock.")
    item(hasContentDescription("Open Ivy"))
    item("Choose a fold.")
    item(hasContentDescription("Dismiss Wren, Queued"))
    app.absent(dialog and hasContentDescription("Open Wren"))
    closePanel()
    backToChat()
    app.tap(hasContentDescription("Waiting on teammates, 2 teammates"))
}

private fun AssistQa.dismissOnly(description: String, id: String, status: String) {
    item(hasContentDescription(description) and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
    app.until("only the reviewed status is hidden") { !app.exists(dialog and hasContentDescription(description)) }
    val record = app.state { prefs.child("dismissedActivity").child(app.original) }
    assertTrue(sameJson(obj("id" to id, "state" to status), record.rows("waits").single()))
    app.absent(dialog and hasText("Dismiss all"))
}

internal fun AssistQa.backgroundAndOpenTeammate() {
    val task = "Ask Ivy to check the cover stock and Wren to choose a fold."
    val answer = "The linen cover is lighter."
    action("Background task")
    app.type(hasTestTag("side-input"), task)
    app.node(hasTestTag("side-ask") and hasText("Start task") and isEnabled())
        .performSemanticsAction(SemanticsActions.OnClick) {
            gate.allow("prompt.background", obj("session_id" to "rt", "text" to task), obj("task_id" to "covers"))
            assertTrue(it())
        }
    app.waitState("background receipt") { sideDesk.chats[app.original]?.singleOrNull()?.task == "covers" }
    app.icon("Close side question")
    val background = hasText("Background task") and hasClickAction()
    app.node(background and hasText("Working…")).assertIsDisplayed()

    twoWaits()
    dismissOnly("Dismiss Wren, Queued", "fold", "Queued")
    item("Check the cover stock.")
    item(hasContentDescription("Open Ivy")).performClick()
    app.chat("ivy", "room")
    app.node(app.transcript and hasText("Ivy fern plans")).assertIsDisplayed()
    assertEquals(listOf("default/room", "ivy/room"), app.wire.resumes.toList())
    val other = app.write("Keep Ivy’s cover note.")
    assertEquals("rt-ivy-room", app.state { chat?.runtime })
    assertEquals(mainDraft, app.state { drafts[app.original] })
    app.absent(background)
    app.absent(hasContentDescription("Waiting on teammates, 1 teammate"))

    // The two Bot Chats have the same stored ID. Only the original socket can settle this task.
    event("background.complete", "task_id" to "covers", "profile" to "ivy", "text" to "Foreign answer")
    event("background.complete", "task_id" to "other", "profile" to "default", "text" to "Other task")
    event("background.complete", "task_id" to "covers", "profile" to "default", "question" to task, "text" to answer)
    app.waitState("Maple’s background answer") { sideDesk.chats[app.original]?.singleOrNull()?.answer == answer }
    app.chat("ivy", "room", other)
    assertTrue(app.state { sideDesk.chats[threadKey("ivy", "room")].isNullOrEmpty() })
    app.absent(hasText(answer))
    app.root("bots")
    app.tapText("Maple")
    home()
    app.node(hasContentDescription("Waiting on teammates, 1 teammate"))
    app.tap(background and hasText(answer))
    val sheet = hasAnyAncestor(hasTestTag("side-question"))
    app.node(sheet and hasText(answer)).assertIsDisplayed()
    app.node(sheet and hasText("Add answer to draft"))
    app.icon("Close side question")
    app.until("closed background task") { !app.exists(hasTestTag("side-question")) }
    assertEquals(other, app.state { drafts[threadKey("ivy", "room")] })
    assertEquals(listOf("Saved studio note"), app.state { chat!!.rows.map { it.text } })
    assertEquals(1, gate.calls.count { it == "prompt.background" })
}

internal fun AssistQa.waitDismissalSurvivesOnlyTheSameStatus() {
    twoWaits()
    dismissOnly("Dismiss Ivy, Working", "cover", "Working")
    item("Choose a fold.")
    closePanel()
    reopen()
    app.tap(hasContentDescription("Waiting on teammates, 1 teammate"))
    item("Choose a fold.")
    app.absent(dialog and hasText("Check the cover stock."))

    gate.sender = "ivy"
    gate.waits = deliveries("waiting_on_you")
    val stale = "Couldn’t refresh. Showing the last known status."
    icon("Refresh Waiting on teammates")
    item(stale)
    item("Choose a fold.")
    app.absent(dialog and hasText("Question for you"))
    gate.sender = "default"
    icon("Refresh Waiting on teammates")
    item("Question for you")
    app.absent(dialog and hasText(stale))
    item(hasContentDescription("Dismiss Ivy, Question for you"))
    item("Choose a fold.")
    item("Dismiss all")
    closePanel()
    app.node(hasContentDescription("Waiting on teammates, Teammate needs you")).assertIsDisplayed()
    assertTrue(gate.calls.none { it == "prompt.background" })
}
