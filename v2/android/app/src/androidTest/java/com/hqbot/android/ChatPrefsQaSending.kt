package com.hqbot.android

import androidx.compose.ui.test.*
import org.junit.Assert.*

private const val FIRST = "Review this print run"
private const val NEXT = "Check the next set separately"

private fun ChatPrefsQaFlows.expectPrompt(draft: Draft, queued: Boolean, auto: Boolean = false) {
    val params = obj("session_id" to "rt", "text" to draft.text, "submission_id" to "hq-" + draft.input)
    if (queued) params.put("queued", true)
    wire.expect("prompt.submit", params, obj("ref" to obj("profile_id" to "default", "session_id" to "rt"),
        "status" to if (queued) "queued" else "started", "execution_generation" to 2,
        "admission_id" to if (queued) "next" else "first", "user_row_id" to 10.takeUnless { queued }), auto)
}

private fun ChatPrefsQaFlows.expectCorrection(words: String, method: String, accepted: Boolean, owner: String = "default") {
    val status = when {
        !accepted -> "rejected"
        method == "session.redirect" -> "redirected"
        else -> "queued"
    }
    wire.expect(method, obj("text" to words, "session_id" to "rt", "execution_generation" to 2),
        obj("text" to words, "ref" to obj("session_id" to "rt", "profile_id" to owner),
            "execution_generation" to 2, "status" to status, "delivered" to accepted))
}

private fun ChatPrefsQaFlows.sendAndWait(label: String, ime: Boolean = false) {
    val send = hasTestTag("send") and hasContentDescription(label) and isEnabled()
    node(send)
    if (ime) {
        tag("composer").performClick().assertIsFocused().performImeAction()
        dismissKeyboard()
    } else tap(send)
    waitState("send acknowledgment") { sending.isEmpty() }
    wire.settled()
}

private fun ChatPrefsQaFlows.startBusy(mode: ReplyMode) {
    val draft = write(FIRST)
    search("Send While Replying", "send while busy", BUSY_SETTING)
    if (mode == ReplyMode.AUTO) {
        segment(BUSY_SETTING, "Queue")
        toggle("returnSends", "Return sends a message", true)
    }
    segment(BUSY_SETTING, mode.title)
    assertEquals(mode.wire, state { prefs.text(BUSY_SETTING) })
    backToChat(draft)
    expectPrompt(draft, queued = false, auto = mode == ReplyMode.AUTO)
    sendAndWait("Send message", ime = mode == ReplyMode.AUTO)
    state {
        assertEquals("first", chat?.activeAdmission)
        assertTrue(chat!!.running && chat!!.modelSession)
        assertEquals("hq-" + draft.input, chat!!.rows.single { it.text == FIRST }.inputId)
        assertTrue(this.draft().empty && unconfirmed.isEmpty())
    }
    wire.event("message.start", "admission_id" to "first", "execution_generation" to 2)
    wire.event("tool.start", "id" to "paper", "name" to "Check paper", "admission_id" to "first")
    node(hasContentDescription("Show tool calls") and hasText("Check paper"))
}

private fun ChatPrefsQaFlows.followUp(words: String, mode: ReplyMode): Draft {
    val draft = write(words)
    node(hasTestTag("composer.mode") and hasText(mode.title))
    state {
        assertEquals("first", chat?.activeAdmission)
        assertTrue(chat!!.rows.any { it.key == "paper" && it.partial })
        assertNull(draft.mode)
    }
    return draft
}

private fun ChatPrefsQaFlows.guided(words: String) {
    sendAndWait("Guide current reply")
    state {
        assertTrue(draft().empty && unconfirmed.isEmpty())
        assertEquals("first", chat?.activeAdmission)
        assertTrue(chat!!.running && chat!!.queue.isEmpty())
        assertFalse(chat!!.rows.any { it.text == words })
    }
}

internal fun ChatPrefsQaFlows.autoCorrection() {
    startBusy(ReplyMode.AUTO)
    val change = followUp("Use heavier paper", ReplyMode.AUTO)
    expectCorrection(change.text, "session.redirect", true)
    guided(change.text)

    // A plausible delivery receipt from a different Bot must not trigger steer or queue.
    val doubtful = followUp("Only print the first design", ReplyMode.AUTO)
    expectCorrection(doubtful.text, "session.redirect", true, owner = "ivy")
    sendAndWait("Guide current reply")
    val pending = doubtful.copy(uncertain = true)
    fun checkPending() {
        chat(draft = pending)
        node(hasText("Delivery unconfirmed. Check the chat before retrying."))
        node(hasText("Check delivery") and hasClickAction())
        state {
            val item = unconfirmed.values.single()
            assertEquals(pending.input, item.id)
            assertEquals(original, item.thread.key)
            assertTrue(chat!!.queue.isEmpty())
            assertFalse(chat!!.rows.any { it.text == pending.text })
        }
    }
    checkPending()
    tapTag("send")
    node(dialog and hasText("Try sending again?"))
    tap(dialog and hasText("Cancel"))
    wire.settled()
    reopenMaple(pending)
    checkPending()
    assertEquals("auto", state { prefs.text(BUSY_SETTING) })
}

internal fun ChatPrefsQaFlows.steerFallback() {
    startBusy(ReplyMode.STEER)
    val correction = followUp("Leave a white border", ReplyMode.STEER)
    expectCorrection(correction.text, "session.redirect", false)
    expectCorrection(correction.text, "session.steer", true)
    guided(correction.text)
    val queued = followUp(NEXT, ReplyMode.STEER)
    expectCorrection(NEXT, "session.redirect", false)
    expectCorrection(NEXT, "session.steer", false)
    expectPrompt(queued, queued = true)
    sendAndWait("Guide current reply")
    promoteOnce(queued)
}

internal fun ChatPrefsQaFlows.queueOverride() {
    startBusy(ReplyMode.QUEUE)
    val change = followUp("Use the first stencil", ReplyMode.QUEUE)
    tapTag("composer.mode")
    node(hasTestTag("send-mode.queue") and isSelected())
    tap(dialog and hasText("Cancel"))
    assertEquals(change, state { draft() })
    tapTag("composer.mode")
    tapTag("send-mode.steer")
    assertEquals(change.copy(mode = ReplyMode.STEER), state { draft() })
    tapTag("composer.mode")
    tapText("Use default · Queue")
    assertEquals(change, state { draft() })
    tapTag("composer.mode")
    tapTag("send-mode.steer")
    node(hasTestTag("composer.mode") and hasText("Steer"))
    expectCorrection(change.text, "session.redirect", true)
    guided(change.text)
    val queued = followUp(NEXT, ReplyMode.QUEUE)
    assertEquals("queue", state { prefs.text(BUSY_SETTING) })
    expectPrompt(queued, queued = true)
    sendAndWait("Queue message")
    promoteOnce(queued)
}

/** The queued text belongs in the tray until its own admission starts. Two start
 * events and a replayed completion must still yield one user row and one answer. */
private fun ChatPrefsQaFlows.promoteOnce(queued: Draft) {
    node(hasText("1 queued") and hasText(NEXT))
    state {
        val row = chat!!.queue.single()
        assertEquals("next", row.key)
        assertEquals("hq-" + queued.input, row.inputId)
        assertEquals("first", chat!!.activeAdmission)
        assertFalse(chat!!.rows.any { it.text == NEXT })
        assertTrue(draft().empty && unconfirmed.isEmpty())
    }
    val following = write("Keep this third note unsent")
    wire.event("tool.complete", "id" to "paper", "summary" to "Paper approved")
    wire.event("message.complete", "run_id" to "first-run", "admission_id" to "first",
        "row_id" to 11, "text" to "The first set is ready.")
    waitState("first turn completed") { chat?.running == false && chat?.queue?.singleOrNull()?.key == "next" }
    wire.event("turn.started", "execution_generation" to 3, "admission_id" to "next")
    wire.event("message.start", "execution_generation" to 3, "admission_id" to "next")
    waitState("next admission") { chat?.activeAdmission == "next" && chat?.queue?.isEmpty() == true }
    absent(hasText("1 queued"))
    node(hasTestTag("bubble-user") and hasText(NEXT))
    val answer = "Second set checked."
    repeat(2) { replay ->
        wire.event("message.complete", "execution_generation" to 3, "admission_id" to "next",
            "run_id" to "next-run", "row_id" to 13, "text" to answer, "replayed" to (replay == 1))
    }
    wire.event("session.info", "revision" to 23, "running" to false)
    waitState("replay processed") { chat?.revision == 23L }
    markdown(answer)
    chat(draft = following)
    state {
        val rows = chat!!.rows
        assertEquals(listOf("Saved studio note", FIRST, NEXT), rows.filter { it.role == "user" }.map { it.text })
        assertEquals(listOf("The first set is ready.", answer), rows.filter { it.role == "assistant" }.map { it.text })
        assertEquals("hq-" + queued.input, rows.single { it.admission == "next" && it.role == "user" }.inputId)
        assertTrue(unconfirmed.isEmpty() && chat!!.queue.isEmpty() && !chat!!.running)
    }
}
