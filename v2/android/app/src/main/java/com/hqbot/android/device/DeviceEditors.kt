package com.hqbot.android.device

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.time.Clock
import java.time.LocalDate
import java.time.LocalTime

@Composable
internal fun ScheduleTool(demo: Boolean, onBack: () -> Unit, onDraft: (String) -> Unit) {
    val clock = remember(demo) { if (demo) DeviceSamples.clock else Clock.systemDefaultZone() }
    val initial = remember(clock) { if (demo) DeviceSamples.schedule() else ScheduleForm.initial(clock) }
    var form by remember { mutableStateOf(initial) }
    var review by remember { mutableStateOf<DeviceDraft?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    val preview = review
    if (preview != null) {
        DeviceReview(preview, demo, onEdit = { review = null }, onDraft = onDraft)
        return
    }
    val edit: (ScheduleForm) -> Unit = {
        form = it
        problem = null
    }
    val back = confirmDiscard(form != initial, onBack)
    DeviceFrame("Calendar and reminders", demo, "Back to personal tools", back) {
        KindChoice("Event", "Reminder", form.reminderOnly) { edit(form.copy(reminderOnly = it)) }
        DeviceHint("Times use ${clock.zone.deviceLabel}. You’ll review the details before opening another app.")
        DeviceInput("Title", form.title) { edit(form.copy(title = it)) }
        DateAndTime(demo, clock, form, edit)
        if (!form.reminderOnly) {
            DeviceChoice("Duration", eventDurations, form.duration, { "$it minutes" }) {
                edit(form.copy(duration = it))
            }
            DeviceChoice("Reminder", reminderChoices, form.lead, ::reminderLabel) {
                edit(form.copy(lead = it))
            }
            DeviceInput("Place (optional)", form.place) { edit(form.copy(place = it)) }
        }
        DeviceInput("Notes (optional)", form.notes, multiline = true) { edit(form.copy(notes = it)) }
        if (problem != null) DeviceProblem(problem.orEmpty())
        DeviceButton(if (form.reminderOnly) "Preview reminder" else "Preview event", primary = true) {
            when (val result = form.review(clock)) {
                is DraftCheck.Invalid -> problem = result.reason
                is DraftCheck.Ready -> review = result.draft
            }
        }
    }
}

@Composable
internal fun MessageTool(demo: Boolean, onBack: () -> Unit, onDraft: (String) -> Unit) {
    val initial = remember(demo) {
        MessageKind.entries.associateWith { if (demo) DeviceSamples.message(it) else MessageForm(kind = it) }
    }
    var drafts by remember { mutableStateOf(initial) }
    var kind by remember { mutableStateOf(MessageKind.EMAIL) }
    var review by remember { mutableStateOf<DeviceDraft?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    val preview = review
    if (preview != null) {
        DeviceReview(preview, demo, onEdit = { review = null }, onDraft = onDraft)
        return
    }
    val form = drafts.getValue(kind)
    val edit: (MessageForm) -> Unit = { next ->
        drafts = drafts + (next.kind to next)
        problem = null
    }
    val back = confirmDiscard(drafts != initial, onBack)
    DeviceFrame("Email and text drafts", demo, "Back to personal tools", back) {
        KindChoice("Email", "Text", kind == MessageKind.SMS) {
            kind = if (it) MessageKind.SMS else MessageKind.EMAIL
            problem = null
        }
        DeviceHint("Write one draft here. Sending is a separate choice in your email or messaging app.")
        if (kind == MessageKind.EMAIL) {
            DeviceInput("Email address", form.recipient, KeyboardType.Email) { edit(form.copy(recipient = it)) }
            DeviceInput("Subject (optional)", form.subject) { edit(form.copy(subject = it)) }
        } else {
            DeviceInput("Phone number", form.recipient, KeyboardType.Phone) { edit(form.copy(recipient = it)) }
        }
        DeviceInput("Message", form.body, multiline = true) { edit(form.copy(body = it)) }
        if (problem != null) DeviceProblem(problem.orEmpty())
        DeviceButton("Preview message", primary = true) {
            when (val result = form.review()) {
                is DraftCheck.Invalid -> problem = result.reason
                is DraftCheck.Ready -> review = result.draft
            }
        }
    }
}

@Composable
private fun KindChoice(first: String, second: String, secondSelected: Boolean, select: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        listOf(first, second).forEachIndexed { index, label ->
            val isSecond = index == 1
            FilterChip(
                selected = isSecond == secondSelected,
                onClick = { select(isSecond) },
                label = { Text(label) },
                modifier = Modifier.weight(1f).heightIn(min = 48.dp),
            )
        }
    }
}

@Composable
private fun <T> DeviceChoice(
    label: String,
    choices: List<T>,
    current: T,
    value: (T) -> String,
    onPick: (T) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth()) {
        OutlinedButton(
            modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
            onClick = { expanded = true },
            shape = RoundedCornerShape(12.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                DeviceLabel(label, value(current), Modifier.weight(1f))
                Icon(Icons.Outlined.ArrowDropDown, null)
            }
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            choices.forEach { option ->
                DropdownMenuItem(
                    text = { Text(value(option)) },
                    modifier = Modifier.semantics { selected = current == option },
                    onClick = {
                        expanded = false
                        onPick(option)
                    },
                )
            }
        }
    }
}

@Composable
private fun DeviceInput(
    label: String,
    value: String,
    keyboard: KeyboardType = KeyboardType.Text,
    multiline: Boolean = false,
    trailing: (@Composable () -> Unit)? = null,
    onChange: (String) -> Unit,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        modifier = Modifier.fillMaxWidth(),
        keyboardOptions = KeyboardOptions(keyboardType = keyboard, autoCorrectEnabled = false),
        minLines = if (multiline) 3 else 1,
        maxLines = if (multiline) 7 else 1,
        singleLine = !multiline,
        trailingIcon = trailing,
    )
}

private enum class PickTime { DATE, TIME }

@Composable
private fun DateAndTime(demo: Boolean, clock: Clock, form: ScheduleForm, edit: (ScheduleForm) -> Unit) {
    var choosing by remember { mutableStateOf<PickTime?>(null) }
    var unavailable by remember { mutableStateOf(false) }
    DeviceInput(
        "Date (YYYY-MM-DD)", form.date, KeyboardType.Ascii,
        trailing = if (demo) null else {
            { IconButton(onClick = { choosing = PickTime.DATE }) { Icon(Icons.Outlined.CalendarToday, "Pick date") } }
        },
    ) {
        unavailable = false
        edit(form.copy(date = it))
    }
    DeviceInput(
        "Time (HH:mm)", form.time, KeyboardType.Ascii,
        trailing = if (demo) null else {
            { IconButton(onClick = { choosing = PickTime.TIME }) { Icon(Icons.Outlined.Schedule, "Pick time") } }
        },
    ) {
        unavailable = false
        edit(form.copy(time = it))
    }
    if (unavailable) DeviceProblem("The picker couldn’t open. Enter the date or time above, or try again.")
    val picker = choosing
    if (demo || picker == null) return

    // Native dialogs open only from a picker button. Typing also works with a hardware
    // keyboard, in a narrow split screen or in the fully offline example.
    val context = LocalContext.current
    DisposableEffect(picker, context) {
        val dialog = when (picker) {
            PickTime.DATE -> {
                val day = runCatching { LocalDate.parse(form.date) }.getOrNull()
                    ?.takeIf { it.year in 1900..2100 } ?: LocalDate.now(clock)
                DatePickerDialog(context, { _, year, month, date ->
                    edit(form.copy(date = LocalDate.of(year, month + 1, date).toString()))
                }, day.year, day.monthValue - 1, day.dayOfMonth)
            }
            PickTime.TIME -> {
                val time = runCatching { LocalTime.parse(form.time, timeFormat) }.getOrNull() ?: LocalTime.NOON
                TimePickerDialog(context, { _, hour, minute ->
                    edit(form.copy(time = LocalTime.of(hour, minute).format(timeFormat)))
                }, time.hour, time.minute, true)
            }
        }
        dialog.setOnDismissListener { choosing = null }
        try {
            dialog.show()
            unavailable = false
        } catch (_: RuntimeException) {
            choosing = null
            unavailable = true
        }
        onDispose {
            dialog.setOnDismissListener(null)
            if (dialog.isShowing) dialog.dismiss()
        }
    }
}

@Composable
private fun confirmDiscard(changed: Boolean, onBack: () -> Unit): () -> Unit {
    var confirming by remember { mutableStateOf(false) }
    if (confirming) {
        AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text("Discard these changes?") },
            text = { Text("Leaving this tool clears the details you entered here.") },
            confirmButton = { TextButton(onClick = onBack) { Text("Discard changes") } },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text("Keep editing") } },
        )
    }
    return { if (changed) confirming = true else onBack() }
}
