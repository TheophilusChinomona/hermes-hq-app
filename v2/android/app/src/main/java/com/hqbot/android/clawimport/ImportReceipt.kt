package com.hqbot.android.clawimport

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

@Composable
internal fun ImportConfirmation(review: Review, enabled: Boolean, dismiss: () -> Unit, confirm: () -> Unit) {
    val action = when (review) {
        is Review.Files -> if (review.plan.overwrite) "Import and replace" else "Import memory"
        is Review.Sessions -> "Start backfill"
        is Review.Undo -> "Roll back all dates"
    }
    val danger = review is Review.Undo || review is Review.Files && review.plan.overwrite
    Dialog(onDismissRequest = dismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            modifier = Modifier.padding(16.dp).widthIn(max = 540.dp).fillMaxWidth().onPreviewKeyEvent {
                if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) {
                    dismiss()
                    true
                } else false
            },
            shape = MaterialTheme.shapes.extraLarge,
        ) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                ImportHeading(when (review) {
                    is Review.Files -> "Import selected memory?"
                    is Review.Sessions -> "Backfill past sessions?"
                    is Review.Undo -> "Roll back session backfill?"
                })
                Text("Destination agent · ${review.agent.label}")
                when (review) {
                    is Review.Files -> {
                        Text("Source · ${review.provider.displayName()}")
                        (review.provider.target ?: review.plan.workspace)?.let { ImportNote("Destination · $it") }
                        val count = review.files.size
                        Text(if (count == 1) "1 selected file" else "$count selected files")
                        var showAll by remember(review) { mutableStateOf(false) }
                        val shown = if (showAll) review.files else review.files.take(8)
                        shown.forEach { file ->
                            val effect = if (file.status == FileStatus.Conflict) "Replace" else "Copy"
                            ImportNote("$effect · ${file.label}")
                            file.target?.let { ImportNote(it) }
                        }
                        if (count > 8) TextButton(onClick = { showAll = !showAll }) {
                            Text(if (showAll) "Show fewer files" else "Show all $count selected files")
                        }
                        Text("OpenClaw makes a verified backup before copying memory.")
                        if (review.plan.overwrite) {
                            val effect = when (review.conflicts) {
                                0 -> "No selected files currently conflict."
                                1 -> "One existing file will be replaced."
                                else -> "${review.conflicts} existing files will be replaced."
                            }
                            ImportNotice("Replacement is on. $effect OpenClaw saves the originals in the migration report.", error = true)
                        } else ImportNote("Existing files will be kept.")
                    }
                    is Review.Sessions -> {
                        Text(review.dates.describe())
                        Text("Preview · ${review.preview.summary}")
                        ImportNote("OpenClaw stages trusted memories in 14-day batches across this range, including days beyond the preview. Dreaming handles promotion later.")
                    }
                    is Review.Undo -> {
                        Text("Remove diary entries and staged memories created by session backfill for this agent across all dates.")
                        ImportNotice("This cannot be undone. OpenClaw resets the backfill position so the same candidates can be staged again.",
                            error = true)
                    }
                }
                Button(onClick = confirm, enabled = enabled,
                    colors = if (danger) ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error,
                        contentColor = MaterialTheme.colorScheme.onError) else ButtonDefaults.buttonColors(),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(action) }
                OutlinedButton(onClick = dismiss, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text("Cancel")
                }
            }
        }
    }
}

private fun ImportRun.heading(): String = when (status) {
    RunStatus.Sending -> when (review) {
        is Review.Files -> "Waiting for the import report…"
        is Review.Sessions -> "Staging memories…"
        is Review.Undo -> "Rolling back session backfill…"
    }
    RunStatus.Complete -> when (review) {
        is Review.Files -> "Import complete"
        is Review.Sessions -> "Backfill complete"
        is Review.Undo -> "Backfill rolled back"
    }
    RunStatus.Issues -> if (review is Review.Files) "Import incomplete" else "Backfill needs attention"
    RunStatus.Stopped -> "Stopped"
    RunStatus.Unknown -> "Result unconfirmed"
}

@Composable
private fun RunSummary(run: ImportRun, stopping: Boolean, stop: () -> Unit) {
    ImportPanel {
        Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ImportHeading(run.heading())
            Text("Destination agent · ${run.review.agent.label}")
            when (val review = run.review) {
                is Review.Files -> {
                    ImportNote("${review.provider.displayName()} · ${review.files.size} selected")
                    (review.provider.target ?: review.plan.workspace)?.let { ImportNote(it) }
                    run.report?.let { report ->
                        Text("${report.migrated} imported · ${report.skipped} skipped")
                        if (report.conflicts > 0 || report.errors > 0)
                            Text("${quantity(report.conflicts, "conflict")} · ${report.errors} failed")
                    }
                }
                is Review.Sessions -> {
                    ImportNote(review.dates.describe())
                    val progress = run.progress
                    Text("${quantity(progress.batches, "batch", "batches")} · ${quantity(progress.days, "day")}")
                    Text("${quantity(progress.candidates, "candidate")} · ${progress.staged} staged")
                    ImportNote("Only confirmed batches are counted. Dreaming promotes useful memories later.")
                }
                is Review.Undo -> {
                    ImportNote("All backfill dates")
                    run.removal?.let {
                        Text(quantity(it.diary, "diary entry", "diary entries") + " and " +
                            quantity(it.staged, "staged entry", "staged entries") + " removed")
                    }
                }
            }
            run.message?.let { ImportNotice(it, error = run.status != RunStatus.Stopped) }
        }
        if (run.status == RunStatus.Sending) {
            ImportNote("Keep this page open for the result. Leaving won’t undo a request already sent.")
            if (run.review is Review.Sessions) OutlinedButton(onClick = stop, enabled = !stopping) {
                Text(if (stopping) "Stopping after this batch…" else "Stop after this batch")
            }
        }
    }
}

internal class ReceiptOptions {
    var query by mutableStateOf("")
    var showAll by mutableStateOf(false)
}

internal fun LazyListScope.importResult(
    view: ImportState,
    run: ImportRun,
    session: ImportWorkflow,
    launch: (suspend () -> Unit) -> Unit,
    options: ReceiptOptions,
    onMemory: () -> Unit,
    onClose: () -> Unit,
) {
    item {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            RunSummary(run, view.stopping, session::stop)
            if (run.status != RunStatus.Sending) {
                view.problem?.let { ImportNotice(it.description, error = true) }
                view.loading?.let { ImportNotice(it.label) }
            }
        }
    }
    if (run.status == RunStatus.Sending) return
    val review = run.review
    val report = run.report
    if (report != null) {
        if (report.directory != null || report.backup != null || report.warnings.isNotEmpty()) item {
            ImportPanel {
                ImportHeading("Report and backup")
                report.directory?.let { ImportNote("Report folder · $it") }
                report.backup?.let { ImportNote("Pre-import backup · $it") }
                report.warnings.forEach { ImportNotice(it) }
            }
        }
    }
    if (view.agent == review.agent) item {
        ImportPanel {
            ImportHeading("Check the destination")
            ImportNote("These checks only read ${review.agent.label}’s current memory and import information.")
            val files = review is Review.Files
            if (session.allowed(if (files) PLAN else PREVIEW)) {
                OutlinedButton(onClick = { launch { session.recheck() } }, enabled = view.idle) {
                    Text(if (files) "Check current plan" else "Check remaining sessions")
                }
            }
            view.checked?.let {
                ImportNotice(it)
                ImportNote("A change in the preview doesn’t prove which request made it.")
            }
            if (session.canOpenMemory()) {
                OutlinedButton(onClick = { if (session.canOpenMemory()) onMemory() }) { Text("Open Memory") }
            } else if (review.agent.id != session.owner.profile) {
                ImportNote("To open the full Memory page, switch to ${review.agent.label} after you close this report.")
            }
            if (session.allowed(SEARCH)) DestinationSearch(view, session, options, launch)
        }
    }
    val matches = view.matches
    if (matches != null) {
        item {
            if (matches.hits.isEmpty()) ImportNote("No matching memories. Newly imported files may take time to appear.")
            else ImportNote("${quantity(matches.hits.size, "match", "matches")} in ${review.agent.label}’s memory")
            if (matches.partial) ImportNote("Some results are unavailable or hidden.")
        }
        items(matches.hits) { match ->
            ImportPanel {
                Text(match.label, style = MaterialTheme.typography.titleSmall)
                match.line?.let { ImportNote("Line $it") }
                match.excerpt?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
            }
        }
    }
    if (review is Review.Sessions && view.agent == review.agent && run.status != RunStatus.Unknown && session.allowed(ROLLBACK)) {
        item { RollbackAction(view.idle, session::reviewRollback) }
    }
    if (review is Review.Files) {
        val outcomes = report?.files.orEmpty()
        val details = outcomes.associateBy { it.id }
        val unlinked = outcomes.filter { it.id == null }
        if (unlinked.isNotEmpty()) item { ImportHeading("Additional report details") }
        items(unlinked) { file ->
            ImportPanel {
                Text(file.label, style = MaterialTheme.typography.titleSmall)
                Outcome(file)
            }
        }
        item {
            ImportHeading("Selected files")
            ImportNote("File presence alone can’t confirm whether this import created or replaced a file.")
        }
        val ordered = review.files.sortedBy { file ->
            when (details[file.id]?.status) {
                FileStatus.Error, FileStatus.Conflict, FileStatus.Warning -> 0
                FileStatus.Migrated -> 2
                else -> 1
            }
        }
        items(if (options.showAll) ordered else ordered.take(5)) { file ->
            val path = memoryPath(file.target, review.plan.workspace)
            ImportPanel {
                Text(file.label, style = MaterialTheme.typography.titleSmall)
                file.target?.let { ImportNote("Destination · $it") }
                details[file.id]?.let { Outcome(it) }
                if (path != null && session.allowed(READ_FILE)) {
                    if (path in view.present) ImportNotice("Found in ${review.agent.label}’s workspace")
                    OutlinedButton(onClick = { launch { session.verifyFile(file) } }, enabled = view.idle,
                        modifier = Modifier.semantics { contentDescription = "Check ${file.label} in the destination" }) {
                        Text(if (path in view.present) "Check again" else "Check file in destination")
                    }
                }
            }
        }
        if (ordered.size > 5) item {
            TextButton(onClick = { options.showAll = !options.showAll }) {
                Text(if (options.showAll) "Show fewer files" else "Show all ${ordered.size} files")
            }
        }
    }
    item {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ImportAction("Done", view.idle, onClose)
            if (run.status != RunStatus.Unknown) TextButton(onClick = { launch { session.startOver() } },
                modifier = Modifier.fillMaxWidth(), enabled = view.idle) { Text("Choose another source") }
        }
    }
}

@Composable
private fun Outcome(file: ImportFile) {
    ImportNote("Report · ${file.status.label}")
    file.note?.let { ImportNote(it) }
    file.recovery?.let { ImportNote("Recovery file · $it") }
    file.journal?.let { ImportNote("Recovery journal · $it") }
    file.backup?.let { ImportNote("File backup · $it") }
}

@Composable
private fun DestinationSearch(
    view: ImportState, session: ImportWorkflow, options: ReceiptOptions, launch: (suspend () -> Unit) -> Unit,
) {
    val focus = LocalFocusManager.current
    val search = {
        val input = options.query
        focus.clearFocus()
        launch { session.search(input) }
    }
    OutlinedTextField(value = options.query, onValueChange = {
        options.query = it.take(256)
        session.clearSearch()
    }, enabled = view.idle, label = { Text("Search this agent’s memory") }, singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { if (options.query.isNotBlank() && view.idle) search() }),
        modifier = Modifier.fillMaxWidth())
    OutlinedButton(onClick = search, enabled = view.idle && options.query.isNotBlank()) {
        Text("Search memory")
    }
}
