package com.hqbot.android

import androidx.compose.ui.test.*
import org.junit.Assert.*

internal fun AssistQa.lateResultRepairsTheOpenStepsList() {
    val working = app.transcript and hasText("Maple is working")
    event("message.start", "run_id" to "cut")
    app.node(working).assertIsDisplayed()
    event("message.delta", "run_id" to "cut", "text" to "The first")
    app.node(app.transcript and hasText("The first")).assertIsDisplayed()
    event("tool.start", "id" to "edge", "name" to "Check edges", "summary" to "Measuring")
    event("tool.start", "id" to "spine", "name" to "Check spine")
    val line = hasContentDescription("Show tool calls")
    app.node(line and hasText("Check spine · 2 steps")).assertIsDisplayed()
    app.absent(working)

    event("message.replace", "run_id" to "cut", "text" to "The second")
    event("message.delta", "run_id" to "cut", "offset" to 4, "text" to "second cut")
    event("tool.complete", "id" to "spine", "summary" to "Spine measured")
    app.node(app.transcript and hasText("The second cut")).assertIsDisplayed()
    app.absent(app.transcript and hasText("The first"))
    app.absent(working)
    app.tap(line and hasText("Check edges · 2 steps"))
    app.node(hasText("2 loaded steps"))
    val edge = hasText("Check edges") and hasClickAction() and !app.transcript
    app.node(edge and hasText("Working · Measuring"))
    app.node(hasText("Check spine") and hasText("Completed · Spine measured"))

    // The final answer lands first. A replay cannot move it, and the late result must
    // fill the original missing step in the already open list without adding another row.
    val answer = "The second cut fits."
    event("message.complete", "run_id" to "cut", "text" to answer, "row_id" to 41)
    app.node(edge and hasText("Completed · Result unavailable"))
    event("message.complete", "run_id" to "cut", "text" to "Outdated cut.", "row_id" to 41, "replayed" to true)
    event("tool.complete", "id" to "edge", "summary" to "Both edges aligned")
    app.tap(edge and hasText("Completed · Both edges aligned"))
    app.node(dialog and hasTestTag("step.copy") and isEnabled())
    app.node(dialog and hasTestTag("step.output")).assertIsDisplayed()
    icon("Back")
    app.node(hasText("2 loaded steps"))
    backToChat()
    app.markdown(answer)
    app.ui.onAllNodes(app.transcript and hasTestTag("bubble-assistant")).assertCountEquals(1)
    app.absent(working)
    app.absent(line)
    app.state {
        val rows = checkNotNull(chat).rows
        assertEquals(listOf("Saved studio note", "Both edges aligned", "Spine measured", answer), rows.map { it.text })
        assertTrue(rows.none { it.partial || it.missingResult })
    }
}

internal fun AssistQa.optionalThinkingDuringProviderWait() {
    val working = app.transcript and hasText("Maple is working")
    val thinking = app.transcript and hasTestTag("bubble-reasoning")
    val wait = "⏳ Waiting on the studio model"
    val note = "Checked the page count."
    event("message.start", "run_id" to "count")
    event("thinking.delta", "run_id" to "count-note", "text" to wait)
    val notice = app.transcript and hasTestTag("chat.waiting") and hasText("Waiting on the studio model")
    app.waitState("provider delay received") {
        chat?.providerWait == "Waiting on the studio model" && chat?.rows?.none { wait in it.text } == true
    }
    app.node(notice).assertIsDisplayed()
    app.absent(working)
    app.absent(thinking)
    event("thinking.delta", "text" to "⠂")
    app.node(working).assertIsDisplayed()
    app.absent(notice)
    event("thinking.delta", "text" to wait)
    app.node(notice).assertIsDisplayed()

    app.search("Show thinking", "Show thinking", "reasoning")
    app.toggle("reasoning", "Show thinking", true)
    app.backToChat(mainDraft)
    app.node(notice).assertIsDisplayed()
    app.absent(thinking)
    event("reasoning.delta", "run_id" to "count-note", "text" to "Checking the page count.")
    app.absent(notice)
    app.tap(thinking and hasText("Thinking"))
    app.node(app.transcript and hasText("Checking the page count.")).assertIsDisplayed()
    app.absent(working)
    event("thinking.complete", "run_id" to "count-note", "duration_s" to 2.5, "text" to note)
    app.node(app.transcript and hasText(note)).assertIsDisplayed()
    app.node(app.transcript and hasText("2.5s")).assertIsDisplayed()
    app.absent(notice)
    event("message.delta", "run_id" to "count", "text" to "There are eight")
    app.node(app.transcript and hasText("There are eight")).assertIsDisplayed()
    app.absent(working)
    event("message.complete", "run_id" to "count", "text" to "There are eight pages.")
    app.markdown("There are eight pages.")
    app.ui.onAllNodes(thinking).assertCountEquals(1)
    app.absent(working)

    app.settings()
    app.toggle("reasoning", "Show thinking", false)
    app.backToChat(mainDraft)
    app.absent(thinking)
    action("Find")
    app.type(hasTestTag("search-Find in chat"), "page count")
    app.node(hasTestTag("match-count") and hasText("No matches"))
    app.tapText("Done")
    app.markdown("There are eight pages.")
    assertEquals(listOf("default/room"), app.wire.resumes.toList())
}
