package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp

@Composable internal fun TurnOptions(
    model: HqModel, chat: ChatSnapshot, row: Bubble, choose: (TurnPlan) -> Unit
) {
    val protocol = model.api?.revisionProtocol() ?: return
    val options = when (row.role) {
        "assistant" -> listOf(RevisionKind.REGENERATE)
        "user" -> listOf(RevisionKind.EDIT,
            if (protocol == RevisionProtocol.MOBILE) RevisionKind.RERUN else RevisionKind.REWIND)
        else -> return
    }
    for (kind in options) {
        val plan = TurnPlan.from(chat, row, kind, protocol) ?: continue
        if (model.canRevise(plan)) LinkRow(kind.label, if (kind == RevisionKind.EDIT) "edit" else "history",
            onClick = { choose(plan) })
    }
}

@Composable internal fun TurnReview(model: HqModel, plan: TurnPlan, dismiss: () -> Unit) {
    var edit by remember(plan) { mutableStateOf(plan.prompt.text) }
    val editable = plan.kind == RevisionKind.EDIT
    var review by remember(plan) { mutableStateOf(!editable) }
    val ready = model.canRevise(plan)
    val confirm = when (plan.kind) {
        RevisionKind.EDIT -> "Send and rerun"
        RevisionKind.REGENERATE -> "Regenerate"
        RevisionKind.REWIND -> "Rewind"
        RevisionKind.RERUN -> "Rewind and rerun"
    }
    val count = if (plan.removed == 1) "this message" else "these " + plan.removed + " messages"
    AlertDialog(onDismissRequest = dismiss,
        title = { Text(if (review) "$confirm?" else "Edit message") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (review) {
                    Text(when (plan.kind) {
                        RevisionKind.REGENERATE -> "HQ will replace the last exchange by sending the original message again."
                        RevisionKind.REWIND -> "HQ will remove the selected message and everything after it ($count in total)."
                        else -> "HQ will remove $count starting with the selected message, then send the message below."
                    })
                    if (plan.replaces && plan.protocol == RevisionProtocol.CANONICAL)
                        Text("If sending fails, the previous messages stay removed. You can recover your text in Sessions.")
                    Text("This changes the saved chat on all devices. Work the Bot already did stays in place.",
                        style = MaterialTheme.typography.bodyMedium)
                    if (plan.replaces) Text("The Bot may run tools again.", color = MaterialTheme.colorScheme.error)
                    Surface(shape = MaterialTheme.shapes.medium, color = well) {
                        Text(edit.trim(), Modifier.fillMaxWidth().padding(12.dp))
                    }
                } else {
                    OutlinedTextField(edit, { if (it.length <= 64_000) edit = it },
                        Modifier.fillMaxWidth().testTag("revise-text"), label = { Text("Message") }, minLines = 3, maxLines = 8)
                }
                if (!model.draft().empty) Text("Your current draft will stay in the composer.", color = muted)
                if (!ready) Text("This conversation changed. Close and review it again.", color = MaterialTheme.colorScheme.error)
            }
        },
        confirmButton = {
            TextButton(enabled = ready && (!editable || edit.isNotBlank() && edit.trim() != plan.prompt.text.trim()),
                onClick = {
                    if (!review) review = true
                    else {
                        model.revise(plan, edit)
                        dismiss()
                    }
                }, modifier = Modifier.testTag("revise-confirm")) {
                if (review) Text(confirm, color = if (ready) MaterialTheme.colorScheme.error else muted)
                else Text("Review changes")
            }
        },
        dismissButton = { TextButton(dismiss) { Text("Cancel") } })
}

internal fun selectedExcerpt(source: String, range: TextRange, limit: Int): String? {
    if (range.collapsed || range.min < 0 || range.max > source.length || range.length > limit) return null
    val result = source.substring(range.min, range.max)
    return result.takeUnless { it.isBlank() || it.first().isLowSurrogate() || it.last().isHighSurrogate() }
}

@Composable internal fun ExcerptReview(row: Bubble, dismiss: () -> Unit, reply: (String) -> Unit, ask: ((String) -> Unit)?) {
    var selection by remember(row) { mutableStateOf(TextFieldValue(row.text)) }
    val excerpt = selectedExcerpt(row.text, selection.selection, 16_000)
    AlertDialog(onDismissRequest = dismiss, title = { Text("Select text") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Touch and hold a word, then drag the handles to choose a passage.", style = MaterialTheme.typography.bodyMedium)
                OutlinedTextField(selection, { if (it.text == row.text) selection = it },
                    Modifier.fillMaxWidth().testTag("excerpt"), readOnly = true, minLines = 3, maxLines = 10)
                val count = selection.selection.length
                if (count > 0) Text(when {
                    count > 16_000 -> "Select up to 16,000 characters."
                    count > 4_000 -> "Select up to 4,000 characters to reply."
                    else -> "$count characters selected"
                }, style = MaterialTheme.typography.bodySmall)
                if (ask != null) TextButton({ excerpt?.let(ask) }, enabled = excerpt != null) { Text("Ask about selection") }
            }
        }, confirmButton = {
            TextButton({ excerpt?.let(reply) }, enabled = excerpt != null && excerpt.length <= 4_000) { Text("Quote selection") }
        }, dismissButton = { TextButton(dismiss) { Text("Cancel") } })
}
