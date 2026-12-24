package com.hqbot.android

import androidx.compose.ui.test.*
import com.hqbot.android.MailCardsQaData.OTHER_BOT
import com.hqbot.android.MailCardsQaData.PREPARED
import com.hqbot.android.MailCardsQaData.QUESTION
import com.hqbot.android.MailCardsQaData.SIDECAR
import com.hqbot.android.MailCardsQaData.ask
import com.hqbot.android.MailCardsQaResult.CHECK_ONLY
import com.hqbot.android.MailCardsQaResult.QUEUED
import org.junit.Assert.*

internal fun MailCardsQaUi.customInstead() {
    val card = ask("finish")
    wire.turn(card)
    reopen()
    seen(option(card, "1-send") and hasText("Linen · Recommended")).assertIsEnabled()
    choose(card, "1-send")
    seen(entry(card) and hasText(PREPARED))
    val discarded = "Hold two packs of linen."
    edit(card, discarded)
    review(card)
    reviewing("Approve this message?", "To · paper@example.com", discarded)
    back()

    choose(card, "other")
    seen(option(card, "1-send")).assertIsNotSelected()
    seen(within(card) and hasTestTag("communications.openReview")).assertIsNotEnabled()
    absent(within(card) and hasText(discarded))
    val custom = "Compare the finishes first.\nDo not reserve any paper."
    edit(card, custom)
    review(card)
    reviewing("Confirm your answer?", QUESTION, "Something else…", custom, "This answer goes to the Bot in this chat.")
    absent(hasAnyAncestor(isDialog()) and hasText("To · paper@example.com"))
    back()
    // On a fresh subscription only the local selection and words should return, never consent.
    reopen()
    absent(hasTestTag("communications.review"))
    seen(option(card, "other") and isSelected())
    seen(entry(card) and hasText(custom))
    attempts()
    review(card)
    reviewing(custom)
    val answer = card.answer("other", "$custom\n(Your question was: \"$QUESTION\")")
    confirm(card, "Send answer", answer, twice = true)
    reopen(cold = true)
    receipt(card, "Custom answer sent to the Bot", custom)
    assertEquals(listOf("Saved studio note", "Custom answer sent to the Bot"),
        read { chat!!.rows.filter { it.role == "user" }.map { it.text } })
    assertEquals(1, wire.checks)
    attempts(answer)
}

internal fun MailCardsQaUi.livePreparedReply() {
    val card = ask("paper-live")
    wire.begin(card)
    state("live paper offer") { chat?.running == true && chat?.activeAdmission == card.admission }
    loaded()
    wire.completeTool(card)
    loaded(card)
    status(card, "Wait for this chat to finish its current work.")
    inert(card)
    wire.finish(card)
    state("paper offer settled") { chat?.running == false }
    choose(card, "1-send")
    seen(entry(card) and hasText(PREPARED))
    val amended = "Please reserve just one sheet."
    edit(card, amended)
    // Toggling choices must not reuse the wrong editor or discard the staged correction.
    choose(card, "2")
    absent(entry(card))
    review(card)
    reviewing("Confirm your answer?", "Wait", "Next step", "Update the print plan.")
    back()
    choose(card, "1-send")
    seen(entry(card) and hasText(amended))
    review(card)
    reviewing("Approve this message?", "Linen", "Subject · Stock", "To · paper@example.com", amended)
    val answer = card.answer("1 send", "I edited it. Linen. Send this to paper@example.com (Mail) exactly as written:" +
        "\nSubject: Stock\n\n$amended")
    confirm(card, "Approve reply", answer, QUEUED)
    status(card, "Queued for the Bot")
    inert(card)
    seen(hasText("1 queued") and hasText("Queued for the Bot"))
    val admission = read {
        val pending = chat!!.queue.single()
        assertEquals(answer.inputId, pending.inputId)
        assertTrue(pending.controls.isEmpty())
        assertEquals(listOf("Saved studio note"), chat!!.rows.filter { it.role == "user" }.map { it.text })
        pending.key
    }
    // turn.started and message.start name the same admission. Only one redacted user bubble
    // should appear, and the queued controls must disappear before the canonical replay.
    wire.startQueued()
    state("live promotion of the queued choice") {
        chat?.sequence == wire.sequence && chat?.running == true && chat?.activeAdmission == admission
    }
    read {
        assertTrue(chat!!.queue.isEmpty())
        assertEquals(2, chat!!.rows.count { it.role == "user" })
        val promoted = chat!!.rows.single { it.role == "user" && it.inputId == answer.inputId }
        assertEquals(admission, promoted.admission)
        assertEquals("Queued for the Bot", promoted.text)
    }
    absent(hasText("1 queued"))
    inert(card)
    wire.finishTurn(admission)
    state("queued choice settled") { chat?.sequence == wire.sequence && chat?.running == false }
    reopen()
    receipt(card, "You chose “Linen”", amended)
    assertEquals("Choice 1 · Reply approved with edits", read { chat!!.rows.last().text })
    attempts(answer)
}

internal fun MailCardsQaUi.peerAnswered() {
    val first = ask("peer-first")
    val again = ask("peer-again")
    wire.turn(first)
    reopen()
    choose(first, "other")
    edit(first, "Check a third finish.")
    review(first)
    reviewing("Confirm your answer?", "Check a third finish.")
    // The peer's actual human row wins the fresh read. Nothing on this device can follow it.
    val peer = first.answer("2", "Wait.\n(Your question was: \"$QUESTION\" Go on as you said: Update the print plan.)")
    wire.message("user", peer.text)
    confirm(first, "Send answer", null, CHECK_ONLY)
    receipt(first, "You chose “Wait”")
    wire.turn(again)
    reopen()
    loaded(first, again)
    receipt(first, "You chose “Wait”")
    seen(option(again, "other")).assertIsEnabled()
    click(again, "Dismiss")
    status(again, "Dismissed")
    reopen()
    receipt(again, "Dismissed")
    receipt(first, "You chose “Wait”")
    assertEquals(1, wire.checks)
    attempts()
}

internal fun MailCardsQaUi.scopedAnswers() {
    val card = ask("same-call")
    wire.turn(card)
    reopen()
    choose(card, "other")
    val local = "Use the samples already on my desk."
    edit(card, local)

    // Repeat the exact source and marker in Maple's pinned side chat and Ivy's same-ID room.
    tap(hasTestTag("tab-sessions"))
    val directory = hasTestTag("sessions.directory")
    val pinned = hasText(SIDECAR) and hasClickAction()
    seen(hasAnyAncestor(directory) and hasTestTag("sessions.group.Pinned"))
    seen(directory).performScrollToNode(pinned)
    tap(hasAnyAncestor(directory) and pinned)
    state("pinned side chat") { selected?.key == threadKey("default", "side") && chat?.runtime == "rt-default-side" }
    seen(hasTestTag("chat.title") and hasText(SIDECAR))
    seen(option(card, "other")).assertIsNotSelected()
    absent(entry(card))
    assertTrue(read { draft().empty })
    click(card, "Dismiss")
    status(card, "Dismissed")

    findWorkspace(OTHER_BOT, OTHER_BOT)
    state("Ivy search result") {
        nav.tab == "more" && selected?.key == threadKey("ivy", "room") &&
            api?.profile == "ivy" && chat?.runtime == "rt-ivy-room"
    }
    seen(hasTestTag("composer") and hasContentDescription("Message Ivy"))
    seen(option(card, "other")).assertIsNotSelected()
    absent(entry(card))
    assertTrue(read { draft().empty })
    choose(card, "other")
    val ivyWords = "Only for the fern print."
    edit(card, ivyWords)

    tap(hasTestTag("tab-sessions"))
    state("saved side selection") { selected?.key == threadKey("default", "side") && api?.profile == "default" }
    receipt(card, "Dismissed")
    tap(hasTestTag("tab-more"))
    state("saved search selection") { selected?.key == threadKey("ivy", "room") && api?.profile == "ivy" }
    seen(option(card, "other") and isSelected())
    seen(entry(card) and hasText(ivyWords))
    tap(hasTestTag("tab-bots"))
    home()
    seen(option(card, "other") and isSelected())
    seen(entry(card) and hasText(local))
    review(card)
    reviewing(local)
    back()
    assertEquals(0, wire.checks)
    attempts()
}
