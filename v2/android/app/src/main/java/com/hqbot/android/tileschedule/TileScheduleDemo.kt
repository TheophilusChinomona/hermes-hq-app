package com.hqbot.android.tileschedule

import com.hqbot.android.HqApi
import com.hqbot.android.library.LibraryDemo
import com.hqbot.android.library.cloneObject
import com.hqbot.android.library.items
import com.hqbot.android.library.json
import com.hqbot.android.library.jsonArray
import com.hqbot.android.library.text
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

/**
 * Wrap LibraryDemo.forAccount(...) once at LibraryClient.api to share these jobs with Tile updates,
 * Run history and the Scheduled jobs card. Wrapping an already decorated fixture is harmless.
 */
internal fun tileScheduleApi(api: HqApi): HqApi = when {
    !api.demo || api is TileScheduleDemo -> api
    api is LibraryDemo -> TileScheduleDemo.wrap(api)
    else -> throw ScheduleProblem("This demo workspace isn’t available.")
}

internal class TileScheduleDemo private constructor(
    private val fixture: LibraryDemo, private val state: DemoSchedules
) : HqApi by fixture {
    val writes get() = state.writes
    private val skip = AtomicBoolean(false)

    companion object {
        private val accounts = mutableMapOf<String, DemoSchedules>()
        fun discard(account: String) { synchronized(accounts) { accounts.remove(account) } }
        fun wrap(fixture: LibraryDemo) = TileScheduleDemo(fixture, synchronized(accounts) {
            accounts.getOrPut(fixture.accountId) { DemoSchedules() }
        })
    }

    suspend fun applyWithOneSkippedCheck(block: suspend () -> ScheduleReport): ScheduleReport {
        skip.set(true)
        return try { block() } finally { skip.set(false) }
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        val route = path.substringBefore('?')
        if (route != JOBS && !route.startsWith("$JOBS/")) return fixture.request(path, method, body, profile)
        check(profile in profiles)
        if (method == "GET" && route == JOBS && skip.compareAndSet(true, false))
            throw ScheduleProblem("Demo connection interrupted before sending. Review the skipped job to try again.")
        val seed = fixture.request(JOBS, "GET", null, profile).items("jobs")
        return synchronized(state) {
            state.request(profile, seed, route, method, body).cloneObject()
        }
    }
}

private class DemoSchedules {
    val writes = ScheduleWrites.memory()
    private val jobs = mutableMapOf<String, LinkedHashMap<String, JSONObject>>()
    private val history = mutableMapOf<JobKey, MutableList<JSONObject>>()
    private var serial = 0

    private fun seed(owner: String, initial: List<JSONObject>): LinkedHashMap<String, JSONObject> {
        val rows = linkedMapOf<String, JSONObject>()
        for (source in initial) {
            val job = source.cloneObject().put("deliver", "local")
            val id = job.text("id")
            val weekly = id == "weekly"
            if (weekly) {
                job.put("last_status", "failed").put("last_error", "Source timeout")
                    .put("schedule", json("kind" to "cron", "expr" to "0 12 * * 5"))
            }
            rows[id] = job
            history[JobKey(owner, id)] = MutableList(3) { index ->
                run(job, job.optLong("last_run_at") - index * 604_800_000L, weekly && index == 0)
            }
        }
        return rows
    }

    private fun run(job: JSONObject, time: Long, failed: Boolean) = json(
        "id" to "studio-run-${++serial}", "job_id" to job.text("id"), "profile" to job.text("profile"),
        "title" to job.text("name"), "started_at" to time - 12_000, "ended_at" to time,
        "status" to if (failed) "failed" else "completed", "is_active" to false, "source" to "cron"
    )

    private fun JSONObject.frequency(expression: String): JSONObject {
        val selected = Frequency.entries.single { it.cron == expression }
        return put("schedule", json("kind" to "cron", "expr" to expression)).put("schedule_display", selected.label)
    }

    fun request(owner: String, initial: List<JSONObject>, path: String, method: String, body: JSONObject?): JSONObject {
        val rows = jobs.getOrPut(owner) { seed(owner, initial) }
        if (path == JOBS && method == "GET") return json("jobs" to jsonArray(rows.values))
        if (path == JOBS && method == "POST") {
            val data = requireNotNull(body)
            require(data.text("deliver") == "local" && data.optJSONArray("skills")?.length() == 0 &&
                data.text("prompt").startsWith("Refresh only the data in the ") && data.length() == 5)
            val id = "studio-tile-${++serial}"
            val job = data.cloneObject().frequency(data.text("schedule")).put("id", id).put("profile", owner)
                .put("enabled", true).put("state", "scheduled").put("revision", 1)
            rows[id] = job
            history[JobKey(owner, id)] = mutableListOf()
            return job
        }
        val parts = path.removePrefix("$JOBS/").split('/')
        val id = parts.first()
        val job = rows.getValue(id)
        val runs = history.getValue(JobKey(owner, id))
        val action = parts.getOrNull(1)
        when {
            method == "GET" && action == "runs" ->
                return json("job_id" to id, "profile" to owner, "runs" to jsonArray(runs.take(20)))
            method == "PUT" && parts.size == 1 -> {
                val updates = requireNotNull(body).getJSONObject("updates")
                require(updates.length() == 1)
                job.frequency(updates.getString("schedule"))
                job.remove("next_run_at")
            }
            method == "POST" && action in setOf("pause", "resume") -> {
                val pause = action == "pause"
                job.put("enabled", !pause).put("state", if (pause) "paused" else "scheduled")
                if (pause) job.remove("next_run_at")
            }
            method == "POST" && action == "trigger" -> {
                require(job.opt("enabled") == true)
                val time = maxOf(System.currentTimeMillis(), job.optLong("last_run_at") + 1)
                val failed = runs.isEmpty() // The first update of a new tile demonstrates recovery.
                job.put("last_run_at", time).put("last_status", if (failed) "failed" else "success")
                if (failed) job.put("last_error", "Source timeout") else job.remove("last_error")
                runs.add(0, run(job, time, failed))
                if (runs.size > 20) runs.removeAt(runs.lastIndex)
            }
            else -> error("Unsupported demo action.")
        }
        job.put("revision", job.optInt("revision") + 1)
        return job
    }
}
