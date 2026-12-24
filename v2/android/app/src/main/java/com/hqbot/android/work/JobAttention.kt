package com.hqbot.android.work

import com.hqbot.android.library.fingerprint
import org.json.JSONObject
import java.time.Instant

/** A minimized schedule reading. The dock never retains prompts, results, scripts, or error text. */
internal data class JobSignal(
    val key: String,
    val state: String,
    val failure: String?,
    val next: Instant?,
) {
    fun changesAt(): Instant? = next?.takeIf { state == "scheduled" }
        ?.let { runCatching { it.plusSeconds(901) }.getOrNull() }

    fun late(now: Instant) = next?.isBefore(now.minusSeconds(900)) == true

    fun section(now: Instant, dismissed: Set<String> = emptySet()): String = when (state) {
        "completed" -> "Completed"
        "paused" -> "Paused"
        "running" -> "Running"
        "error" -> "Needs attention"
        else -> if (failure != null && failure !in dismissed || late(now)) "Needs attention" else "Scheduled"
    }

    /** An overdue run and a failed run are separate reasons. Dismissing the latter doesn't resurface the former. */
    fun mark(now: Instant, dismissed: Set<String>): String? {
        if (section(now, dismissed) != "Needs attention") return null
        return fingerprint("attention", key, state, failure.orEmpty(), if (late(now)) next.toString() else "")
    }
}

internal fun JSONObject.jobSignal(): JobSignal {
    val key = fingerprint("job", owner, id)
    val state = when {
        str("state") == "completed" -> "completed"
        isPaused -> "paused"
        str("state") == "error" -> "error"
        isRunning -> "running"
        else -> "scheduled"
    }
    val failed = str("last_status").lowercase() in setOf("error", "failed", "fail", "failure") ||
        str("last_error").isNotBlank() || str("last_delivery_error").isNotBlank()
    val failure = if (failed && state == "scheduled") {
        val run = str("last_run_at").ifBlank {
            optJSONObject("latest_execution")?.str("claimed_at").orEmpty().ifBlank {
                fingerprint("unstamped", str("next_run_at"), str("last_status"), str("last_error"), str("last_delivery_error"))
            }
        }
        fingerprint("failure", key, run)
    } else null
    return JobSignal(key, state, failure, parseMoment(str("next_run_at")))
}

internal fun List<JobSignal>.attention(now: Instant, dismissed: Set<String>, seen: Set<String>): Set<String> =
    mapNotNullTo(linkedSetOf()) { it.mark(now, dismissed) } - seen

internal fun List<String>.addJobMarks(marks: Set<String>): List<String> =
    (this + (marks - toSet()).sorted()).distinct().takeLast(500)
