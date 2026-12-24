package com.hqbot.android.suggestions

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

internal const val DECK_TOOL = "proactive_task_deck"
private const val MAX_TASKS = 4
private const val MAX_ARGUMENT_BYTES = 64_000

/** No raw arguments survive tool.start. Only the legacy join needs candidate words. */
internal data class DeckInput(
    val intro: String? = null,
    val proposals: List<Candidate> = emptyList(),
    val bridged: Boolean = false,
    val locked: Boolean = false,
) {
    data class Candidate(val task: SuggestedTask, val suppliedId: String?)
    override fun toString(): String = "DeckInput(${proposals.size} candidates)"
}

private fun JSONObject.words(key: String, limit: Int): String? {
    val s = value(key) as? String ?: return null
    return s.takeIf(::safeWords)?.let(::collapse)?.scalarPrefix(limit)?.takeIf(String::isNotEmpty)
}

private fun JSONObject.plan(): String {
    val raw = field("action_prompt") ?: field("suggested_action") ?: ""
    require(safeWords(raw))
    return raw.trim().scalarPrefix(1600)
}

private fun JSONObject.symbol(key: String) = words(key, 48)?.lowercase(Locale.ROOT)

private fun JSONObject.task(
    id: String, title: String, pitch: String, plan: String, status: SuggestionStatus,
): SuggestedTask = SuggestedTask(
    id, title, pitch, plan, words("source", 80) ?: words("why", 80),
    symbol("icon") ?: "lightbulb", symbol("category") ?: "prepared_draft",
    deadline(), status,
)

private fun proposal(row: JSONObject, scope: SuggestionScope): DeckInput.Candidate? {
    if (!row.visible() || row.locked() || !row.belongsTo(scope)) return null
    val title = row.words("title", 90) ?: return null
    val pitch = row.words(if (row.has("pitch")) "pitch" else "summary", 320) ?: return null
    if (title.codePointCount(0, title.length) < 4 || pitch.codePointCount(0, pitch.length) < 8) return null
    val id = proposedId(title, pitch)
    val plan = row.plan().ifBlank { "$title. Context: $pitch" }
    val task = row.task(id, title, pitch, plan, SuggestionStatus.PENDING)
    return DeckInput.Candidate(task, row.field("card_id")?.takeIf(::validCardId))
}

private fun argsObject(raw: Any?): JSONObject? {
    if (raw is String && (raw.length > MAX_ARGUMENT_BYTES || raw.toByteArray().size > MAX_ARGUMENT_BYTES)) return null
    return structure(raw, MAX_ARGUMENT_BYTES) as? JSONObject
}

/** A deferred tool is eligible only if the bridge contains exactly one call. */
internal fun deckInput(name: String?, raw: Any?, scope: SuggestionScope): DeckInput? {
    if (name != DECK_TOOL && name != "tool_call") return null
    val outer = argsObject(raw)
    if (outer != null && (!outer.visible() || !outer.belongsTo(scope))) return null
    val bridge = name == "tool_call"
    val args = if (bridge) {
        outer ?: return null
        val calls = outer.value("calls")?.let { structure(it, MAX_ARGUMENT_BYTES) ?: return null } ?: outer
        val entry = when (calls) {
            is JSONObject -> calls
            is JSONArray -> if (calls.length() == 1) calls.optJSONObject(0) else null
            else -> null
        } ?: return null
        if (!entry.visible() || entry.locked() || !entry.belongsTo(scope) || entry.field("name")?.trim() != DECK_TOOL) return null
        argsObject(entry.value("arguments"))
    } else outer
    if (args == null) return DeckInput(bridged = bridge, locked = outer?.locked() == true)
    if (!args.visible() || !args.belongsTo(scope)) return null
    if (args.locked() || outer?.locked() == true) return DeckInput(bridged = bridge, locked = true)
    val proposals = buildList {
        val rows = args.optJSONArray("tasks") ?: return@buildList
        val seen = mutableSetOf<String>()
        for (i in 0 until minOf(8, rows.length())) {
            val row = rows.optJSONObject(i) ?: continue
            val candidate = runCatching { proposal(row, scope) }.getOrNull() ?: continue
            if (seen.add(candidate.task.id)) add(candidate)
            if (size == MAX_TASKS) break
        }
    }
    return DeckInput(args.words("intro", 80), proposals, bridge)
}

private fun admittedTask(
    row: JSONObject,
    candidates: MutableList<DeckInput.Candidate>,
    scope: SuggestionScope,
    locked: Boolean,
): SuggestedTask? {
    if (!row.visible() || !row.belongsTo(scope) || row.has("display_content")) return null
    if (row.flag("admitted") == false || row.flag("rejected") == true || row.flag("skipped") == true) return null
    val id = row.field("card_id")?.takeIf(::validCardId) ?: return null
    val status = row.value("status")?.let { stateOf(it) ?: return null } ?: SuggestionStatus.PENDING
    val title = row.words("title", 90)
    if (row.has("pitch")) {
        // Present but empty, malformed or redacted text must never fall back to a proposal.
        val pitch = row.words("pitch", 320) ?: return null
        return row.task(id, title ?: return null, pitch, if (locked) "" else row.plan(), status)
    }
    if (locked || (row.has("title") && title == null)) return null
    val byId = candidates.filter { it.task.id == id || it.suppliedId == id }
    val match = if (byId.isEmpty()) candidates.singleOrNull { it.task.title == title }
        else byId.singleOrNull()
    match ?: return null
    if (title != null && match.task.title != title) return null
    candidates.remove(match)
    val legacy = match.task
    return legacy.copy(
        id = id,
        icon = row.symbol("icon") ?: legacy.icon,
        category = row.symbol("category") ?: legacy.category,
        source = row.words("source", 80) ?: legacy.source,
        expiresAtMillis = row.deadline() ?: legacy.expiresAtMillis,
        initial = status,
    )
}

internal fun admittedDeck(
    scope: SuggestionScope,
    reply: String,
    callId: String?,
    input: DeckInput,
    result: JSONObject,
    protectedTurn: Boolean,
): SuggestionDeck? {
    if (result.value("ok") != true || !result.visible() || !result.finished() ||
        !result.belongsTo(scope) || result.has("display_content")) return null
    val rows = result.optJSONArray("tasks") ?: return null
    if (rows.length() !in 1..200) return null
    val shown = result.value("shown")
    if (shown != null && (shown !is Number || shown.toDouble() != rows.length().toDouble())) return null
    val locked = protectedTurn || input.locked || result.locked()
    val candidates = input.proposals.toMutableList()
    val tasks = mutableListOf<SuggestedTask>()
    val seen = mutableSetOf<String>()
    var taskLocked = false
    for (i in 0 until rows.length()) {
        val row = rows.optJSONObject(i) ?: continue
        val item = try {
            val readOnly = row.locked()
            val task = admittedTask(row, candidates, scope, locked || readOnly) ?: continue
            if (readOnly) taskLocked = true
            task
        } catch (_: Exception) {
            continue
        }
        if (seen.add(item.id)) tasks.add(item)
        if (tasks.size == MAX_TASKS) break
    }
    if (tasks.isEmpty()) return null
    val intro = result.words("intro", 80) ?: input.intro.takeUnless { locked } ?: "Tasks I could help with"
    return SuggestionDeck(scope, reply, callId, intro, tasks.toList(), locked || taskLocked)
}
