package com.hqbot.android.clawpages

import android.app.DatePickerDialog
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun ClawFilterForm(
    form: ClawForm, expanded: Boolean, query: String, from: LocalDate?, to: LocalDate?, choice: String?,
    expand: (Boolean) -> Unit, edit: (String) -> Unit, fromChanged: (LocalDate?) -> Unit,
    toChanged: (LocalDate?) -> Unit, choiceChanged: (String?) -> Unit, open: (ClawLink) -> Unit,
) {
    val focus = LocalFocusManager.current
    // A date-only preview has no extra disclosure step.
    val collapsible = form.searchLabel != null
    if (!expanded && collapsible) {
        OutlinedButton(onClick = { expand(true) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            Text(form.submitLabel)
        }
        return
    }
    val ordered = from == null || to == null || if (form.searchLabel != null) from.isBefore(to) else !to.isBefore(from)
    val valid = ordered && (form.searchLabel == null || query.isNotBlank() || from != null || to != null || choice != null)
    val submit: () -> Unit = {
        if (valid) {
            focus.clearFocus()
            open(form.open(query.trim(), from, to, choice))
        }
    }
    ClawPanel {
        if (form.searchLabel != null) {
            OutlinedTextField(
                value = query, onValueChange = { edit(it.take(256)) },
                label = { Text(form.searchLabel) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { submit() }),
            )
        }
        if (form.choices.isNotEmpty()) {
            Text("Provider", style = MaterialTheme.typography.labelLarge)
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                item { FilterChip(selected = choice == null, onClick = { choiceChanged(null) }, label = { Text("All") }) }
                itemsIndexed(form.choices) { _, option ->
                    FilterChip(selected = choice == option.first, onClick = { choiceChanged(option.first) },
                        label = { Text(option.second) })
                }
            }
        }
        if (form.dates) {
            DayField(if (form.searchLabel != null) "Started after (UTC)" else "From", from, fromChanged)
            DayField(if (form.searchLabel != null) "Started before (UTC)" else "To", to, toChanged)
            if (!ordered) Text("Choose a later end date.", color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodyMedium)
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
            if (collapsible) TextButton(onClick = {
                focus.clearFocus()
                expand(false)
            }) { Text("Close") }
            Button(onClick = submit, enabled = valid) { Text(form.submitLabel) }
        }
    }
}

@Composable
private fun DayField(label: String, date: LocalDate?, set: (LocalDate?) -> Unit) {
    var show by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val updatedSet by rememberUpdatedState(set)
    if (show) DisposableEffect(context) {
        val initial = date ?: LocalDate.now()
        val dialog = DatePickerDialog(context, { _, year, month, day ->
            updatedSet(LocalDate.of(year, month + 1, day))
        }, initial.year, initial.monthValue - 1, initial.dayOfMonth)
        dialog.setOnDismissListener { show = false }
        dialog.show()
        onDispose {
            dialog.setOnDismissListener(null)
            dialog.dismiss()
        }
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        TextButton(onClick = { show = true }, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
            Column(Modifier.fillMaxWidth()) {
                Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(date?.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)) ?: "Any date")
            }
        }
        if (date != null) IconButton(onClick = { set(null) }) { Icon(Icons.Default.Close, "Clear $label") }
    }
}

@Composable
internal fun ClawDraftReview(text: String, profile: String, onDraft: (String) -> Unit) {
    var reviewing by remember(text) { mutableStateOf(false) }
    OutlinedButton(onClick = { reviewing = true }, modifier = Modifier.padding(top = 16.dp).fillMaxWidth()) {
        Text("Draft a question for $profile")
    }
    if (reviewing) {
        AlertDialog(onDismissRequest = { reviewing = false }, title = { Text("Add to your draft with $profile?") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(text)
                    Text("You can edit the draft in chat before sending it.", style = MaterialTheme.typography.bodySmall)
                }
            },
            dismissButton = { TextButton(onClick = { reviewing = false }) { Text("Cancel") } },
            confirmButton = {
                Button(onClick = {
                    if (reviewing) {
                        reviewing = false
                        onDraft(text)
                    }
                }) { Text("Add to draft") }
            })
    }
}

@Composable
internal fun ClawAnswers(
    record: QuestionReview, choices: Map<String, List<String>>, edit: (Map<String, List<String>>) -> Unit,
    sending: Boolean, setSending: (Boolean) -> Unit, reader: () -> ClawReader, answered: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var review by remember(record) { mutableStateOf(false) }
    var failure by remember(record) { mutableStateOf<String?>(null) }
    var submitted by remember(record) { mutableStateOf(false) }
    val ready = record.items.all { !choices[it.id].isNullOrEmpty() }
    record.items.forEachIndexed { index, item ->
        val selected = choices[item.id].orEmpty()
        val toggle: (String) -> Unit = { value ->
            val next = when {
                !item.multiple -> listOf(value)
                value in selected -> selected - value
                else -> selected + value
            }
            edit(if (next.isEmpty()) choices - item.id else choices + (item.id to next))
        }
        ClawHeading(item.header ?: "Question ${index + 1}")
        ClawPanel {
            Text(item.question, style = MaterialTheme.typography.titleMedium)
            Text(if (item.multiple) "Choose one or more" else "Choose one",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Column(if (item.multiple) Modifier else Modifier.selectableGroup()) {
                item.options.forEach { option ->
                    val picked = option.value in selected
                    val action = if (item.multiple) Modifier.toggleable(
                        value = picked, enabled = !sending, role = Role.Checkbox,
                        onValueChange = { toggle(option.value) },
                    ) else Modifier.selectable(
                        selected = picked, enabled = !sending, role = Role.RadioButton, onClick = { toggle(option.value) },
                    )
                    Row(Modifier.fillMaxWidth().then(action).heightIn(min = 48.dp).padding(vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (item.multiple) Checkbox(checked = picked, onCheckedChange = null, enabled = !sending)
                        else RadioButton(selected = picked, onClick = null, enabled = !sending)
                        Column(Modifier.weight(1f)) {
                            Text(option.label, style = MaterialTheme.typography.bodyLarge)
                            if (option.description != null) Text(option.description,
                                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
    if (failure != null) ClawFootnote(failure.orEmpty())
    Button(onClick = { review = true }, enabled = ready && !sending && !submitted,
        modifier = Modifier.padding(top = 16.dp).fillMaxWidth().heightIn(min = 48.dp)) {
        Text(if (sending) "Submitting…" else "Review answers")
    }
    if (review) {
        AlertDialog(
            onDismissRequest = { review = false },
            title = { Text("Submit answers to ${display(record.agent) ?: "this Bot"}?") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    record.items.forEach { item ->
                        Text(item.question, style = MaterialTheme.typography.labelLarge, modifier = Modifier.semantics { heading() })
                        val selected = choices[item.id].orEmpty()
                        item.options.filter { it.value in selected }.forEach { option ->
                            Text(if (option.value == option.label) option.label else "${option.label} (${option.value})")
                        }
                    }
                    Text("Submitting lets this Bot continue its work.", style = MaterialTheme.typography.bodySmall)
                }
            },
            dismissButton = { TextButton(onClick = { review = false }) { Text("Keep editing") } },
            confirmButton = {
                Button(enabled = !sending && !submitted, onClick = {
                    if (!submitted && review && !sending) {
                        submitted = true
                        review = false
                        failure = null
                        setSending(true)
                        scope.launch {
                            try {
                                withContext(Dispatchers.IO) {
                                    reader().answer(record, choices, System::currentTimeMillis)
                                }
                                answered("Answer submitted.")
                            } catch (cancelled: CancellationException) {
                                throw cancelled
                            } catch (_: QuestionChanged) {
                                answered("The question changed or expired. No answer was sent.")
                            } catch (_: AnswerUnconfirmed) {
                                answered("Couldn’t confirm delivery. Check the conversation before answering again.")
                            } catch (_: AccessUnavailable) {
                                answered("Access changed. No answer was sent.")
                            } catch (_: Exception) {
                                submitted = false
                                failure = "Couldn’t verify this question. Your selections are still here. Review them to try again."
                            } finally {
                                setSending(false)
                            }
                        }
                    }
                }) { Text("Submit answers") }
            },
        )
    }
}
