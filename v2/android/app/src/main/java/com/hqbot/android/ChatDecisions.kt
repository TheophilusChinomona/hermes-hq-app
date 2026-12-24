package com.hqbot.android

import com.hqbot.android.communications.*
import org.json.JSONArray
import org.json.JSONObject

internal const val REVIEW_CARD_NOTICE = "Review this response on the original message card."

internal fun ensureOrdinaryMessage(text: String) {
    if (text.reservedReply()) throw GatewayError(REVIEW_CARD_NOTICE)
}

internal fun JSONObject.decisionTool() = isCommunicationTool(
    text("name", "tool_name").ifBlank { child("function").text("name") }
)

internal fun decisionTools(rows: List<JSONObject>): Set<String> = rows.asSequence()
    .filter { it.text("role") == "assistant" }.flatMap { it.rows("tool_calls").asSequence() }
    .filter { it.decisionTool() }.map { it.text("id", "tool_id") }.filter(String::isNotEmpty).toSet()

internal fun JSONObject.historyRows(): List<JSONObject> =
    if (has("display_messages") && !isNull("display_messages")) rows("display_messages") else rows("messages")

internal fun JSONObject.bubbleKey(index: Int) = text("row_id", "id", "message_id")
    .ifBlank { text("role", "type") + "-" + index }

/** The parser stays with its authenticated conversation. Compose reads only immutable transcripts.
 * Per-call ownership links a tool result to the initiating assistant, even if no prose was emitted. */
internal class ChatDecisions private constructor(
    val feed: CommunicationFeed,
    val transcript: CommunicationTranscript,
    val tools: CommunicationCapabilities,
    val authorityEpoch: Long?,
    val profileId: String,
    private val calls: Set<String> = emptySet(),
    private val group: String = "",
) {
    val scope get() = feed.scope
    val keys = transcript.cards.mapTo(hashSetOf()) { it.replyId }
    data class Change(val log: ChatDecisions, val suppressTool: Boolean, val owner: String? = null,
                      val remove: Set<String> = emptySet())

    fun consume(event: GatewayEvent, generation: Long, rows: List<Bubble>): Change {
        val data = event.payload
        val type = when (event.name) {
            "tool.started" -> "tool.start"
            "tool.end" -> "tool.complete"
            "turn.interrupted", "turn.error" -> "error"
            else -> event.name
        }
        val moved = generation > scope.generation
        if (!moved && type !in interesting) return Change(this, false)
        val parser = if (moved) CommunicationFeed(scope.copy(generation = generation)) else feed
        val tool = data.text("tool_id", "tool_call_id", "id")
        val knownCalls = if (moved) emptySet() else calls
        val sensitive = type.startsWith("tool.") && (tool in knownCalls || data.decisionTool())
        val opening = (type == "message.start" || type == "turn.started") && group.isEmpty()
        val owner = if (group.isBlank() || moved) "reply-" + id() else group
        if (opening && !moved && rows.lastOrNull()?.role == "user") parser.humanTurn()
        if (type !in setOf("tool.progress", "turn.started")) parser.event(type, data, owner)
        if (type == "message.complete" && data.publicBlock() && !data.failedTool() &&
            !data.has("display_content") && !data.has("attachments") && !data.has("author"))
            parser.preview(data.publicMessage(), owner)
        val done = type in setOf("message.complete", "error")
        val nextCalls = when {
            done -> emptySet()
            sensitive && tool.isNotEmpty() && type == "tool.start" -> (knownCalls + tool).takeLastIds()
            else -> knownCalls
        }
        val next = ChatDecisions(parser, parser.snapshot(), tools, authorityEpoch, profileId, nextCalls,
            if (done) "" else owner)
        return Change(next, sensitive, owner.takeIf { it in next.keys }, keys - next.keys)
    }

    private fun Set<String>.takeLastIds(): Set<String> = if (size > 256) drop(size - 256).toSet() else this

    companion object {
        private val interesting = setOf("message.start", "turn.started", "tool.start", "tool.progress",
            "tool.output_risk", "tool.complete", "plugin.card", "message.complete", "error")

        fun read(scope: CommunicationScope, data: JSONObject, snapshot: JSONObject = data): ChatDecisions {
            val feed = CommunicationFeed(scope)
            val info = snapshot.child("info")
            data.historyRows().forEachIndexed { index, row -> feed.history(row, row.bubbleKey(index)) }
            snapshot.optJSONArray("pending")?.let { feed.pending(it, snapshot.text("profile_id").ifBlank { scope.profile }) }
            return ChatDecisions(feed, feed.snapshot(), CommunicationCapabilities.from(null, info.optJSONObject("tools")),
                snapshot.optLong("authority_epoch", -1).takeIf { it >= 0 },
                snapshot.text("profile_id").ifBlank { scope.profile })
        }
    }
}

internal fun List<Bubble>.withDecisions(change: ChatDecisions.Change?, stamp: Long): List<Bubble> {
    if (change == null) return this
    val retained = if (change.remove.isEmpty()) this else filterNot {
        it.key in change.remove && it.decisionOnly
    }
    val owner = change.owner ?: return retained
    if (retained.any { it.key == owner }) return retained
    return retained + Bubble(owner, "assistant", "", stamp, protectedTurn = true, decisionOnly = true)
}

internal fun decisionAdmission(row: JSONObject): String? =
    row.text("text", "user").suggestionLabel() ?: communicationBubbleLabel(row.text("text", "user"), when (row.text("status")) {
        "started" -> CommunicationStatus.SENDING
        "queued" -> CommunicationStatus.QUEUED
        else -> CommunicationStatus.UNCONFIRMED
    })
