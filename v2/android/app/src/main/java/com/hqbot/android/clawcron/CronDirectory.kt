package com.hqbot.android.clawcron

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import com.hqbot.android.ActionIcon
import com.hqbot.android.ActionPage
import com.hqbot.android.LocalActionModel
import com.hqbot.android.PageAction
import com.hqbot.android.PageChatButton
import com.hqbot.android.PageSearchBar
import com.hqbot.android.pullToSearch
import com.hqbot.android.resting
import com.hqbot.android.work.QuickEntryBar

internal class CronListState {
    val list = LazyListState()
    val search = FocusRequester()
    var focusSearch by mutableStateOf(false)
    var focused by mutableStateOf(false)
    var query by mutableStateOf("")
    var section by mutableStateOf<JobSection?>(null)
    var completedOpen by mutableStateOf(false)
    var filter by mutableStateOf(RunFilter())
    var returning by mutableStateOf<String?>(null)
}

@Composable
internal fun SearchControl(label: String, state: CronListState, openFirst: () -> Unit) {
    val scope = rememberCoroutineScope()
    CronSearch(label, state.query, { words ->
        state.query = words
        scope.launch { state.list.scrollToItem(0) }
    }, state.search, { state.focused = it }, openFirst)
    LaunchedEffect(state.focusSearch) {
        if (state.focusSearch) {
            state.search.requestFocus()
            state.focusSearch = false
        }
    }
    DisposableEffect(state) { onDispose { state.focused = false } }
}

@Composable
internal fun ReturnFocus(state: CronListState, key: String, content: @Composable (Modifier) -> Unit) {
    val request = remember { FocusRequester() }
    content(Modifier.focusRequester(request))
    LaunchedEffect(state.returning, key) {
        if (state.returning == key) {
            request.requestFocus()
            state.returning = null
        }
    }
}

@Composable
internal fun CronDirectoryPage(
    view: CronView, events: CronEvents, list: CronListState, now: Long, reset: (() -> Unit)?,
) {
    val owner = events.session.owner
    val jobs = view.directory?.jobs.orEmpty()
    val sections = remember(jobs, now, list.query) {
        jobs.filter { it.matches(list.query) }.groupBy { it.section(now) }
    }
    val visible = JobSection.entries.filter { (list.section == null || it == list.section) && sections[it]?.isNotEmpty() == true }
    val foldable = list.query.isBlank() && list.section == null
    val completedVisible = !foldable || list.completedOpen
    val creating = owner.allows(CronAction.Create)
    val canAdd = view.screen == CronScreen.Jobs && view.allows(owner, CronAction.Create)
    val scope = rememberCoroutineScope()
    val model = LocalActionModel.current
    val action = model?.resting(ActionPage.JOBS, canAdd) ?: PageAction.HIDDEN
    val hosted = model != null && view.screen == CronScreen.Jobs && view.directory != null
    val search = hosted && (list.focusSearch || list.query.isNotEmpty() || action == PageAction.SEARCH)
    fun openFirst() {
        val job = visible.firstNotNullOfOrNull { section ->
            if (section == JobSection.Completed && !completedVisible) null
            else sections[section]?.firstOrNull { it.id != null }
        }
        if (job != null && !view.busy && !view.uncertain) events.launch { open(job) }
    }
    Column(Modifier.fillMaxSize()) {
        LazyColumn(
        state = list.list, modifier = Modifier.weight(1f).fillMaxWidth().testTag("cron.directory")
            .pullToSearch(hosted && !list.focusSearch && jobs.isNotEmpty()) { list.focusSearch = true },
        contentPadding = cronInset, verticalArrangement = cronSpace,
    ) {
        item(key = "tools") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Box(Modifier.weight(1f)) { CronHeading("@${owner.profile}") }
                    if (hosted && !search && jobs.isNotEmpty()) {
                        ActionIcon("Search jobs", "search") { list.focusSearch = true }
                    }
                    RefreshAction(!view.busy, events.refresh)
                }
                if (reset != null) DemoControls(reset, !view.busy)
                if (view.screen == CronScreen.Jobs) CronFeedback(view, events.refresh)
                if (view.allows(owner, CronAction.Undo)) {
                    TextButton(onClick = { events.review(CronAction.Undo, view) }) {
                        Text("Undo creation of ${view.recent?.job?.title.orEmpty()}")
                    }
                }
                if (view.directory != null) {
                    when {
                        owner.readOnly || CronAction.entries.none { owner.allows(it) } ->
                            Hint("Browsing only. OpenClaw requires admin access to change jobs.")
                        owner.allows(CronRead.Agents) && !view.directory.rosterVerified ->
                            Hint("Couldn’t verify this agent. Refresh the directory to enable changes.", warn = true)
                    }
                    if (view.directory.skipped) Hint("Some job records couldn’t be verified.")
                    if (!hosted && jobs.isNotEmpty()) SearchControl("Search jobs", list, ::openFirst)
                    Actions {
                        if (creating && view.screen == CronScreen.Jobs) {
                            Button(enabled = canAdd, onClick = { events.session.edit(CronAction.Create, null) },
                                modifier = Modifier.testTag("cron.new")) {
                                Icon(Icons.Outlined.Add, null)
                                Spacer(Modifier.width(6.dp))
                                Text("New job")
                            }
                            TextButton(enabled = canAdd || view.quickOpen, onClick = { events.session.quick(!view.quickOpen) }) {
                                Text(when {
                                    view.quickOpen -> "Close quick add"
                                    view.quick.text.isNotEmpty() -> "Continue quick add"
                                    else -> "Quick add"
                                })
                            }
                        }
                        if (jobs.isNotEmpty()) Choice<JobSection?>(
                            "Status", list.section, listOf(null) + JobSection.entries,
                            { section ->
                                val count = if (section == null) sections.values.sumOf { it.size }
                                else sections[section]?.size ?: 0
                                "${section?.label ?: "All jobs"} ($count)"
                            }, {
                                list.section = it
                                scope.launch { list.list.scrollToItem(0) }
                            },
                        )
                        if (view.screen == CronScreen.Jobs && owner.allows(CronRead.Runs)) {
                            TextButton(enabled = !view.busy, onClick = { events.launch { runs() } }) {
                                Text("Run history")
                            }
                        }
                    }
                    if (view.quickOpen && view.screen == CronScreen.Jobs) QuickAdd(view.quick, events, canAdd)
                    if (owner.allows(CronRead.Status) && !owner.allows(CronRead.Runs)) {
                        SchedulerSummary(view, events, showRuns = false)
                    } else if (view.scheduler?.enabled == false) {
                        Hint("The gateway scheduler is off. Automatic runs are paused.", warn = true)
                    }
                }
            }
        }
        if (view.directory != null && visible.isEmpty()) item {
            JobCard(if (jobs.isEmpty()) "No jobs" else "No matching jobs") {
                if (jobs.isEmpty()) {
                    Hint(if (canAdd) "Choose New job to schedule a prompt for @${owner.profile}."
                        else "There are no scheduled jobs for @${owner.profile}.")
                } else {
                    TextButton(onClick = { list.query = ""; list.section = null }) { Text("Clear filters") }
                }
            }
        }
        if (view.directory == null && !view.busy && view.notice == null) item {
            OutlinedButton(onClick = events.refresh) { Text("Load jobs") }
        }
        for (section in visible) {
            val rows = sections.getValue(section)
            if (section == JobSection.Completed && foldable) {
                item(key = section) {
                    TextButton(onClick = { list.completedOpen = !list.completedOpen },
                        modifier = Modifier.testTag("cron.completed")) {
                        Text(if (completedVisible) "Hide completed jobs (${rows.size})" else "Show completed jobs (${rows.size})")
                    }
                }
                if (!completedVisible) continue
            } else item(key = section) { CronHeading("${section.label} · ${rows.size}") }
            itemsIndexed(rows, key = { index, job -> job.id?.let { "job:$it" } ?: "summary:$section:$index" }) { _, job ->
                if (job.id == null) JobCard(job.title) {
                    Hint(job.scheduleLabel)
                    Hint("Summary only · No verified job ID")
                } else ReturnFocus(list, job.id) { focus ->
                    JobLink(
                        label = "Open ${job.title}", enabled = !view.busy && !view.uncertain,
                        open = { events.launch { open(job) } }, highlighted = view.selected === job,
                        modifier = focus.testTag("cron.job"),
                    ) {
                        Text(job.title, style = MaterialTheme.typography.titleMedium)
                        Hint(job.scheduleLabel)
                        if (job.activity.running) {
                            Text("Running", color = MaterialTheme.colorScheme.primary)
                        } else if (job.activity.failed) {
                            Hint("Last run failed", warn = true)
                        } else if (job.overdue(now)) {
                            Hint("Overdue", warn = true)
                        }
                        val next = job.activity.next
                        val last = job.activity.last
                        when {
                            job.enabled && !job.completed && next != null -> Hint("Next · ${instantLabel(next)}")
                            last != null -> Hint("Last · ${instantLabel(last)}")
                            else -> Unit
                        }
                    }
                }
            }
        }
        }
        if (hosted && model != null) {
            when {
                search -> PageSearchBar(model, "Search jobs", list.query, {
                    list.query = it.take(256)
                    list.list.requestScrollToItem(0)
                }, list.focusSearch, { list.focusSearch = false; list.query = "" },
                    onSubmit = ::openFirst, tag = "cron.search")
                view.quickOpen -> Unit
                action == PageAction.CHAT -> PageChatButton(ActionPage.JOBS, model)
                action == PageAction.CREATE && canAdd -> CronCapture(view.quick, events.session)
            }
        }
    }
}

@Composable
private fun CronCapture(draft: QuickDraft, session: CronSession) {
    fun openForm() {
        val fromQuick = draft.prompt.isNotBlank()
        if (fromQuick) session.quick(true, draft)
        session.edit(CronAction.Create, null, fromQuick)
    }
    Box(Modifier.padding(horizontal = 16.dp)) {
        QuickEntryBar("Describe a new job", draft.text, { words ->
            if (words.length <= MAX_TEXT) session.quick(false, draft.update(words))
        }, "Open job editor", "cron.capture", enabled = draft.text.isBlank() || draft.prompt.isNotBlank(),
            submit = ::openForm, details = ::openForm, options = {
                draft.preset?.let { Hint(it.summary + " · Gateway time") }
            })
    }
}

@Composable
private fun DemoControls(reset: () -> Unit, enabled: Boolean) {
    var resetting by remember { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        Box(Modifier.weight(1f)) { Hint("Offline demo · Fictional jobs and simulated runs") }
        TextButton(onClick = { resetting = true }, enabled = enabled) { Text("Reset demo") }
    }
    if (resetting) AlertDialog(
        onDismissRequest = { resetting = false },
        title = { Text("Reset the demo?") },
        text = { Text("This will clear local sample changes, runs and drafts.") },
        confirmButton = {
            TextButton(enabled = enabled, onClick = { resetting = false; reset() }) { Text("Reset demo") }
        },
        dismissButton = { TextButton(onClick = { resetting = false }) { Text("Cancel") } },
    )
}

@Composable
private fun QuickAdd(draft: QuickDraft, events: CronEvents, enabled: Boolean) {
    val session = events.session
    val options = listOf(Frequency.Daily, Frequency.Weekdays, Frequency.Weekly, Frequency.Monthly,
        Frequency.Hourly, Frequency.Quarter)
    JobCard("Quick add") {
        CronInput("Describe a new job", draft.text, enabled, "cron.quick", limit = MAX_TEXT, lines = 2) {
            session.quick(true, draft.update(it))
        }
        val choice = draft.preset
        if (choice != null) {
            Text("${choice.summary} · Gateway time", style = MaterialTheme.typography.titleSmall)
            if (draft.suggested != null) Fact("Instructions", draft.prompt)
        } else Hint("Try “Summarize the sample notes weekdays at 9”. You can adjust the schedule in the editor.")
        Actions {
            Choice<Frequency?>("Schedule", choice?.frequency, listOf(null) + options,
                { it?.label ?: if (draft.suggested == null) "Choose schedule" else "Keep words in prompt" },
                { session.quick(true, draft.choose(it)) }, enabled)
            FilledTonalButton(enabled = enabled && draft.prompt.isNotBlank(),
                onClick = { session.edit(CronAction.Create, null, fromQuick = true) }) { Text("Open editor") }
        }
    }
}

@Composable
internal fun SchedulerSummary(view: CronView, events: CronEvents, showRuns: Boolean) {
    val info = view.scheduler
    val owner = events.session.owner
    val summary = if (info != null) listOfNotNull(
        info.enabled?.let { if (it) "Enabled" else "Disabled" },
        info.triggers?.let { if (it) "Triggers on" else "Triggers off" },
        info.jobs?.let { if (it == 1L) "1 job across all agents" else "$it jobs across all agents" },
    ).joinToString(" · ") else null
    if (owner.allows(CronRead.Status) || showRuns && owner.allows(CronRead.Runs)) {
        JobCard {
            if (owner.allows(CronRead.Status)) {
                Text("Gateway scheduler", style = MaterialTheme.typography.titleSmall)
                if (!summary.isNullOrBlank()) Hint(summary)
                if (info == null) Hint("Scheduler status unavailable.")
                info?.wake?.let { Hint("Next wake · ${instantLabel(it)}") }
            }
            if (showRuns && owner.allows(CronRead.Runs)) {
                TextButton(onClick = { events.launch { runs(allJobs = true) } }, enabled = !view.busy) {
                    Text("All runs for @${owner.profile}")
                }
            }
        }
    }
}
