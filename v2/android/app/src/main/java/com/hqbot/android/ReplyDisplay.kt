package com.hqbot.android

import org.json.JSONObject

private val privateTags = listOf("think", "thinking", "reasoning", "thought", "reasoning_scratchpad", "scratchpad", "analysis")
private val answerTokens = Regex(
    """^ {0,3}(`{3,}|~{3,})[^\n]*|(?<![\\`])(`+)(?!`).*?\2(?!`)|<(/?)(""" +
        privateTags.joinToString("|") + ")>",
    setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE)
)
private val silentReply = Regex("""(?i)(?:\[?(?:SILENT|NO[ _]REPLY|HEARTBEAT_OK|静默|沉默)]?)""")
private val silentPrefix = listOf("SILENT", "NO_REPLY", "NO REPLY", "HEARTBEAT_OK", "静默", "沉默")
private val silentDescription = Regex(
    """(?i)\b(no (?:additional|further) (?:\S+ ){0,2}(?:response|reply)|no (?:user[-‐‑ ]facing|visible) (?:response|reply)|no (?:response|reply) (?:is )?(?:needed|required|necessary)|nothing (?:further |more )?to (?:report|add|say))\b"""
)

private class HiddenSpan(val start: Int, var end: Int? = null)

/** Pair private prose blocks and leave inline and fenced examples alone. Never advance a wire offset
 * by the length of this projection. A stream may end in the middle of a tag or a silent marker. */
internal fun replyText(raw: String, streaming: Boolean = false): String {
    val visible = if ('<' !in raw) raw else {
        val spans = mutableListOf<HiddenSpan>()
        val pending = mutableMapOf<String, MutableList<HiddenSpan>>()
        var fence = ""
        for (token in answerTokens.findAll(raw)) {
            val mark = token.groupValues[1]
            if (mark.isNotEmpty()) {
                if (fence.isEmpty()) fence = mark
                else if (mark.startsWith(fence) && token.value.trim() == mark) fence = ""
                continue
            }
            if (fence.isNotEmpty() || token.groups[2] != null) continue
            val tag = token.groupValues[4].lowercase()
            if (token.groupValues[3] == "/") pending[tag]?.removeLastOrNull()?.end = token.range.last + 1
            else {
                val span = HiddenSpan(token.range.first)
                spans += span
                pending.getOrPut(tag) { mutableListOf() } += span
            }
        }
        if (streaming && fence.isEmpty()) {
            val at = raw.lastIndexOf('<')
            if (at >= 0 && at > raw.length - 24 && privateTags.any { "<$it>".startsWith(raw.substring(at), true) })
                spans += HiddenSpan(at)
        }
        if (spans.isEmpty()) raw else buildString {
            var from = 0
            val first = raw.indexOfFirst { !it.isWhitespace() }
            for (block in spans) {
                val end = block.end
                if (block.start < from && (end == null || end <= from)) continue
                if (end == null && !streaming && block.start != first) continue
                if (block.start > from) append(raw, from, block.start)
                if (end == null) return@buildString
                from = end
                while (raw.getOrNull(from) == ' ' || raw.getOrNull(from) == '\t') from++
                if (raw.getOrNull(from) == '\r') from++
                if (raw.getOrNull(from) == '\n') from++
            }
            append(raw, from, raw.length)
        }
    }
    if (visible.length > 220) return visible
    val trimmed = visible.trim()
    if (trimmed.isEmpty() || '\n' in trimmed || '\r' in trimmed || '`' in trimmed) return visible
    val marker = trimmed.trim('*', '_', '.', '!', '…', '。', '"', '\'')
    if (marker.startsWith('[') == marker.endsWith(']') && silentReply.matches(marker)) return ""
    if (marker.length > 2 && (marker.startsWith('[') && marker.endsWith(']') ||
        marker.startsWith('(') && marker.endsWith(')')) && silentDescription.containsMatchIn(marker)) return ""
    if (streaming && silentPrefix.any { it.startsWith(marker.removePrefix("["), true) }) return ""
    return visible
}

internal fun JSONObject.finalRowId(): Long? {
    val number = (child("persisted_turn").opt("final_assistant_row_id") as? Number)
        ?: (opt("row_id") as? Number) ?: return null
    return number.toLong().takeIf { it in 1L..9_007_199_254_740_991L && it.toDouble() == number.toDouble() }
}
