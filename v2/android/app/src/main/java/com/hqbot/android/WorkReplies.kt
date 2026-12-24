package com.hqbot.android

import com.hqbot.android.offers.OfferParser
import com.hqbot.android.offers.OfferScope
import com.hqbot.android.offers.ReplyOffer
import org.json.JSONObject

internal fun HqApi.workScope(sid: String, runtime: String) =
    OfferScope.forChat(this, sid, runtime.takeIf { it.isNotBlank() && it != sid })

private val workTools = setOf("tasks_offer", "goals_offer", "tasks_update")
private fun JSONObject.isWorkTool() = text("name", "tool_name") in workTools
private fun JSONObject.offerId() = text("tool_id", "tool_call_id", "callId", "id")

internal data class WorkStep(val next: WorkReplies, val hidden: Boolean = false, val replies: List<ReplyOffer> = emptyList())

/** Only retain typed answers and matching fields. Never cache raw tool arguments/results.
 * A history pass owns its own parser. The live reducer forks before mutating a parser. */
internal class WorkReplies private constructor(
    private val parser: OfferParser, private val pending: List<ReplyOffer>,
) {
    constructor(scope: OfferScope) : this(OfferParser(scope), emptyList())
    private fun reset() = WorkReplies(parser.scope)

    fun history(row: JSONObject): WorkStep {
        val role = row.text("role")
        if (role == "user" || role == "system") return WorkStep(reset())
        val tool = role == "tool" || role == "function"
        val mask = tool && (parser.tracks(row.offerId()) || row.isWorkTool())
        val found = parser.history(row)
        if (tool) return WorkStep(collect(found), mask || found.isNotEmpty())
        if (role == "assistant" && row.rows("tool_calls").isEmpty() &&
            row.publicBlock() && row.text("channel", "phase") !in setOf("analysis", "commentary") &&
            !row.optBoolean("partial") && !row.optBoolean("pending")) {
            return WorkStep(reset(), replies = if (row.failedTool()) emptyList() else pending)
        }
        return WorkStep(this)
    }

    fun consume(event: GatewayEvent, newGeneration: Boolean): WorkStep {
        val data = event.payload
        val type = when (event.name) {
            "tool.started" -> "tool.start"
            "tool.end" -> "tool.complete"
            else -> event.name
        }
        val before = if (newGeneration) reset() else this
        return when (type) {
            "message.start", "turn.started", "turn.interrupted", "error", "turn.error", "turn.complete" -> WorkStep(reset())
            "message.complete" -> WorkStep(reset(), replies = before.pending.takeIf {
                data.publicBlock() && !data.failedTool() && data.text("outcome") !in setOf("cancelled", "steered", "error", "interrupted")
            }.orEmpty())
            "tool.start", "tool.progress", "tool.complete" -> {
                val id = data.offerId()
                val known = before.parser.tracks(id) || data.isWorkTool()
                if (type == "tool.progress") return WorkStep(before, known)
                val next = before.parser.fork()
                val record = if (id.isNotBlank() && !data.has("tool_id") && !data.has("tool_call_id") && !data.has("callId"))
                    data.copyObject().put("tool_id", id) else data
                val found = next.event(type, record)
                WorkStep(WorkReplies(next, before.pending).collect(found), known || next.tracks(id) || found.isNotEmpty())
            }
            else -> WorkStep(before)
        }
    }

    private fun collect(found: List<ReplyOffer>): WorkReplies =
        if (found.isEmpty()) this else WorkReplies(parser, (pending + found).takeLast(48))
}
