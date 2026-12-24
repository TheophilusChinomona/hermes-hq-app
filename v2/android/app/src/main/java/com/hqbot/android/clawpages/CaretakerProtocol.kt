package com.hqbot.android.clawpages

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal const val CARETAKER = "openclaw.chat"
private val sessionName = Regex("""hq-custodian-(?:[a-f0-9]{8}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})""")
private val requestId = Regex("""[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}""")

internal data class CaretakerRef(val id: String, val started: Long, val label: String = "") {
    init {
        require(sessionName.matches(id) && started > 0)
        require(label.isEmpty() || (display(label, 96) == label && !sensitiveWord(label) && label.none(Char::isISOControl)))
    }
    companion object {
        fun new() = CaretakerRef("hq-custodian-" + UUID.randomUUID(), System.currentTimeMillis())

        fun restore(document: JSONObject?): List<CaretakerRef> {
            val rows = document?.optJSONArray("sessions") ?: return emptyList()
            return (0 until minOf(8, rows.length())).mapNotNull { index ->
                val row = rows.optJSONObject(index) ?: return@mapNotNull null
                runCatching { CaretakerRef(row.getString("id"), row.getLong("started"), row.optString("label")) }.getOrNull()
            }.distinctBy { it.id }
        }

        // The gateway owns history. Never save outgoing messages, prompts, replies or setup values here.
        fun record(recent: List<CaretakerRef>): JSONObject {
            val rows = JSONArray()
            recent.distinctBy { it.id }.take(8).forEach {
                rows.put(JSONObject().put("id", it.id).put("started", it.started).put("label", it.label))
            }
            return JSONObject().put("sessions", rows)
        }
    }
}

internal data class CaretakerOption(val label: String, val description: String?, val value: Any, val recommended: Boolean)
internal enum class CaretakerKind { Message, Question, Setup, Private, Unsupported }
internal data class CaretakerPrompt(
    val kind: CaretakerKind,
    val id: String = "",
    val title: String = "",
    val body: String = "",
    val options: List<CaretakerOption> = emptyList(),
    val freeText: Boolean = false,
    val skip: String? = null,
    val proceed: Boolean = false,
    val type: String = "",
)
internal data class CaretakerReply(
    val prompt: CaretakerPrompt, val text: String?, val name: String?,
    val models: Boolean = false, val agent: String? = null,
)
private fun JSONObject.privateEntry(): Boolean = markedPrivate() ||
    listOf("sensitive", "secret", "isSecret", "isSensitive", "masked", "private", "password", "hidden",
        "modelOnly", "deviceCode", "externalUrl").any { !isNull(it) && opt(it) != false }

internal fun publicCaretakerText(text: String, limit: Int = 4000) =
    text.isNotBlank() && text.length <= limit && display(text, limit) == text && !sensitiveWord(text)

private fun JSONObject.inputPrompt(): CaretakerPrompt {
    val hidden = CaretakerPrompt(CaretakerKind.Private)
    val other = CaretakerPrompt(CaretakerKind.Unsupported)
    if (privateEntry()) return hidden
    val setup = !isNull("step")
    val asking = !isNull("question")
    if (!setup && !asking) {
        if (!isNull("approval") || !isNull("approvalId") || !isNull("action") || !isNull("handoff")) return other
        return CaretakerPrompt(CaretakerKind.Message, freeText = true)
    }
    if (setup && asking) return other
    val raw = optJSONObject(if (setup) "step" else "question") ?: return other
    if (raw.privateEntry()) return hidden
    val id = (raw.opt("id") as? String)?.takeIf(requestId::matches) ?: return other
    val kind = if (setup) CaretakerKind.Setup else CaretakerKind.Question
    val title = (raw.opt(if (setup) "title" else "header") as? String)?.trim().orEmpty()
    val body = (raw.opt(if (setup) "message" else "question") as? String)?.trim().orEmpty()
    if (title.isEmpty() && body.isEmpty()) return other
    if ((title.isNotEmpty() && !publicCaretakerText(title, 160)) ||
        (body.isNotEmpty() && !publicCaretakerText(body, 2048))) return hidden
    if (!raw.isNull("options") && raw.optJSONArray("options") == null) return other
    val options = raw.optJSONArray("options") ?: JSONArray()
    if (options.length() > 24) return other
    val choices = ArrayList<CaretakerOption>()
    for (index in 0 until options.length()) {
        val option = options.optJSONObject(index) ?: return other
        if (option.privateEntry() || option.optBoolean("disabled")) return other
        val label = (option.opt("label") as? String)?.trim() ?: return other
        if (!publicCaretakerText(label, 200)) return hidden
        val key = if (setup) "value" else "reply"
        val value = if (option.isNull(key)) label else option.opt(key)
        when (value) {
            is String -> if (!publicCaretakerText(value, 1024)) return hidden
            is Int, is Long, is Boolean -> if (!setup) return other
            else -> return other
        }
        if (choices.any { it.label == label || it.value == value }) return other
        choices.add(CaretakerOption(label, option.text("description", "hint", limit = 320), value, option.opt("recommended") == true))
    }
    if (!setup) {
        if (!raw.isNull("allowFreeText") && raw.opt("allowFreeText") !is Boolean) return other
        val free = raw.opt("allowFreeText") != false
        if (!free && choices.isEmpty()) return other
        return CaretakerPrompt(kind, id, title, body, choices, free,
            when {
                raw.opt("skipAction") == "exit" -> null
                raw.opt("isOther") == true -> "Skip for now"
                else -> "cancel"
            })
    }
    val type = (raw.opt("type") as? String) ?: "note"
    when (type) {
        "note", "text", "input" -> if (choices.isNotEmpty()) return other
        "select", "choice" -> if (choices.isEmpty()) return other
        else -> return other
    }
    return CaretakerPrompt(kind, id, title, body, choices, freeText = type in setOf("text", "input"),
        proceed = type == "note", type = type)
}

/** Keep only fields required to render the next step. A wrong session must never update the visible one. */
internal fun caretakerReply(raw: JSONObject, ref: CaretakerRef): CaretakerReply {
    check(raw.opt("ok") != false && raw.opt("success") != false && raw.isNull("error"))
    check(raw.opt("status") !in setOf("failed", "error", "rejected", "expired"))
    check(raw.isNull("sessionId") || raw.opt("sessionId") == ref.id)
    val inner = raw.optJSONObject("session")
    check(inner == null || inner.isNull("id") || inner.opt("id") == ref.id)
    val prompt = raw.inputPrompt()
    if (prompt.kind == CaretakerKind.Private) return CaretakerReply(prompt, null, null)
    val name = (raw.text("sessionTitle", "sessionLabel", limit = 96) ?: inner?.text("title", "label", limit = 96))
        ?.takeIf { it.none(Char::isISOControl) && publicCaretakerText(it, 96) && it != "Content hidden" && it != "Link hidden" }
    val agent = if (raw.opt("action") == "open-agent") {
        val target = if (raw.isNull("agentId")) "main" else raw.opt("agentId") as? String
        target?.takeIf { Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,63}").matches(it) }
    } else null
    return CaretakerReply(prompt, raw.text("reply", limit = 16_000), name,
        raw.optJSONObject("handoff")?.opt("kind") == "model-accounts", agent)
}
