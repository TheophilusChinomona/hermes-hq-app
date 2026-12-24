package com.hqbot.android.suggestions

import org.json.JSONObject
import java.util.Locale

internal const val PLUGIN = "/api/plugins/hermes-hq-proactive"
internal const val STATES_PATH = "$PLUGIN/tasks/states?limit=500"

private val versionPattern = Regex("""v?(\d{1,8})\.(\d{1,8})\.(\d{1,8})(?:-beta\.(\d{1,8}))?(?:\+[\w.-]+)?""")

internal fun supportsUndo(version: String?): Boolean {
    val groups = version?.trim()?.let { versionPattern.matchEntire(it) }?.groupValues ?: return false
    val major = groups[1].toInt()
    val minor = groups[2].toInt()
    val patch = groups[3].toInt()
    val beta = groups[4].toIntOrNull() ?: Int.MAX_VALUE
    return major > 0 || minor > 8 || minor == 8 && (patch > 0 || beta >= 1)
}

internal fun readStates(payload: JSONObject): RemoteSuggestions {
    require(!payload.failed() && !payload.has("display_content"))
    val entries = requireNotNull(payload.optJSONObject("states"))
    val count = entries.length()
    require(count <= 500)
    val limit = payload.value("limit")?.let {
        require(it is Number && it.toInt() > 0 && it.toDouble() == it.toInt().toDouble())
        it.toInt()
    } ?: 500
    val states = linkedMapOf<String, SuggestionStatus>()
    val unreadable = mutableSetOf<String>()
    val keys = entries.keys()
    while (keys.hasNext()) {
        val id = keys.next()
        if (!validCardId(id)) continue
        val status = stateOf(entries.value(id))
        if (status == null) unreadable.add(id) else states[id] = status
    }
    val next = payload.value("next")
    val cursor = payload.value("next_cursor")
    val complete = count < minOf(500, limit) && count == states.size &&
        payload.flag("complete") != false && payload.flag("has_more") != true &&
        payload.flag("truncated") != true && payload.flag("partial") != true &&
        (next == null || next == false || next == "") && (cursor == null || cursor == "")
    return RemoteSuggestions(states, complete, payload.locked(), unreadable)
}

/** A partial state list cannot vouch for an omitted card. Only a single matching pending
 * overview entry can do that. Any extra public details provided must still match review. */
internal fun overviewConfirms(
    payload: JSONObject, task: SuggestedTask, scope: SuggestionScope, now: Long,
): Boolean {
    if (payload.failed() || payload.locked() || !payload.visible() || !payload.belongsTo(scope)) return false
    val rows = payload.optJSONArray("deck_tasks") ?: return false
    if (rows.length() !in 1..500) return false
    var found = false
    for (i in 0 until rows.length()) {
        val row = rows.optJSONObject(i) ?: continue
        if (row.value("card_id") != task.id) continue
        if (found || !row.belongsTo(scope) || row.locked() || !row.visible() ||
            row.value("status") != "pending" || row.deadline()?.let { it <= now } == true) return false
        val same = listOf(
            "title" to task.title, "pitch" to task.pitch, "source" to task.source,
            "action_prompt" to task.actionPrompt,
        ).all { (name, expected) ->
            !row.has(name) || collapse(row.field(name).orEmpty()) == collapse(expected.orEmpty())
        }
        if (!same) return false
        found = true
    }
    return found
}

internal fun taskPath(id: String, verb: String): String {
    require(validCardId(id) && verb in setOf("hide", "unhide", "start"))
    return "$PLUGIN/tasks/$id/$verb"
}

internal fun taskStatus(
    payload: JSONObject, scope: SuggestionScope, id: String, hiding: Boolean,
): SuggestionStatus {
    require(payload.value("ok") == true && !payload.failed() && !payload.locked() && payload.belongsTo(scope))
    require(!payload.has("card_id") || payload.value("card_id") == id)
    val row = payload.optJSONObject("task")
    if (row == null && !payload.has("task") && hiding) return SuggestionStatus.HIDDEN
    require(row != null && row.belongsTo(scope) && row.visible() && !row.locked())
    require(!row.has("card_id") || row.value("card_id") == id)
    val status = requireNotNull(stateOf(row.value("status")))
    require(if (hiding) status != SuggestionStatus.PENDING else status != SuggestionStatus.HIDDEN)
    return status
}

internal fun startParams(
    deck: SuggestionDeck, task: SuggestedTask, running: Boolean,
    protocol: SuggestionProtocol = SuggestionProtocol.CANONICAL,
): JSONObject =
    JSONObject().apply {
        put("profile", deck.scope.profile)
        put("session_id", requireNotNull(deck.scope.runtimeSessionId))
        when (protocol) {
            SuggestionProtocol.CANONICAL -> put("input_id", inputId(deck, task))
            SuggestionProtocol.AUTHORITY -> put("submission_id", inputId(deck, task))
            SuggestionProtocol.SIDECAR -> Unit
        }
        put("text", startText(task))
        if (running) put("queued", true)
    }

/** The canonical gateway issues an admission ID, separate from our deterministic input ID.
 * Only positive evidence settles a send. A timeout, an unfamiliar response or a different
 * runtime is never a reason to submit again. */
internal fun submission(
    response: JSONObject, binding: SuggestionConnection, deck: SuggestionDeck, task: SuggestedTask,
): SuggestionSubmission {
    val scope = binding.scope
    val runtime = requireNotNull(scope.runtimeSessionId)
    require(response.belongsTo(scope))
    if (response.has("ref")) {
        val ref = requireNotNull(response.optJSONObject("ref"))
        require(ref.value("session_id") == runtime && ref.belongsTo(scope))
    }
    if (response.has("session_id")) require(response.value("session_id") == runtime)
    if (response.has("target_session_id")) require(response.value("target_session_id") == runtime)
    for (key in listOf("input_id", "submission_id")) {
        if (response.has(key)) require(response.value(key) == inputId(deck, task))
    }
    val admission = response.field("admission_id")?.takeIf { it.isNotBlank() && it.length <= 1024 }
    val raw = response.field("status")?.lowercase(Locale.ROOT)
    val status = when {
        raw in setOf("rejected", "refused") && admission == null -> SuggestionStatus.PENDING
        response.failed() -> SuggestionStatus.UNCONFIRMED
        raw == "queued" || raw == "forwarded" || response.flag("forwarded") == true -> SuggestionStatus.QUEUED
        raw in setOf("streaming", "steered", "redirected", "accepted") -> SuggestionStatus.STARTED
        raw in setOf("started", "terminal") && admission != null && response.has("ref") -> SuggestionStatus.STARTED
        else -> SuggestionStatus.UNCONFIRMED
    }
    return SuggestionSubmission(scope, binding.generation, task.id, task.title, status, admission)
}
