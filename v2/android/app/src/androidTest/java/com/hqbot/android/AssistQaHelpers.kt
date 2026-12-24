package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import com.hqbot.android.AssistQaChild.INK
import com.hqbot.android.AssistQaChild.PAPER
import org.json.JSONArray
import org.junit.Assert.*

private const val VERIFY_FAILED = "Couldn’t verify this helper. Nothing was sent. Refresh and review it again."
private const val UNKNOWN = "Outcome unknown. Check this helper before doing anything else. Nothing will be resent."

private fun AssistQa.refreshHelpers() {
    val before = gate.calls.count { it == "default/subagent.list" }
    icon("Refresh Helpers")
    app.until("refreshed attached helpers") {
        gate.checkRequests()
        gate.calls.count { it == "default/subagent.list" } > before &&
            app.exists(dialog and hasContentDescription("Refresh Helpers") and isEnabled())
    }
}

private fun AssistQa.openPair(onRequest: Boolean = true) {
    val run = if (onRequest) "proof-run" else "background-proof"
    gate.children = listOf(PAPER.row(), INK.row())
    event("message.start", "admission_id" to run, "run_id" to "proof")
    for (child in listOf(PAPER, INK)) {
        sendFrame("subagent.start", child.row().put("admission_id", run))
    }
    app.waitState("both helpers attached") {
        chat?.activity?.frames?.count { it.method == "subagent.start" && it.run == run } == 2
    }
    val inline = hasContentDescription("Helpers for this request, 2 helpers working") and
        hasAnyAncestor(hasTestTag("helpers.row:1"))
    val shelf = hasContentDescription("Helpers, 2 helpers working")
    val line = if (onRequest) inline else shelf
    app.node(line).performScrollTo().assertIsDisplayed()
    app.absent(if (onRequest) shelf else inline)
    app.tap(line)
    header("Helpers")
    // The two starts can straddle an automatic read. Reconcile the settled pair explicitly.
    refreshHelpers()
    item(hasText(PAPER.assignment) and hasText("Helper 1 · Running", substring = true))
    item(hasText(INK.assignment) and hasText("Helper 2 · Running", substring = true))
}

private fun AssistQa.choose(child: AssistQaChild) {
    press(child.assignment)
    item(hasText(child.assignment) and !hasClickAction())
}

private fun AssistQa.guide(text: String) {
    val field = hasSetTextAction() and hasText("Steer this helper")
    item(field).performTextReplacement(text)
    app.dismissKeyboard()
    item(field and hasText(text))
}

private fun AssistQa.emptyGuidance() {
    val field = item(hasSetTextAction() and hasText("Steer this helper"))
    assertEquals("", field.fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
}

private fun AssistQa.stopReview() {
    press("Stop")
    header("Stop this helper?")
    item("default · Helper 2")
    item(INK.assignment)
    item("This interrupts only the selected helper. Other helpers and the Bot’s reply continue.")
}

internal fun AssistQa.guideOneStopAnother() {
    openPair()
    choose(PAPER)
    item(PAPER.output)
    val correction = "Use only the long edge."
    guide(correction)
    press("Review guidance")
    item("default · Helper 1")
    item(PAPER.assignment)
    item(correction)
    press("Send guidance") {
        gate.allow("subagent.steer", PAPER.params().put("text", correction),
            PAPER.params().put("status", "queued").put("text", correction))
    }
    item("Guidance queued for the next checkpoint.")
    emptyGuidance()
    gate.settled()
    icon("All helpers")
    choose(INK)
    item(INK.output)
    app.absent(dialog and hasText(PAPER.output))
    stopReview()
    press("Confirm stop") {
        gate.allow("subagent.interrupt", INK.params(), INK.params().put("found", true))
    }
    item("Stop requested. Waiting for the helper to finish.")
    event("subagent.complete", "subagent_id" to INK.key, "status" to "interrupted",
        "admission_id" to "proof-run", "summary" to "Paused the ink comparison.")
    item("Helper stopped.")
    icon("All helpers")
    item(hasText(INK.assignment) and hasText("Helper 2 · Stopped", substring = true))
    item(hasText(PAPER.assignment) and hasText("Helper 1 · Running", substring = true))
    closePanel()
    assertEquals(listOf("subagent.steer", "subagent.interrupt"),
        gate.calls.filter { it == "subagent.steer" || it == "subagent.interrupt" })
    assertTrue(app.state { chat!!.running && chat!!.activeAdmission == "proof-run" })
    event("message.delta", "run_id" to "proof", "text" to "The fold")
    app.node(app.transcript and hasText("The fold")).assertIsDisplayed()
    event("message.complete", "run_id" to "proof", "admission_id" to "proof-run", "text" to "The fold is ready.")
    app.markdown("The fold is ready.")
    assertFalse(app.state { chat!!.running })
    assertEquals(listOf("Saved studio note", "The fold is ready."), app.state { chat!!.rows.map { it.text } })
}

internal fun AssistQa.replacedChildCannotReceiveDraft() {
    openPair()
    choose(PAPER)
    val words = "Test the reverse side."
    guide(words)
    press("Review guidance")
    item(words)
    // The public assignment and child ID are unchanged, but the backing child session is new.
    press("Send guidance") {
        gate.children = listOf(PAPER.row().put("child_session_id", "another-proof"), INK.row())
        gate.challenge(obj("subagents" to JSONArray(gate.children)))
    }
    item(VERIFY_FAILED)
    item(hasText("Unsent guidance") and hasText(words))
    item("This draft stays on this device.")
    app.absent(dialog and hasText("Review guidance"))
    gate.settled()
    icon("All helpers")
    choose(INK)
    emptyGuidance()
    item(INK.output)
    icon("All helpers")
    choose(PAPER)
    item(hasText("Unsent guidance") and hasText(words))
    closePanel()
    assertFalse("subagent.steer" in gate.calls)
}

internal fun AssistQa.stopChecksOwnerAndReceipt() {
    openPair()
    choose(INK)
    stopReview()
    press("Confirm stop") {
        gate.challenge(obj("profile" to "ivy", "session_id" to "rt", "subagents" to JSONArray(gate.children)))
    }
    item(VERIFY_FAILED)
    gate.settled()
    assertFalse("subagent.interrupt" in gate.calls)
    stopReview()
    press("Confirm stop") {
        gate.allow("subagent.interrupt", INK.params(), PAPER.params().put("found", true))
    }
    item(UNKNOWN)
    gate.settled()
    icon("All helpers")
    refreshHelpers()
    choose(INK)
    item(UNKNOWN)
    item(hasText("Helper 2 · Running", substring = true))
    app.absent(dialog and hasText("Stop"))
    app.absent(dialog and hasText("Helper stopped."))
    icon("All helpers")
    choose(PAPER)
    item(hasText("Stop") and isEnabled())
    item(hasSetTextAction() and hasText("Steer this helper"))
    closePanel()
    assertEquals(1, gate.calls.count { it == "subagent.interrupt" })
    assertTrue(app.state { chat!!.running })
}

internal fun AssistQa.outputAndGuidanceStayWithSelection() {
    openPair(onRequest = false)
    gate.tail = { INK.params().put("text", "Wrong swatch") }
    choose(PAPER)
    item("Couldn’t refresh the output.")
    app.absent(dialog and hasText("Wrong swatch"))
    gate.tail = { child ->
        child.params().put("text", "Unprojected swatch").put("display_content", child.output)
            .put("truncated", child == PAPER)
    }
    press("Check output")
    item("Recent output")
    item(PAPER.output)
    app.absent(dialog and hasText("Unprojected swatch"))
    val first = "Check the folded sample."
    val second = "Repeat in daylight."
    guide(first)
    press("Review guidance")
    press("Keep editing")
    item(hasSetTextAction() and hasText(first))
    icon("All helpers")
    choose(INK)
    item(INK.output)
    guide(second)
    stopReview()
    press("Cancel")
    item(hasSetTextAction() and hasText(second))
    icon("All helpers")
    choose(PAPER)
    item(hasSetTextAction() and hasText(first))
    gate.tail = { child ->
        child.params().put("text", if (child == PAPER) "Long edge confirmed." else child.output)
    }
    press("Refresh output")
    item("Long edge confirmed.")
    app.absent(dialog and hasText(PAPER.output))
    app.absent(dialog and hasText(INK.output))
    closePanel()
    inspect("Helpers")
    choose(INK)
    item(hasSetTextAction() and hasText(second))
    item(INK.output)
    app.absent(dialog and hasText("Long edge confirmed."))
    closePanel()
    backToChat()
    assertTrue(gate.calls.none { it == "subagent.steer" || it == "subagent.interrupt" })
}

internal fun AssistQa.completedReportsRetainTheirOwnSteps() {
    openPair()
    choose(INK)
    stopReview()
    // Completion while Stop is open must withdraw the review without issuing an interrupt.
    event("subagent.complete", "subagent_id" to INK.key, "status" to "completed",
        "summary" to "Both inks dried.", "files_written" to JSONArray(listOf("proofs/ink.txt")))
    item("Both inks dried.")
    app.absent(dialog and hasText("Confirm stop"))
    event("subagent.tool", "subagent_id" to PAPER.key, "tool_name" to "read_file",
        "tool_preview" to "sheets/grain.md")
    val tail = JSONArray().put(obj("tool" to "read_file", "preview" to "sheets/grain.md"))
        .put(obj("tool" to "search_files", "preview" to "Long fibres"))
        .put(obj("tool" to "read_file", "preview" to "Unlisted note", "model_only" to true))
    event("subagent.complete", "subagent_id" to PAPER.key, "status" to "completed",
        "summary" to "Fold along the grain.", "output_tail" to tail,
        "files_read" to JSONArray(listOf("sheets/grain.md", "private/transcript.txt")))
    event("subagent.progress", "subagent_id" to PAPER.key, "text" to "Late paper progress")
    event("message.complete", "run_id" to "proof", "admission_id" to "proof-run", "text" to "Proofs complete.")
    app.node(dialog and hasText("2 helpers done"))
    app.tap(dialog and hasText("Reports & Steps"))
    header("Reports & Steps")
    item("Fold along the grain.")
    item("Read grain.md")
    item("Both inks dried.")
    item("Wrote ink.txt")
    choose(PAPER)
    item("grain.md")
    app.ui.onAllNodes(dialog and hasText("grain.md")).assertCountEquals(1)
    item("Long fibres")
    item("Read grain.md")
    for (other in listOf("Both inks dried.", "Unlisted note", "Late paper progress", "transcript.txt")) {
        app.absent(dialog and hasText(other, substring = true))
    }
    icon("Back")
    header("Reports & Steps")
    choose(INK)
    item("Wrote ink.txt")
    app.absent(dialog and hasText("Long fibres"))
    closePanel()
    app.markdown("Proofs complete.")
    assertFalse("subagent.interrupt" in gate.calls)
}
