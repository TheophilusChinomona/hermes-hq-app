package com.hqbot.android

import androidx.compose.ui.test.*
import org.junit.Assert.*

private fun DeliverQaUi.pendingAlerts() = AlertTarget.list(disk.read("$owner/alerts"), owner, timeNow())

/** Let Home receive a request away from its chat. Inspect the same generic text used for
 * Android notifications without asking for permission or reading any other app's alerts. */
private fun DeliverQaUi.alerted(id: String, title: String, draft: Draft, publish: () -> Unit) {
    read {
        set("notifications", true)
        set("previews", true)
    }
    tab("more")
    publish()
    until("protected alert saved") { pendingAlerts().size == 1 }
    val alert = pendingAlerts().single()
    val thread = read {
        val live = chats.getValue(maple)
        assertTrue(alert.question(live, timeNow())?.protectedInput == true)
        live.thread
    }
    assertEquals(AlertKind.INPUT, alert.kind)
    assertTrue(alert.matches(thread))
    assertEquals(id, alert.requestId)
    assertEquals("HQ Bot" to "A Bot needs your answer.", alert.kind.copy(thread, false))
    assertEquals(thread.title to "A Bot needs your answer.", alert.kind.copy(thread, true))
    privateOnly(title)
    tab("bots")
    chat(draft = draft)
    until("viewing the owner clears the alert") { pendingAlerts().isEmpty() }
}

private fun DeliverQaUi.protectedField(title: String, sample: String) {
    node(inChat and hasText("Protected input requested"))
    gone(inChat and hasText(title))
    tap(inChat and hasText("Answer"))
    node(inDialog and hasText(title))
    node(inDialog and hasText("Send answer")).assertIsNotEnabled()
    node(inDialog and hasText("Protected answer"))
    fillProtectedSample("Protected answer", sample)
    node(inDialog and hasText("Send answer")).assertIsEnabled()
    gone(inDialog and hasText("Later"))
    privateOnly(title, sample)
}

private fun DeliverQaUi.noPrompt(draft: Draft) {
    settled()
    state("closed protected request") { activeQuestion == null && chat?.questions?.isEmpty() == true }
    gone(hasText("Protected input requested"))
    gone(inDialog and hasText("Protected answer"))
    chat(draft = draft)
}

internal fun DeliverQaUi.sidecarInputs() {
    val draft = write("Keep the palette notes")
    val phrase = "Enter the paper sample phrase"
    val elevation = "Confirm the fictional proof check"
    val discarded = "demo-ochre"
    val approved = "demo-lilac"
    val withdrawn = "demo-fern"
    val declined = "demo-willow"
    alerted("paper-phrase", phrase, draft) {
        wire.request("paper-phrase", "secret", obj("prompt" to phrase, "execution_generation" to 2))
    }
    protectedField(phrase, discarded)
    button("Cancel")
    gone(inDialog and hasText("Protected answer"))
    privateOnly(phrase, discarded)
    protectedField(phrase, approved)
    wire.expect("reply/paper-phrase", obj("value" to approved)) { null }
    button("Send answer")
    noPrompt(draft)

    val check = obj("prompt" to elevation, "execution_generation" to 2, "request_id" to "proof-check")
    alerted("proof-check", elevation, draft) { wire.request("check-one", "sudo", check) }
    protectedField(elevation, withdrawn)
    wire.event("request.cancel", obj("id" to "check-one"))
    noPrompt(draft)
    wire.request("check-two", "sudo", check)
    protectedField(elevation, declined)
    wire.expect("reply/check-two", obj("value" to "")) { null }
    button("Decline")
    noPrompt(draft)
    privateOnly(phrase, elevation, discarded, approved, withdrawn, declined)
    reopen()
    noPrompt(draft)
    privateOnly(phrase, elevation, discarded, approved, withdrawn, declined)
    assertEquals(listOf("Saved studio note"), read { chat!!.rows.map { it.text } })
}

internal fun DeliverQaUi.verificationInput() {
    val draft = write("Keep the sample inventory")
    val title = "Enter the studio check digits"
    val cancelled = "sample-coral"
    val interrupted = "sample-peach"
    val accepted = "sample-teal"
    // Exercise the explicit verification field type, independently of title matching.
    val request = obj("kind" to "clarify", "prompt_id" to "print-check", "execution_generation" to 2,
        "input_type" to "verification_code", "question" to title)
    alerted("print-check", title, draft) { wire.offer(request) }
    protectedField(title, cancelled)
    button("Cancel")
    gone(inDialog and hasText("Protected answer"))
    protectedField(title, interrupted)
    wire.disconnect()
    offline()
    privateOnly(title, cancelled, interrupted)
    reconnect()
    chat(draft = draft)
    protectedField(title, accepted)
    answer("print-check", accepted)
    noPrompt(draft)
    privateOnly(title, cancelled, interrupted, accepted)
    reopen()
    noPrompt(draft)
    privateOnly(title, cancelled, interrupted, accepted)
    assertTrue(pendingAlerts().isEmpty())
    assertEquals(listOf("Saved studio note"), read { chat!!.rows.map { it.text } })
}
