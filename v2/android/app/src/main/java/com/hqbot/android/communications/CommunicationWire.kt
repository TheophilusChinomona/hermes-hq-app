package com.hqbot.android.communications

import org.json.JSONObject

private val reserved = Regex("""(?im)^[\s\p{Z}\uFEFF\u200B]*\[Hermes HQ (?:draft|ask|alert)\b""")
private val marker = Regex(
    """^\[Hermes HQ (?:draft (d-[a-f0-9]{8}): (send|skip)|ask (a-[a-f0-9]{8}): ([123](?: send)?|other)|alert (n-[a-f0-9]{8}): (reply|respond|investigate|follow_up|action))]$""",
)

/** Reserve these frames in generic send, retry, queue edit, share and notification actions. */
fun isCommunicationDecision(text: String): Boolean = reserved.containsMatchIn(text)

/** A safe replacement for a reserved frame, including malformed or unsupported responses. */
fun communicationBubbleLabel(text: String, status: CommunicationStatus = CommunicationStatus.ACCEPTED): String? =
    if (isCommunicationDecision(text)) communicationReceipt(text, status)?.label ?: "Card response" else null

/** Only call for an authenticated human transcript row or canonical pending admission.
 * The parent can show label in the bubble without revealing a wire header, address or private response.
 */
fun communicationReceipt(
    text: String, status: CommunicationStatus = CommunicationStatus.ACCEPTED,
): CommunicationReceipt? {
    val start = text.trimStart()
    if (!start.startsWith("[Hermes HQ ")) return null
    val match = marker.matchEntire(start.take(96).substringBefore('\n').removeSuffix("\r")) ?: return null
    val parts = match.groupValues.drop(1).filter { it.isNotEmpty() }
    val (id, verb) = parts
    val state = when (status) {
        CommunicationStatus.ACCEPTED -> if (verb == "skip") CommunicationStatus.DECLINED else status
        CommunicationStatus.SENDING, CommunicationStatus.QUEUED,
        CommunicationStatus.REFUSED, CommunicationStatus.UNCONFIRMED -> status
        else -> CommunicationStatus.UNCONFIRMED
    }
    val body = if (start.length <= MAX_ARGUMENT_BYTES) start.substringAfter('\n', "").replace("\r\n", "\n") else ""
    val edited = body.startsWith("I edited it. ")
    val label = when (state) {
        CommunicationStatus.QUEUED -> "Queued for the Bot"
        CommunicationStatus.SENDING -> "Sending to the Bot…"
        CommunicationStatus.UNCONFIRMED -> "Delivery unconfirmed"
        CommunicationStatus.REFUSED -> "The gateway declined this request."
        CommunicationStatus.DECLINED -> "Draft declined"
        else -> when (verb) {
            "send" -> if (edited) "Approved with edits" else "Approved to send"
            "other" -> "Custom answer sent to the Bot"
            "reply" -> "Reply requested"
            "respond" -> "Response requested"
            "investigate" -> "Investigation requested"
            "follow_up" -> "Follow-up requested"
            "action" -> "Instructions sent to the Bot"
            else -> "Choice " + verb.first() + if (verb.endsWith(" send")) {
                if (edited) " · Reply approved with edits" else " · Reply approved"
            } else " sent to the Bot"
        }
    }
    // Only the originating card can draw these words. Keep receipts and recovery labels content-free.
    val reviewed = when {
        verb == "send" || verb.endsWith(" send") -> body.substringAfter("\n\n", "")
        verb == "other" -> body.substringBeforeLast("\n(Your question was:", "")
        id.startsWith("n-") -> body.substringBeforeLast("\n(", "")
        else -> ""
    }.trim().takeIf { it.validEntry() } ?: ""
    return CommunicationReceipt(id, verb, state, label, reviewed)
}

private fun Destination.instruction(): String {
    require(app.isNotBlank() && to.isNotBlank())
    return buildString {
        append("Send this to $to ($app)")
        if (from.isNotEmpty()) append(" from $from")
        append(" exactly as written:")
        for ((label, value) in lines) append("\n$label: $value")
    }
}

/** Shared with src/shared/cardActions.ts. Only a validated, still-current choice can become an instruction. */
internal fun CommunicationCard.message(choice: CommunicationChoice, input: String): String {
    require(!prose && restriction == null && options.any { it === choice })
    val words = input.trim()
    require(if (choice.field != null) input.validEntry() else input.isEmpty())
    val edited = if (words == choice.initial) "" else "I edited it. "
    val header = "[Hermes HQ " + kind.name.lowercase() + " $id: " + choice.verb + "]\n"
    val sentence = choice.label.let { if (it.last() in ".!?…") it else "$it." }
    val body = when (choice.action) {
        CommunicationAction.SEND -> edited + requireNotNull(destination).instruction() + "\n\n" + words
        CommunicationAction.DECLINE -> "Don't send this draft."
        CommunicationAction.PREPARED_REPLY -> edited + sentence + " " + requireNotNull(destination).instruction() + "\n\n" + words
        CommunicationAction.CHOICE, CommunicationAction.OTHER -> {
            val custom = choice.action == CommunicationAction.OTHER
            val then = if (custom || content.note.isEmpty()) "" else " Go on as you said: " + content.note
            (if (custom) words else sentence) + "\n(Your question was: \"" + title + "\"" + then + ")"
        }
        else -> {
            val lead = when (choice.action) {
                CommunicationAction.REPLY -> "Replying to"
                CommunicationAction.RESPOND -> "Responding to"
                CommunicationAction.INVESTIGATE -> "Investigating"
                CommunicationAction.FOLLOW_UP -> "Following up on"
                CommunicationAction.CUSTOM -> "Acting on"
                else -> error("Unavailable action")
            }
            val effect = if (choice.action == CommunicationAction.REPLY) "send this reply exactly as written."
                else "handle this request for the alert. Do not send a message without my approval."
            "$words\n($lead " + requireNotNull(destination).alertLabel + " — $effect)"
        }
    }
    require(body.safePublic() && !isCommunicationDecision(body))
    return (header + body).also { require(it.toByteArray().size <= MAX_ARGUMENT_BYTES) }
}

internal class Submission(val inputId: String, val text: String, val sessionId: String) {
    fun params(): JSONObject = JSONObject().put("session_id", sessionId).put("input_id", inputId).put("text", text)
}

internal fun CommunicationCard.submission(choice: CommunicationChoice, words: String): Submission {
    val text = message(choice, words)
    val claim = listOf(scope.profile, scope.runtimeSessionId, source, id, choice.verb, "")
        .joinToString(",", "[", ",0," + jsonString(text) + "]", transform = ::jsonString)
    return Submission("card-" + sha256(claim).take(32), text, scope.runtimeSessionId)
}

/** An RPC exception, cancellation, missing receipt, or mismatched echo is always uncertain. */
internal fun CommunicationConnection.admission(reply: JSONObject, inputId: String): CommunicationStatus {
    val ref = reply.optJSONObject("ref") ?: return CommunicationStatus.UNCONFIRMED
    if (ref.item("session_id") != scope.runtimeSessionId || ref.item("profile_id") != profileId ||
        (reply.item("admission_id") as? String)?.safeId() != true ||
        (reply.longOrNull("sequence") ?: -1L) < 0 || (reply.longOrNull("authority_epoch") ?: -1L) < 0 ||
        !reply.has("execution_generation") || !reply.isNull("input_id") && reply.item("input_id") != inputId ||
        authorityEpoch != null && reply.longOrNull("authority_epoch") != authorityEpoch ||
        !reply.isNull("execution_generation") && (reply.longOrNull("execution_generation") ?: -1L) < scope.generation ||
        reply.has("voice_stopped") || reply.item("error") != null) return CommunicationStatus.UNCONFIRMED
    val outcome = reply.item("outcome")
    return when (reply.item("status")) {
        "started" -> if (outcome == null) CommunicationStatus.ACCEPTED else CommunicationStatus.UNCONFIRMED
        "queued" -> if (outcome == null) CommunicationStatus.QUEUED else CommunicationStatus.UNCONFIRMED
        "terminal" -> when (outcome) {
            "rejected" -> CommunicationStatus.REFUSED
            "completed" -> CommunicationStatus.ACCEPTED
            else -> CommunicationStatus.UNCONFIRMED
        }
        else -> CommunicationStatus.UNCONFIRMED
    }
}

internal fun JSONObject.longOrNull(key: String): Long? = when (val value = item(key)) {
    is Long -> value
    is Int -> value.toLong()
    else -> null
}
