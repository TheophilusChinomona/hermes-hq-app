package com.hqbot.android.clawimport

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import org.json.JSONArray
import org.json.JSONObject

internal fun quantity(number: Number, unit: String, plural: String = unit + "s"): String =
    "$number " + if (number.toLong() == 1L) unit else plural

internal data class Dates(val from: LocalDate? = null, val to: LocalDate? = null) {
    val valid: Boolean get() = (from == null || to == null || !from.isAfter(to)) &&
        listOfNotNull(from, to).all { it.year in 1..9999 }

    fun describe(): String {
        val format = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)
        return when {
            from != null && to != null -> "${from.format(format)} – ${to.format(format)}"
            from != null -> "From ${from.format(format)}"
            to != null -> "Through ${to.format(format)}"
            else -> "All available dates"
        }
    }

    fun params(agent: String): JSONObject {
        requireImport(valid, Problem.Dates)
        return agentParams(agent).put("limitDays", BATCH_DAYS).apply {
            if (from != null) put("from", from.toString())
            if (to != null) put("to", to.toString())
        }
    }
}

internal data class CandidateDay(val day: LocalDate, val candidates: Int?, val samples: List<String>)
internal data class SessionPreview(
    val days: Int?,
    val candidates: Int?,
    val staged: Int?,
    val truncated: Boolean,
    val perDay: List<CandidateDay>,
    val details: List<String>,
    val stamp: String,
) {
    val summary: String get() = listOfNotNull(
        candidates?.let { quantity(it, "candidate") }, days?.let { quantity(it, "day") },
    ).joinToString(" · ")
}

private fun JSONObject.day(dates: Dates): LocalDate {
    val date = try {
        LocalDate.parse(wire("day") ?: throw ImportFailure(Problem.Incomplete))
    } catch (_: java.time.format.DateTimeParseException) {
        throw ImportFailure(Problem.Incomplete)
    }
    requireImport((dates.from == null || !date.isBefore(dates.from)) &&
        (dates.to == null || !date.isAfter(dates.to)), Problem.Target)
    return date
}

internal fun parsePreview(raw: JSONObject, dates: Dates): SessionPreview {
    val entries = raw.rows("perDay", BATCH_DAYS).map {
        CandidateDay(it.day(dates), it.count("candidateCount"), it.strings("sample", 3))
    }
    val totals = raw.rows("agents", 1).singleOrNull() ?: raw
    val facts = listOfNotNull(
        totals.count("sessions")?.let { quantity(it, "session") },
        totals.count("eligible")?.let { "$it eligible" },
        totals.count("alreadyIndexed")?.let { "$it already indexed" },
        totals.count("estimatedEntries")?.let { quantity(it, "estimated entry", "estimated entries") },
    )
    val candidates = raw.count("candidates")
    // An older totals-only response remains useful to read, but can't authorize a backfill.
    requireImport(candidates != null || raw.has("perDay") || facts.isNotEmpty())
    return SessionPreview(raw.count("days") ?: entries.size.takeIf { it > 0 }, candidates, raw.count("staged"),
        raw.flag("truncated") == true, entries, facts, revision(raw.opt("perDay")))
}

internal enum class RunStatus {
    Sending, Complete, Issues, Stopped, Unknown,
}

internal data class Progress(
    val batches: Int = 0,
    val dates: Set<LocalDate> = emptySet(),
    val unlistedDays: Long = 0,
    val candidates: Long = 0,
    val staged: Long = 0,
) {
    val days: Long get() = maxOf(unlistedDays, dates.size.toLong())
}

internal data class Removal(val diary: Int, val staged: Int)

internal data class ImportRun(
    val review: Review,
    val status: RunStatus = RunStatus.Sending,
    val report: ImportReport? = null,
    val progress: Progress = Progress(),
    val removal: Removal? = null,
    val message: String? = null,
) {
    // OpenClaw owns the cursor. Calls keep the exact reviewed parameters, with no local
    // offset or cursor. Only an acknowledged advance allows a subsequent batch.
    fun batch(raw: JSONObject, range: Dates): ImportRun {
        val candidates = raw.count("candidates") ?: throw ImportFailure(Problem.Incomplete)
        val staged = raw.count("staged") ?: if (candidates == 0) 0 else throw ImportFailure(Problem.Incomplete)
        val days = raw.rows("perDay", BATCH_DAYS).map { it.day(range) }
        val fallback = if (days.isEmpty()) raw.count("days") ?: 0 else 0
        val next = Progress(progress.batches + 1, progress.dates + days,
            progress.unlistedDays + fallback, progress.candidates + candidates, progress.staged + staged)
        val cursor = raw.optJSONObject("cursor")
        val advanced = cursor?.flag("advanced") == true
        val exhausted = cursor?.flag("exhausted") == true
        val result = copy(progress = next)
        return when {
            candidates > 0 && !advanced -> result.copy(status = RunStatus.Issues,
                message = "The gateway didn’t advance the backfill. Check the destination before continuing.")
            exhausted -> result.copy(status = RunStatus.Complete)
            candidates == 0 -> result.copy(status = RunStatus.Issues,
                message = "The gateway found no candidates but didn’t confirm the end of the range.")
            next.batches >= MAX_BATCHES -> result.copy(status = RunStatus.Stopped,
                message = "Stopped at 100 batches. Preview the remaining sessions before continuing.")
            else -> result
        }
    }
}

internal fun parseRemoval(raw: JSONObject) = Removal(
    raw.count("removedDiaryEntries") ?: throw ImportFailure(Problem.Incomplete),
    raw.count("removedStagedEntries") ?: throw ImportFailure(Problem.Incomplete),
)

// Only a reviewed destination is a candidate for a workspace read. A source path,
// recovery file, report folder or a bare relativePath can never become a request.
private val pathPart = Regex("""[\p{L}\p{N}][\p{L}\p{N} _.-]{0,95}""")
private val unsafePath = Regex(
    """(?i)(?:^|[/_. -])(?:env|credentials?|passwords?|keys?|secrets?|tokens?|sessions?|auth|logs?)(?:[/_. -]|$)""",
)

internal fun memoryPath(target: String?, workspace: String?): String? {
    if (target == null) return null
    val prefix = workspace?.trimEnd('/')?.plus("/")
    val path = if (prefix != null && target.startsWith(prefix)) target.removePrefix(prefix) else target
    if (path.length !in 1..256 || visible(path) != path || path.contains("..") || unsafePath.containsMatchIn(path))
        return null
    val parts = path.split('/')
    if (parts.size > 12 || parts.any { !pathPart.matches(it) || it != it.trim() || it.endsWith('.') }) return null
    return path.takeIf { it == "MEMORY.md" || it.startsWith("memory/") && it.endsWith(".md", true) }
}

internal fun checkFile(raw: JSONObject, path: String) {
    val file = if (raw.has("file")) raw.optJSONObject("file") ?: throw ImportFailure(Problem.Missing) else raw
    requireImport(raw.text("status") != "not_found" && file.text("status") != "not_found" &&
        raw.flag("missing") != true && file.flag("missing") != true &&
        (!raw.has("path") || raw.opt("path") == path) && (!file.has("path") || file.opt("path") == path) &&
        file.opt("content") is String, Problem.Missing)
}

internal data class MemoryHit(val label: String, val excerpt: String?, val line: Int?)
internal data class MemoryMatches(val hits: List<MemoryHit>, val partial: Boolean)

internal fun searchParams(agent: String, input: String, modern: Boolean): JSONObject {
    val query = visible(input, 256) ?: throw ImportFailure(Problem.Search)
    return agentParams(agent).put("query", query).put("maxResults", 30).apply {
        if (modern) put("version", 2).put("sources", JSONArray().put("memory"))
    }
}

internal fun parseMatches(raw: JSONObject): MemoryMatches {
    val hits = raw.rows(if (raw.has("hits")) "hits" else "results", 30, required = true)
    val matches = hits.mapNotNull { row ->
        val path = memoryPath(row.wire("path"), null)
        if (row.has("source") && row.opt("source") != "memory" ||
            !row.isNull("sessionId") || !row.isNull("sessionKey") || row.flag("stale") == true ||
            row.has("path") && path == null) return@mapNotNull null
        val reference = row.optJSONObject("reference")
        if (row.opt("source") != "memory" && path == null && reference == null) return@mapNotNull null
        val citation = row.optJSONArray("citations")?.optJSONObject(0)
        val name = path ?: row.text("title") ?: citation?.text("label") ?: reference?.text("id")
            ?: "Memory match"
        MemoryHit(name, row.text("excerpt") ?: row.text("snippet"),
            (row.count("startLine") ?: citation?.count("startLine"))?.takeIf { it > 0 })
    }
    return MemoryMatches(matches, raw.flag("truncated") == true || raw.text("coverage") == "partial" ||
        matches.size < hits.size)
}
