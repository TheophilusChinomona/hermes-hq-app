package com.hqbot.android.clawimport

import android.app.DatePickerDialog
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.hqbot.android.HqApi
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.coroutines.launch

/** Mounted inside the host's openclaw:memory-import page. The host owns the header and root Back. */
@Composable
internal fun MemoryImportPage(
    api: HqApi,
    can: (String) -> Boolean,
    current: () -> Boolean,
    onMemory: () -> Unit,
    onClose: () -> Unit,
) {
    val owner = ImportOwner(api)
    val latestApi by rememberUpdatedState(api)
    val latestCan by rememberUpdatedState(can)
    val latestCurrent by rememberUpdatedState(current)
    val granted: Set<String> = if (current() && owner.matches(api)) {
        importScopes.keys.filterTo(mutableSetOf(), can)
    } else emptySet()
    val access by rememberUpdatedState(granted)
    // No saved state, retained ViewModel or application cache holds previews or approvals.
    if (PLAN !in granted && PREVIEW !in granted) {
        ImportList {
            item {
                ImportPanel {
                    ImportHeading("Memory import unavailable")
                    ImportNote("Check the active agent and gateway. Import previews require operator.admin access and a supported source.")
                    TextButton(onClick = onClose) { Text("Close") }
                }
            }
        }
        return
    }
    key(api, owner, granted) {
        val session = remember {
            ImportWorkflow(api, { latestCan(it) }) {
                latestApi === api && access == granted && latestCurrent()
            }
        }
        val view = session.state.collectAsStateWithLifecycle().value
        val scope = rememberCoroutineScope()
        val launch: (suspend () -> Unit) -> Unit = { action -> scope.launch { action() } }
        DisposableEffect(session) { onDispose { session.close() } }
        LifecycleResumeEffect(session) {
            session.foreground(true)
            onPauseOrDispose { session.foreground(false) }
        }
        LaunchedEffect(session) { session.loadAgents() }
        LaunchedEffect(session, api.readOnly) { if (api.readOnly) session.invalidateApproval() }

        val run = view.run
        val source = view.provider
        val agent = view.agent
        val filters = remember(source) { FileFilters() }
        val receipt = remember(run?.review) { ReceiptOptions() }
        val list = remember(agent, source, view.sessions, run?.review) { LazyListState() }
        LaunchedEffect(list, view.problem, view.preview, view.loading == Loading.Confirm) {
            if (view.problem != null || view.preview != null || view.loading == Loading.Confirm) list.scrollToItem(0)
        }
        ImportList(list) {
            if (run != null) {
                importResult(view, run, session, launch, receipt, onMemory, onClose)
            } else {
                if (view.problem != null) item { ImportNotice(view.problem.description, error = true) }
                if (view.loading != null) item { ImportNotice(view.loading.label) }
                if (api.readOnly) item { ImportNote("This gateway is read-only. You can preview memory without making changes.") }
                if (agent == null) {
                    agentPicker(view, session, launch)
                } else {
                    item {
                        ImportPanel {
                            ImportHeading("Destination agent")
                            Text(agent.label)
                            if (agent.id != owner.profile) ImportNote("Your active chat stays with ${owner.profile}.")
                            if (!view.sessions) view.plan?.workspace?.let { ImportNote(it) }
                            TextButton(onClick = { launch { session.loadAgents() } }, enabled = view.editing) {
                                Text("Change agent")
                            }
                        }
                    }
                    when {
                        view.sessions -> sessionSource(view, session, launch)
                        source != null -> fileSource(view, source, session, filters, launch)
                        else -> item { SourcePicker(view, session, launch) }
                    }
                }
            }
        }
        view.review?.let { review ->
            ImportConfirmation(review, enabled = session.allowed(review.method),
                dismiss = { session.dismiss(review) }, confirm = { launch { session.confirm(review) } })
        }
    }
}

@Composable
private fun ImportList(
    list: LazyListState = remember { LazyListState() },
    content: LazyListScope.() -> Unit,
) {
    Box(Modifier.fillMaxSize().imePadding().testTag("openclaw:memory-import"),
        contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            modifier = Modifier.widthIn(max = 820.dp).fillMaxSize().testTag("memory.import.list"),
            state = list,
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            content = content,
        )
    }
}

@Composable
internal fun ImportPanel(content: @Composable ColumnScope.() -> Unit) {
    Surface(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp),
            content = content)
    }
}

@Composable
internal fun ImportHeading(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
}

@Composable
internal fun ImportNote(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun ImportNotice(text: String, error: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    Text(text, style = MaterialTheme.typography.bodyMedium, color = if (error) colors.error else colors.primary,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
}

@Composable
internal fun ImportAction(label: String, enabled: Boolean, click: () -> Unit) {
    Button(onClick = click, enabled = enabled, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
        Text(label)
    }
}

@Composable
private fun Choice(label: String, detail: String?, enabled: Boolean, choose: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp)
        .clickable(enabled = enabled, role = Role.Button, onClick = choose)
        .padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.titleSmall)
            detail?.let { ImportNote(it) }
        }
        if (enabled) Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

private fun LazyListScope.agentPicker(
    view: ImportState, session: ImportWorkflow, launch: (suspend () -> Unit) -> Unit,
) {
    item {
        ImportPanel {
            ImportHeading("Choose a destination agent")
            ImportNote("Review memory from another assistant or stage memories from past sessions on this gateway.")
            if (view.loading == null && view.agents.isNullOrEmpty())
                ImportNote("No available agents. Check your gateway and refresh.")
            TextButton(onClick = { launch { session.loadAgents() } }, enabled = view.editing) { Text("Refresh agents") }
        }
    }
    items(view.agents.orEmpty()) { agent ->
        Column(Modifier.padding(horizontal = 12.dp)) {
            Choice(agent.label, if (agent.id == session.owner.profile) "Current agent" else null, view.editing) {
                launch { session.chooseAgent(agent) }
            }
            HorizontalDivider()
        }
    }
}

@Composable
private fun SourcePicker(view: ImportState, session: ImportWorkflow, launch: (suspend () -> Unit) -> Unit) {
    ImportPanel {
        ImportHeading("Choose a source")
        Column {
            val showSessions = session.allowed(PREVIEW) || session.allowed(ROLLBACK)
            if (showSessions) {
                Choice("Past sessions", if (session.allowed(PREVIEW)) "Preview trusted memories by date."
                    else "Review removal of previous backfills.", view.editing, session::chooseSessions)
            }
            view.plan?.providers?.forEachIndexed { index, provider ->
                if (showSessions || index > 0) HorizontalDivider()
                val details = when {
                    provider.error != null -> provider.error
                    provider.found == false -> "Not found on this gateway"
                    else -> provider.summary
                }
                Choice(provider.displayName(), details, view.editing) {
                    session.chooseProvider(provider)
                }
            }
        }
        if (session.allowed(PLAN)) {
            if (view.plan?.providers?.isEmpty() == true)
                ImportNote("No assistant memory found. Add an export on the gateway and refresh the plan.")
            if (view.overwrite) ImportNote("This plan includes existing files for replacement.")
            OutlinedButton(onClick = { launch { session.refreshPlan() } }, enabled = view.editing) {
                Text("Refresh import plan")
            }
        }
    }
}

internal fun Provider.displayName(): String = visible(id)?.takeUnless { it == label }?.let { "$label · $it" } ?: label

private fun LazyListScope.sessionSource(
    view: ImportState, session: ImportWorkflow, launch: (suspend () -> Unit) -> Unit,
) {
    val canPreview = session.allowed(PREVIEW)
    item {
        ImportPanel {
            ImportHeading("Past sessions")
            ImportNote("Stage trusted memories for Dreaming to consider for long-term memory. Neither date is required.")
            TextButton(onClick = { launch { session.changeSource() } }, enabled = view.editing) { Text("Change source") }
            if (canPreview) {
                DateField("From", view.dates.from, view.editing) { session.dates(view.dates.copy(from = it)) }
                DateField("To", view.dates.to, view.editing) { session.dates(view.dates.copy(to = it)) }
                OutlinedButton(onClick = { launch { session.preview() } },
                    enabled = view.editing && view.dates.valid,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text(if (view.preview == null) "Preview sessions" else "Refresh preview")
                }
            }
        }
    }
    val preview = view.preview
    if (preview != null) {
        item {
            ImportPanel {
                ImportHeading("Session preview")
                ImportNote(view.dates.describe())
                when (preview.candidates) {
                    null -> ImportNote("The gateway didn’t report a candidate count. Only a preview is available.")
                    0 -> ImportNote("No new trusted memories were found.")
                    else -> Text(preview.summary)
                }
                preview.staged?.let { ImportNote("$it staged") }
                if (preview.details.isNotEmpty()) ImportNote(preview.details.joinToString(" · "))
                if (preview.truncated) ImportNotice("Only the first batch is shown. Applying covers the entire selected range.")
            }
        }
        items(preview.perDay) { entry ->
            ImportPanel {
                Text(entry.day.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)),
                    style = MaterialTheme.typography.titleSmall)
                entry.candidates?.let { ImportNote(quantity(it, "candidate")) }
                entry.samples.forEach { Text("• $it", style = MaterialTheme.typography.bodyMedium) }
            }
        }
        if ((preview.candidates ?: 0) > 0) item {
            if (session.allowed(BACKFILL)) {
                ImportAction("Review backfill", view.editing, session::reviewSessions)
            } else ImportNote("This connection allows previews only.")
        }
    }
    if (session.allowed(ROLLBACK)) item {
        RollbackAction(view.idle, session::reviewRollback)
    }
}

@Composable
internal fun RollbackAction(enabled: Boolean, review: () -> Unit) {
    ImportPanel {
        ImportHeading("Undo past backfills")
        ImportNote("This affects every backfill for this agent, across all dates.")
        TextButton(onClick = review, enabled = enabled,
            colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) {
            Text("Review rollback")
        }
    }
}

@Composable
private fun DateField(label: String, date: LocalDate?, enabled: Boolean, change: (LocalDate?) -> Unit) {
    val context = LocalContext.current
    var show by remember { mutableStateOf(false) }
    val applyDate by rememberUpdatedState(change)
    if (show && enabled) DisposableEffect(context) {
        val initial = date ?: LocalDate.now()
        val picker = DatePickerDialog(context, { _, year, month, day -> applyDate(LocalDate.of(year, month + 1, day)) },
            initial.year, initial.monthValue - 1, initial.dayOfMonth)
        picker.setOnDismissListener { show = false }
        picker.show()
        onDispose {
            picker.setOnDismissListener(null)
            picker.dismiss()
        }
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        OutlinedButton(onClick = { show = true }, enabled = enabled, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
            val value = date?.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)) ?: "Any date"
            Text("$label · $value")
        }
        if (date != null) IconButton(onClick = { change(null) }, enabled = enabled) {
            Icon(Icons.Default.Close, "Clear ${label.lowercase()} date")
        }
    }
}
