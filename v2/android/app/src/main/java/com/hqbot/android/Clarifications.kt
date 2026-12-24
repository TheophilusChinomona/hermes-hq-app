package com.hqbot.android

import androidx.compose.runtime.mutableStateMapOf
import org.json.JSONArray
import org.json.JSONObject

private val protectedPrompt = Regex(
    """(?i)\b(password|passcode|verification code|one[ -]time (?:code|pin)|otp|pin code|private key|api[ _-]?key|access token|recovery code)\b"""
)

internal fun privatePrompt(field: JSONObject): Boolean =
    listOf("sensitive", "protected", "secret", "is_secret", "password").any { field.optBoolean(it) } ||
        field.text("input_type", "type").lowercase() in setOf("secret", "password", "otp", "verification_code") ||
        protectedPrompt.containsMatchIn(field.text("question", "prompt"))

internal fun String.choiceText(): String =
    if (endsWith("(Recommended)")) removeSuffix("(Recommended)").trim() else this

internal fun List<String>.promptOptions() = filter { it.isNotBlank() && it.choiceText().length in 1..8000 }.distinct()

internal fun Question.inputs() = fields.ifEmpty {
    listOf(PromptField(id, title, choices, multiple && choices.isNotEmpty()))
}

internal class ClarificationEntry(
    val picks: List<String> = emptyList(),
    val typed: String = "",
) {
    fun select(field: PromptField, choice: String): ClarificationEntry {
        if (choice !in field.options || field.locked != null) return this
        if (!field.multiple) return ClarificationEntry(listOf(choice))
        return ClarificationEntry(if (choice in picks) picks - choice else picks + choice, typed)
    }

    fun write(field: PromptField, text: String): ClarificationEntry =
        if (field.locked != null) this else ClarificationEntry(if (field.multiple) picks else emptyList(), text)

    fun answer(field: PromptField): String {
        field.locked?.let { return it }
        val chosen = picks.filter { it in field.options }.map(String::choiceText)
        val extra = typed.trim()
        if (!field.multiple) return chosen.firstOrNull() ?: extra
        val values = if (extra.isEmpty()) chosen else chosen + extra
        return if (values.isEmpty()) "" else JSONArray(values).toString()
    }
}

internal fun Question.clarificationResponse(entries: Map<String, ClarificationEntry>): String {
    if (kind != "clarify") return ""
    val answers = inputs().associate { field -> field.key to (entries[field.key] ?: ClarificationEntry()).answer(field) }
    if (answers.values.all { it.isBlank() }) return ""
    return if (fields.isEmpty()) answers[id].orEmpty() else JSONObject(answers).toString()
}

/** Only in this account's live model. Never include these in a transcript, disk draft or saved instance state.
 * A replay can lock some answers. A different request with the same id must never inherit a response. */
internal class ClarificationDrafts {
    private data class Key(val chat: String, val family: String, val id: String)
    private class Saved(val form: Question, val entries: Map<String, ClarificationEntry>)
    private val drafts = mutableStateMapOf<Key, Saved>()

    private fun key(chat: ChatSnapshot, q: Question) = Key(chat.thread.key, q.family, q.id)
    private fun eligible(chat: ChatSnapshot, q: Question) =
        q.kind == "clarify" && !q.protectedInput && !q.readOnly && !q.expired() && q.session == chat.runtime &&
            q.session.isNotBlank() && (q.generation < 0 || chat.generation == q.generation) &&
            chat.questions.singleOrNull { it.kind == q.kind && it.family == q.family && it.id == q.id } == q

    private fun shape(chat: ChatSnapshot, q: Question) = q.copy(
        generation = q.generation.takeIf { it >= 0 } ?: chat.generation,
        fields = q.fields.map { it.copy(locked = null) }, context = ""
    )

    fun get(chat: ChatSnapshot, q: Question): Map<String, ClarificationEntry> {
        val saved = drafts[key(chat, q)] ?: return emptyMap()
        if (!eligible(chat, q) || saved.form != shape(chat, q)) return emptyMap()
        return saved.entries.filterKeys { id -> q.inputs().any { it.key == id && it.locked == null } }
    }

    fun put(chat: ChatSnapshot, q: Question, entries: Map<String, ClarificationEntry>) {
        if (!eligible(chat, q)) return
        val safe = entries.filter { (id, edit) ->
            val field = q.inputs().firstOrNull { it.key == id && it.locked == null } ?: return@filter false
            (edit.picks.isNotEmpty() || edit.typed.isNotEmpty()) &&
                edit.typed.length <= 32_000 && edit.picks.all { it in field.options } &&
                com.hqbot.android.services.masked(edit.typed) == edit.typed
        }
        val key = key(chat, q)
        if (safe.isEmpty()) drafts.remove(key)
        else {
            if (drafts.size >= 64 && key !in drafts) drafts.remove(drafts.keys.first())
            drafts[key] = Saved(shape(chat, q), safe)
        }
    }

    /** Reconcile only from a confirmed server snapshot or event, never a temporary disconnected placeholder. */
    fun reconcile(chat: ChatSnapshot) {
        if (drafts.isEmpty()) return
        val keys = drafts.keys.filter { it.chat == chat.thread.key }
        for (key in keys) {
            val question = chat.questions.singleOrNull { it.kind == "clarify" && it.family == key.family && it.id == key.id }
            val retained = question?.let { get(chat, it) }.orEmpty()
            if (retained.isEmpty()) drafts.remove(key)
            else if (retained != drafts[key]?.entries) drafts[key] = Saved(shape(chat, checkNotNull(question)), retained)
        }
    }

    fun remove(chat: ChatSnapshot, q: Question) { if (q.kind == "clarify") drafts.remove(key(chat, q)) }
    fun forget(thread: String) { drafts.keys.filter { it.chat == thread }.forEach(drafts::remove) }
    fun clear() = drafts.clear()
}
