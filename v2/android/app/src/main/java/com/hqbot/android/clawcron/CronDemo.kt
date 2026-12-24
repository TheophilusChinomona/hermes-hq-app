package com.hqbot.android.clawcron

import org.json.JSONArray
import org.json.JSONObject

/** In-memory fixtures only. Demo changes go through the real review flow and never leave this instance. */
internal class CronDemo(
    private val clock: () -> Long = { System.currentTimeMillis() },
    current: () -> Boolean = { true },
) {
    val owner = CronOwner("sample", "ivy", setOf("ivy", "otto"), readOnly = false, demo = true,
        grants = cronReadScopes.keys + cronWriteScopes.keys)
    val link = CronLink(owner, current, { kind, params -> read(kind, params) }, { submit(it) })
    private val jobs = linkedMapOf<String, JSONObject>()
    private val runs = mutableListOf<JSONObject>()
    private val notes = mutableMapOf<String, Pair<Long, String>>()
    private var sequence = 10

    init {
        val now = clock()
        fun add(id: String, name: String, prompt: String, time: Timing, enabled: Boolean, target: String = "isolated") {
            val draft = CronDraft(
                name, prompt, timing = time, enabled = enabled, target = target,
                model = if (target == "isolated") "sample/leaf" else "",
            )
            jobs[id] = draft.changes(null).put("id", id).put("agentId", owner.profile)
                .put("createdAtMs", now - 7 * 86_400_000L).put("configRevision", "1")
                .put("state", JSONObject().apply {
                    if (enabled) put("nextRunAtMs", time.parse().estimate(now) ?: (now + 3_600_000L))
                })
        }
        add("brief", "Morning brief", "Summarize today’s sample tasks and highlight one priority.",
            Timing("0 9 * * 1-5", "UTC", stagger = "0"), true)
        add("garden", "Greenhouse log", "Group the fictional seed observations by color.",
            Timing("every 4h", anchor = (now - 720_000L).toString()), true)
        add("postcard", "Friday sketch", "Suggest a color for the next illustrated postcard.",
            Timing("30 16 * * 5", "Europe/Lisbon"), false, "main")
        add("proof", "Proof checklist", "Make a three-item checklist for the sample booklet.",
            Timing("0 10 1 * *", "UTC"), true)
        jobs.getValue("proof").getJSONObject("state").put("runningAtMs", now - 45_000L)
        addRun("brief", now - 259_200_000L, "skipped", "The sample scheduler was paused.")
        addRun("brief", now - 86_400_000L, "ok", "The sample booklet is ready for review.")
        addRun("brief", now - 720_000L, "ok", "Two sample tasks remain. Check the cover illustration first.")
        addRun("garden", now - 300_000L, "error", "The sample notebook was unavailable.")
        notes["brief"] = 2L to "Keep the sample brief to three lines."
    }

    private fun addRun(id: String, start: Long, status: String, text: String) {
        val job = jobs.getValue(id)
        val state = job.getJSONObject("state")
        state.put("lastRunAtMs", start).put("lastDurationMs", 2300).put("lastRunStatus", status)
            .put("lastDeliveryStatus", "not-requested").put("consecutiveErrors", if (status == "error") 1 else 0)
        if (status == "error") state.put("lastError", text) else state.remove("lastError")
        runs.add(0, JSONObject().put("jobId", id).put("agentId", owner.profile).put("runId", "run-${sequence++}")
            .put("runAtMs", start).put("ts", start + 2300).put("durationMs", 2300).put("status", status)
            .put(if (status == "ok") "summary" else "error", text).put("deliveryStatus", "not-requested")
            .put("provider", "sample").put("model", "leaf")
            .put("usage", JSONObject().put("input_tokens", 90).put("output_tokens", 24).put("total_tokens", 114)))
    }

    fun read(read: CronRead, params: JSONObject): JSONObject {
        val id = params.raw("id")
        val reply = when (read) {
            CronRead.Agents -> JSONObject().put("defaultId", "otto")
                .put("agents", JSONArray(owner.profiles.map { JSONObject().put("id", it) }))
            CronRead.Jobs -> {
                val offset = params.optInt("offset", 0)
                val page = jobs.values.drop(offset).take(200)
                JSONObject().put("jobs", JSONArray(page)).put("total", jobs.size).put("hasMore", offset + page.size < jobs.size)
            }
            CronRead.Job -> JSONObject().put("job", jobs.getValue(checkNotNull(id)))
            CronRead.Status -> JSONObject().put("enabled", true).put("triggersEnabled", true).put("jobs", jobs.size)
                .put("nextWakeAtMs", jobs.values.mapNotNull { it.optJSONObject("state").time("nextRunAtMs") }.minOrNull())
            CronRead.Models -> JSONObject().put("models", JSONArray(listOf("leaf", "iris", "fern").map {
                JSONObject().put("provider", "sample").put("id", it)
            }))
            CronRead.Runs -> JSONObject().put("entries", JSONArray(runs.filter {
                it.raw("jobId")?.let { key -> key in jobs && (id == null || key == id) } == true
            }.take(params.getInt("limit"))))
            CronRead.History -> {
                val run = runs.single { it.raw("jobId") == id && it.raw("runId") == params.raw("runId") }
                val previous = params.raw("cursor") == "second"
                val message = JSONObject().put("timestamp", run.time("runAtMs"))
                    .put("role", if (previous) "assistant" else "user")
                    .put("content", if (previous) run.words("summary", "error") else "Prepare the sample report.")
                JSONObject().put("messages", JSONArray().put(message)).put("jobId", id).apply {
                    if (!previous) {
                        put("activity", JSONArray().put("Opened the fictional notebook."))
                        put("nextCursor", "second")
                    }
                }
            }
            CronRead.Scratch -> {
                val (revision, content) = notes[checkNotNull(id)] ?: (0L to "")
                JSONObject().put("currentRevision", revision).put("maxBytes", 4096)
                    .put("scratch", if (content.isEmpty()) JSONObject.NULL else
                        JSONObject().put("revision", revision).put("content", content))
            }
        }
        return JSONObject(reply.toString())
    }

    private fun submit(request: ReviewedCron): JSONObject {
        val params = request.consume()
        if (request.method == "cron.add") {
            check(params.raw("agentId") == owner.profile && params.getJSONObject("delivery").raw("mode") == "none")
            val id = "sample-${sequence++}"
            val job = params.put("id", id).put("configRevision", "1").put("state", JSONObject())
            jobs[id] = job
            updateSchedule(job)
            return JSONObject().put("id", id)
        }
        val id = params.getString("id")
        val job = jobs.getValue(id)
        return when (request.method) {
            "cron.update" -> {
                check(params.raw("expectedConfigRevision") == job.raw("configRevision"))
                val patch = params.getJSONObject("patch")
                for (key in patch.keys()) {
                    if (key == "payload" && patch.getJSONObject(key).raw("kind") == job.getJSONObject(key).raw("kind")) {
                        val changes = patch.getJSONObject(key)
                        for (part in changes.keys()) {
                            if (changes.isNull(part)) job.getJSONObject(key).remove(part)
                            else job.getJSONObject(key).put(part, changes.get(part))
                        }
                    } else if (patch.isNull(key)) job.remove(key) else job.put(key, patch.get(key))
                }
                job.put("configRevision", sequence++.toString())
                if (patch.has("enabled") || patch.has("schedule")) updateSchedule(job)
                JSONObject().put("updated", true)
            }
            "cron.run" -> {
                addRun(id, clock() - 2300L, "ok", "Sample run complete. No agent or external service was contacted.")
                JSONObject().put("ran", true)
            }
            "cron.remove" -> {
                notes.remove(id)
                JSONObject().put("removed", jobs.remove(id) != null)
            }
            "cron.scratch.set" -> {
                val revision = notes[id]?.first ?: 0L
                check(params.getLong("expectedRevision") == revision)
                notes[id] = (revision + 1) to params.raw("content").orEmpty()
                JSONObject().put("ok", true).put("currentRevision", revision + 1)
            }
            else -> error("Unknown sample operation")
        }
    }

    private fun updateSchedule(job: JSONObject) {
        val state = job.getJSONObject("state")
        state.remove("nextRunAtMs")
        if (job.flag("enabled") == true) storedRule(job.optJSONObject("schedule"))?.estimate(clock())?.let {
            state.put("nextRunAtMs", it)
        }
    }
}
