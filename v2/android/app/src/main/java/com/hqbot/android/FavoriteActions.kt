package com.hqbot.android

import com.hqbot.android.quick.FavoriteEntry
import com.hqbot.android.work.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

internal fun JSONObject.favoriteTask(writable: Boolean) = FavoriteEntry.Task(id, title.take(160),
    rev, status, str("repeat").isNotBlank(), writable && rev >= 0)

internal fun JSONObject.favoriteJob(writable: Boolean) = FavoriteEntry.Job(owner, id,
    masked(str("name").ifBlank { "Scheduled job" }).take(120), favoriteJobStamp(this),
    masked(jobSchedule).take(120), masked(str("deliver", "local")).take(100),
    writable && validOwner(owner) && validJobId(id) && !isRunning && !isPaused &&
        str("state") != "completed" && !scriptOnly && str("script").isBlank() && str("monitor_script").isBlank()
)

internal val FavoriteEntry.changeKey: String get() = when (this) {
    is FavoriteEntry.Job -> "job:$owner:$id:$stamp"
    is FavoriteEntry.Task -> "task:$revision:$id"
    is FavoriteEntry.Conversation -> ""
}

internal val FavoriteEntry.mayChange: Boolean get() = when (this) {
    is FavoriteEntry.Task -> writable && status in setOf("open", "done", "working", "ready", "needs_you")
    is FavoriteEntry.Job -> runnable
    is FavoriteEntry.Conversation -> false
}

internal sealed interface FavoriteResult {
    data class Confirmed(val message: String) : FavoriteResult
    data object Changed : FavoriteResult
    data object Uncertain : FavoriteResult
}

/** Called once per reviewed tap. Re-read the owner and revision just before mutating. */
internal suspend fun applyFavoriteEntry(
    api: HqApi, row: FavoriteEntry, current: () -> Boolean,
): FavoriteResult {
    if (api.demo || api.readOnly || !row.mayChange || !current()) return FavoriteResult.Changed
    val client = WorkClient(api) { check(current() && !api.readOnly); api }
    var writing = false
    try {
        when (row) {
            is FavoriteEntry.Task -> {
                val repo = PlanRepository(client)
                val plan = repo.fetch()
                val task = plan.task(row.id) ?: return FavoriteResult.Changed
                if (!plan.canWrite || task.favoriteTask(true) != row || !current()) return FavoriteResult.Changed
                val next = if (row.status == "done") "open" else "done"
                writing = true
                val saved = repo.patch(task, obj("status" to next))
                if (saved.status != next || !current()) return FavoriteResult.Uncertain
                return FavoriteResult.Confirmed(if (next == "done") "Task completed." else "Task reopened.")
            }
            is FavoriteEntry.Job -> {
                val repo = JobRepository(client)
                if (row.owner !in client.profiles) return FavoriteResult.Changed
                val job = repo.owned(row.owner, row.id, true)
                if (job.favoriteJob(true) != row || !current()) return FavoriteResult.Changed
                writing = true
                repo.action(job, "trigger")
                return FavoriteResult.Confirmed("Run requested. Open the job for results.")
            }
            is FavoriteEntry.Conversation -> return FavoriteResult.Changed
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        return if (writing) FavoriteResult.Uncertain else FavoriteResult.Changed
    }
}
