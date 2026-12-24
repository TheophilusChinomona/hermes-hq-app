package com.hqbot.android.clawpages

import org.json.JSONArray
import org.json.JSONObject

internal data class VerifiedOption(val label: String, val value: String, val description: String?)
internal data class VerifiedItem(
    val id: String,
    val header: String?,
    val question: String,
    val multiple: Boolean,
    val options: List<VerifiedOption>,
)
internal data class QuestionReview(
    val id: String,
    val agent: String,
    val session: String?,
    val created: Long?,
    val expires: Long?,
    val revision: String?,
    val items: List<VerifiedItem>,
) {
    fun answerParams(choices: Map<String, List<String>>, now: Long): JSONObject {
        if (expires != null && expires <= now) throw QuestionChanged()
        if (choices.keys != items.map { it.id }.toSet()) throw QuestionChanged()
        val answers = JSONObject()
        for (item in items) {
            val selected = choices[item.id].orEmpty()
            val selectedSet = selected.toSet()
            val values = item.options.filter { it.value in selectedSet }.map { it.value }
            if (values.isEmpty() || values.size != selected.size || (!item.multiple && values.size != 1)) {
                throw QuestionChanged()
            }
            val array = JSONArray()
            values.forEach { array.put(it) }
            answers.put(item.id, array)
        }
        return JSONObject().put("id", id).put("answers", JSONObject().put("answers", answers))
    }
}

private val ordinaryId = Regex("""[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}""")
private val enumValue = Regex("""[A-Za-z0-9][A-Za-z0-9_.-]{0,63}""")
private val decisionWords = Regex(
    """(?i)\b(?:approve|allow|grant|deny|consent|authorise|sign[ -]?in|login|privilege|access code|execute|run command|shell|sudo|admin|delete|purchase|transfer|pay|publish|install)\b"""
)

private fun cleanQuestionText(raw: Any?, max: Int): String? {
    val text = raw as? String ?: return null
    if (text.isBlank() || text.length > max || display(text, max) != text || sensitiveWord(text) ||
        decisionWords.containsMatchIn(text) || text.any { it.code == 96 || it == '<' || it == '>' }) return null
    return text
}

private fun JSONObject.safeShape(): Boolean {
    if (length() > 96) return false
    for (key in keys()) {
        val normalized = key.lowercase().replace("_", "").replace("-", "")
        if (normalized in setOf("issecret", "sensitive", "issensitive", "requiresapproval")) {
            if (opt(key) != false) return false
        } else if (sensitiveWord(normalized) ||
            normalized in setOf("command", "url", "env", "action", "tool", "execution", "allowhosts", "auth", "credential")) {
            if (!isNull(key)) return false
        }
    }
    for (key in listOf("kind", "type", "presentation")) {
        if (has(key) && !isNull(key) && id(key)?.lowercase() !in
            setOf("choice", "select", "single", "multiple", "multi", "question", "options", "form", "radio", "checkbox")) {
            return false
        }
    }
    return true
}

/**
 * Narrower than iOS: only complete, unambiguous multiple-choice records. Never derive
 * an answer from a summary, a default answer, a flattened options list or free text.
 * All steps must pass before any prompt from the record can reach the view.
 */
internal fun verifiedQuestion(input: JSONObject, profile: String, now: Long): QuestionReview? {
    if (!input.safeShape()) return null
    val raw = input.obj("question") ?: input
    if (!raw.safeShape() || raw.opt("status") != "pending" || !raw.matchesProfile(profile)) return null
    val id = raw.id("id")?.takeIf(ordinaryId::matches) ?: return null
    if (raw.opt("id") != id) return null
    val key = raw.id("sessionKey")
    if (!raw.isNull("sessionKey") && (key == null || key != raw.opt("sessionKey"))) return null
    if (!raw.isNull("agentId") && raw.opt("agentId") != profile) return null
    for (field in listOf("title", "prompt", "question")) {
        val summary = raw.opt(field) as? String ?: continue
        if (summary.isNotBlank() && cleanQuestionText(summary, 1024) == null) return null
    }
    val revision = when (val value = raw.opt("revision")) {
        null, JSONObject.NULL -> null
        is Number -> raw.long("revision")?.toString() ?: return null
        is String -> value.takeIf(ordinaryId::matches) ?: return null
        else -> return null
    }
    if (key != null && !key.startsWith("agent:$profile:")) return null
    if (profile.isBlank() || (raw.id("agentId") != profile && key == null)) return null
    if (raw.has("expiresAtMs") && !raw.isNull("expiresAtMs") && raw.long("expiresAtMs") == null) return null
    val expires = raw.long("expiresAtMs")
    if (expires != null && (expires <= now || expires > 253_402_300_799_999L)) return null
    val questions = raw.array("questions") ?: return null
    if (questions.length() !in 1..12) return null
    val items = mutableListOf<VerifiedItem>()
    for (i in 0 until questions.length()) {
        val question = questions.optJSONObject(i) ?: return null
        if (!question.safeShape() || (question.has("multiSelect") && question.bool("multiSelect") == null) ||
            question.bool("isOther") == true) return null
        val itemId = question.id("questionId")?.takeIf(ordinaryId::matches) ?: return null
        if (itemId != question.opt("questionId") || items.any { it.id == itemId }) return null
        val text = cleanQuestionText(question.opt("question"), 1024) ?: return null
        val header = if (question.isNull("header") || question.opt("header") == "") null
            else cleanQuestionText(question.opt("header"), 120) ?: return null
        val options = question.array("options") ?: return null
        if (options.length() !in 2..24) return null
        val choices = mutableListOf<VerifiedOption>()
        for (j in 0 until options.length()) {
            val option = options.optJSONObject(j) ?: return null
            if (!option.safeShape() || option.bool("disabled") == true) return null
            val label = cleanQuestionText(option.opt("label"), 160) ?: return null
            val value = if (!option.has("value") || option.opt("value") == "") label
                else cleanQuestionText(option.opt("value"), 160) ?: return null
            if (value != label && !enumValue.matches(value)) return null
            if (choices.any { it.value == value || it.label.equals(label, ignoreCase = true) }) return null
            val description = if (option.isNull("description") || option.opt("description") == "") null
                else cleanQuestionText(option.opt("description"), 500) ?: return null
            choices.add(VerifiedOption(label, value, description))
        }
        items.add(VerifiedItem(itemId, header, text, question.bool("multiSelect") == true, choices))
    }
    return QuestionReview(id, profile, key, raw.long("createdAtMs"), expires, revision, items)
}

internal suspend fun ClawReader.questions(now: Long = System.currentTimeMillis()): ClawPage {
    val response = read("question.list")
    val data = response.array("questions") ?: throw IncompletePage()
    val matches = data.elements(300).filterIsInstance<JSONObject>().filter {
        val row = it.obj("question") ?: it
        row.matchesProfile(profile) && (row.id("status") ?: "pending") == "pending" &&
            (row.long("expiresAtMs") ?: Long.MAX_VALUE) > now
    }
    val records = matches.mapNotNull { verifiedQuestion(it, profile, now) }
    val duplicates = records.groupingBy { it.id }.eachCount().filterValues { it > 1 }.keys
    val reviewable = can("question.get") && can("question.resolve")
    val entries = records.filterNot { it.id in duplicates }.map { record ->
        val first = record.items.first()
        val title = first.header ?: "Question"
        val detail = if (reviewable) ClawLink(title) {
            val fresh = read("question.get", JSONObject().put("id", record.id))
            if (verifiedQuestion(fresh, profile, System.currentTimeMillis()) != record) throw QuestionChanged()
            page(ClawQuestion(record))
        } else null
        ClawRow(first.question, if (record.items.size > 1) count(record.items.size, "question") else first.header,
            record.expires?.let { "Expires ${time(it)}" }, next = detail)
    }
    return page(
        group("Waiting for you", entries, if (!reviewable) "This connection supports viewing only." else null),
        if (matches.size > entries.size) ClawNote("Some questions need the original conversation. Their contents stay there.") else null,
        empty = "No questions are waiting for this Bot.",
    )
}
