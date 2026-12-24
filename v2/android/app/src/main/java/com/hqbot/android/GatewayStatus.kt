package com.hqbot.android

import org.json.JSONObject

internal data class ChannelHealth(val name: String, val status: String) {
    val connected get() = status in setOf("connected", "running", "ready", "ok")
    val failed get() = status in setOf("error", "fatal", "failed", "crashed")
}

internal data class GatewayConnections(val channels: List<ChannelHealth>) {
    val connected = channels.count { it.connected }
    val failures = channels.count { it.failed }
    val summary get() = "$connected of ${channels.size} connected" +
        if (failures == 0) "" else " · $failures with errors"
}

internal val gatewayStates = setOf("running", "connected", "connecting", "starting", "disconnected", "degraded",
    "online", "offline", "stopped", "disabled", "enabled", "idle", "healthy", "error", "failed", "ready", "active",
    "ok", "fatal", "crashed")
private val channelKey = Regex("""[\p{L}\p{N} ._:-]{1,120}""")

internal fun gatewayConnections(data: JSONObject): GatewayConnections {
    val platforms = data.optJSONObject("gateway_platforms") ?: data.child("platforms")
    return GatewayConnections(platforms.keys().asSequence().filter { it.isNotBlank() && it.matches(channelKey) }
        .sortedWith(String.CASE_INSENSITIVE_ORDER).map { name ->
            val record = platforms.child(name)
            val state = if (record.text("error_message").isNotEmpty()) "error" else
                record.text("state").ifBlank { platforms.opt(name) as? String ?: "" }.trim().lowercase()
            ChannelHealth(maskFields(name), state.takeIf { it in gatewayStates } ?: "Status unavailable")
        }.toList())
}

internal const val RECENT_LOGS = "recent-logs"

internal enum class LogFilter(val title: String, private val level: String = "") {
    ALL("All"), ERRORS("Errors", "ERROR"), WARNINGS("Warnings", "WARNING");
    val path get() = "/api/logs?file=agent&lines=200" + if (level.isEmpty()) "" else "&level=$level"
}

internal data class GatewayLog(val filter: LogFilter, val lines: List<String>) {
    fun export() = lines.asReversed().joinToString("\n", postfix = "\n")
}

private val sensitiveEntry = Regex(
    """(?i)\b(?:pass(?:word|wd|phrase)|authorization|cookie|[a-z0-9_-]*(?:secret|token|ticket|api[_-]?key)|credential|session[_-]?id|private[_-]?key)\b["']?\s*[:=]""")
private val privateMaterial = Regex("""(?i)-----BEGIN [^-]{0,80}PRIVATE KEY-----""")
private val endPrivateMaterial = Regex("""(?i)-----END [^-]{0,80}PRIVATE KEY-----""")
private val address = Regex("""(?i)(?:\b[a-z][a-z0-9+.-]{0,31}://\S+|(?<!\S)\S{1,256}@\S+\.\S+|(?:/Users/|/home/|[a-z]:\\Users\\)\S+)""")
private val opaqueValue = Regex("""[a-zA-Z0-9_+/=-]{36,}""")
private val unsafeDisplay = Regex("""[\p{Cc}\u202a-\u202e\u2066-\u2069]""")

/** Read only the requested, bounded text. Sanitize before committing any state or offering export. */
internal fun gatewayLog(response: JSONObject, filter: LogFilter): GatewayLog {
    val entries = response.optJSONArray("lines")
    if (entries == null || entries.length() > 2_000 || response.has("file") && response.text("file") != "agent" ||
        response.opt("ok") == false || !response.isNull("error")) throw GatewayError("Couldn’t read the agent log.")
    // Include earlier delimiters in the scan even when the gateway disregards the requested line count.
    var remaining = 2_000_000
    val start = (entries.length() - 200).coerceAtLeast(0)
    var inside = false
    val lines = ArrayList<String>()
    for (index in 0 until entries.length()) {
        val raw = entries.opt(index) as? String ?: continue
        remaining -= raw.length
        if (remaining < 0) throw GatewayError("The log response is too large.")
        if (inside || privateMaterial.containsMatchIn(raw)) {
            inside = !endPrivateMaterial.containsMatchIn(raw)
            if (index >= start && lines.lastOrNull() != "[hidden]") lines.add("[hidden]")
            continue
        }
        if (index < start) continue
        val text = raw.take(1536).replace(unsafeDisplay, " ").trim()
        if (text.isEmpty()) continue
        val cut = sensitiveEntry.find(text)
        val safe = if (cut == null) text else text.take(cut.range.first) + "[hidden]"
        lines.add(maskFields(safe).replace(address, "[address]").replace(opaqueValue, "[hidden]") +
            if (raw.length > 1536) "…" else "")
    }
    return GatewayLog(filter, lines.asReversed())
}
