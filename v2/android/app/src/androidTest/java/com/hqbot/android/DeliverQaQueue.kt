package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import org.junit.Assert.*

private fun DeliverQaUi.post(key: String, words: String, queued: Boolean = true): DeliverQaItem {
    val draft = write(words)
    val item = DeliverQaItem(key, "hq-" + draft.input, words)
    val body = obj("session_id" to "rt", "submission_id" to item.input, "text" to words)
    if (queued) body.put("queued", true)
    wire.expect("prompt.submit", body) {
        check(rows.none { it.text("submission_id") == item.input } && queue.none { it.input == item.input })
        if (queued) {
            check(active == "opening" && !held)
            queue += item
            receipt(key, "queued")
        } else {
            check(active.isEmpty() && queue.isEmpty())
            active = key
            receipt(key, "started", record(item))
        }
    }
    tap(hasTestTag("send") and hasContentDescription(if (queued) "Queue message" else "Send message"))
    settled()
    read {
        assertTrue(this.draft().empty && unconfirmed.isEmpty() && chat!!.running)
        assertEquals("opening", chat!!.activeAdmission)
        assertEquals(!queued, chat!!.rows.any { it.inputId == item.input })
    }
    return item
}

private fun DeliverQaUi.order(vararg expected: DeliverQaItem) {
    settled()
    read {
        val live = checkNotNull(chat)
        assertEquals(expected.toList(), live.queue.map { DeliverQaItem(it.key, it.inputId, it.text) })
        assertTrue(live.queue.all { it.status == "queued" && !it.automatic && it.controls.containsAll(listOf("replace", "steer")) })
        assertTrue(live.rows.none { row -> expected.any { row.inputId == it.input } })
    }
}

/** Rows share action names. Count and select in the previously verified order, then independently
 * verify the text in the confirmation before authorizing any action. */
private fun DeliverQaUi.choose(item: DeliverQaItem, action: String, title: String) {
    val items = read { chat!!.queue }
    val index = items.indexOfFirst { it.key == item.key }
    assertTrue(index >= 0)
    tap(hasText("${items.size} queued") and hasText(items.first().text))
    node(hasContentDescription("Refresh queue"))
    val actions = ui.onAllNodes(hasText(action) and hasClickAction() and isEnabled())
    actions.assertCountEquals(items.size)
    actions[index].performSemanticsAction(SemanticsActions.OnClick)
    node(review(title) and hasText(item.words)).assertExists()
}

private fun DeliverQaUi.cancel(item: DeliverQaItem) {
    choose(item, "Cancel", "Cancel message?")
    wire.review()
    wire.expect("prompt.cancel", obj("session_id" to "rt", "admission_id" to item.key)) {
        check(queue.remove(item))
        receipt(item.key, "terminal").put("outcome", "cancelled")
    }
    button("Cancel message")
    order()
    gone(hasContentDescription("Refresh queue"))
}

internal fun DeliverQaUi.queueAndResume() {
    val opening = post("opening", "Sort the studio prints", queued = false)
    val first = post("count", "Count the prints")
    val second = post("paper", "List cream paper")
    val third = post("margin", "Leave a narrow margin")
    // The submit receipt has no controls. Use the authoritative queue update before editing.
    wire.publishQueue()
    state("three editable admissions") { chat?.queue?.count { "replace" in it.controls } == 3 }
    order(first, second, third)

    choose(second, "Edit", "Edit and requeue?")
    val changed = "List blue paper"
    node(inDialog and hasText("Edit and requeue")).assertIsNotEnabled()
    replace(inDialog and hasSetTextAction(), "  $changed  ")
    wire.review()
    wire.expect("prompt.replace_queued", obj("session_id" to "rt", "admission_id" to second.key, "text" to changed)) {
        check(queue.removeAt(1) == second)
        queue += DeliverQaItem("blue", it.getString("submission_id"), changed)
        receipt("blue", "queued")
    }
    button("Edit and requeue")
    settled()
    val edited = DeliverQaItem("blue", read { chat!!.queue.last().inputId }, changed)
    assertNotEquals(second.input, edited.input)
    order(first, third, edited)

    choose(third, "Steer", "Steer current reply?")
    wire.review()
    wire.expect("prompt.steer_queued", obj("session_id" to "rt", "admission_id" to third.key)) {
        check(active == opening.key && queue.removeAt(1) == third)
        receipt(third.key, "terminal").put("outcome", "steered")
    }
    button("Steer current reply")
    order(first, edited)
    assertEquals(opening.key, read { chat!!.activeAdmission })

    wire.expect("session.interrupt", obj("session_id" to "rt", "execution_generation" to 2, "hold_queue" to true)) {
        check(active == opening.key && queue == listOf(first, edited))
        active = ""
        held = true
        obj("hold_stored" to true)
    }
    tap(hasContentDescription("Stop reply"))
    settled()
    wire.event("turn.interrupted", obj("execution_generation" to 2, "admission_id" to opening.key))
    wire.publishQueue()
    state("stopped with queue held") { chat?.held == true && chat?.running == false }
    order(first, edited)
    val spare = write("Set aside a spare sheet")
    tap(hasText("Queue paused") and hasText(first.words))
    node(hasContentDescription("Refresh queue"))
    gone(hasText("Steer") and hasClickAction())
    tap("Resume queue")
    val resume = review("Resume the queue?")
    tap(resume and hasText("Cancel"))
    gone(hasText("Resume the queue?"))
    order(first, edited)
    tap("Resume queue")
    node(resume and hasText("Resume queue"))
    wire.review()
    wire.expect("prompt.resume_queue", obj("session_id" to "rt")) {
        check(held && queue.removeAt(0) == first)
        held = false
        generation++
        active = first.key
        record(first)
        obj("ref" to obj("session_id" to "rt", "profile_id" to profile))
    }
    tap(resume and hasText("Resume queue"))
    order(edited)
    read { assertTrue(chat!!.running && !chat!!.held && chat!!.activeAdmission == first.key) }
    cancel(edited)
    wire.change { active = "" }
    wire.event("turn.complete", obj("admission_id" to first.key, "execution_generation" to 3))
    state("finished first waiting turn") { chat?.running == false }
    chat(draft = spare)
    reopen()
    chat(draft = spare)
    assertEquals(listOf("Saved studio note", opening.words, first.words), read { chat!!.rows.map { it.text } })
    assertEquals(listOf(opening.input, first.input), read { chat!!.rows.drop(1).map { it.inputId } })
}

internal fun DeliverQaUi.replacedWhileCancelling() {
    val original = DeliverQaItem("stamp", "hq-original-stamp", "Keep the square stamp")
    wire.change { queue += original }
    wire.publishQueue()
    state("waiting stamp") { chat?.queue?.singleOrNull()?.inputId == original.input }
    val spare = write("Keep this separate")
    choose(original, "Cancel", "Cancel message?")
    // The displayed words and admission did not change. A peer replaced the underlying input.
    val newer = original.copy(input = "hq-peer-stamp")
    wire.change { queue[0] = newer }
    wire.review()
    button("Cancel message")
    state("reloaded peer replacement") { chat?.queue?.singleOrNull()?.inputId == newer.input }
    order(newer)
    chat(draft = spare)
    cancel(newer)
    reopen()
    chat(draft = spare)
    assertEquals(listOf("Saved studio note"), read { chat!!.rows.map { it.text } })
}
