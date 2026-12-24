@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.suggestions

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog

@Composable
internal fun SuggestionReviewDialog(
    review: SuggestionReview,
    state: SuggestionState,
    botName: String,
    onDraft: (() -> Boolean)?,
    onClose: () -> Unit,
    onStart: () -> Unit,
) {
    val task = review.task
    val colors = MaterialTheme.colorScheme
    val type = MaterialTheme.typography
    var draftFailed by remember(review) { mutableStateOf(false) }
    Dialog(onDismissRequest = onClose) {
        Surface(
            modifier = Modifier.widthIn(max = 480.dp).fillMaxWidth().testTag("suggestions.dialog")
                .semantics { paneTitle = "Review task" }
                .onPreviewKeyEvent {
                    if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) {
                        onClose()
                        true
                    } else false
                },
            shape = MaterialTheme.shapes.extraLarge,
            color = colors.surfaceContainerHigh,
            contentColor = colors.onSurface,
        ) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Review task", Modifier.weight(1f).semantics { heading() }, style = type.titleLarge)
                    IconButton(onClick = onClose, modifier = Modifier.size(48.dp)) {
                        Icon(Icons.Outlined.Close, "Close review")
                    }
                }
                Text(task.title, style = type.titleMedium)
                Text(task.pitch, style = type.bodyMedium)
                task.source?.let { Text(it, color = colors.onSurfaceVariant, style = type.labelLarge) }
                if (task.actionPrompt.isNotBlank()) {
                    HorizontalDivider()
                    Text("Plan", Modifier.semantics { heading() }, style = type.titleSmall)
                    Text(task.actionPrompt, style = type.bodyMedium)
                    if (state.canChange && collapse(task.actionPrompt) != task.planPreview) {
                        Text("The chat message includes the first part of this plan.",
                            color = colors.onSurfaceVariant, style = type.bodySmall)
                    }
                }
                val note = when {
                    !state.canChange -> state.message ?: "This suggestion is read-only."
                    !state.connected -> "Reconnect to start this task."
                    review.binding.running -> "Start adds this task to $botName’s queue in this chat."
                    else -> "Start sends this task to $botName in this chat."
                }
                Text(note, color = colors.onSurfaceVariant, style = type.bodyMedium)
                if (onDraft != null && state.canChange) {
                    HorizontalDivider()
                    Text(SuggestionDraft(review.deck.scope, task.title).question, style = type.bodyMedium)
                    TextButton(
                        onClick = { draftFailed = !onDraft() },
                        modifier = Modifier.heightIn(min = 48.dp).testTag("suggestions.draft"),
                    ) { Text("Add question to draft") }
                    if (draftFailed) {
                        Text("Couldn’t add the question. Check the current draft.",
                            Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                            color = colors.error, style = type.bodySmall)
                    }
                }
                FlowRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    TextButton(onClick = onClose, modifier = Modifier.heightIn(min = 48.dp)) { Text("Back") }
                    if (state.canChange) {
                        Button(
                            onClick = onStart, enabled = state.canStart && !state.busy,
                            modifier = Modifier.heightIn(min = 48.dp).testTag("suggestions.start"),
                        ) { Text("Start task") }
                    }
                }
            }
        }
    }
}
