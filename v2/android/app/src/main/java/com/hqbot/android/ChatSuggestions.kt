package com.hqbot.android

import com.hqbot.android.suggestions.*
import org.json.JSONArray
import org.json.JSONObject

internal fun JSONObject.deckTool(): Boolean {
    val call = optJSONObject("function") ?: this
    return when (call.text("name", "tool_name")) {
        DECK_TOOL -> true
        "tool_call" -> (call.opt("arguments") ?: call.opt("args"))?.toString()
            ?.take(262144)?.contains(DECK_TOOL) == true
        else -> false
    }
}

internal fun String.suggestionLabel() = SuggestionText.mark(this)?.label
internal fun String.reservedReply() =
    com.hqbot.android.communications.isCommunicationDecision(this) || SuggestionText.mark(this) != null ||
        com.hqbot.android.compare.isComparisonDecision(this)

/** Only the admitted result can create a task card. Keep neither arguments nor raw receipts in
 * transcript rows, saved messages, the disk cache or notifications. */
internal class ChatSuggestions private constructor(
    val scope: SuggestionScope,
    val generation: Long,
    private val parser: SuggestionParser,
    val replies: List<SuggestionDeck>,
    val observed: List<SuggestionDecision>,
    val queued: List<SuggestionDecision>,
    private val tools: Set<String>,
) {
    val newest get() = replies.lastOrNull()
    val owners = replies.mapTo(mutableSetOf()) { it.replyId }
    val evidence get() = (observed + queued).distinct()

    fun withPage(data: JSONObject, earlier: Boolean = false): ChatSuggestions {
        val page = read(scope, generation, data)
        val all = if (earlier) (page.replies + replies).distinct() else page.replies
        return ChatSuggestions(scope, generation, parser, all, (page.observed + observed).distinct(),
            queued, tools)
    }

    data class Step(val next: ChatSuggestions, val suppress: Boolean, val owner: String? = null)

    fun event(frame: GatewayEvent, nextGeneration: Long): Step {
        val type = when (frame.name) {
            "tool.started" -> "tool.start"
            "tool.end" -> "tool.complete"
            "turn.started" -> "message.start"
            "turn.error", "turn.interrupted" -> "error"
            else -> frame.name
        }
        val payload = frame.payload
        val moved = generation != nextGeneration
        val isTool = type.startsWith("tool.")
        if (!isTool && !moved && !payload.has("pending") && type !in boundaries) return Step(this, false)
        val feed = if (moved) SuggestionParser(scope, nextGeneration.takeIf { it >= 0 }) else parser
        val id = payload.text("tool_id", "tool_call_id", "id")
        val known = if (moved || type in boundaries) emptySet() else tools
        val hidden = isTool && (payload.deckTool() || id in known)
        val active = if (hidden && id.isNotBlank()) (known + id).toList().takeLast(256).toSet() else known
        val deck = feed.event(type, payload)
        val list = if (deck == null || deck in replies) replies else replies + deck
        val pending = payload.optJSONArray("pending")?.let(feed::queue) ?: queued
        val next = ChatSuggestions(scope, nextGeneration, feed, list, (observed + feed.decisions).distinct(), pending, active)
        return Step(next, hidden || deck != null, if (list !== replies) deck?.replyId else null)
    }

    companion object {
        private val boundaries = setOf("message.start", "message.complete", "turn.complete", "error")

        fun read(scope: SuggestionScope, generation: Long, data: JSONObject): ChatSuggestions {
            val parser = SuggestionParser(scope, generation.takeIf { it >= 0 })
            val assistants = hashSetOf<String>()
            val replies = data.historyRows().mapIndexedNotNull { index, row ->
                val key = row.bubbleKey(index)
                val reply = key.takeIf { row.text("role") == "assistant" }?.also(assistants::add)
                val deck = parser.history(row, reply) ?: return@mapIndexedNotNull null
                // A gateway can return an admitted result by itself, with no assistant prose.
                if (deck.replyId in assistants) deck else deck.copy(replyId = key)
            }
            return ChatSuggestions(scope, generation, parser, replies.distinct(), parser.decisions,
                parser.queue(data.optJSONArray("pending") ?: JSONArray()), emptySet())
        }
    }
}

internal fun List<Bubble>.withSuggestions(step: ChatSuggestions.Step?, time: Long): List<Bubble> {
    val key = step?.owner ?: return this
    if (any { it.key == key }) return this
    return this + Bubble(key, "assistant", "Check-in suggestions", time, protectedTurn = true)
}

internal fun LocalStore.suggestions(account: String) = SuggestionStore(
    load = { key -> read("$account/$key")?.getString("state") },
    save = { key, state -> write("$account/$key", obj("state" to state)) },
)
