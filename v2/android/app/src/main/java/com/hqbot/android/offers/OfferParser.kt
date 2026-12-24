package com.hqbot.android.offers

import org.json.JSONArray
import org.json.JSONObject

/**
 * One parser per conversation and replay generation. Feed history in chronological order,
 * including assistant tool_calls even when the parent folds their rows. Feed live payloads
 * from this same chat. Attach emitted results to the settled assistant reply, never to the
 * device's own draft, user text, commentary, or a still-streaming turn.
 */
class OfferParser(val scope: OfferScope) {
    private data class Call(
        val name: String,
        val taskId: String? = null,
        val reason: String? = null,
        val status: String? = null,
        val goalKind: String? = null,
        val target: String? = null,
        val locked: Boolean = false,
    )

    // Only these few matching fields survive a tool.start. No prompt, raw argument object,
    // model-only field or other tool's output goes into the parser's memory.
    private val pending = LinkedHashMap<String, Call?>()

    fun reset() = pending.clear()

    // The chat reducer also computes speculative snapshots during replay.
    internal fun fork() = OfferParser(scope).also { it.pending.putAll(pending) }
    internal fun tracks(id: String) = pending[id] != null

    fun parse(row: JSONObject): List<ReplyOffer> =
        if (!row.has("role") && row.has("payload")) event(row) else history(row)

    fun history(rows: JSONArray): List<ReplyOffer> = buildList {
        for (index in 0 until rows.length()) rows.optJSONObject(index)?.let { addAll(history(it)) }
    }

    fun history(row: JSONObject): List<ReplyOffer> = safely {
        if (!matches(row)) return@safely emptyList()
        when (row.words("role", 24)) {
            "system", "user" -> { reset(); emptyList() }
            "assistant" -> {
                val allowed = visible(row) && !row.has("display_content")
                row.values("tool_calls", 256).forEach { entry ->
                    if (entry !is JSONObject) return@forEach
                    val id = entry.words("id", 512) ?: return@forEach
                    val fn = entry.optJSONObject("function") ?: entry
                    remember(id, if (allowed && visible(entry) && visible(fn)) {
                        callOrNull(fn, locked(row) || locked(entry))
                    } else null)
                }
                emptyList()
            }
            "tool", "function" -> finish(row, live = false)
            else -> emptyList()
        }
    }

    /** A canonical replay event or the desktop's type/payload envelope. */
    fun event(envelope: JSONObject): List<ReplyOffer> = safely {
        if (!matches(envelope) || !visible(envelope) || envelope.has("role")) return@safely emptyList()
        receive(envelope.required("type", 80), requireNotNull(envelope.objectAt("payload")), locked(envelope))
    }

    /** For a transport which already split and scoped the event envelope. */
    fun event(type: String, payload: JSONObject): List<ReplyOffer> = safely {
        receive(type, payload, false)
    }

    private fun receive(type: String, payload: JSONObject, readOnly: Boolean): List<ReplyOffer> {
        if (!matches(payload)) return emptyList()
        if (type in setOf("message.start", "message.complete", "error")) {
            reset()
            return emptyList()
        }
        if (payload.has("role") && payload.words("role") !in setOf("tool", "function")) return emptyList()
        return when (type) {
            "tool.start" -> {
                callId(payload)?.let {
                    remember(it, if (visible(payload) && !payload.has("display_content")) callOrNull(payload, readOnly) else null)
                }
                emptyList()
            }
            "tool.complete" -> finish(payload, live = true, inheritedLock = readOnly)
            else -> emptyList()
        }
    }

    private fun remember(id: String, call: Call?) {
        if (pending.size >= 256 && !pending.containsKey(id)) pending.remove(pending.keys.first())
        pending[id] = if (pending.containsKey(id) && pending[id] != call) null else call
    }

    private fun matches(row: JSONObject): Boolean =
        listOf("session_id", "sid").all { row.words(it, 1024)?.let(scope::ownsSession) != false } &&
            row.words("profile", 64)?.let { it == scope.profile } != false &&
            row.words("account_id", 1024)?.let { it == scope.accountId } != false

    private fun visible(row: JSONObject): Boolean {
        if (row.failed() || row.words("display_kind") !in setOf(null, "normal", "tool", "assistant", "message", "reply", "text") ||
            row.opt("row_kind") == "compaction" || row.words("channel") in setOf("analysis", "commentary") ||
            row.words("phase")?.trim()?.lowercase() in setOf("analysis", "commentary")) return false
        if (listOf("hidden", "model_only", "modelOnly", "truncated", "partialOutput", "pending", "stopped",
                "toolFailed", "outcomeUnavailable", "commentary_withheld", "redacted").any { row.flag(it) == true }) return false
        val raw = row.valueOf("display_metadata") ?: return true
        val meta = structured(raw) as? JSONObject ?: return false
        return meta.flag("model_only") != true && meta.flag("commentary_withheld") != true
    }

    private fun locked(row: JSONObject): Boolean =
        !row.writesAllowed() || row.flag("protectedTurn") == true || row.has("display_content")

    private fun callId(row: JSONObject): String? {
        val ids = listOfNotNull(row.words("tool_id", 512), row.words("tool_call_id", 512), row.words("callId", 512)).distinct()
        require(ids.size <= 1)
        return ids.firstOrNull()
    }

    private fun nameOf(row: JSONObject): String? {
        val names = listOfNotNull(row.words("name", 80), row.words("tool_name", 80)).distinct()
        require(names.size <= 1)
        return names.firstOrNull()
    }

    private fun callOrNull(row: JSONObject, inheritedLock: Boolean = false): Call? = try {
        decodeCall(row, nameOf(row), inheritedLock || locked(row))
    } catch (_: Exception) {
        null
    }

    private fun decodeCall(row: JSONObject, name: String?, locked: Boolean, paired: Call? = null): Call? {
        var tool = name ?: return null
        if (tool !in setOf("tasks_offer", "goals_offer", "tasks_update", "tool_call")) return null
        val supplied = row.valueOf("args") ?: row.valueOf("arguments")
        val primary = supplied?.let { requireNotNull(structured(it) as? JSONObject) }
        val alternate = row.valueOf("args_text") ?: row.valueOf("context")
        var args = primary?.takeIf { it.length() > 0 } ?: (structured(alternate) as? JSONObject) ?: JSONObject()
        if (tool == "tool_call") {
            // A bridge completion may repeat just the outer name with an empty args object.
            // Reuse its paired start only when the completion supplied no competing input.
            if (args.length() == 0 && (alternate == null || alternate is String && alternate.isBlank())) return paired
            // Only a single inner call has an unambiguous result and owner.
            val inner = when (val calls = structured(args.valueOf("calls"))) {
                is JSONArray -> { require(calls.length() == 1); calls.getJSONObject(0) }
                is JSONObject -> calls
                else -> { require(!args.has("calls")); args }
            }
            tool = inner.required("name", 80)
            args = if (inner.valueOf("arguments") != null) {
                requireNotNull(structured(inner.valueOf("arguments")) as? JSONObject)
            } else JSONObject()
        }
        return when (tool) {
            "tasks_update" -> Call(tool, args.idOrNull("id"), args.words("offer_done"), args.words("status", 24), locked = locked)
            "goals_offer" -> Call(tool, goalKind = args.words("kind", 16), target = args.words("goal", 512), locked = locked)
            "tasks_offer" -> Call(tool, target = args.words("list", 512), locked = locked)
            else -> null
        }
    }

    private fun finish(row: JSONObject, live: Boolean, inheritedLock: Boolean = false): List<ReplyOffer> {
        val id = callId(row)
        val paired = id != null && pending.containsKey(id)
        val start = if (id == null) null else pending.remove(id)
        if (!visible(row) || paired && start == null) return emptyList()
        val name = nameOf(row) ?: start?.name ?: return emptyList()
        val end = decodeCall(row, name, locked(row), paired = start) ?: return emptyList()
        fun <T> match(a: T?, b: T?): T? {
            require(a == null || b == null || a == b)
            return a ?: b
        }
        require(start == null || start.name == end.name)
        val call = Call(end.name, match(start?.taskId, end.taskId), match(start?.reason, end.reason),
            match(start?.status, end.status), match(start?.goalKind, end.goalKind), match(start?.target, end.target),
            inheritedLock || locked(row) || start?.locked == true || end.locked)
        val fields = when {
            row.has("display_content") -> listOf("display_content")
            live -> listOf("result_text", "result")
            else -> listOf("text", "result", "content")
        }
        val results = fields.mapNotNull { structured(row.valueOf(it)) as? JSONObject }
        if (results.isEmpty() || results.any { !visible(it) || !matches(it) || it.flag("held") == true }) return emptyList()
        // Reject inconsistent structured projections instead of choosing a convenient result.
        val choices = results.map { result -> extract(call, id, result) }.distinct()
        return choices.singleOrNull().orEmpty()
    }

    private fun extract(call: Call, callId: String?, result: JSONObject): List<ReplyOffer> {
        val readOnly = call.locked || locked(result)
        if (call.name == "tasks_update") {
            val rows = when {
                result.has("tasks") -> {
                    require(!result.has("task"))
                    result.values("tasks", 16).map { it as JSONObject }
                }
                result.has("task") -> listOf(requireNotNull(result.objectAt("task")))
                else -> listOf(result)
            }
            if (rows.size > 1 && call.taskId == null) return emptyList()
            val candidates = rows.filter { call.taskId == null || it.opt("id") == call.taskId }
            val row = candidates.singleOrNull() ?: return emptyList()
            if (!visible(row) || !matches(row)) return emptyList()
            val task = row.taskStamp()
            if (task.who == "bot" || !task.belongsTo(scope)) return emptyList()
            val asked = call.status == "done" && task.status == "done" && row.flag("asked") == true
            val offered = call.reason != null && task.reason != null && task.reason.text == call.reason &&
                !task.reason.kept && task.status != "done" && call.status != "done"
            if (!asked && !offered) return emptyList()
            return listOf(Closure(scope, callId, readOnly || locked(row), task, asked))
        }

        if (call.name == "goals_offer" && result.opt("offer") == "waiting") {
            val kind = kindOf(result.words("kind") ?: call.goalKind ?: "tasks")
            require(kind != OfferKind.LIST && (call.goalKind == null || kindOf(call.goalKind) == kind))
            require(result.botOrNull()?.let { it == scope.profile } != false)
            return listOf(Proposed(scope, result.identifier(), kind, callId, readOnly, null, call.target))
        }

        val raw = if (result.has("offer")) requireNotNull(result.objectAt("offer")) else result
        if (!visible(raw) || !matches(raw)) return emptyList()
        val proposal = raw.proposal(fromTool = true)
        val data = proposal.details
        if ((call.name == "tasks_offer") != (data.kind == OfferKind.LIST) ||
            data.bot != null && data.bot != scope.profile ||
            call.goalKind != null && kindOf(call.goalKind) != data.kind ||
            call.target != null && call.target != data.goal && !call.target.equals(data.title, true)) return emptyList()
        return listOf(Proposed(scope, data.id, data.kind, callId, readOnly || locked(raw), proposal,
            call.target.takeUnless { data.kind == OfferKind.LIST }))
    }

    private inline fun safely(block: () -> List<ReplyOffer>): List<ReplyOffer> = try {
        block()
    } catch (_: Exception) {
        emptyList()
    }
}
