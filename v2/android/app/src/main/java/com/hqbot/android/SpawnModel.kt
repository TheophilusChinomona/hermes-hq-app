package com.hqbot.android

import com.hqbot.android.library.validSession
import org.json.JSONArray
import org.json.JSONObject

internal enum class HelperPhase(val label: String) {
    RUNNING("Running"), QUEUED("Queued"), DONE("Done"), FAILED("Failed");

    companion object {
        fun parse(value: String) = when (value.lowercase()) {
            "pending", "waiting", "starting", "queued" -> QUEUED
            "done", "complete", "completed", "finished", "succeeded", "success" -> DONE
            "failed", "error", "errored", "timeout", "timed_out", "interrupted", "canceled", "cancelled", "killed" -> FAILED
            else -> RUNNING
        }
    }
}

internal data class SpawnRecord(
    val id: String, val parent: String, val session: String, val goal: String,
    val model: String, val started: Long?, val tools: Int?, val phase: HelperPhase,
) {
    fun description(now: Long) = listOfNotNull(
        model.takeIf { it.isNotEmpty() },
        tools?.let { if (it == 1) "1 tool" else "$it tools" },
        phase.label + if (phase == HelperPhase.RUNNING) elapsed(now) else "",
    ).joinToString(" · ")

    private fun elapsed(now: Long): String {
        if (started == null || started > now) return ""
        val seconds = (now - started) / 1000L
        return when {
            seconds < 60 -> " ${seconds}s"
            seconds < 3600 -> " ${seconds / 60}m ${seconds % 60}s"
            seconds < 86400 -> " ${seconds / 3600}h ${seconds / 60 % 60}m"
            else -> " ${seconds / 86400}d ${seconds / 3600 % 24}h"
        }
    }

    companion object {
        fun parse(row: JSONObject): SpawnRecord? {
            val id = row.text("subagent_id").takeIf { it.isNotBlank() && it.length <= 512 } ?: return null
            val stamp = row.optDouble("started_at", Double.NaN).takeIf { it.isFinite() && it > 0 }?.let {
                if (it < 1e11) (it * 1000).toLong() else it.toLong()
            }
            return SpawnRecord(id, row.text("parent_id"), row.text("owner_agent_session_id"),
                maskFields(row.text("goal").trim().take(4096)).ifBlank { "Helper" },
                maskFields(row.text("model").trim().take(160)), stamp,
                (row.opt("tool_count") as? Number)?.toLong()?.coerceIn(0, Int.MAX_VALUE.toLong())?.toInt(),
                HelperPhase.parse(row.text("status")))
        }
    }
}

internal data class SpawnAnswer(val profile: String, val records: List<SpawnRecord>, val paused: Boolean) {
    companion object {
        fun read(profile: String, response: JSONObject): SpawnAnswer {
            if (response.opt("active") !is JSONArray) throw GatewayError("This Bot didn’t return a list of helpers.")
            return SpawnAnswer(profile, response.rows("active").mapNotNull(SpawnRecord::parse), response.opt("paused") == true)
        }
    }
}

internal data class SpawnLine(val record: SpawnRecord, val level: Int)
internal data class SpawnChat(val profile: String, val thread: ThreadRef?, val lines: List<SpawnLine>)
internal data class SpawnReport(val chats: List<SpawnChat>, val paused: Boolean, val missing: Set<String>) {
    val total = chats.sumOf { it.lines.size }
    val running = chats.sumOf { it.lines.count { line -> line.record.phase == HelperPhase.RUNNING } }
    val heading get() = (if (total == 1) "1 helper" else "$total helpers") + " · $running active"
}

/** Parent links are gateway input. Traverse iteratively, sort siblings by start time and
 * retain every helper exactly once, including records in cycles or missing their parent. */
internal fun spawnLines(input: List<SpawnRecord>): List<SpawnLine> {
    val records = input.distinctBy { it.id }.sortedWith(compareBy({ it.started ?: Long.MAX_VALUE }, { it.id }))
    val ids = records.mapTo(hashSetOf()) { it.id }
    val children = records.groupBy { it.parent }
    val used = hashSetOf<String>()
    val output = mutableListOf<SpawnLine>()
    val stack = ArrayDeque<SpawnLine>()
    fun visit(root: SpawnRecord) {
        if (root.id in used) return
        stack.add(SpawnLine(root, 0))
        while (stack.isNotEmpty()) {
            val next = stack.removeLast()
            if (!used.add(next.record.id)) continue
            output.add(next)
            for (child in children[next.record.id].orEmpty().asReversed())
                stack.add(SpawnLine(child, next.level + 1))
        }
    }
    for (record in records) if (record.parent !in ids) visit(record)
    records.forEach(::visit)
    return output
}

/** Some gateways repeat the entire process tree for each profile. Trust a unique
 * local chat match over the reporting Bot. Never guess a target from an ambiguous ID. */
internal fun spawnReport(roster: List<String>, answers: List<SpawnAnswer>, threads: List<ThreadRef>): SpawnReport {
    val allowed = roster.toSet()
    val byBot = answers.filter { it.profile in allowed }.associateBy { it.profile }
    val sessions = threads.filter { it.profile in allowed }.distinctBy { it.key }.groupBy { it.sid }
    val grouped = linkedMapOf<Pair<String, String>, MutableList<SpawnRecord>>()
    val seen = hashSetOf<String>()
    for (profile in allowed) {
        for (record in byBot[profile]?.records.orEmpty()) {
            if (!seen.add(record.id)) continue
            val owner = sessions[record.session]?.singleOrNull()?.profile ?: profile
            grouped.getOrPut(owner to record.session) { mutableListOf() }.add(record)
        }
    }
    val chats = grouped.map { (key, records) ->
        val thread = sessions[key.second]?.singleOrNull()?.takeIf {
            it.profile == key.first && validSession(it.sid) && !it.archived && !it.hidden && !it.fresh && !it.protected
        }
        SpawnChat(key.first, thread, spawnLines(records))
    }.groupBy { it.profile }
    return SpawnReport(allowed.flatMap { chats[it].orEmpty() }, byBot.values.any { it.paused }, allowed - byBot.keys)
}
