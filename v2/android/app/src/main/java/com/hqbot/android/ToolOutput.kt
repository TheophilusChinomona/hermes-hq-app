package com.hqbot.android

import com.hqbot.android.viewer.validProfile
import org.json.JSONArray
import org.json.JSONObject

private const val HQ_PERF = "hermes-hq-performance"
private const val LEGACY_PERF = "dispatch-performance"
internal const val TOOL_PAGE = 20000
internal const val TOOL_COPY_MAX = 8 * 1024 * 1024

private fun JSONObject.whole(key: String): Long? {
    val n = opt(key) as? Number ?: return null
    return n.toLong().takeIf { it in 0L..9007199254740991L && n.toDouble() == it.toDouble() }
}

/** An advertisement selects one of two compiled routes. No server-supplied URL is followed. */
internal data class HistoryFeatures(val route: String?, val display: Boolean, val refs: Boolean) {
    init { require(route == null || route == HQ_PERF || route == LEGACY_PERF) }
    fun endpoint(sid: String, offset: Int): String {
        val path = "/api" + (route?.let { "/plugins/$it" } ?: "")
        return path + "/sessions/" + encode(sid) + "/messages?limit=100&order=latest&offset=$offset" +
            (if (display) "&projection=display.v1&max_bytes=65536" else "") +
            (if (route != null && refs) "&tool_refs=content.v1" else "")
    }
    companion object {
        val standard = HistoryFeatures(null, false, false)
        fun read(hello: JSONObject): HistoryFeatures {
            val perf = hello.child("performance")
            if (perf.whole("version") != 1L) return standard
            val route = when (perf.opt("history_path")) {
                "$HQ_PERF.v1" -> HQ_PERF
                "$LEGACY_PERF.v1" -> LEGACY_PERF
                else -> null
            }
            return HistoryFeatures(route, perf.whole("history_display") == 1L,
                route != null && perf.whole("history_tool_refs") == 1L)
        }
    }
}

internal fun Any?.objectValue(): JSONObject? = when (this) {
    is JSONObject -> this
    is String -> takeIf { length <= 512_000 && trimStart().startsWith("{") }
        ?.let { runCatching { JSONObject(it) }.getOrNull() }
    else -> null
}

@ConsistentCopyVisibility
internal data class ToolOutputRef private constructor(val profile: String, val sid: String, val row: Long, val bytes: Long) {
    fun matches(thread: ThreadRef) = thread.profile == profile && thread.sid == sid && !thread.fresh

    fun path(thread: ThreadRef, features: HistoryFeatures, offset: Int?): String {
        if (!matches(thread) || offset != null && offset < 0) throw statusError(409)
        val head = "/api/plugins/" + (features.route ?: HQ_PERF)
        val url = "$head/sessions/" + encode(sid) + "/messages/$row/content"
        return if (offset == null) url else "$url/preview?offset=$offset&max_chars=$TOOL_PAGE"
    }

    fun json() = obj("schema" to "tool.content.v1", "session_id" to sid, "profile" to profile,
        "row_id" to row, "bytes" to bytes)

    fun verify(packet: JSONObject) {
        if (!packet.publicBlock() ||
            !packet.isNull("profile") && packet.opt("profile") != profile ||
            !packet.isNull("row_id") && packet.whole("row_id") != row ||
            !packet.isNull("session_id") && packet.opt("session_id") != sid)
            throw GatewayError("The gateway returned a different step. Reopen Tool Calls.")
    }

    companion object {
        fun parse(data: JSONObject): ToolOutputRef? {
            val ref = data.optJSONObject("display_payload_ref") ?: return null
            if (ref.opt("schema") != "tool.content.v1" || !data.publicBlock()) return null
            val row = ref.whole("row_id")?.takeIf { it > 0 } ?: return null
            if (!data.isNull("row_id") && data.whole("row_id") != row) return null
            val profile = (ref.opt("profile") as? String)?.takeIf { it.length in 1..256 && validProfile(it) } ?: return null
            val sid = (ref.opt("session_id") as? String)?.takeIf {
                it.length in 1..512 && it.isNotBlank() && it != "." && it != ".." &&
                    it.none { c -> c.isISOControl() || c in "/\\?#%" }
            } ?: return null
            return ToolOutputRef(profile, sid, row, ref.whole("bytes") ?: return null)
        }
    }
}

internal data class ToolSlice(val text: String, val offset: Int, val total: Int?, val next: Int?) {
    companion object {
        private fun invalid(): Nothing = throw GatewayError("The gateway returned an incomplete page. Reload this step.")
        fun parse(packet: JSONObject, expected: Int): ToolSlice {
            if (packet.opt("schema") != "tool.preview.v1" || expected < 0) invalid()
            val content = packet.opt("content") as? String ?: invalid()
            val count = content.codePointCount(0, content.length)
            if (count > TOOL_PAGE || expected > Int.MAX_VALUE - count) invalid()
            fun position(name: String): Int? = if (packet.isNull(name)) null else
                packet.whole(name)?.takeIf { it <= Int.MAX_VALUE }?.toInt() ?: invalid()
            val offset = position("offset") ?: expected
            val total = position("total_chars")
            val next = position("next_offset")
            if (offset != expected || total != null && (offset + count > total || next == null && offset + count < total) ||
                next != null && (count == 0 || next != offset + count || total != null && next >= total)) invalid()
            return ToolSlice(content, offset, total, next)
        }

        fun local(full: String, offset: Int): ToolSlice {
            val total = full.codePointCount(0, full.length)
            if (offset !in 0..total) invalid()
            val end = minOf(total.toLong(), offset.toLong() + TOOL_PAGE).toInt()
            val start = full.offsetByCodePoints(0, offset)
            return ToolSlice(full.substring(start, full.offsetByCodePoints(start, end - offset)),
                offset, total, end.takeIf { it < total })
        }
    }
}

internal fun toolContents(packet: JSONObject): String {
    if (!packet.has("content")) throw GatewayError("The gateway didn’t return the tool output.")
    val text = when (val content = packet.get("content")) {
        JSONObject.NULL -> ""
        is JSONObject -> content.toString(2)
        is JSONArray -> content.toString(2)
        else -> content.toString()
    }
    if (text.length > TOOL_COPY_MAX || text.toByteArray().size > TOOL_COPY_MAX) throw statusError(413)
    return text
}

internal fun Throwable.outputFailure() = when ((this as? GatewayError)?.code) {
    404 -> "This step is no longer stored, or the gateway doesn’t offer full tool results."
    503, 405 -> "Full tool results are unavailable on this gateway."
    413 -> "The full result is too large to copy. You can still read and copy individual pages."
    422 -> "The gateway can’t display this output as text."
    409 -> "This conversation changed. Open the step again."
    else -> notice()
}

/** Include all loaded steps in this user turn, in transcript order, independent of the chat display filter. */
internal fun ChatSnapshot.stepsFor(step: Bubble): List<Bubble> {
    val at = rows.indexOfFirst { it.role == "tool" && it.key == step.key }
    if (at < 0) return emptyList()
    val start = rows.subList(0, at).indexOfLast { it.role == "user" } + 1
    val end = (at + 1 until rows.size).firstOrNull { rows[it].role == "user" } ?: rows.size
    return rows.subList(start, end).filter { it.role == "tool" }
}

internal fun stepSummary(rows: List<Bubble>) = rows.joinToString("\n") { row ->
    val status = if (row.failed) "Failed" else if (row.partial) "Working" else "Completed"
    val label = row.label.ifBlank { "Tool call" }
    val first = row.text.trim().lineSequence().firstOrNull()?.take(360).orEmpty()
    "$label · $status" + if (first.isNotBlank()) " — $first" else ""
}

internal fun JSONObject.toolMetadata() = opt("display_metadata").objectValue()?.opt("tool_result_metadata").objectValue()

internal fun JSONObject.toolDiff(label: String = text("tool_name", "name")): String? {
    if (!publicBlock()) return null
    val metadata = toolMetadata()
    if (metadata != null && !metadata.publicBlock()) return null
    if (metadata?.has("inline_diff") == true)
        return (metadata.opt("inline_diff") as? String)?.takeIf { it.isNotBlank() && it.length <= 256_000 }
    if (!isFileEdit(label)) return null
    val displayed = if (has("display_content")) optJSONObject("display_content") ?: return null else this
    if (!displayed.publicBlock()) return null
    val patch = displayed.opt("inline_diff") ?: displayed.optJSONObject("result")
        ?.takeIf { it.publicBlock() }?.opt("inline_diff")
    return (patch as? String)?.takeIf { it.isNotBlank() && it.length <= 256_000 }
}
