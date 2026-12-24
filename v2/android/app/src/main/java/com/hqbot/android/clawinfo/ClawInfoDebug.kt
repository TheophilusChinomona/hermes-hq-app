package com.hqbot.android.clawinfo

import java.util.Locale
import org.json.JSONObject

internal const val LOG_LIMIT = 500
internal const val LOG_BYTES = 250_000

private val releaseVersion = Regex("""v?\d{1,4}\.\d{1,3}\.\d{1,4}(?:-(?:alpha|beta|rc)\.?\d{0,3})?""")

private fun JSONObject.version(): String? =
    rawText("runtimeVersion", "version")?.takeIf { releaseVersion.matches(it) }

private fun JSONObject.statusName(): String? = known("status",
    "ok" to "OK", "healthy" to "Healthy", "ready" to "Ready", "running" to "Running",
    "starting" to "Starting", "degraded" to "Degraded", "offline" to "Offline",
    "error" to "Error", "failed" to "Failed", "unknown" to "Unknown",
    "unavailable" to "Unavailable", "under maintenance" to "Under maintenance",
)

private fun JSONObject.runtimeRows(): List<InfoRow> {
    val memory = record("processMemory")
    val loop = record("eventLoop")
    val total = count("memoryTotalBytes")
    val free = count("memoryFreeBytes")
    val used = if (total != null && free != null && total > 0 && free <= total) total - free else null
    val cpu = loop?.amount("cpuCoreRatio")
    return listOfNotNull(
        fact("Platform", known("platform", "darwin" to "macOS", "linux" to "Linux", "win32" to "Windows",
            "android" to "Android", "freebsd" to "FreeBSD")),
        fact("Uptime", duration(count("uptimeMs"))),
        fact("CPU cores", count("cpuCount")?.let(::number)),
        fact("CPU use", cpu?.takeIf { it <= 1024 }?.let { "${decimal(it * 100, 1)}% of one core" }),
        fact("Total memory", byteSize(total)),
        if (used != null && total != null) InfoRow("Memory used", value = byteSize(used),
            fraction = (used.toDouble() / total).toFloat()) else null,
        fact("Heap used", byteSize(memory?.count("heapUsedBytes"))),
        fact("Heap total", byteSize(memory?.count("heapTotalBytes"))),
        fact("Resident memory", byteSize(memory?.count("rssBytes"))),
        fact("Event loop delay · p99", loop?.amount("delayP99Ms")?.let { "${decimal(it)} ms" }),
        fact("Event loop utilization", loop?.amount("utilization")?.takeIf { it <= 1.0 }
            ?.let { "${decimal(it * 100, 1)}%" }),
    )
}

private fun healthSnapshot(reply: JSONObject): InfoGroup {
    val rows = listOfNotNull(
        fact("Gateway", reply.flag("ok").words("Healthy", "Needs attention") ?: reply.statusName()),
        fact("Checked", reply.date("ts", "checkedAt", "updatedAt")),
        fact("Check duration", duration(reply.count("durationMs"))),
        fact("Heartbeat interval", reply.count("heartbeatSeconds")?.let { "${number(it)} s" }),
        fact("Channels", reply.record("channels")?.length()?.toString()),
        fact("Version", reply.version()),
    )
    return InfoGroup("Health", rows.ifEmpty { listOf(InfoRow("No health reading reported")) })
}

private fun statusSnapshot(reply: JSONObject): InfoGroup {
    val sessions = reply.record("sessions")
    val rows = listOfNotNull(
        fact("Status", reply.statusName()), fact("Version", reply.version()),
        fact("Started", reply.date("startedAtMs", "startedAt")),
        fact("Sessions", sessions?.count("count")?.let(::number)),
        fact("Active sessions", sessions?.count("active", "activeCount")?.let(::number)),
        fact("Queued events", reply.array("queuedSystemEvents")?.length()?.toString()),
    ) + reply.runtimeRows()
    return InfoGroup("Gateway", rows.ifEmpty { listOf(InfoRow("No runtime details reported")) })
}

private fun presenceSnapshot(reply: JSONObject): InfoGroup {
    val clients = reply.requireArray("items", "presence").objects().filterNot { item ->
        item.rawText("mode") == "gateway" || item.rawText("reason") in setOf("self", "disconnect") ||
            item.flag("connected") == false
    }
    val groups = clients.groupingBy {
        it.known("mode", "ui" to "App", "cli" to "Command line", "node" to "Node",
            "webchat" to "Web chat", "backend" to "Service") ?: "Other"
    }.eachCount()
    return InfoGroup("Connected clients", listOf(InfoRow("Total", value = clients.size.toString())) +
        groups.map { (name, count) -> InfoRow(name, value = count.toString()) })
}

internal suspend fun InfoReader.debugSnapshots(): InfoPage {
    val health = optional(InfoRead.Health, fields("probe" to false), ::healthSnapshot)
    val status = optional(InfoRead.Status, project = ::statusSnapshot)
    val system = optional(InfoRead.System) { reply ->
        InfoGroup("System", reply.runtimeRows().ifEmpty { listOf(InfoRow("No system readings reported")) })
    }
    val presence = optional(InfoRead.Presence, project = ::presenceSnapshot)
    return InfoPage(
        groups = listOfNotNull(health, status, system, presence),
        notices = listOf("Snapshot only. Refresh to check for new readings."),
        filterLabel = "Filter readings",
    )
}

internal suspend fun InfoReader.debugCatalog(): InfoPage {
    val models = optional(InfoRead.Models) { result ->
        val array = result.requireArray("models", "items")
        val list = array.objects(1000)
        val grouped = list.groupingBy { row ->
            when {
                row.flag("reasoning") == true -> "Reasoning supported"
                row.flag("reasoning") == false -> "Standard"
                else -> "Capability not reported"
            }
        }.eachCount()
        InfoGroup("Model catalog", listOf(InfoRow("Models", value = array.length().toString())) +
            grouped.map { (name, n) -> InfoRow(name, value = n.toString()) })
    }
    val commands = optional(InfoRead.Commands, fields("includeArgs" to false)) { result ->
        val array = result.requireArray("commands", "items")
        val bySource = array.objects(1000).groupingBy {
            it.known("source", "native" to "Native", "builtin" to "Built in", "plugin" to "Plugin",
                "skill" to "Skill", "gateway" to "Gateway") ?: "Other"
        }.eachCount()
        InfoGroup("Command catalog", listOf(InfoRow("Commands", value = array.length().toString())) +
            bySource.map { (name, count) -> InfoRow(name, value = count.toString()) })
    }
    return InfoPage(groups = listOfNotNull(models, commands),
        notices = listOf("Catalog totals only. Commands can’t run from this page."))
}

internal enum class LogLevel(val label: String) {
    Fatal("Fatal"), Error("Error"), Warning("Warning"), Info("Info"), Debug("Debug"), Trace("Trace"), Other("Unclassified"),
}

// Match bounded severity tags only. Never parse arbitrary nested log JSON into our state.
// No message, path, subsystem, raw line, timestamp, identifier or cursor survives this reduction.
private val logLevelField = Regex("""(?i)"(?:logLevelName|level)"\s*:\s*"([a-z]{3,10})\x22""")
private val prefixLevel = Regex(
    """(?i)^(?:\d{4}-\d\d-\d\d[T ][0-9:.+-]{5,25}Z?\s+)?\[?([a-z]{3,10})(?=\]?[:\s]|\]|$)""",
)
private val ansi = Regex("""\x1b\[[0-9;]{0,20}m""")

internal fun logLevel(input: Any?): LogLevel {
    val tag = when (input) {
        is JSONObject -> input.optJSONObject("_meta")?.rawText("logLevelName") ?: input.rawText("level")
        is String -> {
            val prefix = input.take(4096).replace(ansi, "").trimStart()
            if (prefix.startsWith('{')) logLevelField.find(prefix)?.groupValues?.get(1)
            else prefixLevel.find(prefix)?.groupValues?.get(1)
        }
        else -> null
    }
    return when (tag?.takeIf { it.length <= 10 }?.lowercase(Locale.ROOT)) {
        "fatal", "critical", "crit" -> LogLevel.Fatal
        "error", "err" -> LogLevel.Error
        "warning", "warn", "wrn" -> LogLevel.Warning
        "info", "notice" -> LogLevel.Info
        "debug", "dbg" -> LogLevel.Debug
        "trace", "trc", "silly" -> LogLevel.Trace
        else -> LogLevel.Other
    }
}

internal suspend fun InfoReader.logSummary(options: InfoOptions): InfoPage {
    if (!options.summarizeLogs) return InfoPage(
        empty = "Count recent entries by severity. Only totals will appear here.",
    )
    val result = read(InfoRead.LogCounts, fields("limit" to LOG_LIMIT, "maxBytes" to LOG_BYTES))
    val lines = result.requireArray("lines")
    val counters = IntArray(LogLevel.entries.size)
    val size = minOf(LOG_LIMIT, lines.length())
    for (i in lines.length() - size until lines.length()) counters[logLevel(lines.opt(i)).ordinal]++
    val rows = LogLevel.entries.mapNotNull { level ->
        val count = counters[level.ordinal]
        if (count == 0) null else InfoRow(level.label, value = number(count.toLong()),
            fraction = count.toFloat() / size)
    }
    return InfoPage(
        groups = if (rows.isEmpty()) emptyList() else listOf(InfoGroup("By severity", rows)),
        stats = listOf(InfoStat("Entries counted", number(size.toLong()))),
        notices = listOfNotNull("This is a single sample. Log messages stay hidden.",
            if (result.flag("truncated") == true || size < lines.length()) "Older entries were omitted." else null),
        empty = "No recent log entries were reported.",
    )
}
