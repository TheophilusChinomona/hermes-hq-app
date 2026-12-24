package com.hqbot.android.clawcron

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
internal fun CronRunsPage(view: CronView, events: CronEvents, list: CronListState) {
    val jobs = view.agentHistory || view.selected == null
    val all = view.runs.orEmpty()
    val rows = remember(all, list.filter, list.query) { list.filter.copy(query = list.query).apply(all) }
    LazyColumn(Modifier.fillMaxSize().testTag("cron.history"), state = list.list, contentPadding = cronInset,
        verticalArrangement = cronSpace) {
        item(key = "filters") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                NestedHeading("Run history", if (view.selected == null) "Back to jobs" else "Back to job",
                    events.back, view.busy, events.refresh.takeUnless { view.uncertain })
                Hint(if (jobs) "Recent runs for @${events.session.owner.profile}" else view.selected?.title.orEmpty())
                if (jobs) SchedulerSummary(view, events, showRuns = false)
                CronFeedback(view, events.refresh)
                if (all.isNotEmpty()) {
                    SearchControl("Search runs", list) {
                        val first = rows.firstOrNull()
                        if (!view.busy && first != null) events.launch { inspect(first) }
                    }
                    Actions {
                        Choice("Status", list.filter.status, RunStatus.entries, { it.label }, {
                            list.filter = list.filter.copy(status = it)
                        })
                        Choice("Delivery", list.filter.delivery, RunDelivery.entries, { it.label }, {
                            list.filter = list.filter.copy(delivery = it)
                        })
                        TextButton(onClick = { list.filter = list.filter.copy(newest = !list.filter.newest) }) {
                            Text(if (list.filter.newest) "Newest first" else "Oldest first")
                        }
                    }
                }
                Hint(if (jobs) "Shows this agent’s jobs from the latest 100 gateway runs."
                    else "Shows up to 200 recent runs for this job.")
            }
        }
        if (rows.isEmpty() && !view.busy) item {
            JobCard(if (all.isEmpty()) "No saved runs yet" else "No matching runs") {
                if (all.isNotEmpty()) TextButton(onClick = { list.query = ""; list.filter = RunFilter() }) {
                    Text("Clear filters")
                } else Hint("Refresh after a run to see its result.")
            }
        }
        items(rows, key = { it.key }) { run ->
            ReturnFocus(list, run.key) { focus ->
                JobLink("Open run details", !view.busy, { events.launch { inspect(run) } },
                    modifier = focus.testTag("cron.runRow")) {
                    if (jobs) Text(run.title, style = MaterialTheme.typography.titleMedium)
                    Badge(resultLabel(run.status), warn = RunStatus.Error.matches(run.status))
                    Text(run.start?.let { instantLabel(it) } ?: "Run time unavailable",
                        style = MaterialTheme.typography.titleSmall)
                    (run.summary ?: run.error)?.let { Text(it, maxLines = 3, overflow = TextOverflow.Ellipsis) }
                    val facts = listOfNotNull(run.duration?.let { durationLabel(it) }, run.model,
                        run.tokens["Total tokens"]?.let { "$it tokens" }, run.delivery?.let { deliveryLabel(it) })
                    if (facts.isNotEmpty()) Hint(facts.joinToString(" · "))
                }
            }
        }
    }
}

@Composable
internal fun CronTranscriptPage(view: CronView, events: CronEvents, list: LazyListState) {
    val run = view.run ?: return
    val transcript = view.transcript
    LazyColumn(Modifier.fillMaxSize().testTag("cron.transcript"), state = list, contentPadding = cronInset,
        verticalArrangement = cronSpace) {
        item {
            NestedHeading("Run details", "Back to run history", events.back, view.busy,
                if (!view.uncertain && run.canInspect && events.session.owner.allows(CronRead.History)) events.refresh else null)
            CronFeedback(view, events.refresh)
        }
        item {
            JobCard(run.title) {
                Badge(resultLabel(run.status), warn = RunStatus.Error.matches(run.status))
                Fact("Agent", "@${events.session.owner.profile}")
                Fact("Started", run.start?.let { instantLabel(it) })
                Fact("Finished", run.finish?.let { instantLabel(it) })
                Fact("Duration", run.duration?.let { durationLabel(it) })
                Fact("Summary", run.summary)
                Fact("Error", run.error)
                Fact("Delivery", run.delivery?.let { deliveryLabel(it) })
                Fact("Delivery issue", run.deliveryError)
                Fact("Provider", run.provider)
                Fact("Model", run.model)
                run.tokens.forEach { (name, amount) -> Fact(name, amount.toString()) }
                Fact("Run ID", run.runId, mono = true)
            }
        }
        if (transcript != null) {
            if (transcript.activity.isNotEmpty()) {
                item { CronHeading("Activity") }
                items(transcript.activity) { Hint(it) }
            }
            item { CronHeading("Transcript") }
            if (transcript.lines.isEmpty()) item { Hint("No text messages were saved for this run.") }
            items(transcript.lines) { line ->
                JobCard {
                    Text(line.role, style = MaterialTheme.typography.titleSmall)
                    line.time?.let { Hint(instantLabel(it)) }
                    SelectionContainer { Text(line.text) }
                }
            }
            if (transcript.cursor != null) item {
                OutlinedButton(onClick = { events.launch { moreMessages() } }, enabled = !view.busy) {
                    Text("Load more messages")
                }
            }
        } else if (!view.busy && view.notice == null) item {
            Hint(if (!run.canInspect) "There’s no unique transcript reference for this run."
                else "Transcripts aren’t available on this connection.")
        }
    }
}
