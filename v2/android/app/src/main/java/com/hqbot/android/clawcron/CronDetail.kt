package com.hqbot.android.clawcron

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
internal fun CronDetailPage(view: CronView, events: CronEvents, scroll: ScrollState, now: Long) {
    val job = view.selected ?: return
    val owner = events.session.owner
    val section = job.section(now)
    val activity = job.activity
    val canEdit = view.allows(owner, CronAction.Edit)
    val pause = if (job.enabled) CronAction.Pause else CronAction.Resume
    Column(
        Modifier.fillMaxSize().verticalScroll(scroll).padding(cronInset).testTag("cron.details"),
        verticalArrangement = cronSpace,
    ) {
        NestedHeading(job.title, "Back to jobs", events.back, view.busy, events.refresh.takeUnless { view.uncertain })
        Actions {
            Badge("@${job.owner}")
            Badge(section.label, warn = section == JobSection.Attention)
            if (!job.enabled && activity.running) Badge("Run in progress")
        }
        Hint(job.scheduleLabel)
        CronFeedback(view, events.refresh)
        if (owner.readOnly || CronAction.entries.none { owner.allows(it) }) {
            Hint("Browsing only. OpenClaw requires admin access to change jobs.")
        } else if (job.restriction != null) {
            Hint(job.restriction)
        }
        if (activity.failed) {
            var expanded by remember(job) { mutableStateOf(false) }
            JobCard("Last run failed") {
                activity.error?.let {
                    Text(it, maxLines = if (expanded) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis,
                        color = MaterialTheme.colorScheme.error)
                    if (it.length > 100 || it.count { c -> c == '\n' } > 2) {
                        TextButton(onClick = { expanded = !expanded }) { Text(if (expanded) "Show less" else "Show details") }
                    }
                }
                activity.failures?.let { Hint("Consecutive errors · $it") }
            }
        }
        if (job.overdue(now)) CronNotice("The next run is overdue.", error = true)
        activity.disabledReason?.let { CronNotice("OpenClaw disabled this job. $it", error = true) }
        if (job.restriction == null && !owner.readOnly) {
            Actions {
                if (owner.allows(CronAction.Edit)) {
                    Button(onClick = { events.session.edit(CronAction.Edit, job) }, enabled = canEdit,
                        modifier = Modifier.testTag("cron.edit")) { Text("Edit job") }
                }
                if (owner.allows(CronAction.Run)) {
                    OutlinedButton(onClick = { events.review(CronAction.Run, view) },
                        enabled = view.allows(owner, CronAction.Run), modifier = Modifier.testTag("cron.run")) {
                        Text(if (activity.failed) "Run again" else "Run now")
                    }
                }
                if (!job.completed && owner.allows(pause)) {
                    OutlinedButton(onClick = { events.review(pause, view) }, enabled = view.allows(owner, pause)) {
                        Text(if (job.enabled) "Pause" else "Resume")
                    }
                }
                if (owner.allows(CronAction.Copy)) {
                    OutlinedButton(onClick = { events.session.edit(CronAction.Copy, job) },
                        enabled = view.allows(owner, CronAction.Copy)) { Text("Clone job") }
                }
            }
        }
        if (owner.allows(CronRead.Runs) || owner.allows(CronRead.Scratch)) {
            Actions {
                if (owner.allows(CronRead.Runs)) {
                    FilledTonalButton(onClick = { events.launch { runs() } }, enabled = !view.busy,
                        modifier = Modifier.testTag("cron.runs")) { Text("Run history") }
                }
                if (owner.allows(CronRead.Scratch)) {
                    OutlinedButton(onClick = { events.launch { openNotes() } }, enabled = !view.busy,
                        modifier = Modifier.testTag("cron.notes")) { Text("Job scratchpad") }
                }
            }
        }
        JobCard("General") {
            Fact("Agent", "@${job.owner}")
            Fact("Description", job.description)
            Fact("Model", job.model ?: if (job.kind == "agentTurn") "Agent default" else null)
            if (job.prompt != null) {
                var expanded by remember(job) { mutableStateOf(false) }
                var overflow by remember(job) { mutableStateOf(false) }
                Text("Instructions", style = MaterialTheme.typography.labelLarge)
                SelectionContainer {
                    Text(job.prompt, maxLines = if (expanded) Int.MAX_VALUE else 6, overflow = TextOverflow.Ellipsis,
                        onTextLayout = { if (!expanded) overflow = it.hasVisualOverflow })
                }
                if (overflow || expanded) TextButton(onClick = { expanded = !expanded }) {
                    Text(if (expanded) "Show less" else "Show all instructions")
                }
            } else Hint("The gateway manages these instructions.")
        }
        JobCard("Schedule") {
            val timing = job.rule?.timing
            Fact("Expression", timing?.expression ?: job.scheduleLabel, mono = true)
            if (job.rule is Rule.Cron) {
                Fact("Time zone", job.rule.zone.ifEmpty { "Gateway time" })
                Fact("Stagger", job.rule.staggerMs?.let { "$it ms" })
            }
            if (job.rule is Rule.Interval) Fact("Anchor", job.rule.anchorMs?.let { "${instantLabel(it)} · $it ms" })
            Fact("Automatic runs", if (job.enabled) "On" else "Off")
            if (job.enabled) activity.next?.let { Fact("Next run", instantLabel(it)) }
            if (job.removeAfterRun) Hint("Deletes after a successful run.")
        }
        JobCard("Execution") {
            Fact("Session", when (job.target) {
                "main" -> "Main session"
                "isolated" -> "Isolated session"
                else -> job.target
            })
            Fact("Payload", job.kind)
            Fact("Wake mode", when (job.wake) {
                "now" -> "Now"
                "next-heartbeat" -> "Next heartbeat"
                else -> job.wake
            })
            Fact("Thinking", job.thinking)
            Fact("Timeout", job.timeout?.let { "$it seconds" })
            Fact("Running since", activity.runningSince?.let { instantLabel(it) })
            Fact("Last run", activity.last?.let { instantLabel(it) })
            Fact("Result", activity.status?.let { resultLabel(it) })
            Fact("Duration", activity.duration?.let { durationLabel(it) })
            Fact("Job ID", job.id, mono = true)
            Fact("Configuration revision", job.revision, mono = true)
        }
        JobCard("Delivery") {
            Text(job.delivery)
            Fact("Best effort", job.bestEffort?.let { if (it) "On" else "Off" })
            Fact("Last delivery", activity.delivery?.let { deliveryLabel(it) })
        }
        SchedulerSummary(view, events, showRuns = true)
        if (owner.allows(CronAction.Delete) && job.restriction == null) {
            DangerButton("Delete job", enabled = view.allows(owner, CronAction.Delete)) {
                events.review(CronAction.Delete, view)
            }
        }
    }
}
