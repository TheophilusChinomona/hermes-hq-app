package com.hqbot.android.reminders

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hqbot.android.work.Heading
import com.hqbot.android.work.Hint
import com.hqbot.android.work.WorkGroup
import com.hqbot.android.work.WorkList

@Composable
private fun Page(title: String, back: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = back, modifier = Modifier.size(48.dp)) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back from $title")
            }
            Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold)
        }
        content()
    }
}

@Composable
private fun Primary(label: String, tag: String, enabled: Boolean = true, click: () -> Unit) {
    Button(onClick = click, enabled = enabled, modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)
        .heightIn(min = 48.dp).testTag("reminders.$tag")) {
        Text(label)
    }
}

@Composable
private fun Message(message: String, error: Boolean = false) {
    Text(message, Modifier.fillMaxWidth().padding(vertical = 6.dp).semantics { liveRegion = LiveRegionMode.Polite },
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.bodyMedium)
}

@Composable
private fun Destination(list: ReminderList, demo: Boolean) {
    Text(if (demo) "Demo · " + list.name else "Tasks · " + list.name, style = MaterialTheme.typography.titleSmall)
    Hint(if (demo) "Sample tasks stay in this demo." else "Assigned to you · Shared across Bots")
}

@Composable
internal fun ReminderUnavailable(message: String, close: () -> Unit) {
    Page("Import reminders", close) {
        WorkList {
            item {
                WorkGroup { Message(message, error = true) }
                TextButton(onClick = close) { Text("Close") }
            }
        }
    }
}

@Composable
internal fun ReminderStart(
    list: ReminderList, demo: Boolean, error: String?, choose: () -> Unit, back: () -> Unit
) {
    Page("Import reminders", back) {
        WorkList {
            item {
                WorkGroup {
                    Destination(list, demo)
                    Text(if (demo) "Try a fictional reminder list." else "Choose an iCalendar file with VTODO reminders.")
                    Hint("Review titles, due dates and completion status before adding tasks. " +
                        "Notes, alerts, repeats and assignments stay out of Tasks.")
                    if (!demo) {
                        Hint("Only the file you pick is read. It stays unchanged. No Calendar access is needed.")
                        Hint("UTF-8 · Up to 1 MB and $MAX_REMINDERS reminders")
                    }
                    if (error != null) Message(error, error = true)
                    Primary(if (demo) "Preview sample reminders" else "Choose .ics file", "choose", click = choose)
                }
            }
        }
    }
}

@Composable
internal fun ReminderLoading(picker: Boolean, back: () -> Unit) {
    Page("Import reminders", back) {
        Message(if (picker) "Waiting for a file…" else "Checking reminders and import history…")
    }
}

private fun CalendarReminder.details(): String {
    val state = if (completed) "Completed" else "Open"
    val due = deadline ?: return "$state · No deadline"
    if (due.zone == null) return "$state · Due " + due.wire + " · All day"
    val offset = due.wire.drop(19).takeUnless { it == "+00:00" }.orEmpty()
    return buildString {
        append("$state · Due ").append(due.wire.take(19).replace('T', ' ')).append(" UTC").append(offset)
        if (due.floating) append("\nDevice time · ").append(due.zone)
        else if (due.zone != "UTC") append("\n").append(due.zone)
        if (due.localTime != null) append("\nOn this device · ").append(due.localTime)
    }
}

@Composable
private fun RowDetails(item: CalendarReminder, reason: String? = null, outcome: ImportOutcome? = null) {
    val note = outcome?.label ?: reason
    val requested = outcome != null && outcome != ImportOutcome.IMPORTED
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        // No markup, link handling, maxLines or ellipsis in either the preview or the final review.
        Text(item.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
        Text(if (requested) "Requested · " + item.details() else item.details(), style = MaterialTheme.typography.bodyMedium)
        item.warnings.forEach { Hint(it) }
        if (note != null) Text(note, style = MaterialTheme.typography.labelLarge,
            color = if (outcome?.needsCheck == true) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun ChoiceRow(choice: ReminderChoice, selected: Set<Int>, select: (Set<Int>) -> Unit) {
    val item = choice.item
    val number = item.number
    val checked = number in selected
    WorkGroup {
        if (choice.blocked != null) {
            RowDetails(item, choice.blocked)
        } else {
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("reminders.item.$number")
                .toggleable(checked, enabled = checked || selected.size < MAX_IMPORT, role = Role.Checkbox) { next ->
                    select(if (next) selected + number else selected - number)
                }, verticalAlignment = Alignment.CenterVertically) {
                Checkbox(checked, onCheckedChange = null, enabled = checked || selected.size < MAX_IMPORT)
                Spacer(Modifier.width(12.dp))
                Box(Modifier.weight(1f)) { RowDetails(item) }
            }
        }
    }
}

@Composable
internal fun ReminderSelection(
    preview: ReminderPreview, selected: Set<Int>, demo: Boolean, select: (Set<Int>) -> Unit,
    review: () -> Unit, restart: () -> Unit, back: () -> Unit
) {
    val calendar = preview.calendar
    val available = preview.available
    val omitted = calendar.skipped.size + preview.choices.size - available.size
    Page("Choose reminders", back) {
        WorkList(Modifier.weight(1f)) {
            item {
                WorkGroup {
                    Destination(preview.destination, demo)
                    when {
                        preview.choices.isEmpty() && omitted == 0 ->
                            Message("No VTODO reminders found. Choose a reminder export that includes tasks.")
                        available.isEmpty() -> Message("No new reminders to import. $omitted skipped.")
                        else -> Message(available.size.toString() + " available · $omitted skipped")
                    }
                    calendar.warnings.forEach { Hint(it) }
                    if (available.size > MAX_IMPORT) Hint("Choose up to $MAX_IMPORT reminders at a time.")
                    if (available.isNotEmpty()) {
                        val action = when {
                            selected.isNotEmpty() -> "Clear selection"
                            available.size > MAX_IMPORT -> "Select first $MAX_IMPORT"
                            else -> "Select all"
                        }
                        TextButton(onClick = {
                            select(if (selected.isEmpty()) available.take(MAX_IMPORT).toSet() else emptySet())
                        }, modifier = Modifier.testTag("reminders.selectAll")) { Text(action) }
                    }
                    if (!demo) TextButton(onClick = restart) { Text("Choose another file") }
                }
            }
            items(preview.choices.filter { it.blocked == null }, key = { it.item.number }) {
                ChoiceRow(it, selected, select)
            }
            if (omitted > 0) {
                item { Heading("Skipped · $omitted") }
                items(preview.choices.filter { it.blocked != null }, key = { it.item.number }) {
                    ChoiceRow(it, selected, select)
                }
                items(calendar.skipped) { reason -> WorkGroup { Hint(reason) } }
            }
        }
        if (available.isNotEmpty()) {
            val count = selected.size
            Primary(if (count == 0) "Review selection" else "Review selected ($count)", "review", count > 0, review)
        } else Primary("Done", "done", click = back)
    }
}

@Composable
internal fun ReminderConfirmation(review: ReminderReview, demo: Boolean, confirm: () -> Unit, back: () -> Unit) {
    val count = review.items.size
    Page("Review import", back) {
        WorkList {
            item {
                WorkGroup {
                    Destination(review.destination, demo)
                    Text("Only the details below will be copied. No Bot will be asked to work on these tasks.")
                    if (review.items.any { it.completed }) {
                        Hint("HQ adds completed tasks first, then marks them done. The completion time will be the time of import.")
                    }
                    TextButton(onClick = back) { Text("Change selection") }
                }
            }
            items(review.items, key = { it.number }) { item ->
                WorkGroup { RowDetails(item) }
            }
            // Keep confirmation after every reviewed row, including with large text on a short screen.
            item {
                Primary(if (count == 1) "Import 1 reminder" else "Import $count reminders", "confirm", click = confirm)
            }
        }
    }
}

@Composable
internal fun ReminderProgress(finished: Int, total: Int, stopping: Boolean, stop: () -> Unit) {
    WorkList {
        item {
            Heading("Importing reminders")
            WorkGroup {
                Message(if (stopping) "Stopping after this task…" else "Checked $finished of $total")
                LinearProgressIndicator(progress = { finished.toFloat() / total }, modifier = Modifier.fillMaxWidth())
                TextButton(onClick = stop, enabled = !stopping, modifier = Modifier.testTag("reminders.stop")) {
                    Text("Stop after this task")
                }
            }
        }
    }
}

@Composable
internal fun ReminderResult(report: ImportReport, more: () -> Unit, close: () -> Unit) {
    val total = report.review.items.size
    Page("Import results", close) {
        WorkList(Modifier.weight(1f).testTag("reminders.results")) {
            item {
                WorkGroup {
                    Message("Imported " + report.imported + " of $total into " + report.review.destination.name + ".")
                    report.notice?.let { Message(it, error = report.needsCheck > 0) }
                    if (report.needsCheck > 0) Hint("Check the flagged items in Tasks. They won’t be retried.")
                    val unsent = report.outcomes.count { it == ImportOutcome.NOT_SENT }
                    if (unsent > 0) Hint("Not sent · $unsent")
                }
            }
            itemsIndexed(report.review.items, key = { _, item -> item.number }) { index, item ->
                WorkGroup { RowDetails(item, outcome = report.outcomes[index]) }
            }
            item { TextButton(onClick = more, modifier = Modifier.testTag("reminders.more")) { Text("Review list again") } }
        }
        Primary("Done", "done", click = close)
    }
}
