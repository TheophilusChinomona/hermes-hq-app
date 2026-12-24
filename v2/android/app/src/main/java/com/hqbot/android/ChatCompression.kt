package com.hqbot.android

import org.json.JSONObject

/** Compression is derived from a specific chat snapshot. Never fall back to sending a prompt
 * or repeating through slash.exec when the server is late acknowledging a mutation. */
internal data class CompressReview(
    val profile: String, val stored: String, val owner: String, val revision: Long, val generation: Long,
    val focus: String, val canonical: Boolean, val requestId: String
) {
    fun matches(live: ChatSnapshot): Boolean = live.thread.profile == profile && live.thread.sid == stored &&
        live.runtime == owner && live.revision == revision && live.generation == generation &&
        live.activeAdmission.isBlank() && !live.running && !live.thread.protected && !live.thread.hidden &&
        !live.thread.archived && live.queue.isEmpty() && live.questions.isEmpty() &&
        (!canonical || revision >= 0 && generation >= 0)

    fun params(thread: ThreadRef, resumed: JSONObject): JSONObject {
        if (!matches(snapshot(thread, resumed)) || resumed.child("info").optBoolean("archived") ||
            resumed.optBoolean("archived") || managedChat(resumed)) throw GatewayError("This chat changed. Refresh before compressing.")
        val body = obj("session_id" to owner)
        if (!canonical) return body.apply { if (focus.isNotBlank()) put("focus_topic", focus) }
        val payload = JSONObject().apply { if (focus.isNotBlank()) put("focus", focus) }
        return Revision(requestId, revision, generation).applyTo(body.put("operation", "compress").put("payload", payload))
    }

    fun validate(receipt: JSONObject) {
        if (receipt.text("session_id").let { it.isNotBlank() && it != owner } ||
            receipt.text("profile").let { it.isNotBlank() && it != profile } ||
            receipt.text("operation").let { it.isNotBlank() && it != "compress" } ||
            receipt.text("request_id").let { it.isNotBlank() && it != requestId })
            throw GatewayError("The gateway returned another chat’s receipt.")
    }

    companion object {
        fun create(chat: ChatSnapshot, input: String, focus: String, canonical: Boolean): CompressReview? {
            if (chat.thread.fresh || chat.runtime.isBlank() || focus.length > 8192 || '\u0000' in focus || input.isBlank()) return null
            // A retry from the same draft at the same revision uses the same request identity.
            val key = listOf(input, chat.thread.key, chat.runtime, chat.revision, chat.generation, focus).joinToString("\u001f")
            val uuid = java.util.UUID.nameUUIDFromBytes(key.toByteArray()).toString()
            return CompressReview(chat.thread.profile, chat.thread.sid, chat.runtime, chat.revision, chat.generation,
                focus, canonical, uuid).takeIf { it.matches(chat) }
        }
    }
}

internal fun compressionSummary(receipt: JSONObject): String {
    val summary = receipt.child("summary")
    val headline = summary.text("headline")
    val count = receipt.optLong("removed", -1)
    val status = receipt.text("status")
    return when {
        status == "pending" -> "Compression is still running in the background."
        status == "preview" -> receipt.namesOf("lines").joinToString("\n").ifBlank { "No changes in this preview." }
        receipt.optBoolean("lock_held") -> receipt.text("message").ifBlank { "Compression is already running for this chat." }
        status == "aborted" || summary.optBoolean("aborted") -> headline.ifBlank { "Compression was stopped." }
        summary.optBoolean("noop") || count == 0L && headline.isBlank() -> headline.ifBlank { "Nothing to compress." }
        headline.isNotBlank() -> listOf(headline, summary.text("token_line"), summary.text("note")).filter(String::isNotBlank).joinToString("\n")
        receipt.child("host_ack").text("output").isNotBlank() -> receipt.child("host_ack").text("output")
        count > 0 -> "Compressed " + count + if (count == 1L) " message." else " messages."
        else -> "Check the conversation to confirm the result."
    }.take(64000)
}
