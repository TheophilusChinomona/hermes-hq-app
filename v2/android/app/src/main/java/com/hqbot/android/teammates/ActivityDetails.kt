package com.hqbot.android.teammates

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Circle
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.PlayCircle
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

@Composable
private fun ActivityCard(marked: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp),
        color = if (marked) colors.secondaryContainer else colors.surfaceContainerLow,
        contentColor = if (marked) colors.onSecondaryContainer else colors.onSurface) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp), content = content)
    }
}

@Composable
internal fun WaitDetails(
    controller: TeammateController, state: TeammateState, onChat: ((TeammateTarget) -> Unit)?,
) {
    val rows = state.waits
    LazyColumn(state = LocalActivityScroll.current, contentPadding = PaddingValues(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (TeammateMethod.Waits in state.stale || controller.access()?.connected != true) item {
            ActivityHint("Couldn’t refresh. Showing the last known status.", error = true, announce = true)
        }
        if (rows.isEmpty()) item {
            ActivityHint(if (TeammateMethod.Waits in state.loading) "Checking for replies…" else "Nothing waiting.")
        }
        items(rows, key = { it.id }) { wait ->
            val target = controller.destination(wait)
            ActivityCard {
                Text(wait.name, style = MaterialTheme.typography.titleMedium)
                Text(wait.detail, style = MaterialTheme.typography.labelLarge,
                    color = if (wait.attention) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
                if (wait.preview.isNotEmpty()) ReadableText(wait.preview, 3)
                if (wait.sinceMillis != null) ActivityHint("Updated ${stamp(wait.sinceMillis)}")
                if (wait.unknownOutcome) ActivityHint(
                    "This teammate may already have acted. Check its chat before asking again.", true)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    if (target != null && onChat != null) {
                        FilledTonalButton(
                            onClick = {
                                if (controller.destination(wait) == target) {
                                    controller.back(all = true)
                                    onChat(target)
                                }
                            },
                            modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                                .semantics { contentDescription = "Open ${wait.name}" },
                        ) { Text("Open chat") }
                    }
                    TextButton(onClick = { controller.dismissWait(wait) },
                        modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                            .semantics { contentDescription = "Dismiss ${wait.name}, ${wait.detail}" }) { Text("Dismiss") }
                }
            }
        }
        if (rows.isNotEmpty()) item {
            ActivityHint("Dismiss hides this status on this device. A changed status can reappear. Nothing is resent.")
            if (rows.size > 1) TextButton(onClick = { controller.dismissWaits(rows) }) { Text("Dismiss all") }
        }
    }
}

@Composable
internal fun ProgressDetails(controller: TeammateController, state: TeammateState, runId: String?) {
    val plan = state.progress?.takeIf { it.runId == runId }
    if (plan == null) {
        Column(Modifier.fillMaxWidth().padding(16.dp)) {
            ActivityHint("This progress update is no longer current.")
            if (state.progress != null) TextButton(onClick = controller::showLatestProgress) {
                Text("View latest progress")
            }
        }
        return
    }
    val colors = MaterialTheme.colorScheme
    LazyColumn(state = LocalActivityScroll.current, contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            if (state.readingProgress || TeammateMethod.Progress in state.loading) ActivityHint("Refreshing progress…")
            if (state.progressError) ActivityHint("Couldn’t refresh progress. The saved update is still available.", true, true)
            if (plan.steps.isNotEmpty()) {
                Text(if (plan.completed) "Task complete" else plan.label(), style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(8.dp))
                LinearProgressIndicator(progress = { plan.done.toFloat() / plan.steps.size }, modifier = Modifier.fillMaxWidth())
            }
            if (plan.summary.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                ReadableText(plan.summary)
            }
            if (plan.updatedMillis != null) ActivityHint("Updated ${stamp(plan.updatedMillis)}")
        }
        items(plan.steps) { step ->
            Row(Modifier.fillMaxWidth().padding(start = (step.depth.coerceAtMost(3) * 12).dp, top = 6.dp, bottom = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                val icon = when (step.status) {
                    PlanStatus.Completed -> Icons.Default.CheckCircle
                    PlanStatus.Active -> Icons.Default.PlayCircle
                    else -> Icons.Default.Circle
                }
                Icon(icon, null, Modifier.size(if (step.status == PlanStatus.Pending) 14.dp else 20.dp),
                    if (step.status in setOf(PlanStatus.Completed, PlanStatus.Active)) colors.primary else colors.onSurfaceVariant)
                Column(Modifier.weight(1f)) {
                    Text(step.title, style = MaterialTheme.typography.bodyLarge)
                    Text(step.status.label, color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
                    if (step.note.isNotEmpty()) ReadableText(step.note)
                }
            }
        }
        if (plan.notes.isNotEmpty()) item {
            Subheading("Notes")
            ReadableText(plan.notes, limit = 12)
        }
        if (plan.timeline.isNotEmpty()) {
            item { Subheading("Steps and notes") }
            items(plan.timeline, key = { it.key }) { item -> UpdateMember(controller, item, false) }
        }
        item {
            ActivityHint("Revision ${plan.revision}")
            if (state.showProgress) TextButton(onClick = {
                if (controller.hideProgress(plan)) controller.back()
            }) { Text("Hide from chat") }
        }
    }
}

@Composable
private fun UpdateMember(controller: TeammateController, item: SavedUpdate, marked: Boolean) {
    ActivityCard(marked) {
        if (item.kind == UpdateKind.Tool || item.kind == UpdateKind.Files) {
            ActivityRow(if (item.failed) Icons.Default.ErrorOutline else Icons.Default.Build, item.title,
                listOfNotNull(if (item.failed) "Failed" else null, stamp(item.atMillis).takeIf(String::isNotEmpty),
                    item.durationMillis?.let(::elapsed)).joinToString(" · "), alert = item.failed) {
                controller.open(TeamPage.Step(item))
            }
        } else {
            Text(item.title, style = MaterialTheme.typography.titleSmall)
            if (item.atMillis != null) Text(stamp(item.atMillis), style = MaterialTheme.typography.labelSmall)
            if (item.body.isNotEmpty()) ReadableText(item.body, limit = if (marked) Int.MAX_VALUE else 7)
            if (item.step != null) TextButton(onClick = { controller.open(TeamPage.Step(item)) }) { Text("Open step") }
        }
    }
}

@Composable
internal fun UpdateDetails(controller: TeammateController, group: SavedGroup?, selected: String) {
    if (group == null) {
        Box(Modifier.padding(16.dp)) { ActivityHint("This update is no longer in the loaded conversation.") }
        return
    }
    Column(Modifier.fillMaxWidth()) {
        Text(group.subtitle(), Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        LazyColumn(state = LocalActivityScroll.current, contentPadding = PaddingValues(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            items(group.members, key = { it.key }) { member ->
                UpdateMember(controller, member, member.key == selected && selected != group.anchor)
            }
        }
    }
}

@Composable
internal fun StepDetails(
    controller: TeammateController, state: TeammateState, original: SavedUpdate, onStep: ((TeammateStep) -> Unit)?,
) {
    fun current(value: TeammateState): SavedUpdate? {
        val candidates = value.groupFor(original.key)?.members.orEmpty() + value.progress?.timeline.orEmpty()
        return candidates.firstOrNull { it.key == original.key && it.step == original.step && it.runId == original.runId }
    }
    val present = current(state)
    LazyColumn(state = LocalActivityScroll.current, contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (present == null) item { ActivityHint("This step is no longer available.") }
        else item {
            if (present.failed) ActivityHint("This step failed.", true)
            if (present.atMillis != null) ActivityHint(stamp(present.atMillis))
            if (present.body.isEmpty()) ActivityHint("No public preview available.")
            else ReadableText(present.body, limit = 20, mono = true)
            if (present.shortened) ActivityHint("Showing a shortened result.")
            val ref = present.step
            if (ref != null && onStep != null) TextButton(onClick = {
                if (controller.access()?.foreground == true && ref.scope == controller.scope &&
                    current(controller.state.value)?.step == ref) {
                    controller.back(all = true)
                    onStep(ref)
                }
            }) { Text("Open full result") }
        }
    }
}
