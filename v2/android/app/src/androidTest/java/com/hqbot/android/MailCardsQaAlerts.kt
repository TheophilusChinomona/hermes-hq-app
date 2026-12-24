package com.hqbot.android

import androidx.compose.ui.test.*
import com.hqbot.android.MailCardsQaData.FIRST
import com.hqbot.android.MailCardsQaData.ORIGINAL
import com.hqbot.android.MailCardsQaData.SECOND
import com.hqbot.android.MailCardsQaData.alert
import com.hqbot.android.MailCardsQaData.preview
import com.hqbot.android.MailCardsQaResult.REJECTED
import com.hqbot.android.MailCardsQaResult.WRONG_EPOCH
import org.junit.Assert.*

private const val BLUE = "#finishing on Slack, account Print room, thread blue-12"
private const val GOLD = "#finishing on Slack, account Print room, thread gold-19"
private const val PREVIEW = "Preview from chat text. Ask the Bot for a reply card."

private fun MailCardsQaCall.blueReply(words: String) =
    answer("reply", "$words\n(Replying to $BLUE — send this reply exactly as written.)")

private fun MailCardsQaUi.reviewBlue(card: MailCardsQaCall, words: String, again: Boolean = false) {
    review(card, if (again) "Review again" else "Review")
    reviewing("Approve this message?", "Reply", FIRST, BLUE, words)
    absent(hasAnyAncestor(isDialog()) and (hasText(GOLD) or hasText(SECOND)))
}

internal fun MailCardsQaUi.retryOneThread() {
    val blue = alert("blue", "blue-12", FIRST)
    val gold = alert("gold", "gold-19", SECOND)
    wire.turn(blue, gold)
    reopen()
    loaded(blue, gold)
    // Same channel, workspace and sender in a single assistant item. Leave a sibling editor open.
    choose(gold, "reply")
    val saved = "Check the gold border tomorrow."
    edit(gold, saved)
    fun neighbor() {
        seen(entry(gold) and hasText(saved)).assertIsEnabled()
        seen(option(gold, "reply") and isSelected())
        text(gold, GOLD)
        absent(within(gold) and hasTestTag("communications.status"))
        absent(within(gold) and hasText(ORIGINAL))
    }
    click(blue, "Show original")
    text(blue, ORIGINAL)
    click(blue, "Show conversation (1)")
    text(blue, "Earlier note for blue-12.")
    absent(within(blue) and hasText("Earlier note for gold-19."))
    neighbor()
    choose(blue, "reply")
    val words = "Trim only the blue proof."
    edit(blue, words)
    reviewBlue(blue, words)
    attempts()
    val reply = blue.blueReply(words)
    confirm(blue, "Approve reply", reply, REJECTED)
    status(blue, "The gateway declined this request. Review it again to retry.")
    seen(entry(blue) and hasText(words))
    neighbor()
    reviewBlue(blue, words, again = true)
    back()
    attempts(reply)
    assertEquals(1, wire.checks)
    reviewBlue(blue, words, again = true)
    confirm(blue, "Approve reply", reply)
    receipt(blue, "Reply requested", words)
    neighbor()
    reopen()
    neighbor()
    receipt(blue, "Reply requested", words)
    assertEquals(2, wire.checks)
    assertEquals(1, read { chat!!.rows.count { it.role == "user" && it.text == "Reply requested" } })
    attempts(reply, reply)
}

internal fun MailCardsQaUi.proseToLiveAlert() {
    val digest = "[Slack mention] Juno in #finishing: $FIRST\n---\n[Slack mention] Juno in #finishing: $SECOND"
    val row = wire.message("assistant", digest)
    val first = preview(row, 0)
    val second = preview(row, 1)
    reopen()
    loaded(first, second)
    for (item in listOf(first, second)) {
        status(item, PREVIEW)
        inert(item)
    }
    click(first, "Show original")
    text(first, digest)
    absent(within(second) and hasText(digest))
    click(first, "Hide original")

    // The prose alone has no destination authority. A subsequent verified call can replace
    // just its matching preview. Keep the neighboring preview in its original message.
    val blue = alert("live-blue", "blue-12", FIRST)
    wire.begin(blue)
    wire.completeTool(blue)
    loaded(second, blue)
    status(blue, "Wait for this chat to finish its current work.")
    inert(blue)
    wire.finish(blue)
    state("live alert settled") { chat?.running == false }
    text(second, SECOND)
    status(second, PREVIEW)
    inert(second)
    absent(hasTestTag(first.tag))
    choose(blue, "reply")
    val words = "Keep a white border."
    edit(blue, words)
    reviewBlue(blue, words)
    back()
    attempts()
    reviewBlue(blue, words)
    val reply = blue.blueReply(words)
    confirm(blue, "Approve reply", reply)
    loaded(second, blue)
    status(second, PREVIEW)
    inert(second)
    receipt(blue, "Reply requested", words)
    attempts(reply)
}

internal fun MailCardsQaUi.ambiguousThreads() {
    // The wire marker omits thread IDs. Two independent calls can legitimately share it.
    val blue = alert("blue-copy", "blue-12", FIRST)
    val other = alert("other-copy", "gold-19", FIRST)
    val conflict = alert("disagreement", "gold-19", SECOND, route = "blue-12")
    assertEquals(blue.marker, other.marker)
    wire.turn(blue, other, conflict)
    reopen()
    loaded(blue, other, conflict)
    for (item in listOf(blue, other)) {
        status(item, "This result isn’t unique. Ask for a fresh card.")
        click(item, "Show original")
        text(item, ORIGINAL)
        inert(item)
    }
    status(conflict, "Ask the Bot for a new card with a clear destination.")
    text(conflict, SECOND)
    inert(conflict)
    assertEquals(0, wire.checks)
    attempts()
}

internal fun MailCardsQaUi.staleAdmission() {
    val blue = alert("old-epoch", "blue-12", FIRST)
    val gold = alert("next-thread", "gold-19", SECOND)
    wire.turn(blue, gold)
    reopen()
    choose(blue, "reply")
    val words = "Stop at the blue pencil line."
    edit(blue, words)
    reviewBlue(blue, words)
    val answer = blue.blueReply(words)
    // The reply looks successful and echoes the right input, but names an earlier authority.
    confirm(blue, "Approve reply", answer, WRONG_EPOCH)
    status(blue, "Delivery unconfirmed")
    text(blue, "Check delivery in the original chat before taking another action.")
    inert(blue)
    seen(option(gold, "reply")).assertIsEnabled()
    assertEquals(1, read { chat!!.rows.count { it.role == "user" } })
    attempts(answer)

    // A later authoritative user row resolves the existing reservation, with no second prompt.
    wire.deliver()
    reopen(cold = true)
    receipt(blue, "Reply requested", words)
    seen(option(gold, "reply")).assertIsEnabled()
    absent(entry(gold))
    assertEquals("Reply requested", read { chat!!.rows.last().text })
    assertEquals(1, wire.checks)
    attempts(answer)
}
