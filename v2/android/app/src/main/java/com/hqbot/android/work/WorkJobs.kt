package com.hqbot.android.work

import com.hqbot.android.ActionPage
import com.hqbot.android.pullToSearch

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import org.json.JSONObject

internal class Schedules(val host: WorkHost) {
    val repo = JobRepository(host.client)
    val jobs = WorkLoad<JobList>()
    var observed by mutableStateOf<Long?>(null)
    val inbox = WorkLoad<Inbox>()
    var owner by mutableStateOf("all")
    var inboxOwner by mutableStateOf(host.client.primary)
    var filter by mutableStateOf("All jobs")
    var onlyUnread by mutableStateOf(false)
    val finder = Finder()
    val inboxFinder = Finder()
    val drafts = host.drafts.jobs
    val target get() = owner.takeUnless { it == "all" } ?: host.client.primary

    fun pick(next: String) {
        if (owner != next) {
            owner = next
            jobs.refresh(clear = true)
            switchInbox(target)
            host.notice = null
        }
    }

    fun switchInbox(next: String) {
        if (next != inboxOwner) {
            inboxOwner = next
            inbox.refresh(clear = true)
            inboxFinder.close()
            onlyUnread = false
        }
    }

    fun refresh() {
        jobs.refresh()
        inbox.refresh()
    }

    fun failed(e: Exception) {
        if (e is WorkConflict || e is WorkUnconfirmed) refresh()
        host.problem(e.workReason())
    }

    fun details(job: JSONObject) {
        val history = WorkLoad<List<JSONObject>>()
        host.push { JobDetails(this, job.owner, job.id, history) }
    }

    fun edit(job: JSONObject? = null, capture: JobCapture? = null) {
        val profile = job?.owner ?: target
        if (job != null && JobForm.read(job).let { saved ->
                listOf(saved.name, saved.prompt, saved.schedule, saved.deliver, saved.model, saved.provider, saved.skills,
                    saved.fallbackModel, saved.fallbackProvider).any { masked(it) != it }
            }) {
            host.problem("This job contains protected text. Remove credentials in the gateway before editing here.")
            return
        }
        val quick = if (job != null) null else capture ?: drafts[profile]?.takeIf { it.text.isNotBlank() }
        host.push { JobEditor(this, profile, job, quick) }
    }

    fun saved(job: JSONObject, created: Boolean, capture: JobCapture?, close: Int = 1,
              captureOwner: String = job.owner, firstRun: String? = null) {
        host.pop(close)
        refresh()
        if (capture != null && drafts[captureOwner] == capture) drafts.remove(captureOwner)
        host.haptic()
        if (firstRun != null) {
            host.info(firstRun, "View job") { details(job) }
            return
        }
        if (!created) {
            host.info("Job saved.")
            return
        }
        if (job.jobSection() == "Scheduled" && job.str("last_run_at").isEmpty() && job.jobSchedule.isNotEmpty()) {
            host.info("Job scheduled for ${job.owner}.", "Undo") {
                host.ask("Remove this schedule?", "Undo removes “${masked(job.jobName)}” only if it hasn’t changed or run. It can’t stop work in progress.",
                    "Undo schedule", true) {
                    host.submit({ repo.action(job, "undo") }, ::failed) {
                        if (capture != null && drafts[captureOwner]?.text.isNullOrBlank()) drafts[captureOwner] = capture
                        refresh()
                        host.info("Schedule removed.")
                    }
                }
            }
        } else host.info("Schedule saved. Check its status in Jobs.")
    }

    fun openInbox() {
        switchInbox(target)
        host.push { InboxBody(this, nested = true) }
    }
}

@Composable
internal fun SchedulesPage(host: WorkHost, inboxOnly: Boolean) {
    val state = remember { Schedules(host) }
    val chats = com.hqbot.android.LocalWorkspaceChats.current
    val back = chats?.back
    LaunchedEffect(back) {
        when (back) {
            is com.hqbot.android.WorkspaceDetail.Delivery -> {
                chats.consumed()
                if (!inboxOnly) state.openInbox()
                state.switchInbox(back.owner)
                host.push { DeliveryResult(state, back.owner, back.session) }
            }
            is com.hqbot.android.WorkspaceDetail.Run -> {
                chats.consumed()
                if (!inboxOnly) state.pick(back.owner)
                val nested = if (!inboxOnly) state else Schedules(host).apply { pick(back.owner) }
                val history = WorkLoad<List<JSONObject>>()
                host.push {
                    if (inboxOnly) nested.jobs.Load(back.owner) { nested.repo.list(back.owner) }
                    JobDetails(nested, back.owner, back.job, history)
                }
                host.submit({ nested.repo.owned(back.owner, back.job) }, nested::failed) { job ->
                    host.push { RunResult(nested, job, obj("session_id" to back.session)) }
                }
            }
            else -> Unit
        }
    }
    val owner = state.owner
    val inboxOwner = state.inboxOwner
    if (!inboxOnly) state.jobs.Load(owner) { state.repo.list(owner) }
    if (!inboxOnly) {
        ObserveJobs(state)
        JobShortcut(state)
    }
    state.inbox.Load(inboxOwner) { state.repo.inbox(inboxOwner) }
    WorkFrame(host, grouped = false, actions = {
        if (!inboxOnly) {
            WorkIcon(Icons.Outlined.Search, "Search jobs", tag = "jobs.search") {
                if (state.finder.open) state.finder.close() else state.finder.open = true
            }
            if (state.canCreate()) WorkIcon(Icons.Outlined.Add, "New job", tag = "jobs.new") { state.edit() }
        }
    }) {
        if (inboxOnly) InboxBody(state, nested = false) else JobsBody(state)
    }
}

private fun Schedules.canCreate(): Boolean {
    val list = jobs.data ?: return false
    return !host.client.readOnly && target !in list.readOnly && target !in list.failed
}

@Composable
private fun JobsBody(state: Schedules) {
    val host = state.host
    val list = state.jobs.data
    val badge = LocalJobBadge.current
    val now = badge?.now ?: java.time.Instant.now()
    val dismissed = badge?.dismissed.orEmpty()
    val query = state.finder.query.trim()
    val names = list?.names
    val matching = names?.sorted.orEmpty().filter { job ->
        query.isBlank() || masked(parts(job.jobName, names?.label(job).orEmpty(), job.owner, job.id, job.str("prompt"),
            job.jobSchedule, job.jobWords(now), job.str("deliver"))).contains(query, true)
    }.groupBy { it.jobSection(now, dismissed) }
    val sections = jobSections.filter { state.filter == "All jobs" || state.filter == it }
    if ("Needs attention" in sections) MarkJobsSeen(state, matching["Needs attention"].orEmpty())
    val allowNew = state.canCreate()
    val inbox = state.inbox.data
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            val title = parts(state.filter, state.owner.takeUnless { it == "all" })
            MenuButton(title, Modifier.weight(1f), tag = "jobs.states", sectionPicker = true) { close ->
                WorkTabChoice(close)
                (listOf("All jobs") + jobSections).forEach { label ->
                    val count = if (label == "All jobs") matching.values.sumOf { it.size } else matching[label]?.size ?: 0
                    MenuChoice("$label ($count)", label == state.filter) {
                        close()
                        state.filter = label
                    }
                }
                HorizontalDivider()
                MenuChoice("Bots · ${if (state.owner == "all") "All Bots" else state.owner}") {
                    close()
                    host.push { JobOwners(state) }
                }
                MenuChoice("Refresh Jobs") { close(); state.refresh() }
            }
            if (inbox != null || state.inbox.error != null) {
                TextButton(onClick = state::openInbox, modifier = Modifier.testTag("jobs.inbox"),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
                    contentPadding = PaddingValues(horizontal = 4.dp)) {
                    Icon(Icons.Outlined.Inbox, null, Modifier.size(24.dp))
                    Spacer(Modifier.width(5.dp))
                    Text(if (inbox != null && inbox.unread > 0) "Inbox (${inbox.unread})" else "Inbox", style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
        LoadStatus(state.jobs, "jobs")
        if (list != null) {
            key(state.owner, state.filter, query) {
                WorkList(Modifier.weight(1f).testTag("jobs.list").pullToSearch(!state.finder.open) { state.finder.open = true }) {
                    item {
                        if (state.target in list.readOnly) ScopeLine("Read-only · ${state.target}")
                        if (list.failed.isNotEmpty()) NoticeBox(Notice("Couldn’t load jobs for ${list.failed.joinToString()}.",
                            true, "Retry") { state.refresh() })
                    }
                    if (sections.all { matching[it].isNullOrEmpty() }) item {
                        if (query.isNotBlank() || state.filter != "All jobs") EmptyGroup("No matching jobs",
                            "Change the search or clear the status filter.", "Clear filters") {
                            state.filter = "All jobs"
                            state.finder.close()
                        } else EmptyGroup("No scheduled jobs", "Describe a recurring task and review when it should run.",
                            if (allowNew) "New job" else null) { state.edit() }
                    }
                    sections.forEach { section ->
                        val jobs = matching[section].orEmpty()
                        if (jobs.isNotEmpty()) {
                            item { JobHeading(state, section, jobs) }
                            items(jobs) { job -> JobRow(job, list.names.label(job), section, now, dismissed) { state.details(job) } }
                        }
                    }
                }
            }
            WorkField(ActionPage.JOBS, state.finder, "Search jobs", allowNew, first = {
                sections.firstNotNullOfOrNull { matching[it]?.firstOrNull() }?.let { state.details(it) }
            }) { JobQuickEntry(state) }
        }
    }
}

@Composable
private fun JobOwners(state: Schedules) {
    val host = state.host
    val finder = remember { Finder() }
    Column {
        DetailTop("Bots") { WorkIcon(Icons.Outlined.Search, "Search Bots") { finder.open = true } }
        SearchBox(finder, "Search Bots")
        WorkList {
            val choices = listOf("all" to "All Bots") + host.client.profiles.map { it to it }
            items(choices.filter { it.second.contains(finder.query.trim(), true) }) { (id, name) ->
                WorkRow(name, if (id == state.owner) "Selected" else "", onClick = { host.pop(); state.pick(id) })
            }
        }
    }
}

@Composable
private fun JobQuickEntry(state: Schedules) {
    val owner = state.target
    val capture = state.drafts[owner] ?: JobCapture()
    val schedule = capture.schedule
    QuickEntry("Describe a new job", capture.text, { state.drafts[owner] = capture.update(it) },
        "Review new job", "jobs.capture", submit = { state.edit(capture = capture) },
        details = { state.edit(capture = capture.takeIf { it.text.isNotBlank() }) }) {
        if (capture.text.isNotBlank()) Row(Modifier.horizontalScroll(rememberScrollState())) {
            MenuButton(schedule?.let { readSchedule(it).label() } ?: "Set schedule", tag = "jobs.capture.chip.schedule") { close ->
                Frequency.values().filterNot { it == Frequency.CUSTOM }.forEach { frequency ->
                    MenuChoice(frequency.label, schedule != null && readSchedule(schedule).frequency == frequency) {
                        close()
                        val previous = schedule?.let(::readSchedule) ?: Schedule()
                        state.drafts[owner] = capture.copy(literal = false, chosen = previous.copy(frequency = frequency).expression())
                    }
                }
            }
            if (capture.suggestion.schedule != null) Action(if (capture.literal) "Recognize schedule" else "Keep words") {
                state.drafts[owner] = capture.copy(literal = !capture.literal, chosen = null)
            }
        }
    }
}

@Composable
internal fun JobDetails(state: Schedules, owner: String, id: String, history: WorkLoad<List<JSONObject>>) {
    val host = state.host
    val jobs = state.jobs.data
    val job = jobs?.jobs?.singleOrNull { it.id == id && it.owner == owner }
    fun refresh() {
        state.refresh()
        history.refresh()
    }
    Column {
        DetailTop("Job") {
            if (job != null) com.hqbot.android.PinWorkItem("jobs", job.id, owner)
            WorkIcon(Icons.Outlined.Refresh, "Refresh job and runs") { refresh() }
            if (job != null && owner !in jobs.readOnly) WorkIcon(Icons.Outlined.Edit, "Edit job") { state.edit(job) }
        }
        LoadStatus(state.jobs, "job")
        if (job == null) {
            if (!state.jobs.loading && jobs != null) EmptyGroup("Job unavailable", "HQ couldn’t identify a unique schedule for $owner.", "Refresh") { refresh() }
            return@Column
        }
        history.Load(state.observed) { state.repo.runs(job) }
        RefreshRunning(job.isRunning && history.error == null && !history.loading &&
            state.jobs.error == null && !state.jobs.loading) { refresh() }
        val badge = LocalJobBadge.current
        val signal = remember(job) { job.jobSignal() }
        val section = signal.section(badge?.now ?: java.time.Instant.now(), badge?.dismissed.orEmpty())
        val writable = owner !in jobs.readOnly
        val inactive = job.jobEnded
        val label = jobs.names.label(job)
        val destinations = masked(job.str("deliver", "local").commaList().joinToString { deliveryName(it) })
        val script = job.scriptOnly || job.str("script").isNotEmpty() || job.str("monitor_script").isNotEmpty()
        val schedule = masked(job.jobWords(badge?.now ?: java.time.Instant.now()))
        fun act(action: String) {
            val (title, text, button) = when (action) {
                "pause" -> Triple("Pause this job?", "Future runs for $owner will pause. Work already underway may continue.", "Pause")
                "resume" -> Triple("Resume this schedule?", "$owner may run “$label” at the next scheduled time, or immediately if overdue. Charges may apply.", "Resume")
                "once" -> Triple("Run “$label” once?",
                    "$owner will run the job now. Delivery · $destinations. " +
                        "The gateway may briefly enable this schedule. HQ will check that it’s paused again. " +
                        (if (script) "This job includes a script. " else "") + "Model and tool charges may apply.", "Run once")
                "trigger" -> Triple("Run “$label” now?",
                    "$owner will run this job once. Delivery · $destinations. ${if (script) "This job includes a script. " else ""}Model and tool charges may apply.", "Run now")
                else -> Triple("Delete “$label”?", "This permanently removes the schedule for $owner. It won’t stop any work already underway.", "Delete job")
            }
            host.ask(title, text, button, action == "delete") {
                host.submit({
                    if (action == "once") state.repo.runPausedOnce(job) else state.repo.action(job, action)
                }, { e -> refresh(); host.problem(e.workReason()) }) {
                    if (action == "delete") host.pop()
                    refresh()
                    host.info(when (action) {
                        "once" -> "Run requested. The schedule is paused or finished."
                        "trigger" -> "Run requested. Check run history for results."
                        "pause" -> "Schedule paused."
                        "resume" -> "Schedule resumed."
                        else -> "Job deleted."
                    })
                }
            }
        }
        WorkList {
            item {
                WorkGroup {
                    Hint(parts(owner, section, if (job.isRunning && job.isPaused) "Run in progress" else null))
                    Text(label, style = MaterialTheme.typography.titleLarge)
                    Text(schedule, style = MaterialTheme.typography.titleMedium)
                    Hint(parts(job.str("timezone").takeIf { it.isNotBlank() }?.let { "Gateway zone · $it" }, destinations))
                    if (!job.isPaused && !inactive && job.str("next_run_at").isNotBlank()) {
                        Text("Next · ${dateLabel(job.str("next_run_at"))}")
                    }
                    if (job.str("last_run_at").isNotBlank()) Hint(parts("Last run", dateLabel(job.str("last_run_at")), job.str("last_status").human()))
                    listOf("last_error", "last_delivery_error").map { job.str(it) }.filter { it.isNotBlank() }.forEach {
                        Text(masked(it), color = MaterialTheme.colorScheme.error)
                    }
                    if (badge != null && signal.failure != null) {
                        val hidden = signal.failure in badge.dismissed
                        TextButton(
                            enabled = badge.active && !state.jobs.loading && state.jobs.error == null && !host.busy,
                            modifier = Modifier.testTag("jobs.dismiss.failure"),
                            onClick = { badge.dismiss(signal.failure, !hidden) },
                        ) { Text(if (hidden) "Restore failure alert" else "Dismiss failure alert") }
                        Hint("Only this failed run is affected on this device. Run history stays unchanged.")
                    }
                    if (writable && !inactive) Actions {
                        if (job.isPaused) {
                            Action("Resume") { act("resume") }
                            FilledTonalButton(onClick = { act("once") }, enabled = !job.isRunning && !host.busy) {
                                Text(if (job.isRunning) "Running" else "Run once")
                            }
                        } else {
                            FilledTonalButton(onClick = { act("trigger") }, enabled = !job.isRunning && !host.busy) {
                                Text(if (job.isRunning) "Running" else "Run now")
                            }
                            Action("Pause") { act("pause") }
                        }
                    }
                }
                WorkGroup {
                    if (job.scriptOnly) Text("Script-only job", style = MaterialTheme.typography.titleSmall)
                    else {
                        Hint("Prompt")
                        SelectionContainer { Text(masked(job.str("prompt"))) }
                    }
                    if (script) Hint("Includes a saved script. Script settings are preserved.")
                    if (!job.scriptOnly) Hint(masked(parts(job.str("provider"), job.str("model").ifBlank { "Bot’s default model" })))
                    val skills = job.strings("skills").ifEmpty { listOfNotNull(job.str("skill").orNull()) }
                    if (skills.isNotEmpty()) Hint(masked("Skills · ${skills.joinToString()}"))
                    Action("Draft a question") { host.draft("Can you help me review the schedule for “$label” ($owner)? It runs $schedule.") }
                }
                ScopeLine("Run history") { WorkIcon(Icons.Outlined.Refresh, "Refresh run history") { history.refresh() } }
                LoadStatus(history, "run history")
            }
            val runs = history.data
            if (runs != null && runs.isEmpty()) item { EmptyGroup("No runs yet", "Completed runs and their results will appear here.") }
            items(runs.orEmpty()) { run ->
                WorkRow(masked(run.title.ifBlank { if (run.isOutput) "Saved output" else "Scheduled run" }),
                    masked(parts(if (run.optBoolean("is_active")) "Running" else run.status.human(), dateLabel(run.str("started_at")),
                        run.str("preview"))), onClick = {
                        host.push { RunResult(state, job, run) }
                    })
            }
            if (writable) item { Action("Delete job", !job.isRunning, danger = true) { act("delete") } }
        }
    }
}
