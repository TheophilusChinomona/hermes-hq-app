package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

/** Identify a rendered row by its source, independently of the short, repeatable reply marker. */
internal open class MailCardsQaRow(val kind: String, val source: String) {
    val key = digest(source)
    val tag = "communications.$kind.$key"
}

internal class MailCardsQaCall(
    val call: String, val tool: String, val args: JSONObject, kind: String, val marker: String,
) : MailCardsQaRow(kind, "call:$call") {
    val admission = "turn-$call"

    fun invocation() = obj("id" to call, "type" to "function",
        "function" to obj("name" to tool, "arguments" to args.toString()))

    fun result() = obj("ok" to true, "id" to marker)

    fun answer(verb: String, instruction: String): MailCardsQaAnswer {
        val text = "[Hermes HQ $kind $marker: $verb]\n$instruction"
        // Independent of the card serializer. The admission binds the full reviewed text, source,
        // profile and runtime. A retry of the same review must carry the same input_id.
        val claim = JSONArray(listOf("default", MailCardsQaData.RUNTIME, source, marker, verb, "", 0, text))
        return MailCardsQaAnswer(text, "card-" + digest(claim.toString().replace("\\/", "/")).take(32))
    }
}

internal data class MailCardsQaAnswer(val text: String, val inputId: String)

internal enum class MailCardsQaResult { COMPLETED, STARTED, QUEUED, REJECTED, WRONG_EPOCH, CHECK_ONLY, READ_FAILED }

internal object MailCardsQaData {
    const val RUNTIME = "rt-print-room"
    const val GENERATION = 4L
    const val EPOCH = 19L
    const val PROFILE_ID = "profile-maple"
    const val SIDECAR = "Indigo proofs"
    const val OTHER_BOT = "Fern proofs"
    const val DRAFT = "Save this margin note for later."
    const val QUESTION = "Which paper should I reserve?"
    const val PREPARED = "Please reserve the linen stock."
    const val FIRST = "Can we trim the blue print?"
    const val SECOND = "Can we trim the gold print?"
    const val ORIGINAL = "The blue print has dried. Can we trim it now?"

    fun draft(call: String, body: String, sender: String = "press@example.com"): MailCardsQaCall {
        val args = obj("app" to "Mail", "to" to "wren@example.com", "from" to sender,
            "cc" to JSONArray().put("desk@example.com"), "subject" to "Print pickup",
            "thread_ref" to "pickup-7", "body" to body)
        return MailCardsQaCall(call, "draft_message", args, "draft",
            "d-" + digest("Mail\nwren@example.com\nPrint pickup\n$body").take(8))
    }

    fun ask(call: String): MailCardsQaCall {
        val args = obj("app" to "Mail", "from" to "Wren", "question" to QUESTION,
            "quote" to "There are two finishes.", "then" to "Update the print plan.",
            "choices" to JSONArray(listOf("Linen", "Wait")), "recommended" to 0,
            "replies" to JSONArray(listOf(PREPARED, "")),
            "reply_to" to obj("app" to "Mail", "to" to "paper@example.com", "subject" to "Stock"))
        return MailCardsQaCall(call, "ask_to_act", args, "ask",
            "a-" + digest("$QUESTION\nWren\nThere are two finishes.\nLinen\nWait").take(8))
    }

    fun alert(call: String, thread: String, body: String, route: String = thread): MailCardsQaCall {
        val args = obj("app" to "Slack", "workspace" to "Print room", "from" to "Juno",
            "where" to "#finishing", "body" to body, "thread_id" to thread, "action" to "reply",
            "actual_message" to if (body == FIRST) ORIGINAL else "The gold print is still on the rack.",
            "thread" to JSONArray().put(obj("from" to "Wren", "text" to "Earlier note for $thread.")),
            "reply_to" to obj("app" to "Slack", "where" to "#finishing", "thread_ref" to route))
        return MailCardsQaCall(call, "notify_message", args, "alert",
            "n-" + digest("Slack\nJuno\n#finishing\n$body").take(8))
    }

    fun preview(row: Int, index: Int) = MailCardsQaRow("alert", "preview:" + digest(row.toString()) + ":$index")
}
