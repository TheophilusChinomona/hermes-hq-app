package com.hqbot.android.services

import androidx.compose.runtime.Composable
import org.json.JSONObject

/** The display model retains a timestamp and a diagnosis only. Log fragments can
 * include headers, arguments, multi-line credentials or unrelated conversations. */
internal data class ConnectorEvent(val time: String, val diagnosis: String, val level: String)

internal object ConnectorLog {
    private val marker = Regex("""^=+ starting MCP server '(.+)' =+$""")
    private val time = Regex("""^\[?((?:\d{4}-\d{2}-\d{2}[ T])?(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:[.,]\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?)(?:\W|$)""")
    private val failure = Regex("""\b(error|fatal|failed|exception|critical)\b""")
    private val warning = Regex("""\b(warning|warn|retrying)\b""")
    private val ready = Regex("""\b(ready|connected|established|initialized)\b""")

    private fun event(line: String): ConnectorEvent {
        val text = line.take(2000).lowercase()
        val diagnosis = when {
            "unauthorized" in text || "auth_required" in text || "invalid_grant" in text ||
                "authentication failed" in text || "token expired" in text -> "Sign-in required"
            "forbidden" in text || "permission denied" in text -> "Access denied"
            "too many requests" in text || "rate limit" in text -> "Request limit reached"
            "timed out" in text || "timeout" in text -> "Connection timed out"
            "econnrefused" in text || "connection refused" in text -> "Connection refused"
            "not found" in text || "enoent" in text -> "Resource unavailable"
            "certificate" in text || "ssl error" in text -> "Certificate check"
            "disconnect" in text || "connection closed" in text -> "Disconnected"
            failure.containsMatchIn(text) -> "Connector error"
            warning.containsMatchIn(text) -> "Connector warning"
            ready.containsMatchIn(text) -> "Connection ready"
            else -> "Connector activity"
        }
        val level = when {
            failure.containsMatchIn(text) -> "Error"
            warning.containsMatchIn(text) -> "Warning"
            else -> ""
        }
        return ConnectorEvent(time.find(line)?.groupValues?.get(1).orEmpty(), diagnosis, level)
    }

    /** Read the final start block even when a later server also started. An empty
     * block is different from a missing block and must not trigger an agent read. */
    fun parse(reply: JSONObject, name: String, stdio: Boolean): List<ConnectorEvent>? {
        insist(serverName(name))
        val rows = reply.optJSONArray("lines") ?: problem("This gateway doesn’t report connector logs.")
        val limit = if (stdio) 500 else 300
        val exact = Regex("""(?<![a-zA-Z0-9_./-])""" + Regex.escape(name) + """(?![a-zA-Z0-9_./-])""")
        val found = mutableListOf<ConnectorEvent>()
        var inside = !stdio
        var seen = false
        for (index in (rows.length() - limit).coerceAtLeast(0) until rows.length()) {
            val raw = (rows.opt(index) as? String)?.trimEnd('\r', '\n') ?: continue
            if (raw.length > 8192 || '\n' in raw || '\r' in raw) {
                if (stdio) inside = false
                continue
            }
            val line = raw.trim()
            if (line.isEmpty()) continue
            if (stdio && line.startsWith('=')) {
                val server = marker.matchEntire(line)?.groupValues?.get(1)
                if (server != null || "starting MCP server" in line) {
                    inside = server == name
                    if (inside) {
                        seen = true
                        found.clear()
                    }
                    continue
                }
            }
            if (inside && (stdio || exact.containsMatchIn(line))) found += event(line)
        }
        return if (stdio && !seen) null else found.asReversed()
    }
}

internal suspend fun ServiceGateway.connectorEvents(server: McpServer): List<ConnectorEvent> {
    insist(serverName(server.name))
    if (demo) return if (server.trouble) listOf(
        ConnectorEvent("09:14:05", "Connection timed out", "Error"),
        ConnectorEvent("09:13:51", "Connector activity", ""),
    ) else listOf(ConnectorEvent("09:22:34", "Connection ready", ""))
    val fresh = servers().singleOrNull { it.name == server.name }
    insist(fresh?.revision == server.revision, CHANGED)
    if (server.transport == "stdio") {
        val block = ConnectorLog.parse(request("/api/logs?file=mcp&lines=500"), server.name, true)
        if (block != null) return block
    }
    val path = "/api/logs" + query("file" to "agent", "lines" to "300", "search" to server.name)
    return ConnectorLog.parse(request(path), server.name, false).orEmpty()
}

@Composable
internal fun ConnectorLogs(ui: ServiceUi, server: McpServer) {
    val data = readService(ui, server, "Couldn’t read connector logs. Check this Bot’s access and try again.") {
        connectorEvents(server)
    }
    ServiceList(ui) {
        item { Hint("Recent activity for " + server.name + " on @" + ui.bot +
            ", newest first. HQ shows time and event type only. Refresh to check again.") }
        feedback(data)
        if (data.value?.isEmpty() == true) item { Hint("No recent entries for this connector.") }
        entries("Connector logs", data.value.orEmpty()) { entry ->
            ServiceRow(entry.diagnosis, entry.time, status = entry.level, danger = entry.level == "Error")
        }
    }
}
