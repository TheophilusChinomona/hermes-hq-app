package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

internal data class Reaction(val emoji: String, val author: String, val at: Double? = null) {
    val mine get() = author == "user"
    fun json() = obj("emoji" to emoji, "author" to author, "at" to at)
}

internal val quickReactions = linkedMapOf(
    "❤️" to "Heart", "👍" to "Thumbs up", "👎" to "Thumbs down",
    "😂" to "Laugh", "‼️" to "Exclamation marks", "❓" to "Question mark"
)

private fun String.emojiLabel() = trim().takeIf {
    it.isNotBlank() && it.codePointCount(0, it.length) <= 32 &&
        it.none { char -> char.isISOControl() || char in '\u202a'..'\u202e' || char in '\u2066'..'\u2069' }
}

/** Match iOS's per-author order and newest timestamp rule, including older serialized metadata. */
internal fun reactionList(row: JSONObject): List<Reaction> {
    val meta = row.opt("display_metadata")
    val direct = row.optJSONArray("reactions")
    val data = if (direct != null) direct else when (meta) {
        is JSONObject -> meta.optJSONArray("reactions")
        is String -> if (meta.length <= 512_000) runCatching { JSONObject(meta).optJSONArray("reactions") }.getOrNull() else null
        else -> null
    } ?: return emptyList()
    val values = linkedMapOf<String, Reaction>()
    for (i in 0 until minOf(500, data.length())) {
        val item = data.optJSONObject(i) ?: continue
        val emoji = (item.opt("emoji") as? String)?.emojiLabel() ?: continue
        val author = (item.opt("author") as? String)?.trim()?.lowercase()?.ifBlank { "user" } ?: "user"
        if (author.length > 240 || author.any(Char::isISOControl)) continue
        val at = (item.opt("at") as? Number)?.toDouble()?.takeIf { it.isFinite() }
        val before = values[author]?.at
        if (before == null || at == null || before <= at) values[author] = Reaction(emoji, author, at)
    }
    return values.values.take(64)
}

internal data class ReactionBadge(val emoji: String, val count: Int, val mine: Boolean) {
    val name get() = quickReactions[emoji] ?: emoji
    val description get() = "$name, $count" + if (mine) ", including you" else ""
}

internal fun List<Reaction>.badges() = groupBy { it.emoji }.map { (emoji, items) ->
    ReactionBadge(emoji, items.size, items.any(Reaction::mine))
}

internal fun List<Reaction>.applying(emoji: String?, at: Long = timeNow()): List<Reaction> {
    val others = filterNot(Reaction::mine)
    if (emoji == null || any { it.mine && it.emoji == emoji }) return others
    return others + Reaction(emoji, "user", at / 1000.0)
}

internal fun Bubble.displayReactions(local: String): List<Reaction> {
    if (reactions.any { it.mine }) return reactions
    val prior = local.ifBlank { reaction }.emojiLabel() ?: return reactions
    return reactions + Reaction(prior, "user")
}

internal fun ChatSnapshot.canReact(row: Bubble): Boolean {
    if (thread.fresh || thread.archived || runtime.isEmpty() || row.role !in setOf("assistant", "user") ||
        row.partial || row.failed || rows.singleOrNull { it.key == row.key && it.role == row.role } != row) return false
    if (row.reactionTarget != null) return true
    return !running && rows.lastOrNull { it.role == row.role } == row
}

internal fun ChatSnapshot.reactionRequest(row: Bubble, emoji: String?): JSONObject {
    require(canReact(row) && (emoji == null || emoji in quickReactions))
    val selected = emoji?.takeUnless { candidate -> row.reactions.any { it.mine && it.emoji == candidate } }
    val params = obj("session_id" to runtime, "emoji" to (selected ?: JSONObject.NULL), "author" to "user")
    val target = row.reactionTarget
    return if (target != null) params.put("row_id", target) else params.put("newest_role", row.role)
}

/** Unknown outcomes are never retried. A reply is applicable only to this message and session. */
internal fun ChatSnapshot.withReactions(row: Bubble, result: JSONObject): ChatSnapshot {
    val target = (result.opt("row_id") as? Number)?.takeIf {
        it.toLong() in 1L..9007199254740991L && it.toDouble() == it.toLong().toDouble()
    }?.toLong()
    if (result.optJSONArray("reactions") == null || result.opt("ok") == false || result.opt("success") == false ||
        result.has("error") && !result.isNull("error") || !result.isNull("row_id") && target == null ||
        target != null && row.reactionTarget != null && row.reactionTarget != target ||
        result.text("session_id").let { it.isNotBlank() && it != runtime } ||
        result.text("profile").let { it.isNotBlank() && it != thread.profile } ||
        target != null && rows.any { it != row && it.rowId == target } || !canReact(row))
        throw GatewayError("This reaction couldn’t be confirmed. Refresh the chat before trying again.")
    val list = reactionList(result)
    return copy(rows = rows.map { if (it != row) it else it.copy(reaction = "", reactions = list,
        reactionRow = target?.takeUnless { id -> id == row.rowId } ?: row.reactionRow) })
}

internal fun List<Reaction>.toWire() = JSONArray(map(Reaction::json))
