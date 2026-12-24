package com.hqbot.android.clawinfo

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import org.json.JSONArray
import org.json.JSONObject

/** The two partial buckets at the ends of a rolling time range count. Days follow local DST. */
internal fun activityEdges(period: ActivityPeriod, now: Instant, zone: ZoneId): List<Long> {
    val local = now.atZone(zone)
    val date = local.toLocalDate()
    return ((1 - period.buckets)..1).map { n ->
        val offset = n.toLong()
        when (period) {
            ActivityPeriod.Day -> local.truncatedTo(ChronoUnit.HOURS).plusHours(offset)
            ActivityPeriod.All -> date.withDayOfMonth(1).plusMonths(offset).atStartOfDay(zone)
            else -> date.plusDays(offset).atStartOfDay(zone)
        }.toInstant().toEpochMilli()
    }
}

internal fun activityTime(row: JSONObject): Long? =
    listOfNotNull(row.stamp("lastActivityAt"), row.stamp("lastInteractionAt")).maxOrNull()
        ?: row.stamp("updatedAt", "createdAt")

private val backgroundKinds = setOf("cron", "scheduled", "automation", "job", "kanban", "oneshot", "tool", "subagent")
internal fun backgroundSession(row: JSONObject, key: String): Boolean =
    row.flag("hasAutomation") == true || row.rawText("sessionId")?.startsWith("cron_") == true ||
        key.contains(":cron:", true) || key.contains(":cron_", true) || key.contains(":subagent:", true) ||
        listOf("createdVia", "source", "kind").any { row.rawText(it)?.lowercase() in backgroundKinds }

internal fun activityStatus(row: JSONObject): String {
    val status = row.rawText("status")?.lowercase()
    return when {
        status == "queued" -> "Queued"
        status in setOf("failed", "error", "timed_out") -> "Failed"
        status in setOf("cancelled", "canceled", "aborted") -> "Cancelled"
        row.flag("hasActiveRun") == true || row.flag("running") == true ||
            status in setOf("running", "active", "working", "started") -> "Running"
        status in setOf("done", "complete", "completed", "success", "succeeded") -> "Done"
        status in setOf("waiting", "blocked", "pending") -> "Waiting"
        status == "idle" -> "Idle"
        else -> "Not reported"
    }
}

internal fun sessionTitle(row: JSONObject, key: String, index: Int): String =
    row.label("customName", "label", "derivedTitle", "displayName", "subject", "title")
        ?.takeUnless { it == key || it.startsWith("agent:") }
        ?: if (key.endsWith(":main")) "Main chat" else "Session ${index + 1}"

private class ActivityEntry(val time: Long?, val row: InfoRow)

private fun InfoReader.sessionEntry(row: JSONObject, key: String, index: Int, background: Boolean): ActivityEntry {
    val status = activityStatus(row)
    val time = activityTime(row)
    val summary = row.record("activitySummary")?.takeIf { it.matchesAgent(profile) }
    val headline = summary?.label("headline", limit = 160)
    val recap = summary?.prose("summary", "text", limit = 700)
    val state = summary?.known("state", "current" to "Current", "updating" to "Updating",
        "stale" to "Out of date", "unavailable" to "Unavailable")
    val images = row.count("imageCount") ?: row.record("artifactCounts")?.count("images")
    val run = wireId(row.record("observerDigest")?.rawText("runId") ?: row.rawText("runId"))
    val channel = row.label("channel", "lastChannel") ?: row.record("origin")?.label("provider")
    val details = group("Session",
        InfoRow("Status", value = status), fact("Last active", timestamp(time)),
        fact("Kind", if (background) "Background run" else "Conversation"), fact("Channel", channel),
        fact("Archived", row.flag("archived").words("Yes", "No")), fact("Pictures", images?.let(::number)),
    )
    val summaryGroup = group("Existing recap",
        headline?.let { InfoRow(it) }, recap?.takeIf { it != headline }?.let { InfoRow(it) },
        fact("Recap status", state), fact("Updated", summary?.date("updatedAt")),
    )
    val links = group("Details",
        if (run != null && allows(InfoRead.Run)) InfoRow("Inspect run", target = InfoRequest.Run(run)) else null,
        if (allows(InfoRead.Artifacts)) InfoRow("Artifacts", target = InfoRequest.Files(key)) else null,
        if (allows(InfoRead.Artifacts) && (row.flag("hasImages") == true || (images ?: 0) > 0))
            InfoRow("Pictures", target = InfoRequest.Files(key, images = true)) else null,
    )
    return ActivityEntry(time, InfoRow(
        sessionTitle(row, key, index),
        joined(if (background) "Background run" else null, timestamp(time), headline),
        status, category = status, target = localPage(details, summaryGroup, links),
    ))
}

internal suspend fun InfoReader.sessionActivity(
    options: InfoOptions,
    now: Instant = Instant.now(),
    zone: ZoneId = ZoneId.systemDefault(),
): InfoPage {
    val edges = activityEdges(options.period, now, zone)
    val params = fields(
        "agentId" to profile, "rowMode" to "compact", "archived" to "all",
        "includeDerivedTitles" to true, "includeActivitySummary" to true,
        "sortBy" to "activity", "limit" to 100, "excludeSubagents" to !options.background,
        "activeMinutes" to options.period.minutes,
        "involvingMe" to true.takeIf { options.involvingMe },
        "activityPulseBoundaries" to JSONArray().apply { edges.forEach { put(it) } },
    )
    val response = read(InfoRead.Sessions, params)
    val sessions = response.requireArray("sessions")
    val seen = mutableSetOf<String>()
    val entries = sessions.objects(100).mapIndexedNotNull { i, row ->
        val key = sessionKey(row, profile) ?: return@mapIndexedNotNull null
        val background = backgroundSession(row, key)
        if ((background && !options.background) || !seen.add(key)) return@mapIndexedNotNull null
        sessionEntry(row, key, i, background)
    }.sortedByDescending { it.time }
    val groups = entries.groupBy { entry ->
        entry.time?.let { Instant.ofEpochMilli(it).atZone(zone).toLocalDate() }
    }.map { (day, rows) -> InfoGroup(day?.let(::dateLabel) ?: "Undated", rows.map { it.row }) }
    // The gateway's pulse may include scheduled work or other agents. Always count the scoped list.
    val format = DateTimeFormatter.ofPattern(when (options.period) {
        ActivityPeriod.Day -> "EEE HH:mm z"
        ActivityPeriod.All -> "MMM yyyy"
        else -> "MMM d"
    })
    val points = edges.zipWithNext { start, end ->
        val count = entries.count { it.time != null && it.time >= start && it.time < end }
        InfoPoint(format.format(Instant.ofEpochMilli(start).atZone(zone)), count.toLong())
    }
    return InfoPage(
        groups = groups,
        stats = listOf(
            InfoStat("Sessions", entries.size.toString()),
            InfoStat("Running", entries.count { it.row.category == "Running" }.toString()),
            InfoStat("Queued", entries.count { it.row.category == "Queued" }.toString()),
        ),
        notices = listOfNotNull(
            if (sessions.length() >= 100 || response.flag("truncated") == true)
                "Showing up to 100 recent sessions." else null,
            if (options.period == ActivityPeriod.All) "The chart covers the last 12 months." else null,
        ),
        series = if (points.any { it.value > 0 }) InfoSeries("Sessions by last activity", points) else null,
        empty = "No matching sessions. Try a longer range or include background runs.",
        filterLabel = "Filter sessions",
    )
}

private fun JSONObject.eventKind(): String = when (rawText("kind", "eventType")) {
    "agent_run" -> "Agent run"
    "tool_action" -> "Tool action"
    "message" -> "Message"
    else -> "Gateway event"
}

private fun JSONObject.outcome(): String? = when (rawText("status", "outcome")?.lowercase()) {
    "succeeded", "success", "ok", "done", "completed" -> "Succeeded"
    "failed", "error" -> "Failed"
    "cancelled", "canceled" -> "Cancelled"
    "timed_out", "timeout" -> "Timed out"
    "blocked", "denied" -> "Blocked"
    "running", "started" -> "Started"
    "allowed", "approved" -> "Allowed"
    "pending" -> "Pending"
    else -> null
}

internal suspend fun InfoReader.auditHistory(options: InfoOptions): InfoPage {
    suspend fun events(method: InfoRead): JSONObject {
        val kind = options.auditKind.wire?.takeUnless { it == "message" && method == InfoRead.LegacyAudit }
        return read(method, fields("kind" to kind, "status" to options.auditStatus.wire,
            "cursor" to options.cursor, "limit" to 60))
    }
    val response = if (allows(InfoRead.Audit)) {
        try {
            events(InfoRead.Audit)
        } catch (failure: InfoFailure) {
            if (failure.problem != InfoProblem.Unsupported || !allows(InfoRead.LegacyAudit)) throw failure
            events(InfoRead.LegacyAudit)
        }
    } else events(InfoRead.LegacyAudit)
    val seen = mutableSetOf<String>()
    val rows = response.requireArray("events", "items").objects(60).mapNotNull { row ->
        if (!row.matchesAgent(profile)) return@mapNotNull null
        if (options.auditKind.wire != null && options.auditKind.wire != row.rawText("kind", "eventType")) {
            return@mapNotNull null
        }
        if (options.auditStatus.wire != null && row.outcome() != options.auditStatus.label) return@mapNotNull null
        val id = wireId(row.rawText("eventId", "id"))
        if (id != null && !seen.add(id)) return@mapNotNull null
        val kind = row.eventKind()
        val status = row.outcome()
        val direction = row.known("direction", "inbound" to "Incoming", "outbound" to "Outgoing",
            "incoming" to "Incoming", "outgoing" to "Outgoing")
        val whenAt = row.date("occurredAt", "createdAt")
        val run = wireId(row.rawText("runId"))
        val session = row.rawText("sessionKey")?.takeIf { it.startsWith("agent:$profile:") && wireId(it) != null }
        val linked = session != null || row.rawText("agentId") == profile
        val detail = group("Event",
            InfoRow("Kind", value = kind), fact("Outcome", status), fact("Time", whenAt),
            fact("Duration", duration(row.count("durationMs"))), fact("Direction", direction),
            fact("Actor", row.record("actor")?.known("type", "user" to "User", "profile" to "User",
                "agent" to "Agent", "system" to "System", "device" to "Device")),
            fact("Scope", if (linked) "This Bot" else "Gateway"),
        )
        val links = group("Details",
            if (linked && run != null && allows(InfoRead.Run))
                InfoRow("Inspect run", target = InfoRequest.Run(run)) else null,
            if (session != null && allows(InfoRead.Artifacts))
                InfoRow("Artifacts", target = InfoRequest.Files(session)) else null,
        )
        InfoRow(kind, joined(direction, whenAt, duration(row.count("durationMs"))), status,
            target = localPage(detail, links))
    }
    val next = response.cursor()?.takeIf { it != options.cursor }
    val more = next?.let { InfoRow("Earlier events", target = InfoRequest.Root(InfoTab.Audit, options.copy(cursor = it))) }
    return InfoPage(
        groups = listOfNotNull(rows.takeIf { it.isNotEmpty() }?.let { InfoGroup("Events", it) }, group("History", more)),
        notices = if (rows.isEmpty() && more != null) listOf("No matching events on this page.") else emptyList(),
        empty = "No matching events. Try a different kind or outcome.",
    )
}

internal suspend fun InfoReader.runSummary(request: InfoRequest.Run): InfoPage {
    requireInfo(wireId(request.run) != null, InfoProblem.Access)
    val response = read(InfoRead.Run, fields(
        "runId" to request.run, "decisionLimit" to 30, "executionLimit" to 25,
        "decisionCursor" to request.decisionCursor, "executionCursor" to request.executionCursor,
    ))
    val run = response.record("run")
    if (run != null) requireInfo(run.matchesAgent(profile) &&
        (!run.has("runId") || run.opt("runId") == request.run), InfoProblem.Access)
    val executions = (response.record("identity")?.array("candidates") ?: response.array("executions"))
        ?.objects(25)?.filter { it.matchesAgent(profile) }.orEmpty()
    val decisions = response.rows("decisionDisplays", max = 30).filter { it.matchesAgent(profile) }
    val summary = group("Run",
        fact("Outcome", run?.outcome()), fact("Started", run?.date("startedAt", "recordedAt", "occurredAt")),
        fact("Duration", duration(run?.count("durationMs"))),
        fact("Coverage", response.record("coverage")?.known("state", "full" to "Full", "partial" to "Partial",
            "complete" to "Complete", "missing" to "Missing")),
    )
    fun counts(title: String, items: List<JSONObject>) = items.takeIf { it.isNotEmpty() }?.let {
        InfoGroup(title, it.groupingBy { row -> row.outcome() ?: "Unspecified" }.eachCount().map { (label, n) ->
            InfoRow(label, value = n.toString())
        })
    }
    val dc = response.cursor("nextDecisionCursor")?.takeUnless { it == request.decisionCursor }
    val ec = response.cursor("nextExecutionCursor")?.takeUnless { it == request.executionCursor }
    val more = group("Continue",
        dc?.let { InfoRow("More decisions", target = InfoRequest.Run(request.run, it, request.executionCursor)) },
        ec?.let { InfoRow("More executions", target = InfoRequest.Run(request.run, request.decisionCursor, it)) },
    )
    return InfoPage(groups = listOfNotNull(summary, counts("Decisions", decisions),
        counts("Executions", executions), more), empty = "No run details were reported.")
}

internal suspend fun InfoReader.artifactList(request: InfoRequest.Files): InfoPage {
    val key = request.session
    requireInfo(wireId(key) != null && key.startsWith("agent:$profile:") && key.length > profile.length + 7,
        InfoProblem.Access)
    val params = agent().put("sessionKey", key)
    if (request.images) {
        params.put("type", "image").put("limit", 4)
        request.cursor?.let { params.put("cursor", it) }
    }
    val response = read(InfoRead.Artifacts, params)
    requireInfo(!response.has("sessionKey") || response.opt("sessionKey") == key, InfoProblem.Access)
    val rows = response.requireArray("artifacts").objects(if (request.images) 4 else 200).mapIndexedNotNull { i, row ->
        if (!row.matchesAgent(profile) || (row.has("sessionKey") && row.opt("sessionKey") != key)) {
            return@mapIndexedNotNull null
        }
        val type = row.known("type", "image" to "Picture", "audio" to "Audio", "video" to "Video",
            "document" to "Document", "text" to "Text") ?: "File"
        if (request.images && type != "Picture") return@mapIndexedNotNull null
        InfoRow(row.label("title") ?: "$type ${i + 1}", joined(type, row.date("createdAt", "updatedAt")),
            byteSize(row.count("sizeBytes")), category = type)
    }
    val next = response.cursor()?.takeIf { request.images && it != request.cursor }
    val more = next?.let { InfoRow("Older pictures", target = InfoRequest.Files(key, true, it)) }
    return InfoPage(
        groups = listOfNotNull(rows.takeIf { it.isNotEmpty() }?.let { InfoGroup("File metadata", it) },
            group("History", more)),
        empty = "No matching artifacts were reported.", filterLabel = "Filter artifacts",
    )
}

internal suspend fun InfoReader.taskSuggestions(): InfoPage {
    val suggestions = read(InfoRead.Suggestions).requireArray("suggestions").objects(100)
    val rows = suggestions.filter { it.matchesAgent(profile) }.mapIndexed { i, item ->
        val title = item.label("title") ?: "Suggestion ${i + 1}"
        val summary = item.prose("tldr", limit = 500)
        val time = item.date("createdAt", "createdAtMs")
        InfoRow(title, time, target = summary?.let { localPage(group("Summary", InfoRow(it))) })
    }
    return InfoPage(
        groups = if (rows.isEmpty()) emptyList() else listOf(InfoGroup("Suggested tasks", rows)),
        notices = if (rows.isEmpty()) emptyList() else listOf("Suggestions are read-only. No tasks will start here."),
        empty = "No suggestions were reported.", filterLabel = "Filter suggestions",
    )
}
