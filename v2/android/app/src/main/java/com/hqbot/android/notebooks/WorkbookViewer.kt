package com.hqbot.android.notebooks

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

/**
 * Body for the Library file panel. Pass a stable, immutable byte snapshot and a display name.
 * Use this before the raster or plain-text branches for XLSX, CSV and TSV. The parent owns
 * its existing title, Back action, account and draft. See [NotebookIntegration].
 */
@Composable
fun WorkbookViewer(name: String, bytes: ByteArray, onDraft: (String) -> Unit) {
    key(name, bytes) {
        var result by remember { mutableStateOf<WorkbookRead?>(null) }
        LaunchedEffect(Unit) {
            result = withContext(Dispatchers.Default) {
                val context = currentCoroutineContext()
                readWorkbook(name, bytes) { context.ensureActive() }
            }
        }
        NotebookFrame(onDraft) { actions ->
            when (val state = result) {
                null -> NotebookStatus("Reading workbook…")
                is WorkbookRead.Unavailable -> {
                    val sample = state.sample
                    if (sample.isNullOrBlank()) PreviewMessage("No workbook preview", state.reason)
                    else {
                        val chunks = remember(sample) { previewChunks(sample) }
                        LazyColumn(Modifier.fillMaxSize().padding(12.dp)) {
                            item { NotebookStatus(state.reason) }
                            items(chunks.size) { index ->
                                Text(chunks[index].removeSuffix("\n").removeSuffix("\r"),
                                    style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace)
                            }
                        }
                    }
                }
                is WorkbookRead.Ready -> {
                    var index by remember { mutableIntStateOf(0) }
                    val sheet = state.sheets[index]
                    key(sheet) {
                        SheetView(state.sheets, sheet, name, actions) { index = it }
                    }
                }
            }
        }
    }
}

private data class RowView(val order: List<Int>, val filter: String = "", val sort: ColumnSort? = null)
private data class Selection(val row: Int, val column: Int)

@Composable
private fun SheetView(
    sheets: List<Sheet>, sheet: Sheet, name: String, actions: ViewerActions, select: (Int) -> Unit
) {
    var raw by remember { mutableStateOf(false) }
    var searching by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var sort by remember { mutableStateOf<ColumnSort?>(null) }
    var selection by remember { mutableStateOf<Selection?>(null) }
    var menu by remember { mutableStateOf(false) }
    val field = remember { FocusRequester() }
    val focus = LocalFocusManager.current
    val filter = query.trim()
    var view by remember { mutableStateOf(RowView(sheet.rows.indices.toList())) }
    val ready = view.filter == filter && view.sort == sort
    val empty = sheet.header.isEmpty()
    val workbook = extension(name) == "xlsx"
    val original = remember(sheet) { sheet.rows.indices.toList() }
    val openFilter = {
        if (!empty) {
            if (searching && !raw) field.requestFocus()
            raw = false
            searching = true
        }
    }
    val closeFilter = {
        focus.clearFocus()
        if (raw) raw = false else {
            searching = false
            query = ""
        }
    }
    BackHandler(enabled = searching || raw, onBack = closeFilter)
    LaunchedEffect(searching, raw) {
        if (searching && !raw) field.requestFocus()
    }
    LaunchedEffect(filter, sort) {
        val requested = sort
        if (!ready) view = withContext(Dispatchers.Default) {
            val context = currentCoroutineContext()
            RowView(sheet.order(filter, requested) { context.ensureActive() }, filter, requested)
        }
    }
    Column(Modifier.fillMaxSize().testTag("notebooks.workbook")
        .findKeys(searching || raw, openFilter, closeFilter)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                if (sheets.size > 1) SheetPicker(sheets, sheet, select)
                else Text(if (workbook) sheet.name else "Table", Modifier.padding(start = 8.dp).semantics { heading() },
                    style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (!empty) {
                if (raw) TextButton(onClick = { raw = false }) { Text("Show table") }
                else {
                    if (sort != null) NotebookButton(Icons.Outlined.Restore, "Clear sort") { sort = null }
                    NotebookButton(Icons.Outlined.Search, "Filter rows", action = openFilter)
                }
                Box {
                    NotebookButton(Icons.Outlined.MoreVert, "Table actions") { menu = true }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        if (!raw) {
                            DropdownMenuItem(text = { Text(if (view.filter.isEmpty()) "Copy table" else "Copy filtered rows") },
                                enabled = ready, onClick = { menu = false; actions.copy(sheet.asText(view.order)) })
                            DropdownMenuItem(text = { Text("Copy CSV") }, enabled = ready,
                                onClick = { menu = false; actions.copy(sheet.asText(view.order, ',')) })
                            DropdownMenuItem(text = { Text("Show text") }, onClick = {
                                menu = false
                                focus.clearFocus()
                                raw = true
                            })
                        }
                        DropdownMenuItem(text = { Text(if (raw) "Copy text" else "Copy original order") },
                            onClick = { menu = false; actions.copy(sheet.asText(original)) })
                    }
                }
            }
        }
        if (empty) {
            PreviewMessage("This sheet is empty.", if (sheets.size > 1) "Choose another sheet above." else null)
            return@Column
        }
        if (searching && !raw) {
            FindField("Filter rows", query, field, { query = it }, closeFilter, Modifier.fillMaxWidth())
        }
        val count = if (raw) sheet.rows.size else view.order.size
        val rows = if (!raw && view.filter.isNotEmpty()) "$count of ${sheet.rows.size}" else "$count"
        val columns = if (sheet.totalColumns > sheet.header.size) "first ${sheet.header.size} columns"
            else "${sheet.header.size} " + if (sheet.header.size == 1) "column" else "columns"
        val status = when {
            raw -> "Text in original order"
            !ready -> "Updating rows…"
            else -> "$rows " + (if (sheet.totalRows == 1) "row" else "rows") + " · $columns"
        }
        val limit = if (sheet.clipped) "Showing ${sheet.rows.size} of ${sheet.totalRows} rows and " +
            "${sheet.header.size} of ${sheet.totalColumns} columns. Search and copy use this preview." else ""
        NotebookStatus(status + if (workbook) " · Saved values" else "")
        if (limit.isNotEmpty()) NotebookStatus(limit)
        when {
            raw -> SheetText(sheet, original)
            view.order.isEmpty() && ready && filter.isNotEmpty() ->
                PreviewMessage("No matching rows", "Try a different filter or close search.")
            else -> WorkbookGrid(
                sheet = sheet, order = view.order, query = view.filter, sort = view.sort,
                onSort = { column -> if (ready) sort = nextSort(sort, column) },
                inspect = { row, column -> if (ready) selection = Selection(row, column) },
                copy = { text -> if (ready) actions.copy(text) }
            )
        }
    }
    selection?.let { chosen ->
        CellDetails(sheet, chosen, view, name, actions) { selection = null }
    }
}

@Composable
private fun SheetPicker(sheets: List<Sheet>, current: Sheet, select: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton(onClick = { open = true }, modifier = Modifier.heightIn(min = 48.dp)
            .semantics { contentDescription = "Sheet, ${current.name}" }) {
            Text(current.name, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Icon(Icons.Outlined.KeyboardArrowDown, null)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            sheets.forEachIndexed { index, sheet ->
                DropdownMenuItem(
                    text = { Text(sheet.name, maxLines = 3, overflow = TextOverflow.Ellipsis) },
                    modifier = Modifier.semantics { selected = sheet === current },
                    trailingIcon = { if (sheet === current) Icon(Icons.Outlined.Check, "Selected") },
                    onClick = { open = false; select(index) }
                )
            }
        }
    }
}

@Composable
private fun SheetText(sheet: Sheet, original: List<Int>) {
    val chunks = remember(sheet) { sheet.asText(original)?.let(::previewChunks) }
    if (chunks == null) {
        PreviewMessage("Too much text to show at once", "Choose Show table to inspect individual cells.")
        return
    }
    LazyColumn(Modifier.fillMaxSize().padding(horizontal = 8.dp)) {
        items(chunks.size) { position ->
            Text(chunks[position].removeSuffix("\n").removeSuffix("\r"), style = MaterialTheme.typography.bodySmall,
                fontFamily = FontFamily.Monospace)
        }
    }
}

@Composable
private fun CellDetails(
    sheet: Sheet, chosen: Selection, view: RowView, name: String, actions: ViewerActions, close: () -> Unit
) {
    val row = sheet.rows[chosen.row]
    val cell = row[chosen.column]
    val address = columnName(chosen.column) + (chosen.row + 2)
    val label = sheet.heading(chosen.column)
    val (chunks, matchChunk) = remember(cell, view.filter) {
        val value = cell.text.ifEmpty { "Empty cell" }
        val hit = if (view.filter.isBlank()) -1 else value.indexOf(view.filter, ignoreCase = true)
        if (hit < 80) previewChunks(value) to 0
        else {
            var split = hit - 24
            if (value[split].isLowSurrogate()) split--
            val before = previewChunks(value.substring(0, split))
            (before + previewChunks(value.substring(split))) to before.size
        }
    }
    val scroll = rememberLazyListState(initialFirstVisibleItemIndex = matchChunk)
    var expanded by remember { mutableStateOf(false) }
    val location = if (extension(name) == "xlsx") "${displayName(name)} · ${sheet.name}" else displayName(name)
    AlertDialog(
        onDismissRequest = close, modifier = Modifier.escapeTo(close),
        title = { Text("Cell $address") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(label.abbreviate(256), maxLines = 2, overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                LazyColumn(Modifier.weight(1f, fill = false).heightIn(max = 320.dp), state = scroll) {
                    items(chunks.size) { i ->
                        Text(highlighted(chunks[i].removeSuffix("\n").removeSuffix("\r"), view.filter),
                            style = MaterialTheme.typography.bodyLarge)
                    }
                }
                HorizontalDivider()
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = {
                        close()
                        actions.propose(draftExcerpt("$location · $address · ${label.abbreviate(64)}", cell.text, view.filter))
                    }, enabled = cell.text.isNotBlank() && cell.text != REDACTED,
                        modifier = Modifier.weight(1f, fill = false)) { Text("Review excerpt") }
                    Box {
                        NotebookButton(Icons.Outlined.MoreVert, "More copy options") { expanded = true }
                        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                            DropdownMenuItem(text = { Text("Copy row ${chosen.row + 2}") },
                                onClick = { close(); actions.copy(tableText(sequenceOf(row))) })
                            DropdownMenuItem(text = {
                                Text(if (view.filter.isEmpty()) "Copy column" else "Copy filtered column")
                            }, onClick = { close(); actions.copy(sheet.asText(view.order, column = chosen.column)) })
                            DropdownMenuItem(text = { Text("Copy column heading") },
                                onClick = { close(); actions.copy(sheet.header[chosen.column].text) })
                        }
                    }
                }
            }
        },
        confirmButton = { Button(onClick = { close(); actions.copy(cell.text) }) { Text("Copy cell") } },
        dismissButton = { TextButton(onClick = close) { Text("Close") } }
    )
}
