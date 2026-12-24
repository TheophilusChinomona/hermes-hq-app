package com.hqbot.android.pluginpages

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp

/** Keep local reading state across a refresh or lifecycle stop, never across owners. */
internal class PageReadingState {
    var query by mutableStateOf("")
    var openOnly by mutableStateOf(false)
    val list = LazyListState()
}

@Composable
internal fun PageBody(
    page: PluginPageLink,
    content: PageRead?,
    reading: PageReadingState,
    onRetry: () -> Unit,
    onQuestion: (() -> Unit)?,
    showTitle: Boolean,
) {
    val query = reading.query
    val openOnly = reading.openOnly
    val focus = LocalFocusManager.current
    val filtered = remember(content, query, openOnly) {
        (content as? PageRead.Records)?.filtered(query, openOnly).orEmpty().groupBy { it.section }
    }
    // A short loading or error list would otherwise clamp the saved reader position to its first item.
    val state = if (content is PageRead.Document || content is PageRead.Records) reading.list else remember { LazyListState() }
    LazyColumn(
        state = state,
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (showTitle) Text(page.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
                val preview = if (content is PageRead.Document) "Document preview" else "Read-only"
                Text(listOf(preview, page.plugin, page.version).filter(String::isNotBlank).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (page.description.isNotEmpty()) {
                    Text(page.description, style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        when (content) {
            null -> item { PageLoading("Reading ${page.title}…") }
            is PageRead.Problem -> item { PageNotice(content.issue, onRetry = onRetry) }
            is PageRead.Document -> {
                item { HorizontalDivider() }
                items(content.blocks) { block -> DocumentParagraph(block) }
            }
            is PageRead.Records -> {
                if (content.rows.isNotEmpty()) {
                    item {
                        PageSearch(query, { reading.query = it }, "Search this page", Modifier.fillMaxWidth()) {
                            focus.clearFocus()
                        }
                    }
                    if (content.rows.any { it.done != null }) {
                        val open = content.rows.count { it.done == false }
                        item {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                FilterChip(selected = !openOnly, onClick = { reading.openOnly = false },
                                    label = { Text("All (${content.rows.size})") })
                                FilterChip(selected = openOnly, onClick = { reading.openOnly = true },
                                    label = { Text("Open ($open)") })
                            }
                        }
                    }
                }
                if (filtered.isEmpty()) {
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(when {
                                content.rows.isEmpty() -> "This page has no entries yet."
                                openOnly && query.isBlank() -> "All notes are done."
                                openOnly -> "No open notes match your search."
                                else -> "No entries match your search."
                            })
                            if (query.isNotEmpty()) {
                                TextButton(onClick = { reading.query = "" }) { Text("Clear search") }
                            }
                            if (openOnly) TextButton(onClick = { reading.openOnly = false }) { Text("Show all notes") }
                        }
                    }
                }
                filtered.forEach { (section, rows) ->
                    item {
                        Text("$section · ${rows.size}", Modifier.semantics { heading() },
                            style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
                    }
                    items(rows) { row -> RecordRow(row) }
                }
            }
        }
        if (onQuestion != null && (content is PageRead.Records || content is PageRead.Document)) {
            item { TextButton(onClick = onQuestion) { Text("Review question in chat") } }
        }
    }
}

@Composable
private fun RecordRow(record: PageRecord) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(record.title, style = MaterialTheme.typography.titleMedium)
        val status = when (record.done) {
            true -> "Done"
            false -> "Open"
            null -> ""
        }
        val detail = listOf(status, record.detail).filter(String::isNotBlank).joinToString(" · ")
        if (detail.isNotEmpty()) {
            Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (record.body.isNotEmpty()) Text(record.body, style = MaterialTheme.typography.bodyLarge)
        HorizontalDivider(Modifier.padding(top = 8.dp))
    }
}

@Composable
private fun DocumentParagraph(block: DocumentBlock) {
    when (block.kind) {
        BlockKind.TITLE -> Text(block.text, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        BlockKind.TEXT -> Text(block.text, style = MaterialTheme.typography.bodyLarge)
        BlockKind.BULLET -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("•")
            Text(block.text, style = MaterialTheme.typography.bodyLarge)
        }
        BlockKind.CODE -> Text(block.text, style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace)
        BlockKind.QUOTE -> Text(block.text, Modifier.padding(start = 16.dp), style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
