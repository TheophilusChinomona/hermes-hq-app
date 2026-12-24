package com.hqbot.android.clawcron

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

@Composable
internal fun CronEditor(view: CronView, events: CronEvents, scroll: ScrollState, now: Long) {
    val form = view.form ?: return
    val draft = form.draft
    val action = form.action
    val owner = events.session.owner
    val enabled = !view.busy && !view.uncertain
    val title = when (action) {
        CronAction.Create -> "New job"
        CronAction.Copy -> "Clone job"
        else -> "Edit job"
    }
    var showModels by remember { mutableStateOf(false) }
    var overrides by remember { mutableStateOf<CronDraft?>(null) }
    val change: (CronDraft) -> Unit = { events.session.update(form, it) }
    Column(
        Modifier.fillMaxSize().verticalScroll(scroll).padding(cronInset).testTag("cron.editor"),
        verticalArrangement = cronSpace,
    ) {
        NestedHeading(title, "Close editor", events.back, view.busy)
        Hint("@${owner.profile} · Run history only")
        CronFeedback(view, events.refresh)
        JobCard("Instructions") {
            CronInput("Prompt", draft.prompt, enabled, "cron.prompt", MAX_TEXT, lines = 4) {
                change(draft.copy(prompt = it))
            }
            CronInput(if (action.creating) "Name (optional)" else "Name", draft.name, enabled, "cron.name") {
                change(draft.copy(name = it))
            }
            if (action.creating && draft.name.isBlank()) Hint("With no name, the first line of the prompt supplies a short title.")
            CronInput("Description (optional)", draft.description, enabled, "cron.description", MAX_TEXT, lines = 2) {
                change(draft.copy(description = it))
            }
        }
        key(form.initial) {
            TimingEditor(draft.timing, enabled, now) { change(draft.copy(timing = it)) }
        }
        JobCard("Execution") {
            Text("Session", style = MaterialTheme.typography.labelLarge)
            Choice("Session", draft.target, listOf("isolated", "main"),
                { if (it == "main") "Main session" else "Isolated session" }, { target ->
                    if (target == "main" && draft.target != target) {
                        overrides = draft
                        change(draft.copy(target = target, model = "", thinking = "", timeout = ""))
                    } else if (target != draft.target) {
                        change(draft.copy(target = target, model = overrides?.model.orEmpty(),
                            thinking = overrides?.thinking.orEmpty(), timeout = overrides?.timeout.orEmpty()))
                    }
                }, enabled)
            if (draft.target == "main") {
                Hint("Posts a system event to this agent’s main session. Model and thinking overrides are cleared.")
            } else {
                Hint("Runs a dedicated agent turn. Leave the model blank to use this agent’s default.")
                CronInput("Model override (optional)", draft.model, enabled, "cron.model", 512) {
                    change(draft.copy(model = it))
                }
                Actions {
                    if (owner.allows(CronRead.Models)) {
                        TextButton(enabled = enabled && !view.stale, onClick = {
                            if (view.models != null) showModels = true
                            else events.launch {
                                loadModels()
                                showModels = state.value.models != null
                            }
                        }) { Text("Choose model") }
                    }
                    if (draft.model.isNotBlank()) {
                        TextButton(enabled = enabled, onClick = { change(draft.copy(model = "")) }) { Text("Use default") }
                    }
                }
                Text("Thinking", style = MaterialTheme.typography.labelLarge)
                Choice("Thinking", draft.thinking, thinkingOptions,
                    { it.ifEmpty { "Default" }.replaceFirstChar { c -> c.uppercase() } },
                    { change(draft.copy(thinking = it)) }, enabled)
                CronInput("Timeout in seconds (optional)", draft.timeout, enabled, "cron.timeout", 10, number = true) {
                    change(draft.copy(timeout = it))
                }
            }
            Text("Wake mode", style = MaterialTheme.typography.labelLarge)
            Choice("Wake mode", draft.wake, listOf("now", "next-heartbeat"),
                { if (it == "now") "Now" else "Next heartbeat" },
                { change(draft.copy(wake = it)) }, enabled)
            ToggleLine("Delete after a successful run", draft.deleteAfterRun,
                { change(draft.copy(deleteAfterRun = it)) }, enabled)
        }
        JobCard("Delivery and activation") {
            Text("Run history only", style = MaterialTheme.typography.titleSmall)
            Hint("OpenClaw keeps results on the gateway. This form has no external delivery destination.")
            if (action.creating) {
                ToggleLine("Enable automatic runs", draft.enabled, { change(draft.copy(enabled = it)) }, enabled)
                Hint(if (draft.enabled) "Runs can use paid model time." else "The new job will start paused.")
            } else {
                Hint(if (draft.enabled) "This job is enabled." else "This job will remain paused.")
            }
            Hint("Run now is a separate action in job details.")
        }
        Actions {
            Button(
                enabled = view.allows(owner, action) && (action.creating || form.dirty),
                onClick = { events.review(action, view) }, modifier = Modifier.testTag("cron.review"),
            ) { Text("Review changes") }
            TextButton(onClick = events.back) { Text("Cancel") }
        }
    }
    val models = view.models
    if (showModels && models != null) SelectionDialog("Choose a model", models, { showModels = false }) {
        change(draft.copy(model = it))
    }
}

@Composable
internal fun CronNotesPage(view: CronView, events: CronEvents, scroll: ScrollState) {
    val form = view.notes ?: return
    val job = view.selected ?: return
    val owner = events.session.owner
    val writable = !view.readOnlyNotes && owner.allows(CronAction.SaveNotes) && job.permits(CronAction.SaveNotes) &&
        (!owner.allows(CronRead.Agents) || view.directory?.rosterVerified == true)
    val bytes = remember(form.text) { form.text.toByteArray().size }
    val limit = form.original.maxBytes
    Column(
        Modifier.fillMaxSize().verticalScroll(scroll).padding(cronInset).testTag("cron.scratchpad"),
        verticalArrangement = cronSpace,
    ) {
        NestedHeading("Job scratchpad", "Back to job", events.back, view.busy,
            if (form.dirty || view.uncertain) null else events.refresh)
        CronFeedback(view, events.refresh)
        JobCard(job.title) {
            Hint("These notes are shared across runs of this job for @${owner.profile}.")
            if (writable) {
                CronInput("Shared notes", form.text, !view.busy && !view.uncertain, "cron.scratch.text",
                    limit = MAX_NOTES, lines = 8) { events.session.updateNotes(form, it) }
                Hint("$bytes of $limit bytes", warn = bytes > limit)
                if (form.dirty) Fact("Saved notes", form.original.content.ifEmpty { "Empty" })
                Actions {
                    Button(enabled = view.allows(owner, CronAction.SaveNotes) && form.dirty && bytes <= limit,
                        onClick = { events.review(CronAction.SaveNotes, view) }) { Text("Review changes") }
                    if (form.original.content.isNotEmpty()) {
                        DangerButton("Clear scratchpad", enabled = !form.dirty && view.allows(owner, CronAction.ClearNotes)) {
                            events.review(CronAction.ClearNotes, view)
                        }
                    }
                }
            } else {
                Text(form.original.content.ifEmpty { "No notes yet." })
                Hint(if (form.original.revision == null) "Editing requires a verified scratchpad revision."
                    else "This scratchpad is read-only.")
            }
            form.original.revision?.let { Hint("Revision $it") }
        }
    }
}

@Composable
internal fun CronReviewPage(view: CronView, review: CronReview, events: CronEvents) {
    val owner = events.session.owner
    val action = review.action
    val job = review.job
    Column(
        Modifier.fillMaxSize().verticalScroll(androidx.compose.foundation.rememberScrollState())
            .padding(cronInset).testTag("cron.confirmation"),
        verticalArrangement = cronSpace,
    ) {
        NestedHeading("Review changes", "Cancel review", events.back, false)
        if (owner.demo) Badge("Offline demo")
        JobCard(review.title) {
            Fact("Agent", "@${owner.profile}")
            Fact(if (action == CronAction.Copy) "Source job" else "Job ID", job?.id, mono = true)
            if (action == CronAction.Copy) Fact("Copied from", job?.title)
            Fact("Configuration revision", job?.revision, mono = true)
            review.notes?.original?.revision?.let { Fact("Scratchpad revision", it.toString()) }
            if (job != null && !action.creating) {
                Fact("Current schedule", job.scheduleLabel)
                Fact("Delivery", job.delivery)
                if (action == CronAction.Resume || action == CronAction.Run) {
                    Fact("Instructions", job.prompt)
                    Fact("Model", job.model ?: if (job.target == "main") "Main session" else "Agent default")
                    Fact("Wake mode", job.wake)
                    if (job.removeAfterRun) Hint("OpenClaw will delete the job after a successful run.", warn = true)
                }
            }
        }
        CronNotice(review.effect, error = action.destructive)
        review.fields.forEach { field ->
            JobCard(field.name) {
                if (field.before != null) Fact("Before", field.before)
                Fact(if (field.before == null) "Proposed" else "After", field.after)
            }
        }
        ToggleLine("I reviewed this action for @${owner.profile}", view.acknowledged,
            { events.session.acknowledge(review, it) }, checkbox = true,
            modifier = Modifier.testTag("cron.acknowledge"))
        Actions {
            val colors = if (action.destructive) ButtonDefaults.buttonColors(
                containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError,
            ) else ButtonDefaults.buttonColors()
            Button(onClick = { events.launch { confirm(review) } }, enabled = view.acknowledged,
                modifier = Modifier.testTag("cron.confirm"), colors = colors) {
                Text(if (owner.demo) "Simulate · ${action.label}" else action.label)
            }
            TextButton(onClick = { events.session.dismiss(review) }) {
                Text(if (view.dirty || view.form != null) "Keep editing" else "Cancel")
            }
        }
    }
}
