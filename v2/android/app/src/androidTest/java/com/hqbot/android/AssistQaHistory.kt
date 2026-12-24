@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.hqbot.android

import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.*
import org.json.JSONArray
import org.junit.Assert.*

private fun bindingPlan(revision: Int, run: String, active: String? = null) = obj(
    "admission_id" to run, "revision" to revision, "execution_generation" to 2,
    "summary" to if (active == null) "The binding is ready." else "A new proof is in progress.",
    "todos" to JSONArray()
        .put(obj("id" to "fold", "content" to "Fold the leaves", "status" to "completed",
            "note" to "Keep the edges even."))
        .put(obj("parent" to "fold", "content" to (active ?: "Stitch the spine"),
            "status" to if (active == null) "completed" else "in_progress")),
    "markdown" to "# Binding notes\n- [x] Fold the leaves\n**Use linen thread.**\n- [ ] Sign the proof",
)

internal fun AssistQa.savedProgressFollowsItsOwnRun() {
    gate.plan = bindingPlan(7, "proof-run")
    savedRow(12, "tool", "Four sheets in the stack.", "name" to "read_file", "tool_call_id" to "stack",
        "admission_id" to "proof-run")
    savedRow(13, "assistant", "The stack is ready.", "admission_id" to "proof-run",
        "display_commentary" to JSONArray(listOf("I checked the deckle.")))
    savedRow(14, "assistant", "Another cover is ready.", "admission_id" to "other-run",
        "display_commentary" to JSONArray(listOf("Unrelated cover note.")))
    reopen()
    val resumes = app.wire.resumes.toList()
    app.absent(hasContentDescription("Task progress,", substring = true))
    inspect("Progress details")
    header("Task progress")
    item("Task complete")
    item("The binding is ready.")
    item("Fold the leaves")
    item("Keep the edges even.")
    item("Stitch the spine")
    item("Binding notes\nUse linen thread.\n☐ Sign the proof")
    item("Steps and notes")
    press("Read a file")
    item("Four sheets in the stack.")
    icon("Back")
    item("I checked the deckle.")
    item("Revision 7")
    app.absent(dialog and hasText("Unrelated cover note."))

    sendFrame("todo.updated", bindingPlan(8, "proof-run", "Check the endpapers"))
    item("Revision 8")
    item("Check the endpapers")
    item("1 of 2 complete")
    val stale = "Couldn’t refresh progress. The saved update is still available."
    icon("Refresh progress")
    app.node(dialog and hasContentDescription("Refresh progress") and isEnabled())
    item("Revision 8")
    item("I checked the deckle.")
    item("Check the endpapers")
    item("1 of 2 complete")
    app.absent(dialog and hasText(stale))
    // Hermes refresh rereads the attached projection. A later frame can carry an older plan.
    sendFrame("todo.updated", bindingPlan(6, "proof-run", "Superseded instruction"))
    app.waitState("late plan in the attached chat") {
        chat?.activity?.frames?.lastOrNull()?.data?.optInt("revision") == 6
    }
    icon("Refresh progress")
    item(stale)
    item("Check the endpapers")
    app.absent(dialog and hasText("Superseded instruction"))
    item("Revision 8")

    sendFrame("todo.updated", bindingPlan(9, "cover-run", "Inspect the cover"))
    app.node(dialog and hasText("This progress update is no longer current.")).assertIsDisplayed()
    app.tap(dialog and hasText("View latest progress"))
    item("Inspect the cover")
    item("Revision 9")
    app.absent(dialog and hasText("Steps and notes"))
    app.absent(dialog and hasText("I checked the deckle."))
    closePanel()
    backToChat()
    app.tap(hasContentDescription("Task progress, 1 of 2 · Inspect the cover"))
    item("Revision 9")
    closePanel()
    assertEquals(resumes, app.wire.resumes.toList())
}

private fun AssistQa.reportOrder() {
    header("2 helper reports")
    app.node(dialog and hasText("4 updates · 2 steps")).assertIsDisplayed()
    val order = listOf("Ivory stock fits.", "Read a file", "Ochre ink fits.", "Searched files")
    val list = app.node(dialog and hasScrollToIndexAction())
    // Compare neighboring cards so this does not depend on fitting the whole group on screen.
    for (index in 0 until order.lastIndex) {
        list.performScrollToIndex(index)
        val first = app.node(dialog and hasText(order[index])).assertIsDisplayed()
        val second = app.node(dialog and hasText(order[index + 1])).assertIsDisplayed()
        assertTrue(first.getUnclippedBoundsInRoot().top < second.getUnclippedBoundsInRoot().top)
    }
}

internal fun AssistQa.groupedReportsKeepTranscriptOrder() {
    // Opaque, non-monotonic row IDs and two separate runs between the same two human turns.
    savedRow(83, "user", "Ivory stock fits.", "display_kind" to "async_delegation_complete",
        "admission_id" to "paper-run")
    savedRow(61, "tool", "Linen sample, sheet four.", "name" to "read_file",
        "tool_call_id" to "paper-list", "admission_id" to "paper-run")
    savedRow(37, "user", "Ochre ink fits.", "display_kind" to "async_delegation_complete",
        "admission_id" to "ink-run")
    savedRow(19, "tool", "Ochre in the fifth tray.", "name" to "search_files",
        "tool_call_id" to "ink-list", "admission_id" to "ink-run")
    savedRow(92, "user", "Set those samples aside.")
    reopen()
    val line = hasContentDescription("Open 2 helper reports, 4 updates · 2 steps") and
        hasAnyAncestor(hasTestTag("updates.row:83"))
    app.node(line).assertIsDisplayed()
    app.absent(app.transcript and hasTestTag("bubble-tool"))
    app.node(app.transcript and hasText("Set those samples aside."))
    app.tap(line)
    reportOrder()
    press("Read a file")
    item("Linen sample, sheet four.")
    press("Open full result")
    app.node(dialog and hasText("read_file"))
    app.node(dialog and hasTestTag("step.output")).assertIsDisplayed()
    app.node(dialog and hasTestTag("step.copy") and isEnabled())
    icon("Back")
    app.until("full result dismissed") { !app.exists(isDialog()) }

    action("Find")
    val find = hasTestTag("search-Find in chat")
    app.type(find, "Ochre ink")
    app.node(hasTestTag("match-count") and hasText("1 of 1"))
    app.node(app.transcript and hasText("Ochre ink fits.")).assertIsDisplayed()
    app.absent(line)
    app.node(find).performKeyInput { pressKey(Key.Escape) }
    app.until("Find dismissed") { !app.exists(find) }
    app.node(line).assertIsDisplayed()

    reopen()
    app.node(line).assertIsDisplayed()
    app.ui.onAllNodes(line).assertCountEquals(1)
    inspect("Updates")
    press("2 helper reports")
    reportOrder()
    press("Searched files")
    item("Ochre in the fifth tray.")
    app.absent(dialog and hasText("Linen sample, sheet four."))
    icon("Back")
    header("2 helper reports")
    icon("Back")
    header("Updates")
    closePanel()
    backToChat()
    app.node(line).assertIsDisplayed()
}
