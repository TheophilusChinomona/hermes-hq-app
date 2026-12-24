package com.hqbot.android.tileschedule

import com.hqbot.android.library.TilePin
import com.hqbot.android.library.fingerprint
import com.hqbot.android.library.items
import com.hqbot.android.library.jobOwnerMatches
import com.hqbot.android.library.json
import com.hqbot.android.library.jsonArray
import com.hqbot.android.library.millis
import com.hqbot.android.library.scheduleRows
import com.hqbot.android.library.text
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject

internal fun JSONObject.successful(): Boolean =
    listOf("ok", "success").all { isNull(it) || opt(it) == true } &&
        (isNull("error") || opt("error") == "" || opt("error") == false) &&
        (isNull("confirm_required") || opt("confirm_required") == false)

private fun JSONObject.off(key: String) = isNull(key) || opt(key) == false
internal fun JSONObject.permits(key: String) = isNull(key) || opt(key) == true
internal fun JSONObject.writable() = off("read_only") && off("readOnly") && permits("can_write") && permits("writable")
internal fun JSONObject.ready() = permits("ready") && permits("available") &&
    permits("scheduler_ready") && permits("scheduler_enabled") && off("offline")

private fun JSONObject.hasValue(key: String): Boolean {
    if (isNull(key)) return false
    return when (val value = opt(key)) {
        is JSONArray -> value.length() != 0
        is String -> value.isNotBlank()
        false -> false
        else -> true
    }
}

// JSONObject field order is not stable. Include the entire definition, revision and run state,
// including private fields, in the comparison without retaining them in the displayed projection.
internal fun wireStamp(value: JSONObject): String {
    fun sorted(input: Any?, depth: Int): Any {
        verify(depth <= 40, UNAVAILABLE)
        return when (input) {
            is JSONObject -> JSONObject().apply {
                input.keys().asSequence().sorted().forEach { key -> put(key, sorted(input.opt(key), depth + 1)) }
            }
            is JSONArray -> JSONArray().apply {
                for (i in 0 until input.length()) put(sorted(input.opt(i), depth + 1))
            }
            else -> input ?: JSONObject.NULL
        }
    }
    return fingerprint(sorted(value, 0).toString())
}

private val failedStates = setOf("error", "failed", "fail", "failure", "timed_out", "timeout")
private val activeStates = setOf("claimed", "running", "queued", "pending", "starting", "in_progress")
private val doneStates = setOf("completed", "deleted", "expired", "finished", "cancelled", "canceled")
private val storedStates = setOf("active", "scheduled", "enabled", "disabled", "paused", "error", "failed")
private val successfulStates = setOf("success", "succeeded", "ok", "complete", "completed", "done")

internal enum class FailureKind(val title: String, val explanation: String, val retryable: Boolean = true) {
    Timeout("Update timed out", "The Bot ran out of time. Check that the data source is responding."),
    Rate("Usage limit reached", "Wait for the provider’s limit to reset before trying again."),
    Access("Access denied", "Check the Bot’s permission to read the source and update this file."),
    Missing("Source unavailable", "Check that the file and its data sources are still available to this Bot."),
    Model("Model unavailable", "Check the configured model in Jobs."),
    Delivery("Delivery problem", "The update may have finished. Check delivery in Jobs before running it again.", false),
    Other("Update failed", "The scheduler reported a failure. Check the source and the Bot’s settings in Jobs.")
}

private fun JSONObject.failure(): FailureKind? {
    val state = text("state").lowercase()
    val last = text("last_status").lowercase()
    val latest = optJSONObject("latest_execution")?.text("status")?.lowercase()
    if (hasValue("last_delivery_error") || hasValue("last_delivery_unverified")) return FailureKind.Delivery
    if (state !in failedStates && last !in failedStates && latest !in failedStates &&
        !hasValue("last_error") && !hasValue("last_fire_error")) return null
    val reason = (text("last_error").take(500) + " " + text("last_fire_error").take(500)).lowercase()
    return when {
        "rate limit" in reason || "quota" in reason || "429" in reason -> FailureKind.Rate
        "timed out" in reason || "timeout" in reason || last in setOf("timeout", "timed_out") -> FailureKind.Timeout
        "permission" in reason || "access denied" in reason || "forbidden" in reason -> FailureKind.Access
        "not found" in reason || "unavailable source" in reason || "enoent" in reason -> FailureKind.Missing
        "no model" in reason || "model unavailable" in reason -> FailureKind.Model
        else -> FailureKind.Other
    }
}

private fun JSONObject.inProgress(): Boolean {
    if (text("state").lowercase() in activeStates || text("last_status").lowercase() in activeStates ||
        hasValue("manual_run_at") || hasValue("bot_working") || !off("running") || !off("is_active")) return true
    val execution = optJSONObject("latest_execution") ?: return !isNull("latest_execution")
    if (execution.text("status").lowercase() !in activeStates) return false
    val claimed = millis(execution.opt("claimed_at"))
    return claimed <= 0 || millis(opt("last_run_at")) < claimed
}

private fun JSONObject.agentOnly(): Boolean = off("no_agent") && off("script_only") && off("attach_to_session") &&
    listOf("script", "monitor_script", "monitor_url", "interpreter", "shell", "command", "exec",
        "skill", "skills", "context_from", "webhook", "oc_payload_kind").none { hasValue(it) } &&
    (!hasValue("failure_deliver") || text("failure_deliver") == "local") &&
    text("deliver") in setOf("local", "inbox")

internal fun JSONObject.expression(): String {
    val schedule = optJSONObject("schedule")
    return text("schedule").ifBlank { schedule?.text("expr").orEmpty() }
        .ifBlank { schedule?.text("display").orEmpty() }.ifBlank { text("schedule_display") }.trim()
}

private val cronDisplay = Regex("""[0-9*/?, -]{7,100}""")
private val zoneNames by lazy { ZoneId.getAvailableZoneIds() }

private fun JSONObject.ownedBy(owner: String): Boolean = text("profile") == owner && jobOwnerMatches(owner) &&
    supportedJob(text("id")) && (isNull("job_id") || opt("job_id") == text("id"))

/** A per-profile list establishes ownership even for default. Never look up a job by its human name. */
internal class ScheduleCatalog(val owner: String, private val reply: JSONObject) {
    private val key = if (reply.has("jobs")) "jobs" else "items"
    private val entries = reply.items(key)
    val ids = entries.map { it.text("id") }.toSet()
    val writable = reply.writable()
    init {
        verify(supportedOwner(owner) && reply.successful() && reply.jobOwnerMatches(owner) &&
            reply.ready() && reply.optJSONArray(key)?.length() == entries.size &&
            !(reply.has("items") && reply.has("jobs")) && reply.opt("has_more") != true &&
            reply.opt("truncated") != true, UNAVAILABLE)
    }

    private fun exact(id: String): JSONObject? =
        entries.singleOrNull { it.text("id") == id || it.text("job_id") == id }
            ?.takeIf { it.ownedBy(owner) && it.text("id") == id }

    fun confirmsNew(pin: TilePin, frequency: Frequency, id: String): Boolean {
        val row = exact(id) ?: return false
        return row.text("name") == pin.refreshName() && row.text("prompt") == pin.instructions() &&
            row.expression() == frequency.cron && row.text("deliver") == "local" &&
            row.agentOnly() && row.opt("enabled") != false && row.text("state") !in setOf("paused", "disabled")
    }

    fun resolve(pins: List<TilePin>): ScheduleRow {
        val first = pins.first()
        val id = first.jobId
        verify(pins.all { it.profile == owner && it.jobId == id })
        val row = if (id.isEmpty()) {
            // A completed create followed by a failed link must offer only a link, never another create.
            val candidates = entries.filter { it.ownedBy(owner) && first.matchesRefresh(it.text("prompt")) }
            if (candidates.isEmpty()) {
                val issue = when {
                    !writable -> LOCKED
                    !reply.permits("can_create") -> "This Bot can’t create schedules."
                    entries.any { it.text("prompt").contains(first.value) || it.text("name") == first.refreshName() } ->
                        "A job may already update this file. Check existing jobs in Tile updates."
                    else -> null
                }
                return ScheduleRow(first, issue = issue)
            }
            candidates.singleOrNull()?.let { exact(it.text("id")) }
                ?: return ScheduleRow(first, issue = "Several schedules match. Choose a job in Tile updates.")
        } else exact(id) ?: return ScheduleRow(first, issue = "Linked job unavailable. Check its owner in Tile updates.")
        val target = pins.firstOrNull { it.matchesRefresh(row.text("prompt")) }
            ?: return ScheduleRow(first, issue = UNSUPPORTED)
        if (!row.agentOnly()) return ScheduleRow(target, issue = UNSUPPORTED)
        val state = row.text("state").lowercase()
        val running = row.inProgress()
        val completed = state in doneStates
        val paused = row.opt("enabled") == false || state in setOf("paused", "disabled")
        val expression = row.expression()
        val frequency = Frequency.entries.firstOrNull { it.cron == expression }
        val timing = frequency?.label ?: expression.takeIf { cronDisplay.matches(it) }
            ?: scheduleLabel(expression, "Custom schedule")
        val link = scheduleRows(target, json("jobs" to jsonArray(listOf(row)))).singleOrNull()
            ?: return ScheduleRow(target, issue = UNAVAILABLE)
        val locked = !writable || !row.writable()
        val issue = when {
            locked -> LOCKED
            !row.ready() || !row.successful() || !link.editable && !completed -> UNAVAILABLE
            !row.isNull("enabled") && row.opt("enabled") !is Boolean -> UNAVAILABLE
            state !in storedStates && !running && !completed && !(state.isEmpty() && row.opt("enabled") is Boolean) -> UNAVAILABLE
            expression.isBlank() || row.optJSONObject("schedule")?.text("kind") == "once" -> UNSUPPORTED
            id.isEmpty() && (running || completed) -> "Check the existing schedule in Jobs before linking it."
            else -> null
        }
        fun allowed(key: String) = row.permits(key) && reply.permits(key)
        val job = ScheduledJob(link, wireStamp(row), scheduleLabel(row.text("name"), "Tile refresh"),
            timing, frequency, row.text("timezone").takeIf { it in zoneNames } ?: "Gateway time",
            if (row.text("deliver") == "inbox") "Inbox" else "Run history only",
            if (row.text("model").isBlank()) "Bot’s default model" else scheduleLabel(row.text("model"), "Configured model"),
            millis(row.opt("last_run_at")), row.failure(), row.text("last_status").lowercase() in successfulStates,
            running, completed, paused,
            allowed("can_trigger") && allowed("can_run"), allowed("can_pause"), allowed("can_resume"), allowed("can_edit"))
        return ScheduleRow(target, job, issue, pins.size)
    }
}

internal data class FailedRun(
    val job: JobKey, val jobStamp: String, val kind: FailureKind, val at: Long, val durationMs: Long?, val tokens: Long?,
    val historyStamp: String, val recorded: Boolean, val canRetry: Boolean
)

// Run records can carry arbitrary HTML, console output and message previews. Project only typed
// timing and usage for the latest attempt. Never fetch a log, file, message or session to explain it.
internal fun failedRun(job: ScheduledJob, reply: JSONObject): FailedRun {
    val kind = job.failure ?: throw ScheduleProblem(STALE)
    val (owner, id) = job.key
    val field = if (reply.has("runs")) "runs" else "items"
    val runs = reply.items(field)
    verify(reply.successful() && reply.jobOwnerMatches(owner) && (reply.isNull("job_id") || reply.text("job_id") == id) &&
        reply.optJSONArray(field)?.length() == runs.size && runs.size <= 20, UNAVAILABLE)
    val permitted = reply.writable() && reply.ready() && reply.permits("can_retry") && kind.retryable
    val latest = runs.firstOrNull() ?: return FailedRun(job.key, job.signature, kind, job.lastRun, null, null,
        "", false, permitted && job.lastRun > 0)
    val runId = latest.text("id").ifBlank { latest.text("session_id") }
    val output = latest.text("source") == "cron_output" || runId.startsWith("cron_output:")
    val status = latest.text("status").ifBlank { latest.text("oc_status") }.lowercase()
    verify(latest.jobOwnerMatches(owner) && (latest.isNull("job_id") || latest.text("job_id") == id) &&
        runId.length in 1..1024 && (!output || runId.startsWith("cron_output:$id:")) &&
        latest.off("is_active") && status !in activeStates && (status !in successfulStates || kind == FailureKind.Delivery))
    val start = millis(latest.opt("started_at")).takeIf { it > 0 } ?: millis(latest.opt("oc_run_at_ms"))
    val end = millis(latest.opt("ended_at"))
    val at = when {
        start > 0 -> start
        end > 0 -> end
        else -> job.lastRun
    }
    val duration = latest.optLong("oc_duration_ms", -1).takeIf { it in 0..604_800_000L }
        ?: (end - start).takeIf { start > 0 && it in 0..604_800_000L }
    val tokens = latest.optLong("oc_total_tokens", -1).takeIf { it in 0..1_000_000_000L }
    val retry = permitted && latest.writable() && latest.ready() && latest.permits("can_retry") &&
        (status.isEmpty() || status in failedStates)
    return FailedRun(job.key, job.signature, kind, at, duration, tokens, wireStamp(latest), true, retry)
}
