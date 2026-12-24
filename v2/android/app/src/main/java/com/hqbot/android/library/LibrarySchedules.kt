package com.hqbot.android.library

import org.json.JSONObject

private val safeJobId = Regex("""[a-zA-Z0-9_.-]{1,150}""")
internal fun validJobId(id: String) = id !in setOf(".", "..") && safeJobId.matches(id)

internal data class TileJob(
    val profile: String, val id: String, val name: String, val schedule: String, val status: String,
    val next: Long, val model: String, val paused: Boolean, val editable: Boolean, val signature: String,
    val suggested: Boolean
)

internal data class TileRun(val title: String, val status: String, val time: Long)

internal const val JOB_CHANGED = "This job changed. Refresh updates before trying again."

internal fun JSONObject.jobOwnerMatches(bot: String) = belongsTo(bot) &&
    (isNull("owner") || opt("owner") == "" || opt("owner") == bot)

internal fun scheduleRows(pin: TilePin, reply: JSONObject): List<TileJob> {
    val key = if (reply.has("jobs")) "jobs" else "items"
    check(reply.optJSONArray(key) != null) { "Scheduled jobs are unavailable." }
    val rows = reply.items(key).filter { it.jobOwnerMatches(pin.profile) }
    val jobs = rows.mapNotNull { row ->
        val id = row.word("id").ifBlank { row.word("job_id") }
        if (!validJobId(id)) return@mapNotNull null
        val name = safeLabel(row.text("name")).take(160).ifBlank { id }
        val schedule = row.optJSONObject("schedule")
        val frequency = safeLabel(row.text("schedule_display").ifBlank { schedule?.text("display").orEmpty() }
            .ifBlank { schedule?.text("expr").orEmpty() }.ifBlank { row.text("schedule") }).take(100)
        val state = row.text("state").lowercase()
        val paused = row.opt("enabled") == false || state == "paused"
        val model = safeLabel(row.text("model")).take(90)
        val knownOwner = pin.profile == "default" || listOf("owner", "profile", "profile_name").any { row.text(it) == pin.profile }
        val editable = knownOwner && state !in setOf("completed", "deleted", "expired") &&
            listOf(row, reply).none { it.optBoolean("read_only") || it.optBoolean("readOnly") || it.opt("can_write") == false }
        val config = listOf("name", "prompt", "script", "no_agent", "deliver", "origin", "schedule", "schedule_display",
            "model", "provider", "enabled", "state", "oc_config_revision").map { row.opt(it) }
        val signature = fingerprint(pin.profile, id, jsonArray(config).toString())
        val suggested = pin.jobId.isEmpty() && listOf("name", "prompt", "script").any { row.text(it).contains(pin.value) }
        TileJob(pin.profile, id, name, frequency, Dashboards.jobStatus(row, System.currentTimeMillis()),
            millis(row.opt("next_run_at")), model, paused, editable, signature, suggested)
    }
    check(jobs.map { it.id }.distinct().size == jobs.size) { "HQ couldn’t distinguish jobs with the same ID." }
    return jobs.sortedWith(compareByDescending<TileJob> { it.id == pin.jobId }.thenByDescending { it.suggested }
        .thenBy { it.name.lowercase() })
}

internal suspend fun LibraryClient.tileJobs(pin: TilePin): List<TileJob> {
    check(pin.kind == "file" && pin.file != null && pin.live == null && (pin.isDocument || pin.jobId.isNotBlank()))
    return scheduleRows(pin, read("/api/cron/jobs", pin.profile))
}

internal suspend fun LibraryClient.jobRuns(job: TileJob): List<TileRun> {
    require(validJobId(job.id))
    val reply = read("/api/cron/jobs/${encoded(job.id)}/runs?limit=20", job.profile)
    val key = if (reply.has("runs")) "runs" else "items"
    check(reply.optJSONArray(key) != null) { "Run history is unavailable." }
    return reply.items(key).filter { row ->
        row.jobOwnerMatches(job.profile) && (row.isNull("job_id") || row.word("job_id") == job.id)
    }.take(20).map { row ->
        val status = if (row.optBoolean("is_active")) "Running" else safeLabel(row.text("status").ifBlank { row.text("oc_status") })
        val title = safeLabel(row.text("title")).take(160).ifBlank { job.name }
        TileRun(title, status, listOf("started_at", "oc_run_at_ms", "last_active").map { millis(row.opt(it)) }
            .firstOrNull { it > 0 } ?: 0)
    }
}

internal suspend fun LibraryClient.verifyJob(pin: TilePin, expected: TileJob): TileJob {
    check(expected.profile == pin.profile && validJobId(expected.id)) { JOB_CHANGED }
    val current = tileJobs(pin).singleOrNull { it.id == expected.id } ?: error(JOB_CHANGED)
    check(current.signature == expected.signature) { JOB_CHANGED }
    return current
}
