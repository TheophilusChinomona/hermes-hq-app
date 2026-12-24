package com.hqbot.android.rich

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.SaveAlt
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
internal fun ReviewTable(review: TableReview, close: () -> Unit, onDraft: (String) -> Unit) {
    if (review.scopes.isEmpty()) return
    var scope by remember(review) { mutableStateOf(review.scopes.first()) }
    var format by remember(review) { mutableStateOf(TableFormat.TSV) }
    val output = remember(review, scope, format) { review.render(scope, format) }
    var question by remember(review) { mutableStateOf(false) }
    RichDialog("Review selection", close, 760.dp) {
        val transfers = rememberRichTransfers()
        val columns = when (scope) { CopyScope.Cell, CopyScope.Column -> 1; else -> review.columnCount }
        val rows = when (scope) { CopyScope.Cell, CopyScope.Row -> 1; else -> review.rowCount }
        val label = when (scope) {
            CopyScope.Cell -> "Row ${checkNotNull(review.focus?.row) + 1} · Column ${checkNotNull(review.focus).column + 1}"
            CopyScope.Row -> "Row ${checkNotNull(review.focus?.row) + 1} · $columns columns"
            CopyScope.Column -> "Column ${checkNotNull(review.focus).column + 1} · $rows rows"
            else -> tableCount(rows, columns)
        }
        RichTopBar("Review selection", close, label) {
            if (output != null && output.length <= 12_000) {
                TextButton(onClick = { question = true }, enabled = !transfers.busy) { Text("Ask a Bot") }
            }
        }
        if (review.scopes.size > 1) ActionStrip {
            for (choice in review.scopes) {
                FilterChip(scope == choice, onClick = { scope = choice; transfers.clear() }, enabled = !transfers.busy,
                    label = { Text(choice.label) })
            }
        }
        ActionStrip {
            for (choice in TableFormat.entries) {
                FilterChip(format == choice, onClick = { format = choice; transfers.clear() }, enabled = !transfers.busy,
                    label = { Text(choice.label) })
            }
        }
        HorizontalDivider()
        if (output == null) {
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                Text("This selection is empty.", Modifier.padding(16.dp))
            }
        } else key(scope, format) {
            // Compose Text can render a tab at zero width. Show the field boundaries
            // in this read-only preview, keeping exact tabs in copies, files and drafts.
            val tabs = format == TableFormat.TSV && '\t' in output
            if (tabs) Text("⇥ marks a tab between columns", Modifier.padding(start = 16.dp, top = 12.dp),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val preview = remember(output, tabs) { if (tabs) output.replace("\t", "  ⇥  ") else output }
            DefinitionText(preview, Modifier.weight(1f).testTag("rich.table.output"), selectable = false)
        }
        HorizontalDivider()
        Notice(transfers.notice)
        ActionStrip {
            val active = output != null && !transfers.busy
            val copyLabel = if (format == TableFormat.TSV && scope in listOf(CopyScope.Cell, CopyScope.Column, CopyScope.Row)) {
                "Copy ${scope.label.lowercase()}"
            } else "Copy ${format.label}"
            Button(onClick = { output?.let { transfers.copy(it, "Table selection") } }, enabled = active,
                modifier = Modifier.testTag("rich.table.copy")) {
                Icon(Icons.Outlined.ContentCopy, null, Modifier.size(17.dp))
                Spacer(Modifier.width(7.dp))
                Text(copyLabel)
            }
            OutlinedButton(onClick = {
                output?.let { transfers.saveText(it, "selection.${format.extension}", format.mime) }
            }, enabled = active, modifier = Modifier.testTag("rich.table.save")) {
                Icon(Icons.Outlined.SaveAlt, null, Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("Save ${format.label}")
            }
        }
    }
    if (question && output != null) QuestionReview(output, { question = false }, onDraft)
}

@Composable
internal fun QuestionReview(reviewed: String, close: () -> Unit, onDraft: (String) -> Unit) {
    var prompt by remember(reviewed) { mutableStateOf("") }
    var inserted by remember(reviewed) { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val ready = remember(prompt, reviewed) { questionDraft(prompt, reviewed) }
    val included = remember(reviewed) { reviewed.lineSequence().joinToString("\n") { "> $it" } }
    RichDialog("Ask about this", close, 650.dp) {
        val manager = LocalFocusManager.current
        RichTopBar("Ask about this", close, "Review before adding to the draft")
        OutlinedTextField(prompt, { if (it.length <= 2_000) prompt = it }, label = { Text("Question for this Bot") },
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 5.dp).focusRequester(focus)
                .testTag("rich.question"), minLines = 1, maxLines = 4)
        LaunchedEffect(focus) { focus.requestFocus() }
        Text("Included with the question", Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        HorizontalDivider()
        DefinitionText(included, Modifier.weight(1f), selectable = false)
        HorizontalDivider()
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = close) { Text("Cancel") }
            Spacer(Modifier.width(10.dp))
            Button(enabled = ready != null && !inserted, onClick = {
                if (ready != null && !inserted) {
                    inserted = true
                    manager.clearFocus()
                    onDraft(ready)
                }
            }, modifier = Modifier.testTag("rich.question.add").semantics { contentDescription = "Add to draft" }) {
                Text("Add to draft")
            }
        }
    }
}
