package com.hqbot.android.clawinfo

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import org.json.JSONObject

internal data class UsageNumbers(
    val input: Long? = null,
    val output: Long? = null,
    val cacheRead: Long? = null,
    val cacheWrite: Long? = null,
    val total: Long? = null,
    val cost: Double? = null,
    val messages: Long? = null,
    val tools: Long? = null,
    val errors: Long? = null,
) {
    val tokens: Long? get() = total ?: sumKnown(listOf(input, output, cacheRead, cacheWrite))

    /** Join the two descriptions of the same day or period without adding overlapping totals. */
    fun fill(other: UsageNumbers) = UsageNumbers(
        input ?: other.input, output ?: other.output, cacheRead ?: other.cacheRead, cacheWrite ?: other.cacheWrite,
        total ?: other.total, cost ?: other.cost, messages ?: other.messages, tools ?: other.tools, errors ?: other.errors,
    )

    fun details(): List<InfoRow> = listOfNotNull(
        fact("Tokens", tokens?.let(::number)), fact("Input", input?.let(::number)),
        fact("Output", output?.let(::number)), fact("Cache read", cacheRead?.let(::number)),
        fact("Cache written", cacheWrite?.let(::number)), fact("Estimated cost", dollars(cost)),
        fact("Messages", messages?.let(::number)), fact("Tool calls", tools?.let(::number)),
        fact("Errors", errors?.let(::number)),
    )

    companion object {
        fun parse(row: JSONObject?): UsageNumbers {
            if (row == null || row.isPrivateInfo()) return UsageNumbers()
            val counts = row.record("messageCounts")
            return UsageNumbers(
                row.count("input", "inputTokens"), row.count("output", "outputTokens"),
                row.count("cacheRead", "cacheReadTokens"), row.count("cacheWrite", "cacheWriteTokens"),
                row.count("totalTokens", "tokens"), row.amount("totalCost", "cost"),
                row.count("messages") ?: counts?.count("total"),
                row.count("toolCalls") ?: row.record("toolUsage")?.count("totalCalls"),
                row.count("errors") ?: counts?.count("errors"),
            )
        }

        /** Derive only metrics that every session reported. Missing prices and pending rows stay unknown. */
        fun completeSum(rows: List<UsageNumbers>): UsageNumbers {
            if (rows.isEmpty()) return UsageNumbers()
            fun total(field: (UsageNumbers) -> Long?): Long? = sumKnown(rows.map(field).let { values ->
                if (values.any { it == null }) emptyList() else values
            })
            val cost = if (rows.all { it.cost != null }) rows.sumOf { it.cost ?: 0.0 }.takeIf { it.isFinite() }
                else null
            return UsageNumbers(
                total { it.input }, total { it.output }, total { it.cacheRead }, total { it.cacheWrite },
                total { it.tokens }, cost, total { it.messages }, total { it.tools }, total { it.errors },
            )
        }

        fun sum(rows: List<UsageNumbers>): UsageNumbers {
            val prices = rows.mapNotNull { it.cost }
            return UsageNumbers(
                sumKnown(rows.map { it.input }), sumKnown(rows.map { it.output }),
                sumKnown(rows.map { it.cacheRead }), sumKnown(rows.map { it.cacheWrite }),
                sumKnown(rows.map { it.tokens }), prices.takeIf { it.isNotEmpty() }?.sum()?.takeIf { it.isFinite() },
                sumKnown(rows.map { it.messages }), sumKnown(rows.map { it.tools }), sumKnown(rows.map { it.errors }),
            )
        }
    }
}

internal fun usageParams(
    profile: String,
    options: InfoOptions,
    now: Instant,
    deviceZone: ZoneId,
): JSONObject {
    val zone = if (options.utc) ZoneOffset.UTC else deviceZone
    val params = fields("agentId" to profile, "limit" to 1000, "mode" to if (options.utc) "utc" else "specific",
        "timeZone" to deviceZone.id.takeUnless { options.utc })
    when (options.report) {
        ReportPeriod.Today -> {
            val today = now.atZone(zone).toLocalDate().toString()
            params.put("startDate", today).put("endDate", today)
        }
        ReportPeriod.Custom -> {
            val start = options.start ?: throw InfoFailure(InfoProblem.Params)
            val end = options.end ?: throw InfoFailure(InfoProblem.Params)
            requireInfo(!start.isAfter(end), InfoProblem.Params)
            params.put("startDate", start.toString()).put("endDate", end.toString())
        }
        else -> params.put("range", options.report.wire)
    }
    return params
}

internal class ProviderReport(val groups: List<InfoGroup>, val notices: List<String>)

private fun JSONObject.usageName(vararg keys: String, limit: Int = 50): String? =
    label(*keys, limit = limit)?.takeIf { it.matches(Regex("""[\p{L}\p{N}][\p{L}\p{N} ._+()/-]*""")) &&
        !it.contains("..") && it.count { ch -> ch == '/' } < 2 }

internal fun providerReport(reply: JSONObject, now: Long): ProviderReport {
    val refreshing = reply.flag("refreshing") == true
    val providers = reply.array("providers")
    requireInfo(providers != null || refreshing)
    val groups = mutableListOf<InfoGroup>()
    val seen = mutableMapOf<String, Int>()
    val items = providers?.objects(100).orEmpty()
    // A displayName may identify an account. Use the provider slug and number duplicate logins.
    val names = items.map { it.usageName("provider") ?: "Provider" }
    val frequencies = names.groupingBy { it.lowercase() }.eachCount()
    for ((index, provider) in items.withIndex()) {
        val name = names[index]
        val key = name.lowercase()
        val ordinal = (seen[key] ?: 0) + 1
        seen[key] = ordinal
        val title = if ((frequencies[key] ?: 0) > 1) "$name · Login $ordinal" else name
        val rows = mutableListOf<InfoRow>()
        provider.usageName("plan", limit = 40)?.let { rows += InfoRow("Plan", value = it) }
        if (!provider.isNull("error")) rows += InfoRow("The provider couldn’t report all allowances.")
        provider.rows("windows", max = 30).forEachIndexed { i, window ->
            val used = window.amount("usedPercent") ?: return@forEachIndexed
            val reset = window.stamp("resetAt", "resetAtMs")
            val hasReset = !window.isNull("resetAt") || !window.isNull("resetAtMs")
            if (hasReset && (reset == null || reset <= now)) return@forEachIndexed
            val left = (100.0 - used).coerceIn(0.0, 100.0)
            val label = window.usageName("label", limit = 32) ?: "Window ${i + 1}"
            val remaining = when {
                left > 0 && left < 0.01 -> "<0.01%"
                left < 100 && left > 99.99 -> ">99.99%"
                else -> "${decimal(left)}%"
            }
            rows += InfoRow(label, timestamp(reset)?.let { "Resets $it" }, "$remaining left",
                fraction = (left / 100).toFloat(), expires = reset)
        }
        if (rows.isNotEmpty()) groups += InfoGroup(title, rows)
    }
    val notes = listOfNotNull(
        if (refreshing) "Provider usage is updating. Refresh again shortly." else null,
        if (!refreshing && groups.isEmpty()) "No current provider allowances were reported." else null,
        if (groups.isNotEmpty()) reply.date("updatedAt")?.let { "Gateway allowances updated $it" }
            ?: "Provider allowances apply to the gateway." else null,
    )
    return ProviderReport(groups, notes)
}

private class Report(
    val totals: UsageNumbers,
    val days: Map<LocalDate, UsageNumbers>,
    val sessions: List<InfoRow> = emptyList(),
    val sessionCount: Long? = null,
    val breakdowns: List<InfoRow> = emptyList(),
    val extra: List<InfoRow> = emptyList(),
    val notes: List<String> = emptyList(),
)

private fun daily(rows: List<JSONObject>, profile: String): Map<LocalDate, UsageNumbers> {
    val result = mutableMapOf<LocalDate, UsageNumbers>()
    for (row in rows) {
        if (!row.matchesAgent(profile)) continue
        val date = day(row.rawText("date")) ?: continue
        val numbers = UsageNumbers.parse(row)
        result[date] = result[date]?.fill(numbers) ?: numbers
    }
    return result
}

private fun mergeDays(
    preferred: Map<LocalDate, UsageNumbers>,
    secondary: Map<LocalDate, UsageNumbers>,
): Map<LocalDate, UsageNumbers> = (preferred.keys + secondary.keys).sorted().associateWith { date ->
    (preferred[date] ?: UsageNumbers()).fill(secondary[date] ?: UsageNumbers())
}

private fun dailyDetails(days: Map<LocalDate, UsageNumbers>): InfoGroup? {
    val rows = days.entries.sortedByDescending { it.key }.mapNotNull { (date, values) ->
        val detail = values.details().takeIf { it.isNotEmpty() } ?: return@mapNotNull null
        val label = dateLabel(date)
        InfoRow(label, joined(countLabel(values.tokens, "token"), countLabel(values.messages, "message")),
            dollars(values.cost), target = localPage(InfoGroup(label, detail)))
    }
    return if (rows.isEmpty()) null else InfoGroup("Daily usage", rows)
}

private fun ranks(vararg pairs: Pair<InfoSort, Number?>): Map<InfoSort, Double> =
    pairs.mapNotNull { (key, n) -> n?.let { key to it.toDouble() } }.toMap()

private fun usageSession(row: JSONObject, profile: String, index: Int): InfoRow? {
    val key = sessionKey(row, profile) ?: return null
    val usage = row.record("usage")?.takeIf { it.matchesAgent(profile) }
    val pending = row.flag("computing") == true
    val title = sessionTitle(row, key, index)
    val numbers = UsageNumbers.parse(usage)
    val provider = row.usageName("modelProvider", "provider")
    val model = row.usageName("model")
    val last = usage?.stamp("lastActivity") ?: row.stamp("updatedAt")
    val detail = group("Session",
        fact("Provider", provider), fact("Model", model), fact("Channel", row.usageName("channel")),
        fact("First active", usage?.date("firstActivity")), fact("Last active", timestamp(last)),
        fact("Duration", duration(usage?.count("durationMs"))),
        if (pending) InfoRow("Usage is still being calculated.") else null,
    )
    val days = mergeDays(daily(usage?.rows("dailyBreakdown", max = 366).orEmpty(), profile),
        daily(usage?.rows("dailyMessageCounts", max = 366).orEmpty(), profile))
    val summary = numbers.details().takeIf { it.isNotEmpty() }?.let { InfoGroup("Usage", it) }
    val content = listOfNotNull(detail, summary, dailyDetails(days))
    return InfoRow(title, joined(provider, model, countLabel(numbers.tokens, "token")),
        if (pending) "Calculating" else dollars(numbers.cost), category = provider,
        target = if (content.isEmpty()) null else InfoRequest.Local(InfoPage(groups = content)),
        ranks = ranks(InfoSort.Recent to last, InfoSort.Tokens to numbers.tokens,
            InfoSort.Cost to numbers.cost, InfoSort.Messages to numbers.messages, InfoSort.Errors to numbers.errors))
}

private fun usageBreakdown(
    label: String,
    field: String,
    source: List<JSONObject>,
    profile: String,
): InfoRow? {
    val combined = linkedMapOf<String, MutableList<Pair<UsageNumbers, Long?>>>()
    for (row in source) {
        if (!row.matchesAgent(profile)) continue
        val name = row.usageName(field, if (field == "model") "modelId" else "name") ?: continue
        val group = if (field == "model") joined(row.usageName("provider"), name) ?: name else name
        val values = UsageNumbers.parse(row.record("totals")).fill(UsageNumbers.parse(row))
        val count = row.count("count", "sessions") ?: row.record("totals")?.count("count")
        combined.getOrPut(group) { mutableListOf() }.add(values to count)
    }
    val rows = combined.mapNotNull { (name, occurrences) ->
        val values = UsageNumbers.sum(occurrences.map { it.first })
        val count = sumKnown(occurrences.map { it.second })
        val detail = values.details() + listOfNotNull(fact("Count", count?.let(::number)))
        if (detail.isEmpty()) return@mapNotNull null
        InfoRow(name, joined(countLabel(values.tokens, "token"), count?.let { "Count · ${number(it)}" }),
            dollars(values.cost), target = localPage(InfoGroup(name, detail)),
            ranks = ranks(InfoSort.Tokens to values.tokens, InfoSort.Cost to values.cost))
    }.sortedByDescending { it.ranks[InfoSort.Tokens] }
    return if (rows.isEmpty()) null else InfoRow(label, value = number(rows.size.toLong()),
        target = InfoRequest.Local(InfoPage(groups = listOf(InfoGroup(label, rows)), filterLabel = "Filter results")))
}

private fun projectReport(reply: JSONObject, profile: String): Report {
    val aggregates = reply.record("aggregates")
    val totals = reply.record("totals")
    requireInfo(listOfNotNull(aggregates, totals).all { it.matchesAgent(profile) }, InfoProblem.Access)
    val rawSessions = reply.array("sessions")
    val cache = reply.record("cacheStatus") ?: aggregates?.record("cacheStatus")
    requireInfo(aggregates != null || totals != null || rawSessions != null || cache != null ||
        reply.array("costDaily", "daily") != null || reply.has("startDate"))
    val messages = aggregates?.record("messages")
    val tools = aggregates?.record("tools")
    val latency = aggregates?.record("latency")
    val days = mergeDays(
        daily((reply.array("costDaily") ?: aggregates?.array("costDaily"))?.objects(1500).orEmpty(), profile),
        daily((aggregates?.array("daily") ?: reply.array("daily"))?.objects(1500).orEmpty(), profile),
    )
    val summary = UsageNumbers.parse(totals).fill(UsageNumbers(
        messages = messages?.count("total"), tools = tools?.count("totalCalls") ?: messages?.count("toolCalls"),
        errors = messages?.count("errors"),
    ))
    val extra = listOfNotNull(
        fact("User messages", messages?.count("user")?.let(::number)),
        fact("Bot messages", messages?.count("assistant")?.let(::number)),
        fact("Unique tools", tools?.count("uniqueTools")?.let(::number)),
        fact("Average response time", duration(latency?.count("avgMs"))),
        fact("Response time · p95", duration(latency?.count("p95Ms"))),
    )
    val models = aggregates?.rows("byModel", max = 1000).orEmpty().ifEmpty {
        aggregates?.rows("modelDaily", max = 1500).orEmpty()
    }
    val toolRows = tools?.rows("tools", max = 100)?.mapNotNull { item ->
        val name = item.usageName("name") ?: return@mapNotNull null
        val n = item.count("count") ?: return@mapNotNull null
        InfoRow(name, value = countLabel(n, "call"))
    }.orEmpty()
    val lists = listOfNotNull(
        usageBreakdown("By provider", "provider", aggregates?.rows("byProvider").orEmpty(), profile),
        usageBreakdown("By model", "model", models, profile),
        usageBreakdown("By channel", "channel", aggregates?.rows("byChannel").orEmpty(), profile),
        if (toolRows.isEmpty()) null else InfoRow("By tool", value = toolRows.size.toString(),
            target = localPage(InfoGroup("Tool calls", toolRows))),
    )
    val seen = mutableSetOf<String>()
    val sessionItems = rawSessions?.objects(1000).orEmpty()
    val sessions = sessionItems.mapIndexedNotNull { i, row ->
        val key = sessionKey(row, profile) ?: return@mapIndexedNotNull null
        if (!seen.add(key)) return@mapIndexedNotNull null
        usageSession(row, profile, i)
    }.sortedByDescending { it.ranks[InfoSort.Recent] }
    val count = aggregates?.count("sessionCount") ?: if (rawSessions != null) sessions.size.toLong() else null
    val pending = cache?.rawText("status") in setOf("stale", "partial", "warming", "paused") ||
        (cache?.count("pendingFiles") ?: 0) > 0 ||
        listOf("stale", "partial", "warming", "paused").any { cache?.flag(it) == true } ||
        sessionItems.any { it.flag("computing") == true }
    val limited = reply.flag("sessionsLimitReached") == true || reply.flag("truncated") == true ||
        (rawSessions?.length() ?: 0) >= 1000
    val fullSessions = !pending && !limited && sessions.isNotEmpty() &&
        sessions.size == rawSessions?.length() && sessions.size.toLong() == count &&
        sessionItems.all { it.record("usage")?.matchesAgent(profile) == true }
    val measured = if (fullSessions) {
        val fromSessions = UsageNumbers.completeSum(sessionItems.map { UsageNumbers.parse(it.record("usage")) })
        summary.fill(fromSessions).copy(total = summary.tokens ?: fromSessions.tokens)
    } else summary
    val notes = listOfNotNull(
        if (pending) "Usage is still being calculated. Refresh for updated totals." else null,
        if (limited) "The report includes up to 1,000 session rows." else null,
        if ((reply.array("costDaily")?.length() ?: 0) > 1500 || (aggregates?.array("daily")?.length() ?: 0) > 1500)
            "The daily list shows up to 1,500 days." else null,
    )
    return Report(measured, days, sessions, count, lists, extra, notes)
}

private fun projectCosts(reply: JSONObject, profile: String): Report {
    val totals = reply.record("totals")
    val rows = reply.array("daily", "costDaily")
    requireInfo(totals != null || rows != null)
    requireInfo(totals == null || totals.matchesAgent(profile), InfoProblem.Access)
    return Report(UsageNumbers.parse(totals), daily(rows?.objects(366).orEmpty(), profile))
}

internal suspend fun InfoReader.usageReport(
    options: InfoOptions,
    now: Instant = Instant.now(),
    zone: ZoneId = ZoneId.systemDefault(),
): InfoPage {
    val params = usageParams(profile, options, now, zone)
    val providers = optional(InfoRead.ProviderUsage) { providerReport(it, now.toEpochMilli()) }
    val report = optional(InfoRead.Usage, params) { projectReport(it, profile) }
    // usage.cost accepts days, not arbitrary dates or an IANA timezone. Avoid mixing
    // differently bounded periods with UTC reports or a custom selection.
    val costs = options.report.days?.takeUnless { options.utc }?.let { days ->
        optional(InfoRead.Cost, agent().put("days", days)) { projectCosts(it, profile) }
    }
    val days = mergeDays(report?.days.orEmpty(), costs?.days.orEmpty())
    val totals = (report?.totals ?: UsageNumbers()).fill(costs?.totals ?: UsageNumbers())
    val derived = UsageNumbers.sum(days.values.toList())
    val complete = totals.fill(derived).copy(total = totals.tokens ?: derived.tokens)
    val stats = listOfNotNull(
        stat("Tokens", complete.tokens), stat("Estimated cost", dollars(complete.cost)),
        stat("Sessions", report?.sessionCount), stat("Messages", complete.messages),
        stat("Tool calls", complete.tools), stat("Errors", complete.errors),
    )
    val tokenRows = listOfNotNull(
        fact("Input", complete.input?.let(::number)), fact("Output", complete.output?.let(::number)),
        fact("Cache read", complete.cacheRead?.let(::number)), fact("Cache written", complete.cacheWrite?.let(::number)),
    )
    val rows = mutableListOf<InfoRow>()
    val daily = dailyDetails(days)
    if (daily != null) rows += InfoRow("Daily usage", value = countLabel(daily.rows.size.toLong(), "day"),
        target = InfoRequest.Local(InfoPage(groups = listOf(daily), filterLabel = "Filter days")))
    rows += report?.breakdowns.orEmpty()
    if (report != null && report.sessions.isNotEmpty()) {
        rows += InfoRow("Sessions", value = number(report.sessions.size.toLong()),
            target = InfoRequest.Local(InfoPage(groups = listOf(InfoGroup("Sessions", report.sessions)),
                filterLabel = "Filter sessions")))
    }
    val parts = listOfNotNull(
        tokenRows.takeIf { it.isNotEmpty() }?.let { InfoGroup("Tokens", it) },
        report?.extra?.takeIf { it.isNotEmpty() }?.let { InfoGroup("Messages & timing", it) },
        rows.takeIf { it.isNotEmpty() }?.let { InfoGroup("Breakdown", it) },
    )
    val points = days.mapNotNull { (date, value) -> value.tokens?.let { InfoPoint(dateLabel(date), it) } }
    val notes = providers?.notices.orEmpty() + report?.notes.orEmpty() + listOfNotNull(
        if (report == null && costs != null) "Totals come from the gateway’s cost report." else null,
        if (report != null && costs == null && complete.cost == null) "No cost estimate was reported." else null,
    )
    return InfoPage(
        groups = providers?.groups.orEmpty() + parts,
        stats = stats,
        series = if (points.size >= 2) InfoSeries("Tokens per day", points) else null,
        notices = notes, empty = "No usage figures are available for this period.",
    )
}
