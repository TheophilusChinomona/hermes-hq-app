package com.hqbot.android.clawcron

import org.json.JSONArray
import org.json.JSONObject

internal class Scheduler(
    val enabled: Boolean?,
    val triggers: Boolean?,
    val jobs: Long?,
    val wake: Long?,
)

internal enum class RunStatus(val label: String) {
    All("All statuses"), Ok("OK"), Error("Error"), Skipped("Skipped");

    fun matches(value: String?) = when (this) {
        All -> true
        Ok -> value?.lowercase() in successWords
        Error -> value?.lowercase() in failureWords
        Skipped -> value.equals("skipped", ignoreCase = true)
    }
}

internal enum class RunDelivery(val label: String) {
    All("All delivery"), Delivered("Delivered"), Failed("Not delivered"), None("Not requested");

    fun matches(value: String?) = this == All || label == deliveryLabel(value)
}

internal class CronRun(
    val key: String,
    val jobId: String,
    val title: String,
    val runId: String?,
    val runAt: Long?,
    val start: Long?,
    val finish: Long?,
    val duration: Long?,
    val status: String?,
    val summary: String?,
    val error: String?,
    val delivery: String?,
    val deliveryError: String?,
    val model: String?,
    val provider: String?,
    val tokens: Map<String, Long>,
    val canInspect: Boolean,
)

internal data class RunFilter(
    val query: String = "",
    val status: RunStatus = RunStatus.All,
    val delivery: RunDelivery = RunDelivery.All,
    val newest: Boolean = true,
) {
    fun apply(runs: List<CronRun>): List<CronRun> {
        val words = query.trim()
        val matches = runs.filter { run ->
            status.matches(run.status) && delivery.matches(run.delivery) && (words.isEmpty() ||
                listOf(run.title, run.summary, run.error, run.status, run.model, run.provider, run.deliveryError,
                    run.start?.let { instantLabel(it) }).any { it?.contains(words, ignoreCase = true) == true })
        }
        return if (newest) matches.sortedByDescending { it.start ?: Long.MIN_VALUE }
        else matches.sortedBy { it.start ?: Long.MAX_VALUE }
    }

    override fun toString() = "RunFilter"
}

private val tokenFields = listOf(
    Triple("Input tokens", "input_tokens", "inputTokens"),
    Triple("Output tokens", "output_tokens", "outputTokens"),
    Triple("Total tokens", "total_tokens", "totalTokens"),
    Triple("Cache read", "cache_read_tokens", "cacheReadTokens"),
    Triple("Cache written", "cache_write_tokens", "cacheWriteTokens"),
)

private fun getRunId(raw: JSONObject): String? = safeId(raw.raw("runId"))
private fun runAt(raw: JSONObject): Long? = raw.time("runAtMs")

/** Never infer a transcript selector from an index, finish timestamp, session or synthetic UI key. */
internal fun readRuns(reply: JSONObject, profile: String, jobs: List<CronJob>, selected: String?): List<CronRun> {
    verifyCron(reply.belongsTo(profile, selected))
    val owned = jobs.filter { it.owner == profile && it.id != null }.associateBy { it.id }
    val entries = reply.arrayOfRows("entries", "runs", "items", limit = 200)
    val rows = (0 until entries.length()).mapNotNull { index ->
        val raw = entries.optJSONObject(index) ?: return@mapNotNull null
        val jobId = if (raw.hasValue("jobId")) safeId(raw.raw("jobId")) else selected
        if (jobId == null || (selected != null && selected != jobId) || jobId !in owned ||
            !raw.belongsTo(profile, jobId)) null else jobId to raw
    }
    val ids = rows.groupingBy { (jobId, raw) -> jobId to getRunId(raw) }.eachCount()
    val times = rows.groupingBy { (jobId, raw) -> jobId to runAt(raw) }.eachCount()
    val seen = mutableMapOf<String, Int>()
    return rows.map { (jobId, raw) ->
        val runId = getRunId(raw)
        val runAtMs = runAt(raw)
        val duration = raw.number("durationMs", MAX_INSTANT_MS)
        val finished = raw.time("ts") ?: raw.time("endedAtMs") ?: raw.time("finishedAtMs")
        val started = runAtMs ?: raw.time("startedAtMs") ?: finished?.let { end ->
            if (duration != null && duration <= end) end - duration else end
        }
        val end = finished ?: if (started != null && duration != null) {
            (started + duration).takeIf { it <= MAX_INSTANT_MS }
        } else null
        val status = raw.words("status", "lastRunStatus", limit = 64)
        val discriminator = when {
            runId != null -> "id:$runId"
            runAtMs != null -> "at:$runAtMs:$status"
            else -> "ts:$finished:$status"
        }
        val base = "${jobId.length}:$jobId:$discriminator"
        val index = seen[base] ?: 0
        seen[base] = index + 1
        val usage = raw.optJSONObject("usage")
        val tokens = buildMap {
            for ((name, snake, camel) in tokenFields) {
                (usage.number(snake) ?: usage.number(camel))?.let { put(name, it) }
            }
        }
        CronRun(
            key = "${base.length}:$base:$index", jobId = jobId, title = owned.getValue(jobId).title,
            runId = runId, runAt = runAtMs, start = started, finish = end, duration = duration, status = status,
            summary = raw.words("summary"), error = raw.words("error", "errorReason"),
            delivery = raw.words("deliveryStatus", limit = 64) ?: raw.flag("delivered")?.let {
                if (it) "delivered" else "not-delivered"
            },
            deliveryError = raw.words("deliveryError"), model = raw.words("model", limit = 512),
            provider = raw.words("provider", limit = 128), tokens = tokens,
            canInspect = when {
                raw.hasValue("runId") -> runId != null && ids[jobId to runId] == 1
                else -> runAtMs != null && times[jobId to runAtMs] == 1
            },
        )
    }
}

internal class TranscriptLine(val role: String, val text: String, val time: Long?)

internal class Transcript(
    val lines: List<TranscriptLine> = emptyList(),
    val activity: List<String> = emptyList(),
    val cursor: String? = null,
    val used: Set<String> = emptySet(),
)

private fun messageBody(row: JSONObject): String? {
    val plain = row.raw("content") ?: row.raw("text")
    if (plain != null) return publicText(plain)
    val blocks = row.optJSONArray("content") ?: return null
    if (blocks.length() > 100) return null
    val text = StringBuilder()
    for (i in 0 until blocks.length()) {
        val block = blocks.optJSONObject(i) ?: continue
        if (block.raw("type") !in listOf("text", "input_text", "output_text")) continue
        val part = block.raw("text") ?: continue
        if (part.length + text.length > MAX_TEXT) return PROTECTED
        if (text.isNotEmpty()) text.append('\n')
        text.append(part)
    }
    return publicText(text.toString())
}

private fun JSONObject.onRun(profile: String, run: CronRun): Boolean {
    if (!belongsTo(profile, run.jobId)) return false
    if (hasValue("runId") && run.runId != null && raw("runId") != run.runId) return false
    if (hasValue("runAtMs") && run.runAt != null && time("runAtMs") != run.runAt) return false
    return true
}

internal fun readTranscript(reply: JSONObject, profile: String, run: CronRun, prior: Transcript?): Transcript {
    verifyCron(reply.onRun(profile, run))
    val messages = reply.arrayOfRows("messages", limit = 100)
    val lines = (0 until messages.length()).mapNotNull { index ->
        val row = messages.optJSONObject(index) ?: return@mapNotNull null
        if (!row.onRun(profile, run)) return@mapNotNull null
        val role = when (row.raw("role")) {
            "user" -> "User"
            "assistant" -> "Assistant"
            else -> return@mapNotNull null
        }
        val text = messageBody(row) ?: return@mapNotNull null
        val time = row.time("timestampMs") ?: row.time("timestamp")?.let { if (it < 100_000_000_000L) it * 1000 else it }
        TranscriptLine(role, text, time)
    }
    val activities = reply.optJSONArray("activity") ?: JSONArray()
    val activity = (0 until minOf(activities.length(), 100)).mapNotNull { i ->
        when (val item = activities.opt(i)) {
            is String -> publicText(item, 2048)
            is JSONObject -> if (item.onRun(profile, run)) item.words("summary", "title", "message", "kind", "type", limit = 2048) else null
            else -> null
        }
    }
    val used = prior?.used.orEmpty() + listOfNotNull(prior?.cursor)
    val next = reply.raw("nextCursor")?.takeIf { it.isNotEmpty() }
    verifyCron(!reply.hasValue("nextCursor") || reply.raw("nextCursor") != null)
    if (next != null) verifyCron(next.length <= 1024 && next !in used && !next.any { it.isISOControl() } &&
        used.size < 50, "Couldn’t load the next transcript page. Refresh the run to try again.")
    return Transcript(prior?.lines.orEmpty() + lines, prior?.activity.orEmpty() + activity, next, used)
}
