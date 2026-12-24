package com.hqbot.android

import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import com.hqbot.android.MailCardsQaData.draft
import com.hqbot.android.MailCardsQaResult.CHECK_ONLY
import com.hqbot.android.MailCardsQaResult.READ_FAILED
import com.hqbot.android.MailCardsQaResult.STARTED
import org.junit.Assert.*

private fun MailCardsQaCall.send(body: String, edited: Boolean) = answer("send",
    (if (edited) "I edited it. " else "") +
        "Send this to wren@example.com (Mail) from press@example.com exactly as written:\n" +
        "Cc: desk@example.com\nThread: pickup-7\nSubject: Print pickup\n\n$body")

private fun MailCardsQaUi.checkEnvelope(body: String) {
    reviewing("Approve this message?", "App · Mail", "To · wren@example.com", "From · press@example.com",
        "Cc · desk@example.com", "Thread · pickup-7", "Subject · Print pickup", body)
}

internal fun MailCardsQaUi.liveRevision() {
    val old = draft("pickup-old", "Collect the prints at nine.")
    val current = draft("pickup-new", "Collect the prints at noon.")
    val unsent = "My earlier change was ten."
    wire.turn(old)
    reopen()
    loaded(old)
    choose(old, "send")
    edit(old, unsent)
    review(old)
    checkEnvelope(unsent)

    // The replacement is a later admission. Leave the review up as the new live turn begins.
    wire.begin(current)
    state("new admission in progress") { chat?.running == true && chat?.activeAdmission == current.admission }
    reviewClosed()
    loaded(old)
    wire.completeTool(current)
    loaded(old, current)
    status(current, "Wait for this chat to finish its current work.")
    inert(current)
    wire.finish(current)
    state("completed replacement") { chat?.running == false && chat?.activeAdmission == "" }
    status(old, "Replaced by a newer draft")
    click(old, "Show details")
    text(old, "Your unsent changes")
    text(old, unsent)
    absent(option(old, "send"))
    absent(option(old, "skip"))
    click(old, "Discard older draft")
    status(old, "Discarded on this device")
    attempts()

    val amended = "Collect the prints at two.\nUse the east door."
    choose(current, "send")
    seen(entry(current) and hasText("Collect the prints at noon."))
    edit(current, amended)
    review(current)
    checkEnvelope(amended)
    val reviewed = current.send(amended, edited = true)
    confirm(current, "Approve send", reviewed, twice = true)
    status(old, "Discarded on this device")
    receipt(current, "Approved with edits", amended)
    reopen(cold = true)
    loaded(old, current)
    receipt(current, "Approved with edits", amended)
    assertEquals(1, wire.checks)
    attempts(reviewed)
}

internal fun MailCardsQaUi.restoreUnsentDraft() {
    val original = "The samples will arrive at eleven."
    val note = draft("unsent", original)
    val revised = "The samples will arrive at noon."
    wire.turn(note)
    reopen()
    choose(note, "send")
    edit(note, revised)
    storedEdit(revised)
    reopen(cold = true)
    loaded(note)
    text(note, "Edited on this device")
    text(note, revised)
    absent(entry(note))
    attempts()
    choose(note, "send")
    seen(entry(note) and hasText(revised))
    click(note, "Restore original")
    seen(entry(note) and hasText(original))
    storedEdit(null)
    edit(note, revised)
    storedEdit(revised)
    review(note)
    checkEnvelope(revised)
    val answer = note.send(revised, edited = true)
    confirm(note, "Approve send", answer)
    receipt(note, "Approved with edits", revised)
    storedEdit(null)
    attempts(answer)
}

internal fun MailCardsQaUi.skipAndReissue() {
    val words = "Bring the sample book."
    val first = draft("declined", words)
    val repeat = draft("reissued", words)
    assertEquals(first.marker, repeat.marker)
    wire.turn(first)
    reopen()
    choose(first, "skip")
    reviewing("Skip this draft?", "To · wren@example.com", words)
    back()
    attempts()
    choose(first, "skip")
    reviewing("Skip this draft?", "Tell the Bot to skip this draft.")
    val skip = first.answer("skip", "Don't send this draft.")
    confirm(first, "Skip draft", skip)
    receipt(first, "Draft declined", words)

    // The earlier skip is BETWEEN two equal-content cards in the canonical history. It belongs
    // to the first call only. Rebuild from disk and the gateway without any in-memory answer.
    wire.turn(repeat)
    reopen(cold = true)
    loaded(first, repeat)
    receipt(first, "Draft declined", words)
    choose(repeat, "send")
    review(repeat)
    checkEnvelope(words)
    val send = repeat.send(words, edited = false)
    confirm(repeat, "Approve send", send, STARTED)
    reopen()
    receipt(first, "Draft declined", words)
    receipt(repeat, "Approved to send", words)
    assertEquals(listOf("Saved studio note", "Draft declined", "Approved to send"),
        read { chat!!.rows.filter { it.role == "user" }.map { it.text } })
    attempts(skip, send)
}

internal fun MailCardsQaUi.changedSender() {
    val words = "The prints are in the folder."
    val first = draft("sender", words)
    val changed = draft("sender", words, sender = "bindery@example.com")
    assertEquals(first.marker, changed.marker)
    wire.turn(first)
    reopen()
    choose(first, "send")
    edit(first, "Leave the folder at reception.")
    review(first)
    checkEnvelope("Leave the folder at reception.")
    // Changing just the sending account keeps both the short marker and the source unchanged.
    wire.amend(changed)
    confirm(first, "Approve send", null, CHECK_ONLY)
    status(first, "This request changed. Refresh the chat and review the latest card.")
    inert(first)
    reopen()
    text(changed, "From · bindery@example.com")
    absent(entry(changed))
    choose(changed, "send")
    seen(entry(changed) and hasText(words))
    review(changed)
    reviewing("From · bindery@example.com", words)
    back()
    assertEquals(1, wire.checks)
    attempts()
}

internal fun MailCardsQaUi.recoverVerification() {
    val words = "The proofs are ready."
    val card = draft("verify", words)
    wire.turn(card)
    reopen()
    choose(card, "send")
    edit(card, "Wrong time")
    click(card, "Restore original")
    seen(entry(card) and hasText(words))
    val amendment = "The proofs will be ready tomorrow."
    edit(card, amendment)
    review(card)
    checkEnvelope(amendment)
    confirm(card, "Approve send", null, READ_FAILED)
    status(card, "Couldn’t verify this request. Nothing was submitted.")
    seen(entry(card) and hasText(amendment))
    review(card)
    checkEnvelope(amendment)
    Espresso.pressBack()
    reviewClosed()
    attempts()
    review(card)
    checkEnvelope(amendment)
    val approved = card.send(amendment, edited = true)
    confirm(card, "Approve send", approved)
    receipt(card, "Approved with edits", amendment)
    assertEquals(2, wire.checks)
    attempts(approved)
}
