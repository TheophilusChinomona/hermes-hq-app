package com.hqbot.android.support

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp

@Composable
internal fun DiagnosticReview(report: SupportReport, events: List<LocalEvent> = emptyList()) {
    // Intentionally no saved instance state, storage, view model, implicit share or live refresh.
    var selected by remember(report) { mutableStateOf(emptySet<ReportField>()) }
    var steps by remember(report) { mutableStateOf<String?>(null) }
    var busy by remember(report) { mutableStateOf(false) }
    var includeLog by remember(report) { mutableStateOf(false) }
    val preview = remember(report, selected, steps, includeLog, events) {
        report.preview(selected, steps, if (includeLog) events else emptyList())
    }
    val note = steps
    SupportHint(
        if (report.demo) "Try selecting details to preview a fictional report. Copy and save are off in demo."
        else "Choose what to include. These values are from when you opened Diagnostics. Nothing is sent to support."
    )
    SupportGroup {
        ReportField.entries.forEachIndexed { index, field ->
            if (index > 0) SupportDivider()
            val value = report.display(field)
            ReviewChoice(field.label, value ?: "Unavailable", "support.${field.key}",
                checked = field in selected, enabled = !busy && value != null) { include ->
                selected = if (include) selected + field else selected - field
            }
        }
        if (events.isNotEmpty()) {
            SupportDivider()
            ReviewChoice("Recent events", "${events.size} entries · Categories only", "support.events",
                checked = includeLog, enabled = !busy) { includeLog = it }
        }
        SupportDivider()
        ReviewChoice(
            if (report.demo) "Example steps" else "Steps to reproduce",
            if (report.demo) SAMPLE_STEPS else "Optional · Cleared when you leave this review",
            "support.steps", checked = note != null, enabled = !busy,
        ) { include -> steps = if (include) "" else null }
    }
    if (note != null && !report.demo) {
        val focus = LocalFocusManager.current
        var typing by remember { mutableStateOf(false) }
        val showError = note.length > STEP_LIMIT || (!typing && note.isNotBlank() && preview == null)
        SupportHint("Use common app words, like “$SAMPLE_STEPS” Leave out names, messages and links.")
        OutlinedTextField(
            value = note,
            onValueChange = { steps = it.take(STEP_LIMIT + 1) },
            modifier = Modifier.fillMaxWidth().testTag("support.steps.input")
                .onFocusChanged { typing = it.isFocused },
            label = { Text("Your steps") },
            enabled = !busy,
            minLines = 2,
            maxLines = 5,
            isError = showError,
            supportingText = { Text("${note.length} / $STEP_LIMIT") },
            keyboardOptions = KeyboardOptions(
                autoCorrectEnabled = false,
                capitalization = KeyboardCapitalization.Sentences,
                imeAction = ImeAction.Done,
            ),
            keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
        )
    }
    SupportHeading("Report preview")
    SupportGroup {
        if (preview != null) {
            Text(preview, Modifier.padding(16.dp).testTag("support.preview"),
                style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace)
        } else {
            val message = note?.let(::stepProblem) ?: "Select a detail to see the report."
            Box(Modifier.padding(16.dp)) { SupportHint(message) }
        }
    }
    if (!report.demo) ReportExport(preview, busy) { busy = it }
}

@Composable
private fun ReviewChoice(
    label: String,
    value: String,
    tag: String,
    checked: Boolean,
    enabled: Boolean,
    change: (Boolean) -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag(tag)
            .toggleable(value = checked, enabled = enabled, role = Role.Checkbox, onValueChange = change)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Checkbox(checked, onCheckedChange = null, enabled = enabled)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(label, style = MaterialTheme.typography.bodyLarge)
            SupportHint(value)
        }
    }
}
