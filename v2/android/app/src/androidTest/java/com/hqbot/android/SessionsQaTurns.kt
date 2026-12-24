package com.hqbot.android

import androidx.compose.ui.test.*
import com.hqbot.android.SessionsQaData.ANCHOR
import com.hqbot.android.SessionsQaData.ANSWER
import com.hqbot.android.SessionsQaData.EDITED
import com.hqbot.android.SessionsQaData.FIRST
import com.hqbot.android.SessionsQaData.FOLLOW_REPLY
import com.hqbot.android.SessionsQaData.FOLLOW_UP
import com.hqbot.android.SessionsQaData.OLD
import com.hqbot.android.SessionsQaData.PROMPT
import com.hqbot.android.SessionsQaData.SIDE_DRAFT
import com.hqbot.android.SessionsQaData.THREAD_ASK
import com.hqbot.android.SessionsQaData.THREAD_REPLY
import org.junit.Assert.*

internal fun SessionsQaUi.branch() {
    folio()
    type(SIDE_DRAFT)
    val original = read { chat!!.rows }
    fun review() {
        action("Branch in New Chat")
        seen(inDialog and hasText("This copies the entire conversation into a separate chat."))
    }
    review()
    dialog("Cancel")
    gone(inDialog and hasText("Branch in a new chat?"))
    assertFalse(wire.calls.any { it.startsWith("review ") })
    review()
    wire.changeRemoteRevision("default/folio")
    dialog("Branch")
    state("stale branch refused and reloaded") {
        !changing && loading.isEmpty() && chat?.revision == 28L
    }
    assertFalse(wire.calls.any { it.startsWith("branch ") })
    chat("folio", draft = SIDE_DRAFT)
    review()
    wire.expect("branch complete")
    dialog("Branch")
    chat("complete", draft = "")
    rows(FIRST, ANCHOR, PROMPT)
    type("Keep with the complete copy")
    saved("default", "complete", "Keep with the complete copy")
    tap(hasContentDescription("Back"))
    chat("folio", draft = SIDE_DRAFT)
    assertEquals(original, read { chat!!.rows })

    replyMenu(ANCHOR)
    messageAction("Branch from here")
    seen(inDialog and hasText("Only messages through the selected one will be copied.\n\n$ANCHOR"))
    wire.expect("branch fold")
    dialog("Branch")
    chat("fold", draft = "")
    rows(FIRST, ANCHOR)
    type("Keep only with the fold")
    saved("default", "fold", "Keep only with the fold")
    tap(hasContentDescription("Back"))
    chat("folio", draft = SIDE_DRAFT)
    assertEquals(original, read { chat!!.rows })
    assertTrue(read { prefs.child("pendingWrites").length() == 0 && threadLinks().isEmpty() })
    relaunch()
    drawer()
    pick("complete")
    chat("complete", draft = "Keep with the complete copy")
    rows(FIRST, ANCHOR, PROMPT)
    drawer()
    pick("fold")
    chat("fold", draft = "Keep only with the fold")
    rows(FIRST, ANCHOR)
    folio()
    chat("folio", draft = SIDE_DRAFT)
    rows(FIRST, ANCHOR, PROMPT)
    assertEquals(listOf("branch complete", "branch fold"), wire.calls.filter { it.startsWith("branch ") })
    home()
}

internal fun SessionsQaUi.thread() {
    folio()
    type(SIDE_DRAFT)
    val parent = threadKey("default", "folio")
    val child = threadKey("default", "binding-thread")
    val childDraft = "Leave with the measurements"
    assertTrue(read { chat!!.running })
    replyMenu(ANCHOR)
    messageAction("Reply in thread")
    seen(hasText("This thread uses recent context", substring = true))
    state("local thread draft") { selected?.fresh == true && loading.isEmpty() }
    read {
        assertEquals("folio", selected?.origin?.parentId)
        assertEquals(37L, selected?.origin?.rowId)
        assertTrue(draft().empty && threadLinks().isEmpty())
    }
    type(THREAD_ASK)
    wire.expect("create thread")
    tap(hasTestTag("send"))
    seen(hasText("This chat changed. Reopen it from Sessions."))
    seen(composer and hasText(THREAD_ASK))
    assertTrue(read { selected?.fresh == true && threadLinks().isEmpty() && unconfirmed.isEmpty() })
    assertTrue(wire.prompts.isEmpty())

    wire.expect("create thread", "send child")
    tap(hasTestTag("send"))
    chat("binding-thread", draft = "")
    state("first child turn admitted") { chat?.running == true && sending.isEmpty() }
    rows(THREAD_ASK)
    read {
        assertTrue(chats.getValue(parent).running)
        assertEquals(SIDE_DRAFT, drafts.getValue(parent).text)
        assertEquals(child, threadLinks().single().key)
        assertEquals(37L, threadLinks().single().anchor.rowId)
    }
    type(FOLLOW_UP)
    wire.expect("queue child")
    tap(hasTestTag("send") and hasContentDescription("Queue message"))
    seen(hasText("1 queued"))
    state("queued on child only") {
        chat?.queue?.singleOrNull()?.text == FOLLOW_UP && chats.getValue(parent).queue.isEmpty() && sending.isEmpty()
    }
    rows(THREAD_ASK)
    type(childDraft)
    saved("default", "binding-thread", childDraft)
    tap(hasContentDescription("Back"))
    chat("folio", draft = SIDE_DRAFT)
    wire.finishThread()
    state("child completed while the parent remained busy") {
        val other = chats.getValue(child)
        chat?.running == true && other.queue.isEmpty() && !other.running &&
            other.rows.lastOrNull()?.text == FOLLOW_REPLY && threads.single { it.key == child }.unread
    }
    rows(FIRST, ANCHOR, PROMPT)
    seen(hasTestTag("transcript")).performScrollToNode(hasText("New reply · Fold width"))
    action("Threads")
    wire.expect("unread false default/binding-thread")
    tap(hasText("Fold width") and hasClickAction())
    chat("binding-thread", draft = childDraft)
    rows(THREAD_ASK, THREAD_REPLY, FOLLOW_UP, FOLLOW_REPLY)
    state("child marked read") {
        threads.none { it.key == child && it.unread } && "unread false default/binding-thread" in wire.calls &&
            !prefs.child("read").has(child)
    }
    tap(hasContentDescription("Back"))
    chat("folio", draft = SIDE_DRAFT)
    relaunch()
    folio()
    chat("folio", draft = SIDE_DRAFT)
    read {
        val link = childrenOf(selected!!).single()
        assertEquals(child, link.key)
        assertEquals(37L, link.anchor.rowId)
        assertTrue(chat!!.running && chat!!.queue.isEmpty())
    }
    action("Threads")
    tap(hasText("Fold width") and hasClickAction())
    chat("binding-thread", draft = childDraft)
    rows(THREAD_ASK, THREAD_REPLY, FOLLOW_UP, FOLLOW_REPLY)
    tap(hasContentDescription("Back"))
    chat("folio", draft = SIDE_DRAFT)
    home()
}

private fun SessionsQaUi.reviewEdit() {
    userMenu(PROMPT)
    messageAction("Edit message")
    val field = hasTestTag("revise-text")
    seen(field).assertTextContains(PROMPT)
    seen(hasTestTag("revise-confirm")).assertIsNotEnabled()
    replace(field, "  $EDITED  ")
    tap(hasTestTag("revise-confirm") and hasText("Review changes"))
    seen(hasText("Send and rerun?"))
    seen(hasText("HQ will remove these 4 messages starting with the selected message, then send the message below."))
    seen(inDialog and hasText(EDITED))
    seen(hasText("Your current draft will stay in the composer."))
}

internal fun SessionsQaUi.editTurn() {
    folio()
    type(SIDE_DRAFT)
    val before = read { chat!!.rows }
    reviewEdit()
    dialog("Cancel")
    gone(hasTestTag("revise-confirm"))
    assertEquals(before, read { chat!!.rows })
    assertTrue(read { unconfirmed.isEmpty() })
    assertFalse(wire.calls.any { it.startsWith("review ") })
    reviewEdit()
    replaceTurn(EDITED, "Send and rerun")
}

internal fun SessionsQaUi.regenerate() {
    folio()
    type(SIDE_DRAFT)
    rows(FIRST, ANCHOR, PROMPT, OLD)
    replyMenu(OLD)
    messageAction("Regenerate reply")
    seen(hasText("Regenerate?"))
    seen(inDialog and hasText(PROMPT))
    seen(hasText("HQ will replace the last exchange by sending the original message again."))
    replaceTurn(PROMPT, "Regenerate")
}

private fun SessionsQaUi.replaceTurn(words: String, confirm: String) {
    seen(hasText("The Bot may run tools again."))
    seen(hasText("If sending fails, the previous messages stay removed.", substring = true))
    wire.expect("rewind 94", "send folio")
    tap(hasTestTag("revise-confirm") and hasText(confirm))
    state("admitted after rereading the committed revision") {
        !changing && loading.isEmpty() && sending.isEmpty() && chat?.running == true &&
            chat?.rows?.lastOrNull()?.text == words && unconfirmed.isEmpty()
    }
    rows(FIRST, ANCHOR, words)
    assertEquals(SIDE_DRAFT, read { draft().text })
    val reads = wire.calls.count { it == "resume default/folio" }
    wire.finishPrompt()
    state("replacement reloaded from saved history") {
        wire.calls.count { it == "resume default/folio" } > reads && loading.isEmpty() &&
            chat?.running == false && chat?.rows?.lastOrNull()?.text == ANSWER
    }
    rows(FIRST, ANCHOR, words, ANSWER)
    relaunch()
    folio()
    chat("folio", draft = SIDE_DRAFT)
    rows(FIRST, ANCHOR, words, ANSWER)
    read {
        val turns = chat!!.rows
        assertEquals(listOf(11L, 37L, 301L, 302L), turns.map { it.rowId })
        assertEquals(wire.prompts.single().getString("submission_id"), turns[2].inputId)
        assertEquals(listOf("user", "assistant", "user", "assistant"), turns.map { it.role })
        assertTrue(unconfirmed.isEmpty())
    }
    assertEquals(1, wire.calls.count { it == "rewind 94" })
    home()
}

internal fun SessionsQaUi.rewind() {
    folio()
    type(SIDE_DRAFT)
    val original = read { chat!!.rows.map { it.text } }
    fun review() {
        userMenu(PROMPT)
        messageAction("Rewind to here")
        seen(hasText("Rewind?"))
        seen(inDialog and hasText(PROMPT))
        seen(hasText("HQ will remove the selected message and everything after it (these 4 messages in total)."))
        ui.onNodeWithText("The Bot may run tools again.").assertDoesNotExist()
    }
    review()
    wire.changeRemoteRevision("default/folio")
    tap(hasTestTag("revise-confirm"))
    state("stale review rejected and reloaded") { !changing && loading.isEmpty() && chat?.revision == 28L }
    assertEquals(original, read { chat!!.rows.map { it.text } })
    assertTrue(wire.calls.none { it.startsWith("rewind ") })
    chat("folio", draft = SIDE_DRAFT)
    review()
    wire.expect("rewind 94")
    tap(hasTestTag("revise-confirm"))
    state("rewind committed without resubmission") {
        chat?.revision == 29L && !changing && loading.isEmpty() && sending.isEmpty()
    }
    rows(FIRST, ANCHOR)
    relaunch()
    folio()
    chat("folio", draft = SIDE_DRAFT)
    rows(FIRST, ANCHOR)
    assertEquals(listOf(11L, 37L), read { chat!!.rows.map { it.rowId } })
    assertEquals(1, wire.calls.count { it == "rewind 94" })
    home()
}
