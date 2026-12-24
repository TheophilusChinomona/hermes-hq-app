package com.hqbot.android

import com.hqbot.android.teammates.*
import org.json.JSONArray
import org.json.JSONObject

internal data class TeamFrame(
    val serial: Long, val method: String, val data: JSONObject, val sequence: Long?, val run: String?, val time: Long
)

/** A bounded, in-memory projection of authenticated display rows. Never serialize the gateway
 * envelope or raw history. A boundary keeps neighboring rows from folding across hidden content. */
internal class ChatActivitySource private constructor(
    val generation: Long, private val directory: JSONObject, val display: List<JSONObject>,
    val frames: List<TeamFrame> = emptyList(), val stream: String = id()
) {
    fun window(scope: TeammateScope, protected: Set<String>, latest: Boolean = false, extending: Boolean = false): TeammateSnapshot {
        val base = JSONObject()
        for (key in directory.keys()) base.put(key, directory.get(key))
        if (!latest) base.put("display_messages", JSONArray(display))
        if (latest || extending) {
            val live = frames.lastOrNull { it.method == "todo.updated" }
            if (live != null) base.put("todo_state", live.data)
            frames.mapNotNull { it.sequence }.maxOrNull()?.let { base.put("last_sequence", maxOf(base.optLong("last_sequence", 0), it)) }
        }
        return TeammateSnapshot(scope, base,
            todoRun = base.optJSONObject("todo_state")?.text("admission_id")?.takeIf(String::isNotBlank),
            activeRun = base.text("active_admission_id").takeIf(String::isNotBlank), protectedRows = protected)
    }

    fun withPage(page: JSONObject, earlier: Boolean): ChatActivitySource {
        if (page.isPrivate() || page.optJSONArray("display_messages") == null) return this
        for (key in listOf("profile", "stored_session_id")) {
            if (directory.text(key).isNotBlank() && page.text(key).isNotBlank() && page.text(key) != directory.text(key))
                return this
        }
        if (page.has("execution_generation") && page.optLong("execution_generation", -1) != generation) return this
        val fresh = projection(page)
        val full = if (!earlier) fresh else (fresh + display).takeLast(2000)
        return ChatActivitySource(generation, directory, full, frames, stream)
    }

    fun event(event: GatewayEvent, gen: Long, stamp: Long): ChatActivitySource {
        val src = if (gen == generation) this else ChatActivitySource(gen,
            obj("execution_generation" to gen), emptyList())
        val kind = when (event.name) {
            "turn.error", "turn.interrupted" -> "error"
            "tool.end" -> "tool.complete"
            "tool.started" -> "tool.start"
            else -> event.name
        }
        val input = event.payload
        if (kind !in helperEvents && kind !in setOf("message.start", "message.complete", "error", "todo.updated") &&
            !(kind in setOf("tool.start", "tool.progress", "tool.complete") &&
                (input.text("name") == "delegate_task" || input.has("todos")))) return src
        if (input.isPrivate()) return src
        val value = if (kind in setOf("message.start", "message.complete", "error")) {
            obj("admission_id" to input.text("admission_id").takeIf(String::isNotEmpty))
        } else {
            if (input.toString().length > 96_000) return src
            input
        }
        val frame = TeamFrame((src.frames.lastOrNull()?.serial ?: 0L) + 1, kind, value,
            event.sequence.takeIf { it > 0 }, input.text("admission_id").takeIf(String::isNotBlank), stamp)
        return ChatActivitySource(gen, src.directory, src.display, src.frames.takeLast(95) + frame, src.stream)
    }

    companion object {
        fun read(data: JSONObject, generation: Long): ChatActivitySource {
            val base = JSONObject()
            if (!data.isPrivate()) {
                for (key in listOf("session_id", "profile", "stored_session_id", "execution_generation", "last_sequence",
                        "revision", "running", "active_admission_id", "todo_state")) {
                    if (!data.isNull(key)) base.put(key, data.get(key))
                }
            }
            return ChatActivitySource(generation, base, if (data.isPrivate()) emptyList() else projection(data))
        }

        private fun projection(data: JSONObject): List<JSONObject> {
            val rows = data.rows("display_messages").takeLast(2000)
            val privateIds = decisionTools(rows)
            return rows.map { row ->
                val kind = row.text("role")
                if (kind !in setOf("user", "assistant", "tool", "function", "system") || row.isPrivate() ||
                    row.decisionTool() || row.text("tool_call_id") in privateIds ||
                    row.text("display_kind") == "plugin_card" || row.has("tool_calls") ||
                    com.hqbot.android.communications.isCommunicationDecision(row.displayText()) ||
                    row.toString().length > 65_536) {
                    obj("row_kind" to "compaction")
                } else row
            }
        }
    }
}

internal fun Bubble.activityKey(): String? = rowId?.takeIf { it > 0 }?.let { "row:" + it }
    ?: key.toLongOrNull()?.takeIf { it > 0 }?.let { "row:" + it }
    ?: if (role == "tool" && key.isNotEmpty()) "call:" + key else null

internal fun Bubble.keepInChat() = protectedTurn || partial || failed || quote.isNotBlank() ||
    workOffers.isNotEmpty() || comparisons.isNotEmpty() || media.isNotEmpty() || reactions.isNotEmpty() ||
    reaction.isNotBlank() || decisionOnly || decisionDemo != null || inlineDiff != null || outputClipped

internal fun teamMethods(hello: JSONObject): Set<TeammateMethod> {
    val offered = if (hello.has("methods")) hello.namesOf("methods").toSet() else null
    // Hermes versions without a capability directory negotiate through the read calls.
    // Child controls additionally require a fresh, uniquely identified live helper.
    return TeammateMethod.entries.filterTo(mutableSetOf()) {
        it != TeammateMethod.Progress && (offered == null || it.wire in offered)
    }
}

internal fun TeammateLocal.record() = obj(
    "waits" to JSONArray(waits.takeLast(256).map { obj("id" to it.id, "state" to it.state.name) }),
    "progress" to progress?.let { obj("run" to it.runId, "revision" to it.revision) }
)

internal fun JSONObject.localActivity(scope: TeammateScope): TeammateLocal {
    val waits = rows("waits").takeLast(256).mapNotNull { row ->
        val state = WaitStatus.entries.singleOrNull { it.name == row.text("state") } ?: return@mapNotNull null
        DismissedWait(row.text("id"), state)
    }
    val progress = optJSONObject("progress")?.let { row ->
        val revision = row.optLong("revision", -1)
        if (revision >= 0) DismissedPlan(row.text("run").takeIf { it.isNotEmpty() }, revision) else null
    }
    return TeammateLocal(scope.localOwner(), waits, progress)
}
