package com.hqbot.android

import com.hqbot.android.work.PlanSnapshot
import com.hqbot.android.work.parseMoment
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId

/** A day-only deadline follows the device's clock. A timestamp with an offset stays an absolute instant. */
internal data class TaskDeadline(val task: String, val due: String, val lead: Int) {
    fun at(zone: ZoneId): Long? = runCatching {
        val moment = if (due.matches(Regex("""\d{4}-\d\d-\d\d"""))) LocalDate.parse(due).atTime(9, 0).atZone(zone).toInstant()
        else parseMoment(due, zone) ?: return null
        moment.minusSeconds(lead * 60L).toEpochMilli()
    }.getOrNull()
    fun json() = obj("id" to task, "due" to due, "alert" to lead)
    companion object {
        fun parse(row: JSONObject): TaskDeadline? {
            val id = row.text("id")
            val due = row.text("due")
            if (id.isBlank() || id.length > 512 || id.startsWith("local-") || due.isBlank() ||
                row.text("status") in setOf("done", "deleted", "cancelled", "archived") ||
                row.text("who") == "bot" || row.optBoolean("deleted") || row.optBoolean("archived")) return null
            val lead = if (row.isNull("alert")) 0 else row.optInt("alert", -1)
            return if (lead in 0..10080) TaskDeadline(id, due, lead) else null
        }
    }
}

internal data class PlannedTask(val source: TaskDeadline, val time: Long) {
    val identity get() = digest(JSONArray(listOf(source.task, time)).toString())
}

/** Persist only IDs and deadlines. Reconstruct titles from the latest verified gateway result. */
internal data class ReminderBatch(val pending: List<TaskDeadline>, val ticket: String = id()) {
    fun json() = obj("ticket" to ticket, "tasks" to JSONArray(pending.map { it.json() }))
    fun next(zone: ZoneId): Long? = pending.mapNotNull { it.at(zone) }.minOrNull()
    companion object {
        fun restore(data: JSONObject?): ReminderBatch? {
            val token = data?.text("ticket")?.takeIf { it.matches(Regex("[0-9a-f-]{36}")) } ?: return null
            val pending = data.rows("tasks").take(60).mapNotNull(TaskDeadline::parse).distinctBy { it.task }
            return pending.takeIf { it.isNotEmpty() }?.let { ReminderBatch(it, token) }
        }
    }
}

internal data class TaskReminderPlan(
    val upcoming: ReminderBatch?,
    val ring: List<PlannedTask>,
    val current: Map<String, Long>
) {
    fun withdraw(item: AlertTarget) = item.kind == AlertKind.TASK && current[item.sid]?.toString() != item.proof

    companion object {
        fun create(snapshot: PlanSnapshot, previous: ReminderBatch?, now: Long, zone: ZoneId): TaskReminderPlan {
            if (!snapshot.enabled) return TaskReminderPlan(null, emptyList(), emptyMap())
            val unique = snapshot.tasks.groupingBy { it.text("id") }.eachCount()
            val tasks = snapshot.tasks.mapNotNull { raw ->
                val task = TaskDeadline.parse(raw) ?: return@mapNotNull null
                if (unique[task.task] != 1) return@mapNotNull null
                val at = task.at(zone)?.takeIf { it > 0 } ?: return@mapNotNull null
                PlannedTask(task, at)
            }.sortedWith(compareBy({ it.time }, { it.source.task }))
            val pending = tasks.asSequence().filter { it.time > now }.take(60).map { it.source }.toList()
            val upcoming = when {
                pending.isEmpty() -> null
                previous?.pending == pending -> previous
                else -> ReminderBatch(pending)
            }
            // A newly observed past deadline never rings. Inexact Android alarms can wake late.
            val scheduled = previous?.pending.orEmpty().toSet()
            val ring = tasks.filter { it.source in scheduled && it.time in (now - 3600_000L)..now }.takeLast(60)
            return TaskReminderPlan(upcoming, ring,
                tasks.filter { it.time in (now - 86_400_000L)..now }.associate { it.source.task to it.time })
        }
    }
}

internal fun JSONObject.taskRemindersEnabled() = optBoolean("notifications") &&
    optBoolean(AlertKind.TASK.preference) && tasksVisible()
