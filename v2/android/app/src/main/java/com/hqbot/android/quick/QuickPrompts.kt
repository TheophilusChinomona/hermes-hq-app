package com.hqbot.android.quick

import org.json.JSONObject

// JSONEncoder's default Date strategy uses seconds since the Apple reference date, 2001-01-01.
private const val APPLE_EPOCH_SECONDS = 978307200.0
internal const val TEXT_LIMIT = 16000
internal data class Prompt(val data: JSONObject) {
    val id = data.string("id")
    val title = data.string("title")
    val text = data.string("text")
    val displayTitle get() = title.trim().ifEmpty {
        text.lineSequence().map(String::trim).firstOrNull { it.isNotEmpty() }?.take(80) ?: "Untitled prompt"
    }
}

internal fun readPrompts(root: JSONObject): List<Prompt> =
    root.optJSONArray(LIBRARY)?.values().orEmpty().mapNotNull {
        (it as? JSONObject)?.takeIf { value ->
            !value.restricted() && value.string("id").isNotBlank() && value.opt("text") is String
        }?.let(::Prompt)
    }

internal val QuickBoard.libraryReadable: Boolean get() {
    if (!root.has(LIBRARY)) return true
    val raw = root.optJSONArray(LIBRARY) ?: return false
    val all = prompts
    return all.size == raw.length() && all.distinctBy { it.id.lowercase() }.size == all.size
}

internal fun QuickBoard.savePrompt(
    source: Prompt?,
    title: String,
    text: String,
    nowMillis: Long = System.currentTimeMillis()
): QuickBoard {
    val body = text.trim()
    if (!libraryReadable || body.isEmpty() || promptFields(text) == null) return this
    val list = prompts.toMutableList()
    val index = if (source == null) list.indexOfFirst { it.text.trim() == body }
    else list.indexOfFirst { it.id == source.id }
    if (source != null && (index < 0 || list[index].data.toString() != source.data.toString())) return this
    val existing = if (index >= 0) list.removeAt(index).data else obj("id" to newId().uppercase())
    val name = title.trim().ifBlank { if (source == null) existing.string("title") else "" }
    val next = existing.patch(
        "title" to name, "text" to body, "updated" to nowMillis / 1000.0 - APPLE_EPOCH_SECONDS
    )
    list.add(if (source == null) 0 else index, Prompt(next))
    return copy(root = root.patch(LIBRARY to list.map { it.data }.array()))
}

internal fun QuickBoard.removePrompt(source: Prompt): QuickBoard {
    if (!libraryReadable) return this
    val kept = prompts.filterNot { it.id == source.id && it.data.toString() == source.data.toString() }
    return copy(root = root.patch(LIBRARY to kept.map { it.data }.array()))
}

internal fun QuickBoard.movePrompt(id: String, by: Int): QuickBoard {
    if (!libraryReadable) return this
    val all = prompts
    val from = all.indexOfFirst { it.id == id }
    return copy(root = root.patch(LIBRARY to all.shift(from, from + by).map { it.data }.array()))
}

internal fun QuickTile.template(prompts: List<Prompt>): String? {
    val promptId = this["promptId"]
    if (kind == "prompt" && promptId.isNotEmpty()) {
        // Do not silently substitute a stale copy when a linked prompt was removed on another device.
        return prompts.singleOrNull { it.id.equals(promptId, ignoreCase = true) }?.text?.takeIf { it.isNotBlank() }
    }
    return this["message"]
}

private val placeholder = Regex("""\{\{([^{}\r\n]*)\}\}""")
private val fieldName = Regex("""[\p{L}\p{N}][\p{L}\p{N} _-]{0,47}""")
private val privateWords = Regex(
    """(?:pass(?:word|code|phrase)|secret|private|token|apikey|accesskey|authcode|credential|cvv|cardnumber|securitycode|onetimecode|ssn|^pin$|^otp$)"""
)

/** Literal substitution only. No expression language, nested evaluation, private fields or persistence. */
internal fun promptFields(text: String): List<String>? {
    if (text.length > TEXT_LIMIT) return null
    val names = linkedSetOf<String>()
    var end = 0
    for (match in placeholder.findAll(text)) {
        val before = text.substring(end, match.range.first)
        if ("{{" in before || "}}" in before || before.endsWith('{')) return null
        val name = match.groupValues[1].trim()
        val normalized = name.lowercase().filter(Char::isLetterOrDigit)
        if (!fieldName.matches(name) || privateWords.containsMatchIn(normalized)) return null
        names += name
        if (names.size > 16) return null
        end = match.range.last + 1
        if (text.getOrNull(end) == '}') return null
    }
    val tail = text.substring(end)
    return if ("{{" in tail || "}}" in tail) null else names.toList()
}

internal fun fillPrompt(template: String, values: Map<String, String>): String? {
    val fields = promptFields(template) ?: return null
    if (fields.any { values[it].isNullOrBlank() || values.getValue(it).length > 1000 }) return null
    val output = StringBuilder(template.length)
    var cursor = 0
    for (match in placeholder.findAll(template)) {
        val value = values.getValue(match.groupValues[1].trim()).trim()
        if (output.length + match.range.first - cursor + value.length > TEXT_LIMIT) return null
        output.append(template, cursor, match.range.first).append(value)
        cursor = match.range.last + 1
    }
    if (output.length + template.length - cursor > TEXT_LIMIT) return null
    return output.append(template, cursor, template.length).toString().trim()
}
