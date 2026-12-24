package com.hqbot.android.suggestions

import org.json.JSONArray
import org.json.JSONObject

/**
 * Use one parser per chat and replay generation. Feed display history in order, including
 * folded assistant calls, then scoped events. Pass the host's owning reply ID when known.
 * When known, pass the current gateway execution generation to filter live frames.
 * Stored history may of course include earlier turns. A missing receipt or a truncated
 * result cannot prove which proposals were admitted.
 */
class SuggestionParser(val scope: SuggestionScope, private val executionGeneration: Long? = null) {
    private data class Call(val input: DeckInput, val reply: String?, val run: String?)
    private val calls = linkedMapOf<String, Call?>()
    private val observed = linkedMapOf<String, SuggestionDecision>()
    val decisions: List<SuggestionDecision> get() = observed.values.toList()

    fun reset() {
        calls.clear()
        observed.clear()
    }

    fun history(rows: JSONArray): List<SuggestionDeck> = buildList {
        for (i in 0 until rows.length()) {
            val row = rows.optJSONObject(i) ?: continue
            history(row)?.let { add(it) }
        }
    }.distinct()

    fun history(row: JSONObject, replyId: String? = null): SuggestionDeck? = safely {
        if (!row.belongsTo(scope)) return@safely null
        when (row.field("role")) {
            "user", "system" -> {
                calls.clear()
                if (row.value("role") == "user") observe(row)
                null
            }
            "assistant" -> {
                val entries = row.optJSONArray("tool_calls") ?: return@safely null
                val allowed = row.visible() && !row.has("display_content")
                val reply = replyId ?: row.rowIdentity()
                for (i in 0 until minOf(entries.length(), 256)) {
                    val entry = entries.optJSONObject(i) ?: continue
                    val id = (entry.value("id") as? String)?.takeIf(::validIdentity) ?: continue
                    val fn = entry.optJSONObject("function") ?: entry
                    val call = safely call@{
                        if (!allowed || !entry.visible() || !fn.visible() || entry.has("display_content") ||
                            fn.has("display_content") || !fn.belongsTo(scope) || !entry.belongsTo(scope)) return@call null
                        val input = deckInput(fn.toolName(), fn.value("arguments") ?: fn.value("args"), scope)
                            ?: return@call null
                        Call(input.copy(locked = input.locked || row.locked() || entry.locked() || fn.locked()),
                            reply, row.field("admission_id"))
                    }
                    remember(id, call)
                }
                null
            }
            "tool", "function" -> finish(row, replyId, live = false)
            else -> null
        }
    }

    fun event(envelope: JSONObject, replyId: String? = null): SuggestionDeck? = safely {
        if (envelope.has("role") || !envelope.matchesLive()) return@safely null
        val type = envelope.field("type") ?: return@safely null
        val payload = envelope.optJSONObject("payload") ?: return@safely null
        if (!envelope.visible() || envelope.has("display_content")) {
            if (type in setOf("tool.start", "tool.complete") && payload.matchesLive()) {
                payload.callIdentity()?.let { remember(it, null) }
            }
            return@safely null
        }
        receive(type, payload, replyId, envelope.locked(), envelope.oneOf("admission_id", "run"))
    }

    fun event(type: String, payload: JSONObject, replyId: String? = null): SuggestionDeck? =
        safely { receive(type, payload, replyId, false) }

    private fun JSONObject.matchesLive(): Boolean {
        val runtime = scope.runtimeSessionId ?: return false
        if (!belongsTo(scope) || oneOf("session_id", "sid")?.let { it != runtime } == true) return false
        val generation = value("execution_generation") ?: return true
        return generation is Number && generation.toLong() >= 0 &&
            generation.toDouble() == generation.toLong().toDouble() &&
            (executionGeneration == null || executionGeneration == generation.toLong())
    }

    /** Pass canonical pending admissions, never use a cached queue as messages to send. */
    fun queue(rows: JSONArray): List<SuggestionDecision> = buildList {
        for (i in 0 until rows.length()) {
            val row = rows.optJSONObject(i) ?: continue
            val receipt = safely {
                if (!row.belongsTo(scope) || !row.visible()) return@safely null
                if (row.has("ref")) {
                    val ref = row.optJSONObject("ref") ?: return@safely null
                    if (ref.field("session_id") != scope.runtimeSessionId || !ref.belongsTo(scope)) return@safely null
                }
                val status = when (row.field("status")) {
                    "started" -> SuggestionStatus.STARTED
                    "unknown" -> SuggestionStatus.UNCONFIRMED
                    null, "queued" -> SuggestionStatus.QUEUED
                    else -> return@safely null
                }
                val text = row.publicText() ?: return@safely null
                SuggestionText.queued(scope, text)?.copy(status = status)
            }
            if (receipt != null) add(receipt)
        }
    }

    private fun observe(row: JSONObject) {
        if (!row.visible() || row.value("delivery") == "failed") return
        val mark = SuggestionText.mark(row.publicText() ?: return) ?: return
        if (!mark.started) return
        val status = when (row.field("delivery")) {
            "queued", "sending" -> SuggestionStatus.QUEUED
            "unknown" -> SuggestionStatus.UNCONFIRMED
            null, "", "sent", "delivered", "accepted" -> SuggestionStatus.STARTED
            else -> return
        }
        if (observed[mark.id]?.status != SuggestionStatus.STARTED) {
            observed[mark.id] = SuggestionDecision(scope, mark.id, status)
        }
    }

    private fun receive(
        type: String, row: JSONObject, reply: String?, locked: Boolean, envelopeRun: String? = null,
    ): SuggestionDeck? {
        if (!row.matchesLive()) return null
        val payloadRun = row.oneOf("admission_id", "run")
        if (payloadRun != null && envelopeRun != null && payloadRun != envelopeRun) return null
        val run = payloadRun ?: envelopeRun
        if (type in setOf("message.start", "message.complete", "turn.complete", "error")) {
            calls.clear()
            if (type == "message.start" && row.field("role") in setOf(null, "user")) observe(row)
            return null
        }
        if (row.field("role") !in setOf(null, "tool", "function")) return null
        when (type) {
            "tool.start" -> {
                val id = row.callIdentity() ?: return null
                val call = safely {
                    if (!row.visible() || row.has("display_content")) return@safely null
                    val input = deckInput(row.toolName(), row.arguments(), scope) ?: return@safely null
                    Call(input.copy(locked = input.locked || locked || row.locked()), reply, run)
                }
                remember(id, call)
            }
            "tool.complete" -> return finish(row, reply, live = true, inheritedLock = locked, run = run)
            "tool.error", "tool.failed", "tool.cancelled" -> row.callIdentity()?.let { remember(it, null) }
        }
        return null
    }

    private fun remember(id: String, call: Call?) {
        if (calls.size >= 256 && id !in calls) calls.remove(calls.keys.first())
        calls[id] = if (id in calls && calls[id] != call) null else call
    }

    private fun finish(
        row: JSONObject, reply: String?, live: Boolean, inheritedLock: Boolean = false,
        run: String? = row.oneOf("admission_id", "run"),
    ): SuggestionDeck? {
        val id = row.callIdentity()
        // Keep a withheld/ambiguous start blocked through repeated completion frames.
        if (id != null && id in calls && calls[id] == null) return null
        val start = if (id != null) calls.remove(id) else null
        if (!row.visible()) return null
        if (!row.finished()) return null
        if (live && id == null) return null
        if (run != null && start?.run != null && run != start.run) return null
        if (reply != null && start?.reply != null && reply != start.reply) return null
        val source = start?.reply ?: reply ?: row.rowIdentity() ?: id?.let { "call:$it" } ?: return null
        if (!validIdentity(source)) return null
        val name = row.toolName()
        val projected = row.has("display_content")
        val raw = if (projected) null else row.arguments()
        val prior = start?.input
        val input = when {
            prior == null -> deckInput(name, raw, scope)
            name == "tool_call" -> {
                if (!prior.bridged) return null
                if (raw != null && !(raw is JSONObject && raw.length() == 0)) {
                    val repeated = deckInput(name, raw, scope) ?: return null
                    if (repeated.proposals.isNotEmpty() && repeated.proposals != prior.proposals) return null
                }
                prior
            }
            name == DECK_TOOL || name == null -> prior
            else -> null
        } ?: return null
        val result = if (projected) structure(row.value("display_content")) as? JSONObject
            else row.resultObject(live)
        return admittedDeck(scope, source, id, input, result ?: return null,
            inheritedLock || row.locked() || id == null)
    }

    private fun JSONObject.publicText(): String? {
        val value = if (has("display_content")) value("display_content") else value("text") ?: value("content")
        if (value is String) return value
        if (value !is JSONArray || value.length() !in 1..64) return null
        val first = value.optJSONObject(0) ?: return null
        if (!first.visible() || first.field("type") !in setOf("text", "input_text", "output_text")) return null
        return first.field(if (first.has("display_content")) "display_content" else "text")
    }

    private fun JSONObject.resultObject(live: Boolean): JSONObject? {
        // The structured result wins over a short display caption. A refusal, a missing
        // success bit or malformed structured content is never repaired with raw args.
        val keys = if (live) listOf("result", "result_text") else listOf("result", "text", "content", "result_text")
        for (key in keys) {
            val part = value(key) ?: continue
            if (part is String && !part.trimStart().startsWith('{')) {
                if (part.trimStart().startsWith("Error:", ignoreCase = true)) return null
                continue
            }
            return structure(part) as? JSONObject
        }
        return null
    }

    private fun JSONObject.arguments() = value("args") ?: value("arguments") ?: value("args_text") ?: value("context")
    private fun JSONObject.toolName() = oneOf("name", "tool_name")
    private fun JSONObject.callIdentity() = oneOf("tool_call_id", "tool_id", "callId")?.also { require(validIdentity(it)) }
    private fun JSONObject.rowIdentity(): String? {
        val id = value("row_id") ?: value("_row_id") ?: value("id")
        return when (id) {
            is Int, is Long -> "row:$id"
            is String -> id.takeIf(::validIdentity)
            else -> null
        }
    }

    private fun validIdentity(value: String) = value.isNotBlank() && value.length <= 1024 && value.none(Char::isISOControl)
    private inline fun <T> safely(block: () -> T?): T? = try { block() } catch (_: Exception) { null }
}
