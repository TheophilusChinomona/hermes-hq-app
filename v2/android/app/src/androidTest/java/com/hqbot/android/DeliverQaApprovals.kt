package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.junit.Assert.*

private const val COMMAND = "Inspect the print index"
private const val ORIGINAL = "Only the current sample is needed."
private const val UPDATED = "The complete archive would be included."

private fun approval() = obj("kind" to "approval", "prompt_id" to "paper-index", "execution_generation" to 2,
    "command" to COMMAND, "reason" to ORIGINAL, "choices" to JSONArray(listOf("once", "deny")))

private fun DeliverQaUi.reviewApproval(reason: String) {
    tap(inChat and hasText("Review request"))
    node(inDialog and hasText(COMMAND))
    node(inDialog and hasText(reason))
    node(inDialog and hasText("Allow once")).assertIsEnabled()
    node(inDialog and hasText("Deny")).assertIsEnabled()
}

internal fun DeliverQaUi.directDenial() {
    val draft = write("Preserve the index notes")
    fun request(kind: String, id: String, target: String) {
        val field = if (kind == "access") "path" else "host"
        wire.request(id, "approval", obj("execution_generation" to 2, "kind" to kind, field to target,
            "reason" to ORIGINAL, "choices" to JSONArray(listOf("once", "deny"))))
        state("direct approval") { chat?.questions?.singleOrNull()?.rpcId == id }
        tap(inChat and hasText("Review request"))
        node(inDialog and hasText(target))
        button("Deny")
        gone(inDialog and hasText("Allow once"))
    }
    fun done() {
        settled()
        state("answered direct approval") { chat?.questions?.isEmpty() == true && activeQuestion == null }
        chat(draft = draft)
    }
    request("access", "studio-file", "/fictional/printing")
    node(inDialog and hasText("Deny Folder Access?"))
    val field = inDialog and hasSetTextAction()
    replace(field, "Not needed for this layout")
    button("Cancel")
    gone(inDialog and hasSetTextAction())
    wire.checkRequests()
    tap(inChat and hasText("Review request"))
    button("Deny")
    node(field).assertTextContains("")
    gone(inDialog and hasText("Not needed for this layout"))
    replace(field, "   Read only the sample.  ")
    wire.expect("reply/studio-file", obj("choice" to "deny", "reason" to "Read only the sample.")) { null }
    button("Deny")
    done()
    request("network", "studio-site", "print.example.invalid")
    node(inDialog and hasText("Deny Website Access?"))
    wire.expect("reply/studio-site", obj("choice" to "deny")) { null }
    button("Deny")
    done()
    privateOnly("Read only the sample.", "Not needed for this layout")
}

internal fun DeliverQaUi.changedApproval() {
    val draft = write("Preserve my print list")
    val request = approval()
    wire.offer(request)
    reviewApproval(ORIGINAL)
    val old = read { chat!!.subscription }
    wire.disconnect()
    offline()
    gone(hasText("Allow once"))
    reconnect()
    assertNotEquals(old, read { chat!!.subscription })
    chat(draft = draft)
    reviewApproval(ORIGINAL)

    // A peer changes only the reason, keeping the ID, command and generation. The
    // verification read sees it before this socket receives the replacement event.
    val changed = request.copyObject().put("reason", UPDATED)
    wire.change { prompt = changed }
    wire.review()
    button("Allow once")
    settled()
    // No approval.respond was authorized for the old card.
    wire.offer(changed)
    state("superseded approval closed") {
        activeQuestion == null && chat?.questions?.singleOrNull()?.explanation == UPDATED
    }
    gone(hasText("Allow once"))
    reviewApproval(UPDATED)
    // This UI displays a gateway reason. The canonical Deny action sends only the choice.
    wire.review()
    wire.expect("approval.respond", obj("session_id" to "rt", "execution_generation" to 2,
        "prompt_id" to "paper-index", "choice" to "deny")) {
        check(prompt?.text("reason") == UPDATED)
        prompt = null
        obj("status" to "resolved", "prompt_id" to "paper-index")
    }
    button("Deny")
    settled()
    gone(inChat and hasText("Approval requested"))
    chat(draft = draft)
    reopen()
    chat(draft = draft)
    privateOnly(COMMAND, ORIGINAL, UPDATED)
}

internal fun DeliverQaUi.expiredApproval() {
    val draft = write("Save a note for later")
    val request = approval().put("deadline_at", timeNow() + 600_000L)
    wire.offer(request)
    reviewApproval(ORIGINAL)

    // Move the server deadline into the past while the old dialog is open. No short
    // wall-clock deadline or timing race with the Compose animation clock is required.
    val expired = request.copyObject().put("deadline_at", timeNow() - 60_000L)
    wire.change { prompt = expired }
    wire.review()
    button("Allow once")
    settled()
    wire.offer(expired)
    state("expired approval") { activeQuestion == null && chat?.questions?.singleOrNull()?.expired() == true }
    fun expiredCard() {
        node(inChat and hasText("Request expired"))
        node(inChat and hasText("This request can no longer be answered."))
        gone(hasText("Review request") and hasClickAction())
        gone(hasText("Allow once"))
        gone(hasText("Deny") and hasClickAction())
        chat(draft = draft)
    }
    expiredCard()
    reopen()
    expiredCard()
    wire.change { prompt = null }
    wire.event("prompt.expired", obj("prompt_id" to "paper-index"))
    gone(inChat and hasText("Request expired"))
    privateOnly(COMMAND, ORIGINAL)
}
