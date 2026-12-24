package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.junit.Assert.*

private fun Draft.submission() = obj("session_id" to "rt", "text" to text, "submission_id" to "hq-$input")

private fun DeliverQaUi.pending(original: Draft) {
    val uncertain = original.copy(uncertain = true)
    read {
        assertEquals(uncertain, draft())
        val entry = unconfirmed.values.single()
        assertEquals(uncertain, entry.draft)
        assertEquals(maple, entry.thread.key)
        assertEquals(1L, entry.after)
        assertTrue(chat!!.rows.none { it.inputId == "hq-" + original.input })
    }
    node(composer).assertTextContains(original.text)
    node(hasText("Delivery unconfirmed. Check the chat before retrying."))
}

/** Drop the socket inside prompt.submit, after the local journal commits and before any receipt.
 * Rebuild while the gateway still refuses tickets to observe the saved copy before reconciliation. */
private fun DeliverQaUi.interrupt(words: String, delivered: Boolean): Draft {
    val original = write(words)
    wire.expect("prompt.submit", original.submission()) {
        if (delivered) record(DeliverQaItem("filed", it.getString("submission_id"), words))
        null
    }
    tap(hasTestTag("send") and hasContentDescription("Send message"))
    offline()
    pending(original)
    reopen(blocked = true)
    pending(original)
    node(hasTestTag("send")).assertIsNotEnabled()
    reconnect()
    return original
}

private fun DeliverQaUi.confirmed(original: Draft, admission: String) {
    settled()
    read {
        assertTrue(draft().empty && unconfirmed.isEmpty())
        val rows = chat!!.rows
        assertEquals(listOf("Saved studio note", original.text), rows.map { it.text })
        val copy = rows.single { it.inputId == "hq-" + original.input }
        assertEquals(admission, copy.admission)
        assertEquals("user", copy.role)
    }
    gone(hasText("Check delivery") and hasClickAction())
    saved()
}

internal fun DeliverQaUi.deliveredAfterDrop() {
    val original = interrupt("Index the watercolor proofs", delivered = true)
    confirmed(original, "filed")
    val displayed = inChat and hasTestTag("bubble-user") and hasText(original.text)
    node(displayed).assertIsDisplayed()
    reopen()
    confirmed(original, "filed")
    ui.onAllNodes(displayed).assertCountEquals(1)
}

private fun DeliverQaUi.checkHistory() {
    wire.expect("session.transcript", obj("session_id" to "room", "order" to "latest", "limit" to 120)) {
        obj("session_id" to "room", "profile" to profile, "rows" to JSONArray(rows))
    }
    tap("Check delivery")
    settled()
}

internal fun DeliverQaUi.retryAfterDrop() {
    // An earlier identical message is already visible, with another device's submission ID.
    val original = interrupt("Saved studio note", delivered = false)
    pending(original)
    checkHistory()
    pending(original)
    assertEquals("paper-previous", read { chat!!.rows.single().inputId })

    fun reviewRetry() {
        tap(hasTestTag("send"))
        node(inDialog and hasText("Try sending again?"))
    }
    reviewRetry()
    button("Cancel")
    gone(hasText("Try sending again?"))
    pending(original)

    reviewRetry()
    wire.expect("prompt.submit", original.submission()) {
        receipt("refused", "terminal").put("outcome", "rejected")
    }
    button("Retry")
    settled()
    pending(original)
    assertEquals(1, read { chat!!.rows.size })
    saved()

    reviewRetry()
    wire.expect("prompt.submit", original.submission()) {
        val row = record(DeliverQaItem("accepted", it.getString("submission_id"), original.text))
        receipt("accepted", "terminal", row).put("outcome", "completed")
    }
    button("Retry")
    confirmed(original, "accepted")
    reopen()
    confirmed(original, "accepted")
}

internal fun DeliverQaUi.restoreAndDismiss() {
    val original = write("Check the folded sample")
    wire.expect("prompt.submit", original.submission()) { receipt("fold", "unknown") }
    tap(hasTestTag("send"))
    settled()
    pending(original)
    assertEquals("fold", read { unconfirmed.values.single().admission })
    write("")
    reopen()
    assertTrue(read { draft().empty && unconfirmed.values.single().id == original.input })

    tab("sessions")
    val list = hasTestTag("sessions.directory")
    val link = hasText("Unconfirmed messages") and hasClickAction()
    node(list).performScrollToNode(link)
    tap(hasAnyAncestor(list) and link)
    node(hasText("Maple · Gallery plans"))
    node(hasText(original.text))
    gone(hasContentDescription("Pin Unconfirmed messages"))
    // A receipt with the expected admission and the wrong Bot cannot settle this entry.
    wire.expect("prompt.receipt", obj("session_id" to "room", "admission_id" to "fold")) {
        obj("ref" to obj("session_id" to "room", "profile_id" to "ivy"),
            "admission_id" to "fold", "status" to "started")
    }
    checkHistory()
    assertEquals(original.input, read { unconfirmed.values.single().id })
    tap("Restore draft")
    button("Restore")
    chat(draft = original.copy(uncertain = true))
    pending(original)

    val newer = write("Hold onto my new proof")
    assertNotEquals(original.input, newer.input)
    tab("more")
    node(hasTestTag("more.directory")).performScrollToNode(hasTestTag("more-row-unconfirmed"))
    tap(hasTestTag("more-row-unconfirmed"))
    tap("Restore draft")
    button("Restore")
    chat(draft = newer)
    assertEquals(original.input, read { unconfirmed.values.single().id })

    findWorkspace("Unconfirmed messages", "unsent")
    tap("Dismiss")
    button("Cancel")
    gone(hasText("Dismiss this delivery check?"))
    assertEquals(original.input, read { unconfirmed.values.single().id })
    tap("Dismiss")
    button("Dismiss")
    node(hasText("No messages need a delivery check."))
    tab("bots")
    chat(draft = newer)
    reopen()
    chat(draft = newer)
    assertTrue(read { pages.none { it.id == "unconfirmed" } })
    assertEquals(listOf("Saved studio note"), read { chat!!.rows.map { it.text } })
}
