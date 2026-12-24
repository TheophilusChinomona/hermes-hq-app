package com.hqbot.android.teammates

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.AccountTree
import androidx.compose.material.icons.filled.Checklist
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.History
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

internal fun counted(count: Int, one: String, many: String = one + "s") =
    "$count " + if (count == 1) one else many

internal fun elapsed(ms: Long): String {
    val seconds = ms.coerceAtLeast(0) / 1000
    return when {
        seconds < 60 -> "${seconds}s"
        seconds < 3600 -> "${seconds / 60}m ${seconds % 60}s"
        else -> "${seconds / 3600}h ${seconds / 60 % 60}m"
    }
}

internal fun stamp(at: Long?): String = at?.let {
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT).withZone(ZoneId.systemDefault())
        .format(Instant.ofEpochMilli(it))
}.orEmpty()

internal fun List<HelperRun>.summary(): String {
    val running = count { it.status == HelperStatus.Running }
    val queued = count { it.status == HelperStatus.Queued }
    val failed = count { it.status == HelperStatus.Failed || it.status == HelperStatus.Timeout }
    return when {
        running > 0 -> counted(running, "helper") + " working" + if (failed > 0) " · $failed failed" else ""
        queued > 0 -> counted(queued, "helper") + " queued"
        failed > 0 -> counted(failed, "helper") + " failed"
        else -> counted(size, "helper") + if (all { it.status == HelperStatus.Done }) " done" else ""
    }
}

internal fun SavedGroup.subtitle(): String = listOfNotNull(
    counted(members.size, "update"), if (stepCount > 0) counted(stepCount, "step") else null,
    stamp(members.firstOrNull()?.atMillis).ifBlank { null },
).joinToString(" · ")

internal fun TaskProgress.label(): String =
    if (steps.isEmpty()) "Saved notes" else "$done of ${steps.size} complete"

@Composable
internal fun ActivityRow(
    icon: ImageVector, title: String, detail: String = "", modifier: Modifier = Modifier,
    alert: Boolean = false, onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(
        modifier.fillMaxWidth().heightIn(min = 52.dp).clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onClick).padding(horizontal = 10.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(32.dp).background(colors.surfaceContainerHigh, CircleShape), contentAlignment = Alignment.Center) {
            Icon(icon, null, Modifier.size(18.dp), tint = if (alert) colors.error else colors.primary)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
            if (detail.isNotEmpty()) Text(detail, style = MaterialTheme.typography.bodySmall,
                color = colors.onSurfaceVariant, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, Modifier.size(19.dp), tint = colors.onSurfaceVariant)
    }
}

@Composable
private fun ChatPill(
    icon: ImageVector, words: String, description: String, alert: Boolean = false, action: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Box(Modifier.heightIn(min = 48.dp).widthIn(max = 280.dp).clip(RoundedCornerShape(20.dp))
        .clickable(role = Role.Button, onClick = action)
        .semantics { contentDescription = description }, contentAlignment = Alignment.Center) {
        Row(
            Modifier.background(colors.surfaceContainerHigh, RoundedCornerShape(20.dp))
                .padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, null, Modifier.size(17.dp), if (alert) colors.error else colors.primary)
            Text(words, style = MaterialTheme.typography.labelLarge, color = colors.onSurface,
                maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

/**
 * Place immediately above the composer. Mount the parent's existing background entry
 * in backgroundAction if desired. Pass visible request keys to avoid duplicate pills.
 */
@Composable
fun TeammateShelf(
    controller: TeammateController,
    modifier: Modifier = Modifier,
    holdProgress: Boolean = false,
    visibleRequests: Set<String> = emptySet(),
    backgroundAction: (@Composable () -> Unit)? = null,
) {
    val state by controller.state.collectAsStateWithLifecycle()
    if (controller.access() == null) return
    val helpers = state.helpers.filter { it.requestKey !in visibleRequests && (it.callId == null || it.status.live) }
    val plan = state.progress?.takeIf { state.showProgress && !holdProgress }
    if (helpers.isEmpty() && state.waits.isEmpty() && plan == null && backgroundAction == null) return
    Row(modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (state.waits.isNotEmpty()) {
            val title = state.waits.waitLabel()
            ChatPill(Icons.Default.Groups, title, "Waiting on teammates, $title",
                alert = state.waits.any { it.attention }) { controller.open(TeamPage.Waits) }
        }
        if (helpers.isNotEmpty()) {
            val label = helpers.summary()
            ChatPill(Icons.Default.AccountTree, label, "Helpers, $label") { controller.open(TeamPage.Helpers()) }
        }
        if (plan != null) {
            val words = when {
                plan.completed -> "Task complete"
                plan.active != null -> "${plan.done} of ${plan.steps.size} · ${plan.active?.title}"
                else -> "Tasks · ${plan.label()}"
            }
            ChatPill(Icons.Default.Checklist, words, "Task progress, $words") { controller.open(TeamPage.Progress(plan.runId)) }
        }
        backgroundAction?.invoke()
    }
}

/** Optional request-local shortcut. Only exact run/delegation ownership produces a line. */
@Composable
fun TeammateHelperLine(controller: TeammateController, requestKey: String, modifier: Modifier = Modifier) {
    val state by controller.state.collectAsStateWithLifecycle()
    val rows = state.helpersFor(requestKey)
    if (rows.isEmpty() || controller.access() == null) return
    val label = rows.summary()
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        ChatPill(Icons.Default.AccountTree, label, "Helpers for this request, $label") {
            controller.open(TeamPage.Helpers(requestKey))
        }
    }
}

/** Draw once at group.anchor. Leave protected rows in the parent's transcript. */
@Composable
fun TeammateUpdateLine(controller: TeammateController, group: SavedGroup, modifier: Modifier = Modifier) {
    val state by controller.state.collectAsStateWithLifecycle()
    val current = state.groupFor(group.anchor) ?: return
    if (current != group || controller.access() == null) return
    val title = if (current.members.size == 1) current.title else
        current.title + " · " + counted(current.members.size, "update")
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        ChatPill(Icons.Default.History, title, "Open ${current.title}, ${current.subtitle()}") {
            controller.open(TeamPage.Updates(current.anchor))
        }
    }
}

/** Non-scrolling section for the parent's Inspector → Activity. */
@Composable
fun TeammateInspector(controller: TeammateController, modifier: Modifier = Modifier) {
    val state by controller.state.collectAsStateWithLifecycle()
    if (controller.access() == null) return
    val canList = controller.permits(TeammateMethod.Helpers)
    val canWait = controller.permits(TeammateMethod.Waits)
    if (!canList && !canWait && state.helpers.isEmpty() && state.waits.isEmpty() &&
        state.progress == null && state.updates.isEmpty()) return
    Column(modifier.fillMaxWidth()) {
        if (state.helpers.isNotEmpty() || canList) {
            ActivityRow(Icons.Default.AccountTree, "Helpers",
                if (state.helpers.isEmpty()) "Check this chat for helper activity" else state.helpers.summary()) {
                controller.open(TeamPage.Helpers())
            }
        }
        if (state.waits.isNotEmpty() || canWait) {
            ActivityRow(Icons.Default.Groups, "Waiting on teammates",
                if (state.waits.isEmpty()) "Check for replies" else state.waits.waitLabel(),
                alert = state.waits.any { it.attention }) { controller.open(TeamPage.Waits) }
        }
        state.progress?.let { card ->
            val detail = card.summary.ifEmpty { card.active?.title ?: card.notes.lineSequence().firstOrNull().orEmpty() }
            ActivityRow(Icons.Default.Checklist, "Progress details", listOf(card.label(), detail)
                .filter(String::isNotEmpty).joinToString(" · ")) { controller.open(TeamPage.Progress(card.runId)) }
        }
        if (state.updates.isNotEmpty()) {
            ActivityRow(Icons.Default.History, "Updates", counted(state.updates.sumOf { it.members.size }, "update")) {
                controller.open(TeamPage.History)
            }
        }
    }
}
