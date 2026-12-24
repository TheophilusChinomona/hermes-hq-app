package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.junit.Assert.*

private const val FINISH = "Which finishes should we compare?"
private const val LABEL = "What goes on the label?"
private const val MATTE = "Matte (Recommended)"
private const val FORM = "paper-options"

private fun questions(label: String = LABEL) = obj("kind" to "clarify", "prompt_id" to FORM,
    "execution_generation" to 2, "family" to "proofs",
    "questions" to JSONArray()
        .put(obj("qid" to "finish", "question" to FINISH, "multi_select" to true,
            "choices" to JSONArray(listOf(MATTE, "Linen"))))
        .put(obj("qid" to "caption", "question" to label)))

private fun DeliverQaUi.form(resume: Boolean = false, label: String = LABEL) {
    node(inChat and hasText("2 questions"))
    tap(inChat and hasText(if (resume) "Continue answering" else "Answer"))
    node(inDialog and hasText(FINISH))
    node(inDialog and hasText(label))
    if (!resume) node(inDialog and hasText("Send answer")).assertIsNotEnabled()
}

private fun DeliverQaUi.later() {
    button("Later")
    gone(inDialog and hasText(FINISH))
    node(inChat and hasText("Continue answering"))
}

internal fun DeliverQaUi.answer(id: String, expected: Any, action: String = "Send answer",
                                profile: String = "default", accepted: Boolean = true) {
    wire.review(profile)
    wire.expect("clarify.respond", obj("session_id" to "rt", "execution_generation" to 2,
        "prompt_id" to id, "answer" to expected), profile) {
        check(prompt?.text("prompt_id") == id)
        if (accepted) prompt = null
        obj("prompt_id" to id, "status" to if (accepted) "resolved" else "rejected")
    }
    button(action)
    settled()
    if (accepted) {
        state("answered $profile request") { activeQuestion == null && chat?.questions?.isEmpty() == true }
        gone(inDialog and hasText("Send answer"))
    } else {
        state("unconfirmed answer remains editable") { activeQuestion?.id == id && chat?.questions?.singleOrNull()?.id == id }
        node(inDialog and hasText("Send answer")).assertIsEnabled()
    }
}

internal fun DeliverQaUi.partialAnswersByBot() {
    val main = write("Keep the Maple notes")
    val request = questions()
    wire.offer(request)
    form()
    val caption = hasTestTag("clarify.caption")
    replace(caption, "Maple trial")
    later()
    chat(draft = main)

    bot("ivy")
    val other = write("Keep the Ivy notes")
    wire.offer(request, "ivy")
    form()
    gone(caption and hasText("Maple trial"))
    replace(caption, "Ivy trial")
    later()

    bot("default")
    chat(draft = main)
    form(resume = true)
    node(caption).assertTextContains("Maple trial")
    replace(caption, "Maple revision")
    later()
    form(resume = true)
    node(caption).assertTextContains("Maple revision")
    answer(FORM, "", action = "Skip")
    // Replay exactly the same shape and ID. A skipped local answer must not reappear.
    wire.offer(request)
    form()
    gone(caption and hasText("Maple revision"))
    answer(FORM, "", action = "Skip")

    bot("ivy")
    chat("ivy", other)
    form(resume = true)
    node(caption).assertTextContains("Ivy trial")
    button("Linen")
    answer(FORM, obj("finish" to JSONArray(listOf("Linen")).toString(), "caption" to "Ivy trial"), profile = "ivy")
    bot("default")
    chat(draft = main)
    privateOnly("Maple trial", "Maple revision", "Ivy trial")
    reopen()
    chat(draft = main)
    bot("ivy")
    chat("ivy", other)
    assertTrue(read { chat!!.questions.isEmpty() })
    bot("default")
    chat(draft = main)
}

internal fun DeliverQaUi.lockedAfterReconnect() {
    val draft = write("Keep my proof separate")
    val request = questions()
    wire.offer(request)
    form()
    button(MATTE)
    button("Linen")
    val finish = hasTestTag("clarify.finish")
    replace(finish, "Pale wash")
    replace(hasTestTag("clarify.caption"), "Local label")
    wire.disconnect()
    offline()
    gone(inDialog and hasText("Send answer"))
    // Another device locks just one answer. Reconcile against the resumed prompt.
    wire.change { prompt = request.copyObject().put("answers", obj("caption" to "Peer label")) }
    reconnect()
    chat(draft = draft)
    form(resume = true)
    node(inDialog and hasText("Answered · Peer label"))
    gone(hasTestTag("clarify.caption"))
    node(inDialog and hasText(MATTE)).assertIsSelected()
    node(inDialog and hasText("Linen")).assertIsSelected()
    node(finish).assertTextContains("Pale wash")
    val picks = JSONArray(listOf("Matte", "Linen", "Pale wash")).toString()
    answer(FORM, obj("finish" to picks, "caption" to "Peer label"), accepted = false)
    node(finish).assertTextContains("Pale wash")
    button("Linen")
    replace(finish, "Soft wash")
    val corrected = JSONArray(listOf("Matte", "Soft wash")).toString()
    answer(FORM, obj("finish" to corrected, "caption" to "Peer label"))
    reopen()
    chat(draft = draft)
    privateOnly("Local label", "Peer label", "Pale wash", "Soft wash")
}

internal fun DeliverQaUi.changedQuestion() {
    val draft = write("Do not replace this note")
    wire.offer(questions())
    form()
    button(MATTE)
    val caption = hasTestTag("clarify.caption")
    replace(caption, "Square label")
    val revised = "Which edge needs a trim?"
    val changed = questions(revised)
    wire.change { prompt = changed }
    wire.review()
    button("Send answer")
    settled()
    // The first question, ID and generation are identical. A changed second question
    // must invalidate both staged answers even before a new response is considered.
    wire.offer(changed)
    state("peer changed the second question") {
        activeQuestion == null && chat?.questions?.singleOrNull()?.fields?.lastOrNull()?.question == revised
    }
    form(label = revised)
    node(inDialog and hasText(MATTE)).assertIsNotSelected()
    gone(caption and hasText("Square label"))
    replace(caption, "Left edge")
    answer(FORM, obj("finish" to "", "caption" to "Left edge"))
    chat(draft = draft)
    reopen()
    chat(draft = draft)
    privateOnly("Square label", "Left edge")
}
