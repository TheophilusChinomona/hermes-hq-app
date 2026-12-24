package com.hqbot.android

import org.json.JSONObject

/** Transient wire buffer. Neither its unprojected contents nor an incomplete offset goes to disk. */
internal data class ReplyStream(
    val key: String, val run: String, val segment: Long?, val start: Long,
    val source: String, val incomplete: Boolean = false, val sealed: Boolean = false
) {
    override fun toString() = "ReplyStream"
    fun matches(id: String) = run.isBlank() || id.isBlank() || run == id
}

private const val MAX_LIVE_TEXT = 2_000_000

/** Tool ids can be reused in later turns. Never move a previously stored call into a new reply. */
internal fun List<Bubble>.currentToolIndex(key: String): Int {
    for (i in indices.reversed()) {
        val row = this[i]
        if (row.role == "user") break
        if (row.role == "tool" && (if (key.isEmpty()) row.partial else row.key == key)) return i
    }
    return -1
}

private fun JSONObject.position(key: String): Long? {
    val n = opt(key) as? Number ?: return null
    return n.toLong().takeIf { it in 0..9_007_199_254_740_991L && it.toDouble() == n.toDouble() }
}

private fun JSONObject.words() = if (has("display_content") || !isNull("text") || has("content"))
    publicMessage() else opt("delta") as? String ?: ""

private fun Bubble.asCommentary() = copy(key = id(), partial = false, commentary = true, protectedTurn = true)

internal fun ChatSnapshot.applyReplyFrame(event: GatewayEvent, stamp: Long): ChatSnapshot {
    val data = event.payload
    val interim = event.name == "message.interim"
    val replace = event.name == "message.replace" || data.opt("replace") == true
    if (!data.publicBlock() && !interim && !replace) return this
    val run = data.text("run_id")
    val segment = data.position("segment")
    val current = stream ?: rows.lastOrNull { it.role == "assistant" && it.partial }?.let {
        ReplyStream(it.key, "", null, it.time, it.text)
    }
    if (current?.sealed == true && current.matches(run) && !replace) return this
    val sameRun = current?.matches(run) == true
    if (sameRun && segment != null && current?.segment != null && segment < current.segment) return this
    val previous = current?.takeIf { sameRun && (segment == null || it.segment == null || it.segment == segment) }
    val prior = current?.let { active -> rows.lastOrNull { it.role == "assistant" && it.key == active.key } }
    val delta = if (data.publicBlock()) data.words() else ""
    if (delta.isEmpty() && !replace && !interim) return this
    val old = previous?.source.orEmpty()
    val at = if (replace || interim) 0 else data.position("offset") ?: old.length.toLong()
    val gap = !replace && !interim && (previous?.incomplete == true || at > old.length ||
        !data.isNull("offset") && data.position("offset") == null)
    val source = when {
        gap -> ""
        interim && data.publicBlock() && data.isNull("text") && !data.has("display_content") &&
            !data.has("content") && !data.has("delta") -> old
        replace || interim -> delta
        else -> old + delta.drop((old.length - at.toInt()).coerceAtLeast(0))
    }
    val broken = gap || source.length > MAX_LIVE_TEXT
    val raw = if (broken) "" else source
    val value = replyText(raw, streaming = true)
    val key = previous?.key ?: run.ifBlank { id() }
    val next = ReplyStream(key, run.ifBlank { previous?.run.orEmpty() }, segment ?: previous?.segment,
        previous?.start ?: stamp, raw, broken)
    val before = when {
        prior == null -> rows
        previous != null -> rows.filterNot { it === prior }
        else -> rows.map { if (it === prior && it.partial) it.asCommentary() else it }
    }
    val result = when {
        value.isBlank() -> before
        interim && data.optBoolean("already_streamed") && previous == null &&
            before.lastOrNull { it.role != "tool" && it.role != "reasoning" }
                ?.let { it.commentary && it.text == value } == true -> before
        else -> {
            val row = Bubble(key, "assistant", value, next.start, partial = true)
            val visible = if (interim) row.asCommentary().withMedia(data) else row
            if (interim && previous != null && prior != null) rows.map { if (it === prior) visible else it }
            else before + visible
        }
    }
    return copy(rows = result, running = true, stream = if (interim) null else next)
}

internal fun List<Bubble>.settleTools(): List<Bubble> {
    if (none { it.partial && it.role in listOf("tool", "reasoning") }) return this
    return map { row ->
        if (!row.partial) row
        else when (row.role) {
            "tool" -> row.copy(text = "Result unavailable", partial = false, missingResult = true, comparisons = emptyList())
            "reasoning" -> row.copy(partial = false)
            else -> row
        }
    }
}

/** A not-running heartbeat can beat the authoritative message.complete. Preserve a stable editing
 * target so a later correction replaces the sealed row instead of duplicating the answer. */
internal fun ChatSnapshot.quietStream(): ChatSnapshot {
    val next = rows.settleTools().map { if (it.partial && it.role == "assistant") it.copy(partial = false) else it }
    val sealed = stream?.let { draft ->
        draft.copy(sealed = true, source = next.lastOrNull {
            it.role == "assistant" && it.key == draft.key
        }?.text.orEmpty())
    }
    return copy(rows = next, running = false, stream = sealed, providerWait = null)
}

internal fun ChatSnapshot.beginGeneration(): ChatSnapshot =
    if (stream == null && providerWait == null && rows.none { it.partial }) this
    else quietStream().copy(stream = null)
