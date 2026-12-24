package com.hqbot.android.tileschedule

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.hqbot.android.library.LibDetail
import com.hqbot.android.library.dateLabel
import com.hqbot.android.library.joinDetails
import com.hqbot.android.library.numberLabel

private fun Modifier.dismissOnEscape(dismiss: () -> Unit) = onPreviewKeyEvent { event ->
    if (event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
        dismiss()
        true
    } else false
}

@Composable
private fun SafeExit(label: String, onDismiss: () -> Unit) {
    val focus = remember { FocusRequester() }
    TextButton(onClick = onDismiss, modifier = Modifier.focusRequester(focus).testTag("tile.schedule.cancel")) {
        Text(label)
    }
    LaunchedEffect(focus) { focus.requestFocus() }
}

@Composable
internal fun FailedRunDialog(
    row: ScheduleRow, run: FailedRun, retry: Boolean, dismiss: () -> Unit, onRetry: () -> Unit
) {
    AlertDialog(
        onDismissRequest = dismiss,
        modifier = Modifier.dismissOnEscape(dismiss).testTag("tile.schedule.failedRun"),
        title = { Text("Failed run") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(joinDetails(row.name, ownerLabel(row.pin.profile)), style = MaterialTheme.typography.titleSmall)
                Text(run.kind.title, color = MaterialTheme.colorScheme.error)
                Text(run.kind.explanation)
                if (run.at > 0L) Text("${if (run.recorded) "Started" else "Last run"} · ${dateLabel(run.at)}")
                run.durationMs?.let { Text("Duration · ${if (it < 1_000) "Under a second" else "${it / 1_000} s"}") }
                run.tokens?.let { Text("Tokens used · ${numberLabel(it)}") }
                if (!run.recorded) LibDetail("There’s no separate run record. This status comes from the linked job.")
                if (row.job?.paused == true) LibDetail("Resume updates before retrying.")
                if (retry) LibDetail("Retry requests a new run of this job and leaves the failed run in history.")
            }
        },
        confirmButton = {
            if (retry) TextButton(onClick = onRetry, modifier = Modifier.testTag("tile.schedule.retry")) {
                Text("Review retry")
            } else SafeExit("Close", dismiss)
        },
        dismissButton = if (retry) { { SafeExit("Close", dismiss) } } else null
    )
}

private fun ScheduleReview.effectText(): String = when (action) {
    ScheduleAction.Create -> "This creates a recurring job and links it to this file on all devices. It can run even if linking fails."
    ScheduleAction.Link -> "Only the shared tile link changes. The existing job keeps its schedule and instructions."
    ScheduleAction.Change -> "This replaces the frequency everywhere the job is used. It keeps its current pause state."
    ScheduleAction.Pause -> "This pauses future runs everywhere these jobs are used. Work already in progress may finish."
    ScheduleAction.Resume -> "These jobs will run on schedule everywhere they are used. An overdue job may run soon."
    ScheduleAction.Run -> "This requests one run per listed job. The regular schedules stay in place."
    ScheduleAction.Retry -> "This starts a new run of the linked job. It may repeat work from the failed attempt."
}

@Composable
internal fun ScheduleReviewDialog(
    plan: ScheduleReview, demo: Boolean, enabled: Boolean, dismiss: () -> Unit, confirm: (Boolean) -> Unit
) {
    var simulate by remember(plan) { mutableStateOf(false) }
    val action = plan.action
    val page = plan.view.isPage
    val count = plan.rows.size
    val charge = action != ScheduleAction.Pause && action != ScheduleAction.Link
    AlertDialog(
        onDismissRequest = dismiss,
        modifier = Modifier.dismissOnEscape(dismiss).testTag("tile.schedule.review"),
        title = { Text(when {
            action == ScheduleAction.Create -> "Schedule this tile?"
            action == ScheduleAction.Link -> "Link this schedule?"
            action == ScheduleAction.Change -> "Change the frequency?"
            action == ScheduleAction.Retry -> "Retry this update?"
            action == ScheduleAction.Run && count == 1 -> "Update this tile now?"
            action == ScheduleAction.Run -> "Request $count updates?"
            action == ScheduleAction.Pause -> "Pause updates?"
            else -> "Resume updates?"
        }) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()).testTag("tile.schedule.targets"),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(joinDetails(plan.view.pageName, if (count == 1) "1 job" else "$count jobs"),
                    style = MaterialTheme.typography.titleSmall)
                Text(plan.effectText())
                if (charge) Text(if (demo) "Fictional demo. No Bot runs or charges."
                    else "Each run can use model tokens and paid tools. The exact cost depends on the Bot and data sources.")
                if (page && count < plan.view.rows.size) {
                    LibDetail("Only the listed jobs will change. ${plan.view.rows.size - count} other jobs are excluded.")
                }
                plan.failure?.let { LibDetail(joinDetails(it.kind.title, dateLabel(it.at)), error = true) }
                plan.frequency?.let { choice ->
                    Text(joinDetails(choice.label, choice.estimate, plan.rows.first().job?.timeZone ?: "Gateway time"),
                        style = MaterialTheme.typography.titleSmall)
                }
                for (row in plan.rows) {
                    HorizontalDivider()
                    val job = row.job
                    Text(joinDetails(row.name, ownerLabel(row.pin.profile)), Modifier.semantics { heading() },
                        style = MaterialTheme.typography.titleSmall)
                    Text(row.pin.value, style = MaterialTheme.typography.bodySmall)
                    if (job == null) {
                        LibDetail(joinDetails(row.pin.refreshName(), "Bot’s default model", "Run history only"))
                        Text("Instructions", style = MaterialTheme.typography.labelLarge)
                        Text(row.pin.instructions(), style = MaterialTheme.typography.bodySmall)
                    } else {
                        LibDetail(joinDetails(job.title, job.timing, job.timeZone, job.status))
                        LibDetail(joinDetails(job.model, job.delivery))
                        val links = plan.view.board.pins.count { it.profile == job.key.owner && it.jobId == job.key.id }
                        if (links > 1) LibDetail("This job is linked to $links tiles across the dashboard.")
                    }
                }
                if (demo && count > 1 && action in setOf(ScheduleAction.Pause, ScheduleAction.Resume)) {
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("tile.schedule.demo.skip")
                        .toggleable(simulate, role = Role.Checkbox, onValueChange = { simulate = it }),
                        verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = simulate, onCheckedChange = null)
                        Text("Demo · Skip one job before sending", Modifier.padding(start = 10.dp))
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { confirm(simulate) }, enabled = enabled,
                modifier = Modifier.testTag("tile.schedule.confirm")) { Text(action.title) }
        },
        dismissButton = { SafeExit("Cancel", dismiss) }
    )
}
