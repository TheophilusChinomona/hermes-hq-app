package com.hqbot.android.rich

import android.view.KeyEvent as AKey
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

@Composable
internal fun WorkingTable(table: ReplyTable, close: () -> Unit, onDraft: (String) -> Unit) {
    var query by remember(table) { mutableStateOf(TableQuery(table.columns)) }
    var fit by remember(table) { mutableStateOf(true) }
    var tracking by remember(table) { mutableStateOf<TableAddress?>(null) }
    var checked by remember(table) { mutableStateOf(emptySet<Int>()) }
    var columnsOpen by remember(table) { mutableStateOf(false) }
    var review by remember(table) { mutableStateOf<TableReview?>(null) }
    val order = remember(table, query.sort) { table.ordered(query.sort) }
    val view = remember(table, order, query) { TableView(table, query, order) }
    val visible = view.visible(tracking)
    val selectedCount = remember(checked, view) { view.rows.count { it in checked } }
    val activeFilters = query.filters.values.count { it.isNotBlank() }
    val search = remember { FocusRequester() }
    var searching by remember { mutableStateOf(false) }
    val title = table.caption ?: "Table"
    val back: () -> Unit = {
        when {
            query.search.isNotEmpty() -> query = query.copy(search = "")
            checked.isNotEmpty() -> checked = emptySet()
            else -> close()
        }
    }
    fun openReview(target: TableAddress?, selected: Set<Int>) {
        val selection = TableReview(view, target, selected)
        if (selection.scopes.isNotEmpty()) review = selection
    }
    RichDialog(title, back, shortcut = { key ->
        if (key.keyCode == AKey.KEYCODE_F && (key.isCtrlPressed || key.isMetaPressed)) {
            search.requestFocus()
            true
        } else false
    }) {
        val manager = LocalFocusManager.current
        val scroll = rememberLazyListState()
        RichTopBar(title, back, tableCount(view.rows.size, view.columns.size)) {
            IconToggleButton(checked = fit, onCheckedChange = { fit = it },
                modifier = Modifier.size(48.dp).semantics {
                    contentDescription = "Fit columns"
                    stateDescription = if (fit) "Fit to screen" else "Natural widths"
                }) {
                Icon(if (fit) Icons.Outlined.FitScreen else Icons.Outlined.AspectRatio, null)
            }
            RichIcon(Icons.Outlined.ViewColumn, "Columns and filters") {
                if (searching) manager.clearFocus()
                columnsOpen = true
            }
        }
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 9.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            SearchField("Filter table", query.search, Modifier.weight(1f).focusRequester(search)
                .onFocusChanged { searching = it.isFocused }.testTag("rich.table.search")) {
                query = query.copy(search = it)
            }
            if (activeFilters > 0 || query.columns.size != table.columns.size || query.sort != null) {
                TextButton(onClick = { query = TableQuery(table.columns) }) { Text("Reset") }
            }
        }
        if (activeFilters > 0 || query.columns.size != table.columns.size) {
            ActionStrip {
                if (query.columns.size != table.columns.size) {
                    AssistChip(onClick = { columnsOpen = true }, label = { Text("${query.columns.size} of ${table.columns.size} columns") })
                }
                for ((c, value) in query.filters) if (value.isNotBlank()) {
                    InputChip(selected = true, onClick = { query = query.withFilter(c, "") },
                        label = { Text("${table.name(c)} · $value", maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.widthIn(max = 210.dp)) },
                        trailingIcon = { Icon(Icons.Outlined.Close, "Remove filter for ${table.name(c)}", Modifier.size(16.dp)) })
                }
            }
        }
        HorizontalDivider()
        LaunchedEffect(query.search, query.filters, query.columns) {
            if (view.rows.isNotEmpty()) scroll.requestScrollToItem(0)
        }
        LaunchedEffect(query.sort) {
            val id = visible?.row
            if (view.rows.isNotEmpty()) scroll.requestScrollToItem(if (id == null) 0 else view.rows.indexOf(id).coerceAtLeast(0))
        }
        DataGrid(
            view, fit, visible, checked, scroll, Modifier.weight(1f).fillMaxWidth(),
            select = { target ->
                if (searching) manager.clearFocus()
                if (target.row == null) query = query.cycle(target.column)
                else tracking = target.takeUnless { it == visible }
            },
            mark = { id ->
                checked = if (id == null) {
                    if (selectedCount == view.rows.size) checked - view.rows.toSet() else checked + view.rows
                } else if (id in checked) checked - id else checked + id
            },
            inspect = { address ->
                if (address.row != null) tracking = address
                openReview(address, checked)
            },
            clear = { query = TableQuery(table.columns) },
        )
        HorizontalDivider()
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            when {
                checked.isNotEmpty() -> {
                    Text(if (selectedCount == checked.size) "$selectedCount selected" else "$selectedCount of ${checked.size} selected shown",
                        Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    RichIcon(Icons.Outlined.Clear, "Clear selected rows") { checked = emptySet() }
                }
                visible?.row != null -> Text("Row ${visible.row + 1} · ${table.name(visible.column)}",
                    Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                else -> Text("Tap a cell to track its row.", Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            Button(onClick = { if (searching) manager.clearFocus(); openReview(visible, checked) },
                enabled = view.rows.isNotEmpty() && (checked.isEmpty() || selectedCount > 0),
                modifier = Modifier.testTag("rich.table.review")) {
                Text(if (checked.isEmpty() && visible == null) "Review table" else "Review")
            }
        }
    }
    if (columnsOpen) ColumnFilters(table, query, { columnsOpen = false }) {
        query = it
        columnsOpen = false
    }
    review?.let { current ->
        ReviewTable(current, { review = null }) { question ->
            review = null
            close()
            onDraft(question)
        }
    }
}

@Composable
private fun SearchField(label: String, value: String, modifier: Modifier, update: (String) -> Unit) {
    val manager = LocalFocusManager.current
    OutlinedTextField(value, { update(it.take(160)) }, modifier,
        singleLine = true, label = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        leadingIcon = { Icon(Icons.Outlined.Search, null) },
        trailingIcon = if (value.isNotEmpty()) ({ RichIcon(Icons.Outlined.Close, "Clear search") { update("") } }) else null,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { manager.clearFocus() }))
}

@Composable
private fun ColumnFilters(table: ReplyTable, query: TableQuery, close: () -> Unit, apply: (TableQuery) -> Unit) {
    var staged by remember(query) { mutableStateOf(query) }
    var search by remember { mutableStateOf("") }
    var editing by remember { mutableStateOf<Int?>(null) }
    val matches = remember(table, search) {
        val pattern = TableNeedle(search)
        table.columns.filter { pattern.find(table.name(it)) >= 0 }
    }
    val back: () -> Unit = {
        when {
            editing != null -> editing = null
            search.isNotBlank() -> search = ""
            else -> close()
        }
    }
    RichDialog("Columns and filters", back, 540.dp) {
        RichTopBar("Columns and filters", back, "${staged.columns.size} of ${table.columns.size} columns") {
            TextButton(onClick = { staged = TableQuery(table.columns, search = query.search); editing = null; search = "" }) {
                Text("Reset")
            }
        }
        SearchField("Find a column", search, Modifier.fillMaxWidth().padding(horizontal = 12.dp)) { search = it }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp)) {
            if (matches.isEmpty()) item { Text("No matching columns", Modifier.padding(12.dp)) }
            items(matches, key = { it }) { c ->
                val visible = c in staged.columns
                val enabled = !visible || staged.columns.size > 1
                val name = table.name(c)
                val value = staged.filters[c].orEmpty()
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.weight(1f).clickable(enabled = enabled, role = Role.Checkbox) {
                        staged = staged.toggleColumn(c)
                        if (editing == c) editing = null
                    }.semantics { stateDescription = if (visible) "Shown" else "Hidden" }, verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(visible, null, enabled = enabled, modifier = Modifier.size(48.dp))
                        Column(Modifier.weight(1f).padding(vertical = 7.dp)) {
                            Text(name, maxLines = 3, overflow = TextOverflow.Ellipsis)
                            if (value.isNotBlank()) Text(value, style = MaterialTheme.typography.bodySmall, maxLines = 1,
                                color = MaterialTheme.colorScheme.onSurfaceVariant, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    RichIcon(Icons.Outlined.FilterAlt, "Filter by $name", visible) { editing = if (editing == c) null else c }
                }
                if (visible && editing == c) {
                    val focus = remember { FocusRequester() }
                    LaunchedEffect(focus) { focus.requestFocus() }
                    SearchField("Filter by $name", value,
                        Modifier.fillMaxWidth().padding(bottom = 8.dp).focusRequester(focus)) { staged = staged.withFilter(c, it) }
                }
                HorizontalDivider()
            }
        }
        HorizontalDivider()
        Row(Modifier.fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.End,
            verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = close) { Text("Cancel") }
            Spacer(Modifier.width(10.dp))
            Button(onClick = { apply(staged) }) { Text("Apply") }
        }
    }
}

@Composable
private fun DataGrid(
    view: TableView, fit: Boolean, tracked: TableAddress?, checked: Set<Int>, scroll: LazyListState,
    modifier: Modifier, select: (TableAddress) -> Unit, mark: (Int?) -> Unit,
    inspect: (TableAddress) -> Unit, clear: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val scale = LocalDensity.current
    val horizontal = rememberScrollState()
    val scope = rememberCoroutineScope()
    var wanted by remember(view) { mutableStateOf<TableAddress?>(null) }
    val allMarked = remember(view, checked) { view.rows.isNotEmpty() && view.rows.all { it in checked } }
    BoxWithConstraints(modifier) {
        val room = maxWidth.value.toInt()
        val numberWidth = (43f * scale.fontScale).roundToInt().coerceIn(48, 76)
        val widths = gridWidths(view.table, view.columns, room - numberWidth, fit, false)
        val extent = widths.sum() + numberWidth
        val pinned = extent > room && view.columns.size > 1 && room - numberWidth - widths.first() >= 124
        val left = numberWidth + if (pinned) widths.first() else 0
        val fixed = Modifier.offset { IntOffset(horizontal.value, 0) }.zIndex(2f)
        val cellPins = if (pinned) fixed else Modifier
        fun navigate(from: TableAddress, direction: GridMove): Boolean {
            val target = view.move(from, direction, scroll.layoutInfo.visibleItemsInfo.size.coerceAtLeast(2) - 1) ?: return false
            // Let native focus traversal leave the grid at its boundary.
            if (target == from) return false
            val col = view.columns.indexOf(target.column)
            val row = target.row?.let { view.rows.indexOf(it) }
            scope.launch {
                if (row != null && row >= 0) {
                    val info = scroll.layoutInfo
                    val mounted = info.visibleItemsInfo.firstOrNull { it.index == row }
                    if (mounted == null || mounted.offset < info.viewportStartOffset ||
                        mounted.offset + mounted.size > info.viewportEndOffset) scroll.requestScrollToItem(row)
                }
                if (!pinned || col > 0) {
                    val start = (numberWidth + widths.take(col).sum()) * scale.density
                    val end = start + widths[col] * scale.density
                    val edge = horizontal.value
                    val next = when {
                        start < edge + left * scale.density -> start - left * scale.density
                        end > edge + room * scale.density -> end - room * scale.density
                        else -> edge.toFloat()
                    }
                    horizontal.scrollTo(next.roundToInt().coerceIn(0, horizontal.maxValue))
                }
                wanted = target
            }
            return true
        }
        @Composable
        fun GridRow(id: Int?, display: Int) {
            val header = id == null
            val chosen = if (id == null) allMarked else id in checked
            val highlight = id != null && tracked?.row == id
            val rowColor = when {
                header -> colors.surfaceContainerHigh
                chosen -> colors.secondaryContainer
                highlight -> colors.primary.copy(alpha = .105f).compositeOver(colors.surface)
                display % 2 == 0 -> colors.onSurface.copy(alpha = .028f).compositeOver(colors.surface)
                else -> colors.surface
            }
            val ink = readable(if (chosen && !header) colors.onSecondaryContainer else colors.onSurface, rowColor)
            CompositionLocalProvider(LocalContentColor provides ink) {
                Row(Modifier.width(extent.dp).height(IntrinsicSize.Min).background(rowColor)) {
                    RowNumber(id, chosen, rowColor, fixed.width(numberWidth.dp),
                        enabled = view.rows.isNotEmpty()) { mark(id) }
                    for ((index, column) in view.columns.withIndex()) key(column) {
                        val address = TableAddress(id, column)
                        TableGridCell(view, address, display, index + 1, widths[index], rowColor,
                            address == tracked, wanted == address, if (index == 0) cellPins else Modifier,
                            onFocusDone = { if (wanted == address) wanted = null },
                            activate = { select(address) }, review = { inspect(address) }, navigate = { navigate(address, it) })
                    }
                }
            }
            HorizontalDivider(Modifier.width(extent.dp))
        }
        Column(Modifier.fillMaxSize().horizontalScroll(horizontal)
            .semantics { collectionInfo = CollectionInfo(view.rows.size + 1, view.columns.size + 1) }.testTag("rich.table.grid")) {
            GridRow(null, 0)
            LazyColumn(Modifier.weight(1f).width(extent.dp), state = scroll) {
                items(view.rows.size, key = { view.rows[it] }) { index -> GridRow(view.rows[index], index + 1) }
            }
        }
        if (view.rows.isEmpty()) {
            Column(Modifier.align(Alignment.Center).padding(top = 52.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(if (view.table.rows.isEmpty()) "No rows" else "No matching rows")
                if (view.table.rows.isNotEmpty()) TextButton(onClick = clear) { Text("Clear filters") }
            }
        }
    }
}

@Composable
private fun RowNumber(id: Int?, checked: Boolean, fill: Color, modifier: Modifier, enabled: Boolean, toggle: () -> Unit) {
    val label = if (id == null) "Select all shown rows" else "Select row ${id + 1}"
    var focused by remember { mutableStateOf(false) }
    Box(modifier.heightIn(min = 48.dp).fillMaxHeight().background(fill)
        .then(if (focused) Modifier.border(2.dp, LocalContentColor.current) else Modifier)
        .onFocusChanged { focused = it.isFocused }
        .clickable(enabled, role = Role.Checkbox, onClick = toggle)
        .semantics { contentDescription = label; selected = checked; stateDescription = if (checked) "Selected" else "Unselected" },
        contentAlignment = Alignment.Center) {
        if (checked) Icon(Icons.Outlined.Check, null, Modifier.size(20.dp))
        else Text(if (id == null) "#" else (id + 1).toString(), Modifier.clearAndSetSemantics { },
            style = MaterialTheme.typography.labelMedium, maxLines = 1)
    }
}
