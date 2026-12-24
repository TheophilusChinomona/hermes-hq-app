@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.hqbot.android

import android.view.KeyEvent
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import androidx.test.espresso.assertion.ViewAssertions
import androidx.test.espresso.matcher.ViewMatchers
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.junit.Assert.*

internal fun ChatPrefsQaFlows.liveLayouts() {
    val draft = write("Keep both  lines.\nCheck the blue frame.")
    settings()
    toggle("keepSteps", "Tool calls after reply", false)
    backToChat(draft)

    // Change placement while the same calls are live. The last completed call must
    // not displace the still-working one, and a failure is never part of the compact line.
    wire.event("message.start", "run_id" to "proof")
    wire.event("tool.start", "id" to "paper", "name" to "Read paper")
    wire.event("tool.start", "id" to "ink", "name" to "Count ink")
    wire.event("tool.complete", "id" to "ink", "summary" to "Two colors")
    wire.event("tool.complete", "id" to "print", "name" to "Print check", "error" to true,
        "summary" to "No proof loaded")
    val step = hasTestTag("bubble-tool") and transcript
    val failed = step and hasText("Print check") and hasContentDescription("Failed")
    val line = hasContentDescription("Show tool calls") and hasText("Read paper · 2 steps")
    node(failed)
    node(line and transcript)
    absent(step and hasText("Count ink"))
    val layouts = listOf("rows" to "Rows", "bubbles" to "Bubbles",
        "header" to "In the header", "bottom" to "At the bottom")
    for ((key, label) in layouts) {
        settings()
        choose("toolStyle", "Live tool calls", label)
        backToChat(draft)
        assertEquals(key, state { prefs.text("toolStyle") })
        projected("hq.chat.toolCallStyle", key)
        node(failed)
        if (key == "rows" || key == "bubbles") {
            node(step and hasText("Read paper"))
            node(step and hasText("Count ink"))
            absent(hasContentDescription("Show tool calls"))
        } else {
            val track = tag("transcript").getUnclippedBoundsInRoot()
            val status = node(line and !transcript).getUnclippedBoundsInRoot()
            if (key == "header") assertTrue(status.bottom <= track.top)
            else assertTrue(status.top >= track.bottom)
            absent(step and hasText("Read paper"))
        }
    }
    tap(line)
    node(hasText("3 loaded steps"))
    type(hasTestTag("search-Search tool calls"), "Read paper")
    tap(hasText("Read paper") and hasText("Working", substring = true))
    node(dialog and hasTestTag("step.copy")).assertIsNotEnabled()
    wire.event("tool.complete", "id" to "paper", "summary" to "Paper ready")
    node(dialog and hasTestTag("step.copy") and isEnabled())
    icon("Back", dialog)
    Espresso.pressBack()
    chat(draft = draft)
    wire.event("message.complete", "run_id" to "proof", "text" to "Ready for proofing.")
    markdown("Ready for proofing.")
    node(failed)
    absent(hasContentDescription("Show tool calls"))
    ui.onAllNodes(step).assertCountEquals(1)
    tap(failed)
    node(dialog and hasText("Failed", substring = true))
    node(dialog and hasTestTag("step.copy") and isEnabled())
    icon("Back", dialog)

    search("Show tool activity", "Show tool activity", "tools")
    toggle("keepSteps", "Tool calls after reply", true)
    toggle("tools", "Show tool activity", false)
    backToChat(draft)
    node(failed)
    ui.onAllNodes(step).assertCountEquals(1)
    settings()
    toggle("tools", "Show tool activity", true)
    backToChat(draft)
    node(step and hasText("Read paper"))
    node(step and hasText("Count ink"))
    assertEquals(listOf("Paper ready", "Two colors", "No proof loaded"),
        state { chat!!.rows.filter { it.role == "tool" }.map { it.text } })
}

private fun ChatPrefsQaFlows.icon(label: String, scope: SemanticsMatcher) = tap(scope and hasContentDescription(label))

internal fun ChatPrefsQaFlows.hiddenOutput() {
    val draft = write("Check one proof only")
    search("Tool calls after reply", "hide keep steps", "keepSteps")
    toggle("keepSteps", "Tool calls after reply", false)
    toggle(RESUME_LAST, "Reopen Last Chat on Launch", true)
    // A prior saved turn has two public steps, only one of which owns a deferred output.
    wire.history += obj("row_id" to 16, "role" to "tool", "name" to "Read paper", "content" to "Ivory")
    wire.history += obj("row_id" to 17, "role" to "tool", "name" to "Check ink", "content" to "Saffron sample",
        "display_payload_ref" to obj("schema" to "tool.content.v1", "profile" to "default",
            "session_id" to "room", "row_id" to 17, "bytes" to 23))
    wire.history += obj("row_id" to 18, "role" to "assistant", "content" to "I checked both samples.")
    reload()
    chat(draft = draft)
    markdown("I checked both samples.")
    absent(hasTestTag("bubble-tool"))
    icon("Chat Actions")
    tapText("Find")
    type(hasTestTag("search-Find in chat"), "Saffron")
    node(hasText("1 of 1"))
    node(hasTestTag("bubble-tool") and transcript)
    tapText("Done")
    absent(hasTestTag("bubble-tool"))
    assertTrue(wire.previews.isEmpty())

    fun inspectOne() {
        icon("Chat Actions")
        tapText("Tool Calls")
        node(hasText("2 loaded steps"))
        type(hasTestTag("search-Search tool calls"), "Saffron")
        node(hasText("Copy step summaries") and hasText("1 loaded step"))
        absent(hasText("Read paper") and hasClickAction())
        tap(hasText("Check ink") and hasText("Completed · Saffron sample"))
    }
    inspectOne()
    node(dialog and hasText("The gateway returned a different step. Reopen Tool Calls."))
    node(dialog and hasTestTag("step.copy")).assertIsNotEnabled()
    absent(hasText("Fern-only proof", substring = true))
    Espresso.onView(ViewMatchers.withText("Fern-only proof")).check(ViewAssertions.doesNotExist())
    assertEquals(listOf(0), wire.previews.toList())
    wire.wrongOutputOwner = false
    tap(dialog and hasText("Try again"))
    node(dialog and hasTestTag("step.copy") and isEnabled())
    node(hasTestTag("step.range") and hasText("Characters 1–10 of 20"))
    tag("step.output").assertIsDisplayed()
    icon("Next output page", dialog)
    node(hasTestTag("step.range") and hasText("Characters 11–20 of 20"))
    node(dialog and hasContentDescription("Next output page")).assertIsNotEnabled()
    tag("step.output").assertIsDisplayed()
    val requested = listOf(0, 0, 10)
    assertEquals(requested, wire.previews.toList())
    icon("Back", dialog)
    Espresso.pressBack()
    chat(draft = draft)
    absent(hasTestTag("bubble-tool"))

    reload(offline = true)
    chat(draft = draft, offline = true)
    inspectOne()
    node(dialog and hasText("Reconnect to this Bot to load the full output."))
    node(dialog and hasTestTag("step.copy")).assertIsNotEnabled()
    absent(hasContentDescription("Reload result"))
    assertEquals(requested, wire.previews.toList())
    icon("Back", dialog)
    Espresso.pressBack()
    chat(draft = draft, offline = true)
    reconnect(draft)
    absent(hasTestTag("bubble-tool"))
    assertEquals(requested, wire.previews.toList())
}

internal fun ChatPrefsQaFlows.fileCardsAndReactions() {
    val draft = write("Ask about the second file")
    // Espresso can pick the Activity behind a sheet and wait for it to gain
    // focus. Send Back to the foreground window and verify which sheet closed.
    fun closeSheet(content: SemanticsMatcher) {
        node(content).assertIsDisplayed()
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
        until("sheet to close") { !exists(content) }
    }
    val thumbs = JSONArray().put(obj("author" to "agent", "emoji" to "👍"))
    fun edit(id: Int, filename: String, patch: String, failed: Boolean = false) {
        val diff = "--- a/$filename\n+++ b/$filename\n$patch"
        val metadata = obj("tool_result_metadata" to obj("inline_diff" to diff))
        wire.history += obj("row_id" to id, "role" to "tool", "name" to "edit_file", "content" to filename,
            "failed" to failed, "display_metadata" to metadata)
        wire.event("tool.start", "id" to "edit-$id", "name" to "edit_file")
        wire.event("tool.complete", "id" to "edit-$id", "summary" to filename,
            "failed" to failed, "display_metadata" to metadata)
    }
    wire.event("message.start", "run_id" to "edits")
    edit(2, "Guide.md", "@@ -1 +1,2 @@\n-Blue\n+Indigo\n+Pearl")
    edit(3, "Proof.txt", "@@ -1 +1 @@\n-Old seal\n+New seal")
    edit(4, "Rejected.txt", "@@ -1 +1 @@\n-Old\n+Rejected", failed = true)
    waitState("all edit results") { chat?.rows?.lastOrNull()?.failed == true }
    absent(hasTestTag("changes.reply"))
    wire.history += obj("role" to "assistant", "row_id" to 5, "content" to "Both files are ready.", "reactions" to thumbs)
    wire.event("message.complete", "run_id" to "edits", "row_id" to 5, "text" to "Both files are ready.",
        "reactions" to thumbs)

    fun card(expanded: Boolean) {
        val status = if (expanded) "Expanded" else "Folded"
        node(hasTestTag("changes.expand") and hasText("2 files changed") and hasText("+3  −2") and
            SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, status))
        if (expanded) {
            node(hasText("Guide.md") and hasText("+2  −1"))
            node(hasText("Proof.txt") and hasText("+1  −1"))
            absent(hasText("Rejected.txt") and hasAnyAncestor(hasTestTag("changes.reply")))
        } else absent(hasText("Guide.md"))
    }

    card(false)
    node(hasContentDescription("Thumbs up, 1"))
    tapTag("changes.expand")
    card(true)
    tapText("Proof.txt")
    node(hasAnyAncestor(hasTestTag("changes.diff")) and hasText("+New seal"))
    absent(dialog and hasText("+Indigo"))
    closeSheet(hasTestTag("changes.diff"))
    search("File Changes", "collapse diffs", FILE_CHANGES)
    choose(FILE_CHANGES, "File Changes", "Off")
    wire.expect("config.set", obj("key" to "display.message_reactions", "value" to "true", "session_id" to "rt"))
    toggle("messageReactions", "Message reactions", true)
    backToChat(draft)
    waitState("Maple reaction preference") { prefs.child("reactionPolicies").opt("default") == true }
    wire.settled()
    absent(hasTestTag("changes.reply"))
    tapTag("bubble-assistant")
    wire.expect("message.react", obj("session_id" to "rt", "author" to "user", "row_id" to 5, "emoji" to "👍"))
    tapTag("reaction.send.1")
    waitState("stored thumb") { chat?.rows?.lastOrNull()?.reactions?.map { it.author } == listOf("agent", "user") }
    node(hasContentDescription("Thumbs up, 2, including you"))
    settings()
    choose(FILE_CHANGES, "File Changes", "Open")
    backToChat(draft)
    card(true)
    node(hasContentDescription("Thumbs up, 2, including you"))
    settings()
    choose(FILE_CHANGES, "File Changes", "Folded")
    wire.expect("config.set", obj("key" to "display.message_reactions", "value" to "false", "session_id" to "rt"))
    toggle("messageReactions", "Message reactions", false)
    backToChat(draft)
    waitState("disabled reaction choices") { prefs.child("reactionPolicies").opt("default") == false }
    reopenMaple(draft)
    card(false)
    node(hasContentDescription("Thumbs up, 2, including you"))
    tapTag("bubble-assistant")
    val useInDraft = hasText("Use in draft") and hasClickAction()
    node(useInDraft)
    absent(hasTestTag("reaction.send.1"))
    closeSheet(useInDraft)
    chat(draft = draft)
    assertFalse(state { prefs.child("reactionPolicies").has("ivy") })
}
