package com.hqbot.android.notebooks

import android.view.KeyEvent as AndroidKey
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowDownward
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex

private data class Cursor(val row: Int, val column: Int) // -1 is the header

/** One keyboard stop, individual accessible buttons. Placeholders keep the scroll range
 * stable without laying out dozens of offscreen columns per visible row. */
@Composable
internal fun WorkbookGrid(
    sheet: Sheet, order: List<Int>, query: String, sort: ColumnSort?,
    onSort: (Int) -> Unit, inspect: (Int, Int) -> Unit, copy: (String?) -> Unit
) {
    val vertical = rememberLazyListState()
    val horizontal = rememberScrollState()
    val density = LocalDensity.current
    val colors = MaterialTheme.colorScheme
    val columns = sheet.header.size
    var focused by remember { mutableStateOf(false) }
    val match = remember(order, query) {
        if (query.isEmpty() || order.isEmpty()) 0 else
            sheet.rows[order.first()].indexOfFirst { it.text.contains(query, ignoreCase = true) }.coerceAtLeast(0)
    }
    var cursor by remember(order, query, sort) {
        mutableStateOf(Cursor(if (query.isNotEmpty() && order.isNotEmpty()) 0 else -1, sort?.column ?: match))
    }
    val activeRow = order.getOrNull(cursor.row)
    val active = if (activeRow == null) sheet.heading(cursor.column)
        else sheet.rows[activeRow][cursor.column].text.ifEmpty { "Empty" }
    val address = columnName(cursor.column) + (activeRow?.plus(2) ?: 1)
    val scale = density.fontScale.coerceAtLeast(1f)
    val gutter = maxOf(56.dp, 32.dp * scale + 24.dp)
    val height = 44.dp * scale + 12.dp
    val shape = RoundedCornerShape(16.dp)
    val keyboard = Modifier
        .onFocusChanged { focused = it.isFocused }
        .onPreviewKeyEvent { event ->
            if (event.type != KeyEventType.KeyDown || event.isAltPressed) return@onPreviewKeyEvent false
            val code = event.nativeKeyEvent.keyCode
            val command = event.isCtrlPressed || event.isMetaPressed
            if (command && code == AndroidKey.KEYCODE_C) {
                copy(if (activeRow == null) sheet.header[cursor.column].text else sheet.rows[activeRow][cursor.column].text)
                return@onPreviewKeyEvent true
            }
            val page = (vertical.layoutInfo.visibleItemsInfo.size - 1).coerceAtLeast(1)
            val row = cursor.row
            val col = cursor.column
            val target = when (code) {
                AndroidKey.KEYCODE_DPAD_UP -> Cursor(row - 1, col)
                AndroidKey.KEYCODE_DPAD_DOWN -> Cursor(row + 1, col)
                AndroidKey.KEYCODE_DPAD_LEFT -> Cursor(row, col - 1)
                AndroidKey.KEYCODE_DPAD_RIGHT -> Cursor(row, col + 1)
                AndroidKey.KEYCODE_PAGE_UP -> Cursor(row - page, col)
                AndroidKey.KEYCODE_PAGE_DOWN -> Cursor(row + page, col)
                AndroidKey.KEYCODE_MOVE_HOME -> Cursor(if (command) -1 else row, 0)
                AndroidKey.KEYCODE_MOVE_END -> Cursor(if (command) order.lastIndex else row, columns - 1)
                AndroidKey.KEYCODE_ENTER, AndroidKey.KEYCODE_NUMPAD_ENTER, AndroidKey.KEYCODE_DPAD_CENTER,
                AndroidKey.KEYCODE_SPACE -> {
                    if (event.nativeKeyEvent.repeatCount == 0) {
                        if (activeRow == null) onSort(col) else inspect(activeRow, col)
                    }
                    return@onPreviewKeyEvent true
                }
                else -> return@onPreviewKeyEvent false
            }
            cursor = Cursor(target.row.coerceIn(-1, order.lastIndex), target.column.coerceIn(0, columns - 1))
            true
        }
        .semantics {
            collectionInfo = CollectionInfo(order.size + 1, columns)
            contentDescription = "Spreadsheet. Use arrow keys to move, Enter to inspect or sort, and Control C to copy."
            if (focused) stateDescription = "$address, ${active.abbreviate(128)}"
        }.focusable()
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        BoxWithConstraints(Modifier.fillMaxSize().clip(shape).border(1.dp, colors.outlineVariant, shape).then(keyboard)) {
            val cellWidth = maxOf(134.dp * scale, (maxWidth - gutter) / columns)
            val cellPx = with(density) { cellWidth.roundToPx() }
            val viewport = with(density) { (maxWidth - gutter).roundToPx().coerceAtLeast(1) }
            val visible by remember(cellPx, viewport, columns) {
                derivedStateOf {
                    val first = (horizontal.value / cellPx - 1).coerceIn(0, columns - 1)
                    first..minOf(columns - 1, (horizontal.value + viewport) / cellPx + 1)
                }
            }
            // The grid is subcomposed during measurement. Queue vertical movement so
            // loading rows, sorting and keyboard movement never force a nested layout.
            LaunchedEffect(order, query, sort, cellPx) {
                vertical.requestScrollToItem(0)
                if (query.isNotEmpty()) horizontal.scrollTo(match * cellPx)
            }
            LaunchedEffect(cursor, focused, cellPx, viewport) {
                if (!focused) return@LaunchedEffect
                val left = cursor.column * cellPx
                when {
                    left < horizontal.value || cellPx >= viewport -> horizontal.scrollTo(left)
                    left + cellPx > horizontal.value + viewport -> horizontal.scrollTo(left + cellPx - viewport)
                }
                if (cursor.row >= 0) {
                    val layout = vertical.layoutInfo
                    val item = layout.visibleItemsInfo.firstOrNull { it.index == cursor.row }
                    if (item == null || item.offset < 0 || item.offset + item.size > layout.viewportEndOffset) {
                        vertical.requestScrollToItem(cursor.row)
                    }
                }
            }
            // The header and body share one horizontal scroll. Compensate for it in the gutter.
            @Composable
            fun Line(position: Int) {
                val source = order.getOrNull(position)
                val header = source == null
                val fill = when {
                    header -> colors.secondaryContainer
                    position % 2 == 0 -> colors.surfaceContainerLow
                    else -> colors.surface
                }
                val ink = if (header) colors.onSecondaryContainer else colors.onSurface
                Row(Modifier.height(height).background(fill), verticalAlignment = Alignment.CenterVertically) {
                    val rowAction = if (source == null) Modifier else Modifier.focusProperties { canFocus = false }
                        .clickable(role = Role.Button, onClickLabel = "Copy row ${source + 2}") {
                            copy(tableText(sequenceOf(sheet.rows[source])))
                        }
                    Box(Modifier.width(gutter).fillMaxHeight().offset { IntOffset(horizontal.value, 0) }.zIndex(1f)
                        .background(if (header) fill else colors.surfaceContainerHigh).then(rowAction),
                        contentAlignment = Alignment.Center) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(if (source == null) "#" else (source + 2).toString(),
                                style = MaterialTheme.typography.labelMedium, color = ink, maxLines = 1)
                            if (source != null) Icon(Icons.Outlined.ContentCopy, null, Modifier.size(14.dp),
                                tint = colors.onSurfaceVariant)
                        }
                    }
                    Spacer(Modifier.width(cellWidth * visible.first))
                    for (column in visible) {
                        val current = if (source == null) sheet.header[column] else sheet.rows[source][column]
                        val heading = sheet.heading(column)
                        val label = if (source == null) heading else current.text
                        val isSorted = header && sort?.column == column
                        val sortState = when {
                            !isSorted -> "Unsorted"
                            sort?.ascending == true -> "Ascending"
                            else -> "Descending"
                        }
                        val marked = focused && position == cursor.row && column == cursor.column
                        val highlight = if (marked) Modifier.border(2.dp, colors.primary) else Modifier
                        Row(Modifier.width(cellWidth).fillMaxHeight().then(highlight)
                            .focusProperties { canFocus = false }
                            .semantics(mergeDescendants = true) {
                                collectionItemInfo = CollectionItemInfo(position + 1, 1, column, 1)
                                if (header) {
                                    this.heading()
                                    stateDescription = sortState
                                } else {
                                    contentDescription = "${columnName(column)}${requireNotNull(source) + 2}, " +
                                        "${heading.abbreviate(80)}, ${label.ifEmpty { "Empty" }.abbreviate(160)}"
                                }
                            }
                            .clickable(role = Role.Button, onClickLabel = if (header) "Sort column" else "Inspect cell") {
                                cursor = Cursor(position, column)
                                if (source == null) onSort(column) else inspect(source, column)
                            }.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            val snippet = remember(label, query) { cellSnippet(label, if (header) "" else query) }
                            Text(highlighted(snippet, if (header) "" else query), Modifier.weight(1f), color = ink,
                                style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis,
                                fontWeight = if (header) FontWeight.SemiBold else FontWeight.Normal,
                                textAlign = if (current.number != null) TextAlign.End else TextAlign.Start)
                            if (isSorted) Icon(
                                if (sort?.ascending == true) Icons.Outlined.ArrowUpward else Icons.Outlined.ArrowDownward,
                                contentDescription = null, tint = ink, modifier = Modifier.size(18.dp)
                            )
                        }
                    }
                    Spacer(Modifier.width(cellWidth * (columns - 1 - visible.last)))
                }
            }
            Column(Modifier.fillMaxHeight().horizontalScroll(horizontal)) {
                Line(-1)
                LazyColumn(Modifier.width(gutter + cellWidth * columns).weight(1f), state = vertical) {
                    items(order.size, key = { order[it] }) { position -> Line(position) }
                }
            }
        }
    }
}
