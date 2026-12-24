package com.hqbot.android.work

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hqbot.android.Face
import com.hqbot.android.LocalBotPortraits
import com.hqbot.android.readableOn
import com.hqbot.android.paintColor
import com.hqbot.android.skinRgb
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import org.json.JSONObject

/** The visual label stays compact. TalkBack hears the duration in full. */
internal data class JobEdge(val label: String, val spoken: String = label)

private fun edgeSpan(seconds: Long, running: Boolean): JobEdge {
    val minutes = maxOf(1L, (seconds + 30) / 60)
    val hours = (seconds + 1800) / 3600
    val (count, unit) = when {
        minutes < 60 -> minutes to "minute"
        hours < 48 -> hours to "hour"
        else -> ((seconds + 43200) / 86400) to "day"
    }
    val spoken = "$count $unit" + if (count == 1L) "" else "s"
    val short = count.toString() + unit.first()
    return if (running) JobEdge("$short so far", "Running for $spoken") else JobEdge("$short late", "$spoken late")
}

internal fun JSONObject.jobEdge(now: Instant, zone: ZoneId = ZoneId.systemDefault()): JobEdge? {
    val signal = jobSignal()
    if (signal.state == "running") {
        val start = parseMoment(optJSONObject("latest_execution")?.str("claimed_at").orEmpty())
            ?: parseMoment(str("started_at")) ?: return null
        val elapsed = Duration.between(start, now).seconds
        // A day-old claim belongs to the previous invocation while a Run Now is starting.
        return if (elapsed in 0L until 86400L) edgeSpan(elapsed, true) else null
    }
    if (signal.state == "paused") return null
    val completed = signal.state == "completed"
    val next = (if (completed) parseMoment(str("last_run_at")) else signal.next) ?: return null
    if (!completed) {
        if (signal.late(now)) return edgeSpan(Duration.between(next, now).seconds, false)
        if (next <= now) return JobEdge("Now", "Due now")
        val seconds = Duration.between(now, next).seconds
        if (seconds < 3600) {
            val minutes = maxOf(1L, (seconds + 30) / 60)
            return JobEdge("in $minutes min", "Next in $minutes minute" + if (minutes == 1L) "" else "s")
        }
    }
    val today = now.atZone(zone).toLocalDate()
    val date = next.atZone(zone)
    val day = date.toLocalDate()
    val label = when (java.time.temporal.ChronoUnit.DAYS.between(today, day)) {
        0L -> if (completed) "Today" else clockLabel(date.toLocalTime())
        1L -> "Tomorrow"
        -1L -> "Yesterday"
        in -6L..6L -> date.format(DateTimeFormatter.ofPattern("EEE"))
        else -> date.format(DateTimeFormatter.ofPattern(if (day.year == today.year) "MMM d" else "MMM d, yyyy"))
    }
    return JobEdge(label, if (completed) "Last ran $label" else "Next $label")
}

internal fun JSONObject.runTiming(now: Instant, zone: ZoneId = ZoneId.systemDefault()): String =
    jobEdge(now, zone)?.label.orEmpty()

@Composable
internal fun JobHeading(state: Schedules, section: String, rows: List<JSONObject>) {
    val badge = LocalJobBadge.current
    val attention = section == "Needs attention"
    val runs = if (attention && badge != null) rows.mapNotNull { it.jobSignal().failure }.toSet() - badge.dismissed else emptySet()
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().padding(start = 9.dp, top = 10.dp).heightIn(min = 42.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (attention || section == "Running") {
            Icon(if (attention) Icons.Outlined.Warning else Icons.Outlined.PlayCircle, null, Modifier.size(17.dp),
                tint = if (attention) colors.error else colors.onSurfaceVariant)
            Spacer(Modifier.width(5.dp))
        }
        Text("$section  ${rows.size}", Modifier.weight(1f).semantics { heading() },
            color = colors.onSurfaceVariant, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
        if (runs.isNotEmpty() && badge != null) TextButton(onClick = {
            val count = if (runs.size == 1) "this failed run" else "these ${runs.size} failed runs"
            state.host.ask("Dismiss failure alerts?", "Hide alerts for $count on this device. Job schedules, history and overdue alerts stay the same.", "Dismiss") {
                val current = state.jobs.data?.jobs.orEmpty().mapNotNull { it.jobSignal().failure }.toSet()
                val active = runs.intersect(current) - badge.dismissed
                if (!badge.active || active != runs) state.host.info("These alerts changed. Review the latest jobs.")
                else {
                    badge.dismiss(runs, true)
                    state.host.info("Failure alerts dismissed.", "Undo") { badge.dismiss(runs, false) }
                }
            }
        }, modifier = Modifier.testTag("jobs.dismiss.visible")) { Text("Dismiss") }
    }
}

@Composable
internal fun JobRow(job: JSONObject, title: String, section: String, now: Instant, dismissed: Set<String>, open: () -> Unit) {
    val bot = LocalBotPortraits.current[job.owner]
    val colors = MaterialTheme.colorScheme
    val signal = job.jobSignal()
    val late = signal.late(now) && section == "Needs attention"
    val status = when {
        section == "Needs attention" && (signal.state == "error" || signal.failure != null && signal.failure !in dismissed) ->
            if (signal.state == "error") "Schedule error" else "Last run failed"
        late -> "Overdue"
        section in setOf("Running", "Paused", "Completed") -> section
        else -> ""
    }
    val warning = 0xb65d00.readableOn(colors.surface.skinRgb).paintColor
    val whenNext = job.jobEdge(now)
    val schedule = masked(job.jobWords(now))
    val info = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, lineHeight = 17.sp, letterSpacing = 0.sp)
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = open)
        .heightIn(min = 57.dp).padding(horizontal = 9.dp, vertical = 8.dp),
        verticalAlignment = Alignment.Top) {
        val owner = bot?.name ?: job.owner
        if (bot != null) Face(bot, 23.dp, Modifier.semantics { contentDescription = owner })
        else Icon(Icons.Outlined.Schedule, owner, Modifier.size(23.dp), tint = colors.onSurfaceVariant)
        Spacer(Modifier.width(9.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(title, Modifier.weight(1f), fontSize = 17.sp, lineHeight = 22.sp,
                    maxLines = 3, overflow = TextOverflow.Ellipsis)
                if (whenNext != null) Text(whenNext.label, Modifier.widthIn(max = 105.dp).padding(start = 6.dp)
                    .semantics { contentDescription = whenNext.spoken },
                    style = info, color = if (late) warning else colors.onSurfaceVariant)
            }
            Text(androidx.compose.ui.text.buildAnnotatedString {
                if (status.isNotBlank()) {
                    pushStyle(androidx.compose.ui.text.SpanStyle(color = when {
                        status == "Overdue" -> warning
                        section == "Needs attention" -> colors.error
                        else -> colors.onSurfaceVariant
                    }))
                    append(status)
                    pop()
                    append(" · ")
                }
                if (bot == null) append("$owner · ")
                append(schedule)
            }, color = colors.onSurfaceVariant, style = info, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}
