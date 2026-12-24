package com.hqbot.android.personal

import android.app.TimePickerDialog
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.time.DayOfWeek
import java.time.LocalTime
import java.time.format.TextStyle
import java.util.Locale

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ClockEditor(visit: PersonalVisit) {
    val initial = remember {
        ClockKind.entries.associateWith { kind ->
            ClockForm(kind, label = when {
                !visit.demo -> ""
                kind == ClockKind.ALARM -> "Morning sketch"
                else -> "Tea break"
            })
        }
    }
    var forms by remember { mutableStateOf(initial) }
    var kind by remember { mutableStateOf(ClockKind.ALARM) }
    var review by remember { mutableStateOf<Review?>(null) }
    val result = review
    if (result is Review.Ready) {
        AppReview(visit, result.request, onEdit = { review = null })
        return
    }
    val form = forms.getValue(kind)
    val edit: (ClockForm) -> Unit = {
        forms = forms + (it.kind to it)
        review = null
    }
    val back = editorBack(visit, forms != initial)
    PersonalFrame("Alarms and timers", visit.demo, onBack = back) {
        FlowRow(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ClockKind.entries.forEach { choice ->
                FilterChip(
                    selected = choice == kind,
                    onClick = {
                        kind = choice
                        review = null
                    },
                    label = { Text(choice.title) },
                    modifier = Modifier.heightIn(min = 48.dp),
                )
            }
        }
        if (kind == ClockKind.ALARM) {
            AlarmTimeInput(visit, form.value) { edit(form.copy(value = it)) }
            Text(if (form.days.isEmpty()) "Once" else "Repeat weekly", style = MaterialTheme.typography.titleMedium)
            Hint("Select repeat days or leave them all clear for one alarm.")
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                DayOfWeek.values().forEach { day ->
                    val selected = day in form.days
                    FilterChip(
                        selected = selected,
                        onClick = { edit(form.copy(days = if (selected) form.days - day else form.days + day)) },
                        label = {
                            Text(
                                day.getDisplayName(TextStyle.SHORT, Locale.ENGLISH),
                                Modifier.clearAndSetSemantics {
                                    contentDescription = day.getDisplayName(TextStyle.FULL, Locale.ENGLISH)
                                },
                            )
                        },
                        modifier = Modifier.heightIn(min = 48.dp),
                    )
                }
            }
        } else {
            LineInput("Duration", form.value, KeyboardType.Ascii) { edit(form.copy(value = it)) }
            Hint("Use seconds, m:ss or h:mm:ss. For example, 10:00 is ten minutes. Maximum 24 hours.")
        }
        LineInput("Label (optional)", form.label) { edit(form.copy(label = it)) }
        if (result is Review.Invalid) Notice(result.reason, true)
        PersonalButton(if (kind == ClockKind.ALARM) "Review alarm" else "Review timer", primary = true) {
            review = form.review()
        }
        PersonalButton("Cancel", onClick = back)
    }
}

@Composable
private fun AlarmTimeInput(visit: PersonalVisit, value: String, edit: (String) -> Unit) {
    var choosing by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    LineInput(
        "Local time (HH:mm)", value, KeyboardType.Ascii,
        trailing = if (visit.demo) null else {
            {
                IconButton(onClick = { if (visit.ready()) choosing = true }) {
                    Icon(Icons.Outlined.Schedule, "Pick alarm time")
                }
            }
        },
    ) {
        failed = false
        edit(it)
    }
    if (failed) Notice("Couldn’t open the time picker. Type a 24-hour time above.", true)
    if (!choosing || visit.demo) return
    val context = LocalContext.current
    DisposableEffect(context) {
        val time = alarmTime(value) ?: LocalTime.of(7, 30)
        val picker = TimePickerDialog(context, { _, hour, minute ->
            if (visit.ready()) edit(LocalTime.of(hour, minute).toString())
        }, time.hour, time.minute, true)
        picker.setOnDismissListener { choosing = false }
        try {
            picker.show()
            failed = false
        } catch (_: RuntimeException) {
            choosing = false
            failed = true
        }
        onDispose {
            picker.setOnDismissListener(null)
            if (picker.isShowing) picker.dismiss()
        }
    }
}

@Composable
internal fun MusicEditor(visit: PersonalVisit) {
    val initial = remember { MusicForm(query = if (visit.demo) "Paper Lanterns by Indigo Kites" else "") }
    var form by remember { mutableStateOf(initial) }
    var review by remember { mutableStateOf<Review?>(null) }
    val result = review
    if (result is Review.Ready) {
        AppReview(visit, result.request, onEdit = { review = null })
        return
    }
    val back = editorBack(visit, form != initial)
    PersonalFrame("Music", visit.demo, onBack = back) {
        Hint("Choose a music app after review. HQ won’t read your library or ask an app to play anything.")
        Row(
            Modifier.fillMaxWidth().toggleable(
                value = form.includeSearch,
                role = Role.Switch,
                onValueChange = {
                    form = form.copy(includeSearch = it)
                    review = null
                },
            ).heightIn(min = 56.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Include a song search", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            Switch(checked = form.includeSearch, onCheckedChange = null)
        }
        if (form.includeSearch) {
            LineInput("Song or artist", form.query) {
                form = form.copy(query = it)
                review = null
            }
            Hint("The app you choose will receive this search. Turn search off to leave it out.")
        } else {
            Hint("No search text will go to the app or into the draft.")
        }
        if (result is Review.Invalid) Notice(result.reason, true)
        PersonalButton("Review music", primary = true) { review = form.review() }
        PersonalButton("Cancel", onClick = back)
    }
}

@Composable
private fun LineInput(
    label: String,
    value: String,
    keyboard: KeyboardType = KeyboardType.Text,
    trailing: (@Composable () -> Unit)? = null,
    onEdit: (String) -> Unit,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onEdit,
        label = { Text(label) },
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
        trailingIcon = trailing,
        keyboardOptions = KeyboardOptions(keyboardType = keyboard, autoCorrectEnabled = false),
    )
}

@Composable
private fun editorBack(visit: PersonalVisit, changed: Boolean): () -> Unit {
    var confirming by remember { mutableStateOf(false) }
    if (confirming) {
        AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text("Discard these details?") },
            text = { Text("Leaving this tool clears the details you edited here.") },
            confirmButton = {
                TextButton(onClick = {
                    visit.event(PersonalOutcome.CANCELED)
                    visit.close()
                }) { Text("Discard changes") }
            },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text("Keep editing") } },
        )
    }
    return { if (changed) confirming = true else visit.close() }
}
