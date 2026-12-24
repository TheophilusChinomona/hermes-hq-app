package com.hqbot.android.teammates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountTree
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.StopCircle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
internal fun ActivityHint(text: String, error: Boolean = false, announce: Boolean = false) {
    Text(text, Modifier.fillMaxWidth().padding(vertical = 6.dp).semantics {
        if (announce) liveRegion = LiveRegionMode.Polite
    }, color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyMedium)
}

@Composable
internal fun Subheading(title: String) {
    Text(title, Modifier.padding(top = 6.dp).semantics { heading() }, style = MaterialTheme.typography.titleSmall)
}

@Composable
internal fun ReadableText(text: String, limit: Int = 7, more: String = "Show more", mono: Boolean = false) {
    if (text.isEmpty()) return
    var expanded by remember { mutableStateOf(false) }
    var overflow by remember(text) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth()) {
        SelectionContainer {
            Text(text, if (mono) Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer,
                RoundedCornerShape(12.dp)).padding(12.dp) else Modifier.fillMaxWidth(),
                style = if (mono) MaterialTheme.typography.bodySmall else MaterialTheme.typography.bodyMedium,
                fontFamily = if (mono) FontFamily.Monospace else null,
                maxLines = if (expanded) Int.MAX_VALUE else limit, overflow = TextOverflow.Ellipsis,
                onTextLayout = { if (!expanded && overflow != it.hasVisualOverflow) overflow = it.hasVisualOverflow })
        }
        if (overflow || expanded) TextButton(onClick = { expanded = !expanded }) {
            Text(if (expanded) "Show less" else more)
        }
    }
}

private fun HelperStatus.icon(): ImageVector = when (this) {
    HelperStatus.Done -> Icons.Default.CheckCircle
    HelperStatus.Failed, HelperStatus.Timeout -> Icons.Default.ErrorOutline
    HelperStatus.Stopped, HelperStatus.Inactive -> Icons.Default.StopCircle
    HelperStatus.Queued, HelperStatus.Dispatched, HelperStatus.Unknown -> Icons.Default.Schedule
    HelperStatus.Running -> Icons.Default.AccountTree
}

private fun HelperRun.problem() = status == HelperStatus.Failed || status == HelperStatus.Timeout || refused

@Composable
private fun helperTime(controller: TeammateController, live: Boolean): Long {
    var now by remember { mutableLongStateOf(controller.now()) }
    LaunchedEffect(live) {
        while (live) {
            now = controller.now()
            delay(1000)
        }
    }
    return now
}

@Composable
internal fun HelperList(
    controller: TeammateController, helpers: List<HelperRun>, state: TeammateState, reports: Boolean,
) {
    val now = helperTime(controller, helpers.any { it.status.live })
    LazyColumn(state = LocalActivityScroll.current, contentPadding = PaddingValues(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (TeammateMethod.Helpers in state.stale) item {
            ActivityHint("Couldn’t verify the current helpers. Showing recent activity.", true, true)
        }
        if (TeammateMethod.Helpers in state.loading) item { ActivityHint("Checking for helpers…") }
        if (helpers.isEmpty()) item { ActivityHint("No helpers to show for this request.") }
        items(helpers, key = { it.id }) { helper ->
            val latest = helper.steps.lastOrNull()
            val detail = listOfNotNull(
                helper.number?.let { "Helper $it" }, helper.status.label, helper.elapsedMillis(now)?.let(::elapsed),
                helper.model.takeIf(String::isNotEmpty),
                if (helper.report.isNotEmpty()) helper.report else latest?.title,
            ).joinToString(" · ")
            Surface(shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surfaceContainerLow) {
                Column {
                    ActivityRow(helper.status.icon(), helper.assignment, detail, alert = helper.problem()) {
                        controller.open(TeamPage.Child(helper.id))
                    }
                    if (reports) Column(Modifier.padding(horizontal = 12.dp).padding(bottom = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        HelperReport(helper)
                    }
                }
            }
        }
    }
}

@Composable
internal fun HelperDetail(
    controller: TeammateController, state: TeammateState, nav: TeamNavigation, id: String, resumed: Boolean,
) {
    val helper = state.helpers.singleOrNull { it.id == id }
    if (helper == null) {
        Box(Modifier.padding(16.dp)) { ActivityHint("This helper is no longer available.") }
        return
    }
    val now = helperTime(controller, helper.status.live && resumed)
    val busy = state.busyChild != null
    val draft = nav.drafts[id].orEmpty()
    val send = controller.eligible(helper, HelperAction.Steer)
    val stop = controller.eligible(helper, HelperAction.Stop)
    val jobs = rememberCoroutineScope()
    val colors = MaterialTheme.colorScheme
    LazyColumn(state = LocalActivityScroll.current, contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(helper.status.icon(), null, Modifier.size(20.dp), if (helper.problem()) colors.error else colors.primary)
                Text(listOfNotNull(helper.number?.let { "Helper $it" }, helper.status.label,
                    helper.elapsedMillis(now)?.let(::elapsed)).joinToString(" · "),
                    Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                if (stop) TextButton(onClick = { controller.review(id, HelperAction.Stop) }, enabled = resumed && !busy,
                    colors = ButtonDefaults.textButtonColors(contentColor = colors.error)) { Text("Stop") }
            }
        }
        item {
            ReadableText(helper.assignment, limit = 3, more = "Full assignment")
            val route = listOfNotNull(
                helper.requestedRoute.takeIf(String::isNotEmpty)?.let { "Requested $it" },
                helper.route.takeIf(String::isNotEmpty)?.let { "Used $it" }, helper.model.takeIf(String::isNotEmpty),
                if (helper.fallback) "Fallback used" else null, if (helper.refused) "Route refused" else null,
                counted(helper.tools, "tool"),
            ).joinToString(" · ")
            ActivityHint(route)
        }
        if (helper.status.live && !helper.verified && helper.callId == null) item {
            ActivityHint("Live controls require a current helper list.")
            if (controller.permits(TeammateMethod.Helpers)) {
                TextButton(onClick = { jobs.launch { controller.refreshHelpers() } },
                    enabled = resumed && !busy && TeammateMethod.Helpers !in state.loading) { Text("Refresh helpers") }
            }
        }
        if (helper.verified && !helper.acceptsGuidance && helper.status.live) item {
            ActivityHint("This helper isn’t accepting guidance.")
        }
        if (send || draft.isNotEmpty()) item {
            val withheld = draft.isNotBlank() && safeGuidance(draft) == null
            OutlinedTextField(
                value = draft, onValueChange = { if (!busy) controller.draft(id, it) },
                modifier = Modifier.fillMaxWidth(), readOnly = !send || busy || !resumed,
                label = { Text(if (send) "Steer this helper" else "Unsent guidance") },
                minLines = 2, maxLines = 5, isError = withheld,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Default),
                supportingText = {
                    Text(when {
                        withheld -> "Remove private content before review."
                        draft.length == GUIDANCE_LIMIT -> "Character limit reached."
                        !send -> "This draft stays on this device."
                        else -> "Only this helper receives the guidance."
                    })
                },
            )
            if (send) Button(onClick = { controller.review(id, HelperAction.Steer) },
                enabled = !busy && resumed && draft.isNotBlank() && !withheld,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Review guidance") }
            if (!send && draft.isNotEmpty() && !busy) TextButton(onClick = { controller.draft(id, "") }) {
                Text("Discard unsent guidance")
            }
        }
        if (state.busyChild == id) item { ActivityHint("Checking this helper…", announce = true) }
        state.feedback[id]?.let { text ->
            item { ActivityHint(text, error = text.startsWith("Outcome unknown") || text.startsWith("Couldn’t"), announce = true) }
        }
        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { HelperReport(helper) }
        }
        if (helper.verified && helper.status.live && controller.permits(TeammateMethod.Output)) item {
            if (TeammateMethod.Output in state.stale) ActivityHint("Couldn’t refresh the output.", true)
            TextButton(onClick = { jobs.launch { controller.refreshOutput(id) } },
                enabled = resumed && !busy && TeammateMethod.Output !in state.loading) {
                Text(if (helper.output.isEmpty()) "Check output" else "Refresh output")
            }
        }
    }
}

@Composable
private fun HelperReport(helper: HelperRun) {
    if (helper.report.isNotEmpty()) {
        Subheading("Report")
        ReadableText(helper.report)
    }
    if (helper.steps.isNotEmpty()) {
        var all by remember { mutableStateOf(false) }
        Subheading("Steps")
        val steps = if (all) helper.steps else helper.steps.takeLast(12)
        for (step in steps) {
            val stamp = step.atMillis?.let { time ->
                helper.startedMillis?.let { start -> if (time >= start) elapsed(time - start) else null }
            }
            Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                Text(listOfNotNull(if (step.failed) "Failed" else null, step.title, stamp).joinToString(" · "),
                    style = MaterialTheme.typography.labelLarge, color = if (step.failed) MaterialTheme.colorScheme.error
                        else MaterialTheme.colorScheme.onSurface)
                if (step.detail.isNotEmpty()) ReadableText(step.detail, 3)
            }
        }
        if (helper.steps.size > 12) TextButton(onClick = { all = !all }) {
            Text(if (all) "Latest 12" else "Show all ${helper.steps.size} steps")
        }
    }
    if (helper.files.isNotEmpty()) {
        Subheading("Files")
        ReadableText(helper.files.joinToString("\n") { (if (it.written) "Wrote " else "Read ") + it.name })
    }
    if (helper.output.isNotEmpty()) {
        Subheading(if (helper.shortened) "Recent output" else "Output")
        ReadableText(helper.output, 12, "Show more output", mono = true)
    }
    if (helper.report.isBlank() && helper.steps.isEmpty() && helper.files.isEmpty() && helper.output.isEmpty()) {
        ActivityHint(if (helper.status.live) "No steps reported yet." else "No report available.")
    }
}

@Composable
internal fun ReviewContent(
    controller: TeammateController, review: HelperReview, resumed: Boolean, onConfirm: () -> Unit,
) {
    val steer = review.action == HelperAction.Steer
    val scope = controller.scope
    val colors = MaterialTheme.colorScheme
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            val profile = if (scope.demo) "Fictional chat" else publicWords(scope.profile, 100).ifBlank { "Current Bot" }
            Subheading("$profile · Helper ${review.number}")
            Text(review.assignment, style = MaterialTheme.typography.bodyLarge)
        }
        if (steer) item {
            Subheading("Guidance")
            Text(review.text.orEmpty(), Modifier.fillMaxWidth().background(colors.surfaceContainer,
                RoundedCornerShape(12.dp)).padding(12.dp), style = MaterialTheme.typography.bodyMedium)
        }
        item {
            ActivityHint(when {
                scope.demo -> "This only changes the in-memory sample."
                steer -> "Queue these words for this helper’s next checkpoint. The helper may finish before it reads them."
                else -> "This interrupts only the selected helper. Other helpers and the Bot’s reply continue."
            })
        }
        item {
            Button(
                onClick = onConfirm, enabled = resumed, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                colors = if (steer) ButtonDefaults.buttonColors()
                    else ButtonDefaults.buttonColors(containerColor = colors.error, contentColor = colors.onError),
            ) { Text(if (steer) "Send guidance" else "Confirm stop") }
            TextButton(onClick = { controller.back() }, modifier = Modifier.fillMaxWidth()) {
                Text(if (steer) "Keep editing" else "Cancel")
            }
        }
    }
}
