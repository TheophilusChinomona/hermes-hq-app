package com.hqbot.android

import androidx.compose.ui.test.*
import com.hqbot.android.CheckinsQaRequest as Call
import com.hqbot.android.CheckinsQaTask.Companion.IVY
import com.hqbot.android.CheckinsQaTask.Companion.LABELS
import com.hqbot.android.CheckinsQaTask.Companion.OLD
import com.hqbot.android.CheckinsQaTask.Companion.PROOF
import com.hqbot.android.CheckinsQaTask.Companion.TRAY
import org.junit.Assert.*

private const val mapleReview = "Start sends this task to Maple in this chat."
private const val statesRead = "GET tasks/states"

// Independent authority-protocol vector for profile default, runtime rt, call:studio-deck.
// Keep the existing composer, the source line and the pitch out of the submitted message.
private fun proofSubmission(queued: Boolean = false) = Call("prompt.submit", obj(
    "profile" to "default", "session_id" to "rt", "submission_id" to "card-3d195c984827377eee85d3bdbd66bc9f",
    "text" to "[Hermes HQ proactive pt-proof: start]\nCompare the two proofs\n" +
        "[Plan: Compare the margins. Keep both proofs unchanged.]",
    "queued" to true.takeIf { queued }))

private fun CheckinsQaUi.receipt(label: String) {
    await(deck and hasText(label))
    await(hasTestTag("suggestions.refresh") and isEnabled())
    wire.verify()
}

internal fun CheckinsQaUi.liveReview() {
    wire.change { older = true; reload() }
    ready()
    selectedCard(OLD)
    val reads = wire.read { stateReads }
    wire.change { streamNewDeck() }
    val lastEvent = wire.read { sequence }
    until("Settle the live deck") { current { chat?.running == false && chat?.sequence == lastEvent } }
    ready(after = reads)
    selectedCard(LABELS)
    await(deck and hasText("1 of 2"))
    ui.onNodeWithTag("suggestions.previous").assertIsNotEnabled()
    card("next")
    selectedCard(PROOF)
    await(deck and hasText("2 of 2"))
    ui.onNodeWithTag("suggestions.next").assertIsNotEnabled()
    card("previous")
    selectedCard(LABELS)
    card("next")
    reviewCard(PROOF, mapleReview)
    tap(dialog and hasContentDescription("Close review"))
    gone(isDialog())
    chat()
    reviewCard(PROOF, mapleReview)
    val question = "What would you do for “Compare the two proofs”?"
    await(dialog and hasText(question))
    card("draft")
    gone(isDialog())
    expectQuestion(question)
    chat()
    for (marker in listOf(OLD.title, "Unadmitted proposal", "Unreviewed proposal text", "[Plan:")) {
        ui.onNode(hasText(marker, substring = true), useUnmergedTree = true).assertDoesNotExist()
        assertTrue(current { checkNotNull(chat).rows.none { marker in it.text } })
    }
    card("open")
    await(panel and hasText("Maple"))
    await(panel and hasText(PROOF.title))
    tap(hasContentDescription("Back"))
    chat()
    reopen()
    ready()
    await(deck and hasText("1 of 2"))
    selectedCard(LABELS)
    assertEquals(0, wire.submissions)
}

internal fun CheckinsQaUi.activeOffline() {
    deliver(LABELS, PROOF)
    val reads = wire.read { stateReads }
    val opened = wire.read { resumes }
    val original = current { draft() }
    wire.losePrimaryConnection()
    until("Retire the current Bot runtime") { current { !online && chat?.runtime == "" } }
    await(hasText("This sign-in expired. Sign in to the gateway again."))
    await(deck and hasText("Offline. You can review or hide suggestions here."))
    selectedCard(LABELS)
    reviewCard(LABELS, "Reconnect to start this task.")
    ui.onNodeWithTag("suggestions.start").assertIsNotEnabled()
    tap(dialog and hasContentDescription("Close review"))
    gone(isDialog())
    card("hide")
    await(deck and hasText("Hidden on this device"))
    selectedCard(PROOF)
    ui.onNodeWithTag("suggestions.shareHide").assertDoesNotExist()
    card("undo")
    selectedCard(LABELS)
    assertEquals(reads, wire.read { stateReads })
    assertTrue(wire.read { states.isEmpty() })
    assertEquals(0, wire.submissions)
    wire.allowReconnect()
    tap(hasText("Retry"))
    until("Resume Maple") { wire.read { resumes > opened } }
    chat()
    ready(after = reads)
    selectedCard(LABELS)
    assertEquals(original, current { draft() })
    assertEquals(0, wire.submissions)
}

internal fun CheckinsQaUi.offlineUndo() {
    switchBot("ivy")
    typeDraft("Save the garden question for later.")
    deliver(IVY, TRAY, profile = "ivy")
    val reads = wire.read("ivy") { stateReads }
    val opens = wire.read("ivy") { resumes }
    wire.losePrimaryConnection()
    await(hasText("This sign-in expired. Sign in to the gateway again."))
    await(deck and hasText("Offline. You can review or hide suggestions here."))
    reviewCard(IVY, "Reconnect to start this task.")
    ui.onNodeWithTag("suggestions.start").assertIsNotEnabled()
    tap(dialog and hasContentDescription("Close review"))
    gone(isDialog())
    await(hasTestTag("suggestions.hide") and hasContentDescription("Hide here · ${IVY.title}"))
    card("hide")
    await(deck and hasText("Hidden on this device"))
    selectedCard(TRAY)
    ui.onNodeWithTag("suggestions.shareHide").assertDoesNotExist()
    card("undo")
    selectedCard(IVY)
    assertEquals(reads, wire.read("ivy") { stateReads })
    assertTrue(wire.read("ivy") { states.isEmpty() })

    wire.allowReconnect()
    tap(hasText("Retry"))
    until("Resume Ivy after reconnect") { wire.read("ivy") { resumes > opens } }
    chat("ivy")
    ready("ivy", reads)
    selectedCard(IVY)
    card("next")
    reviewCard(TRAY, "Start sends this task to Ivy in this chat.")
    // Another client started this task while the review was open. No prompt or /start may follow.
    wire.change("ivy") { states[TRAY.id] = "started" }
    wire.expect("ivy", Call(statesRead))
    card("start")
    receipt("Started · ${TRAY.title}")
    selectedCard(IVY)
    ui.onNodeWithTag("suggestions.next").assertDoesNotExist()
    wire.change("ivy") { states.clear() }
    syncCards("ivy")
    receipt("Started · ${TRAY.title}")
    selectedCard(IVY)
    assertEquals(0, wire.submissions)
    chat("ivy")
    switchBot("default")
}

internal fun CheckinsQaUi.deviceOnlyHide() {
    deliver(PROOF)
    selectedCard(PROOF)
    // An unavailable plugin during preflight is different from losing an already issued POST.
    wire.expect("default", Call(statesRead, code = 503))
    card("hide")
    receipt("Hidden on this device")
    await(deck and hasText("Couldn’t confirm Hide on other devices. Refresh to check."))
    reopen()
    ready()
    receipt("Hidden on this device")
    syncCards()
    assertTrue(wire.read { states.isEmpty() })
    await(hasTestTag("suggestions.shareHide") and hasContentDescription("Hide ${PROOF.title} on all devices"))
    wire.expect("default", Call(statesRead), Call("POST tasks/pt-proof/hide", obj()))
    card("shareHide")
    receipt("Hidden · Fewer like this")
    assertEquals("hidden", wire.read { states[PROOF.id] })

    // Another device undid Hide. An omitted entry in a partial read cannot restore it.
    wire.change { states.clear(); partial = true }
    reopen()
    ready()
    receipt("Suggestion hidden")
    ui.onNodeWithTag("suggestions.review").assertDoesNotExist()
    wire.change { partial = false }
    syncCards()
    selectedCard(PROOF)
    ui.onNodeWithTag("suggestions.undo").assertDoesNotExist()

    // This time Hide reached the plugin but its response is inconclusive. Until reconciliation
    // there must be neither a local Undo nor an option to send the same Hide again.
    wire.expect("default", Call(statesRead), Call("POST tasks/pt-proof/hide", obj(), code = 503))
    card("hide")
    receipt("Hide unconfirmed · ${PROOF.title}")
    ui.onNodeWithTag("suggestions.undo").assertDoesNotExist()
    ui.onNodeWithTag("suggestions.shareHide").assertDoesNotExist()
    ui.onNodeWithTag("suggestions.review").assertDoesNotExist()
    wire.change { states[PROOF.id] = "hidden" }
    syncCards()
    receipt("Suggestion hidden")
    ui.onNodeWithTag("suggestions.undo").assertDoesNotExist()
}

internal fun CheckinsQaUi.undoReceipt() {
    deliver(PROOF)
    fun hideAndUndo(expired: Boolean) {
        selectedCard(PROOF)
        wire.change { expireOnUndo = expired }
        wire.expect("default", Call(statesRead), Call("POST tasks/pt-proof/hide", obj()))
        card("hide")
        await(hasTestTag("suggestions.undo") and hasContentDescription("Undo hiding ${PROOF.title}") and isEnabled())
        assertEquals("hidden", wire.read { states[PROOF.id] })
        wire.expect("default", Call(statesRead), Call("POST tasks/pt-proof/unhide", obj()))
        card("undo")
    }
    hideAndUndo(false)
    selectedCard(PROOF)
    assertEquals("pending", wire.read { states[PROOF.id] })
    hideAndUndo(true)
    receipt("Expired · ${PROOF.title}")
    ui.onNodeWithTag("suggestions.undo").assertDoesNotExist()
    ui.onNodeWithTag("suggestions.review").assertDoesNotExist()
    wire.change { states[PROOF.id] = "pending" }
    syncCards()
    receipt("Expired · ${PROOF.title}")
}

internal fun CheckinsQaUi.reviewedStart() {
    deliver(LABELS, PROOF)
    card("next")
    reviewCard(PROOF, mapleReview)
    assertEquals(0, wire.submissions)
    val reads = wire.read { stateReads }
    val opens = wire.read { resumes }
    wire.expect("default", Call(statesRead), proofSubmission(), Call(statesRead), Call("POST tasks/pt-proof/start", obj()))
    card("start")
    until("Refresh the transcript after the reviewed start") { wire.read { resumes > opens } }
    chat()
    ready(after = reads + 2)
    receipt("Started · ${PROOF.title}")
    selectedCard(LABELS)
    assertEquals(listOf("Saved studio note", PROOF.title),
        current { checkNotNull(chat).rows.filter { it.role == "user" }.map { it.text } })
    assertReceiptCache()
    assertEquals(mapOf(PROOF.id to "started"), wire.read { states.toMap() })
    // A lagging states endpoint and the other Bot's matching ID must not undo this receipt.
    wire.change { states.clear() }
    reopen()
    ready()
    receipt("Started · ${PROOF.title}")
    selectedCard(LABELS)
    switchBot("ivy")
    typeDraft("Keep the garden notes separate.")
    deliver(IVY, profile = "ivy")
    reviewCard(IVY, "Start sends this task to Ivy in this chat.")
    tap(dialog and hasText("Back"))
    gone(isDialog())
    chat("ivy")
    switchBot("default")
    receipt("Started · ${PROOF.title}")
    assertEquals(1, wire.submissions)
}

internal fun CheckinsQaUi.partialQueue() {
    wire.change { running = true; partial = true }
    deliver(PROOF)
    val note = "Start adds this task to Maple’s queue in this chat."
    reviewCard(PROOF, note)
    wire.change { changedPlan = true }
    wire.expect("default", Call(statesRead), Call("GET overview"))
    card("start")
    receipt("Couldn’t verify this suggestion. Refresh and review it again.")
    assertEquals(0, wire.submissions)

    wire.change { changedPlan = false }
    syncCards()
    reviewCard(PROOF, note)
    wire.expect("default", Call(statesRead), Call("GET overview"), proofSubmission(queued = true))
    card("start")
    until("Read back the queued task") {
        current { chat?.queue?.singleOrNull()?.suggestionId == PROOF.id && loading.isEmpty() }
    }
    receipt("Queued · ${PROOF.title}")
    ui.onNodeWithTag("suggestions.review").assertDoesNotExist()
    // An absent admission alone is not a cancellation receipt and never permits a replay.
    val opens = wire.read { resumes }
    wire.change { running = false; queued = null; partial = false; reload() }
    until("Reload the empty queue") {
        wire.read { resumes > opens } && current { chat?.queue?.isEmpty() == true && loading.isEmpty() }
    }
    receipt("Queued · ${PROOF.title}")
    wire.change { states[PROOF.id] = "started" }
    syncCards()
    receipt("Started · ${PROOF.title}")
    assertEquals(1, wire.submissions)
}
