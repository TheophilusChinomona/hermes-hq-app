package com.hqbot.android.rich

import android.view.KeyEvent as AKey
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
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
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** Size a bounded sample. A later, longer value wraps inside its column and remains available on review. */
@Composable
internal fun gridWidths(table: ReplyTable, columns: List<Int>, available: Int, fit: Boolean, preview: Boolean): List<Int> {
    val density = LocalDensity.current
    return remember(table, columns, available, fit, preview, density) {
        val widths = AndroidWidths()
        val font = (if (preview) 13f else 14f) * density.fontScale
        val cap = min(if (preview) 225 else if (fit) 310 else 460,
            (30_000f / (columns.size.coerceAtLeast(1) * density.density)).toInt().coerceAtLeast(90))
        val base = if (preview) 64 else 83
        val floors = ArrayList<Int>()
        val preferred = columns.map { c ->
            val name = table.name(c).take(96)
            val affordance = if (preview) 16 else 38
            var natural = widths.width(name, font, Face.Emphasis) + affordance
            var floor = base.toFloat()
            for (row in table.rows.take(if (preview) 5 else 80)) {
                val text = row[c].words.take(96)
                val length = widths.width(text, font, Face.Body) + 21
                natural = max(natural, length)
                val word = if (table.numeric[c]) text else text.split(' ').maxByOrNull { it.length }.orEmpty()
                floor = max(floor, min(if (preview) 108f else 152f, widths.width(word, font, Face.Body) + 19))
            }
            floors += ceil(floor).toInt().coerceAtMost(cap)
            ceil(natural).toInt().coerceIn(base, cap)
        }
        if (!fit) preferred else fitColumns(preferred, floors, if (preview) min(available, preferred.sum()) else available)
    }
}

@Composable
internal fun TableCard(table: ReplyTable, onDraft: (String) -> Unit) {
    var expanded by remember(table) { mutableStateOf(false) }
    RichCard {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val widths = gridWidths(table, table.columns, maxWidth.value.toInt(), true, true)
            Column(Modifier.horizontalScroll(rememberScrollState())) {
                for (row in -1 until min(table.rows.size, 5)) {
                    val header = row < 0
                    val cells = if (header) table.header else table.rows[row]
                    Row(Modifier.width(widths.sum().dp)
                        .background(if (header) MaterialTheme.colorScheme.surfaceContainer else MaterialTheme.colorScheme.surface),
                        verticalAlignment = Alignment.CenterVertically) {
                        cells.forEachIndexed { c, cell ->
                            Box(Modifier.width(widths[c].dp).padding(horizontal = 8.dp, vertical = 7.dp)) {
                                CellWords(cell, table.alignment(c), header, widths[c] - 16, preview = true, fallback = table.name(c))
                            }
                        }
                    }
                    HorizontalDivider(Modifier.width(widths.sum().dp))
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 3.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(tableCount(table.rows.size, table.columns.size), Modifier.weight(1f),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2, overflow = TextOverflow.Ellipsis)
            TextButton(onClick = { expanded = true }, modifier = Modifier.testTag("rich.table.expand")) {
                Icon(Icons.Outlined.OpenInFull, null, Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("Expand table")
            }
        }
    }
    if (expanded) WorkingTable(table, { expanded = false }, onDraft)
}

internal fun tableCount(rows: Int, columns: Int): String {
    val r = if (rows == 1) "1 row" else "$rows rows"
    val c = if (columns == 1) "1 column" else "$columns columns"
    return "$r · $c"
}

@Composable
private fun CellWords(
    cell: TableCell, alignment: CellAlignment, header: Boolean, width: Int, preview: Boolean,
    fallback: String, search: String = "", filter: String = "",
) {
    val colors = MaterialTheme.colorScheme
    val font = if (preview) 13 else 14
    val str = cell.words.ifBlank { if (header) fallback else "—" }
    val palette = scenePalette()
    val scale = LocalDensity.current.fontScale
    val math = remember(cell, width, font, palette, scale) {
        if (cell.formulas.isEmpty()) emptyMap() else {
            val measure = AndroidWidths()
            val painter = VectorPainter(palette)
            buildMap<String, InlineTextContent> {
                for ((i, span) in cell.formulas.withIndex()) {
                    val visual = Typesetter.set(span.tex, false, measure) ?: continue
                    val ratio = minOf(font / Typesetter.EM, font * 2.3f / visual.height, width.coerceAtLeast(1) / scale / visual.width)
                    val placeholder = Placeholder((visual.width * ratio).sp, (visual.height * ratio).sp, PlaceholderVerticalAlign.TextCenter)
                    put(i.toString(), InlineTextContent(placeholder) {
                        Canvas(Modifier.fillMaxSize().semantics { contentDescription = "Formula. ${span.tex}" }) {
                            drawIntoCanvas { painter.draw(it.nativeCanvas, visual, 0f, 0f, min(size.width / visual.width, size.height / visual.height)) }
                        }
                    })
                }
            }
        }
    }
    val annotated = remember(cell, str, math, search, filter, colors) {
        buildAnnotatedString {
            var from = 0
            for ((i, span) in cell.formulas.withIndex()) {
                if (i.toString() !in math || span.end > str.length || span.start < from) continue
                append(str.substring(from, span.start))
                appendInlineContent(i.toString(), str.substring(span.start, span.end))
                from = span.end
            }
            append(str.substring(from))
            for (run in cell.runs) {
                if (run.end > str.length) continue
                val style = when (run.mark) {
                    CellMark.Bold -> SpanStyle(fontWeight = FontWeight.SemiBold)
                    CellMark.Italic -> SpanStyle(fontStyle = FontStyle.Italic)
                    CellMark.Code -> SpanStyle(fontFamily = FontFamily.Monospace, background = colors.onSurface.copy(alpha = .08f))
                    CellMark.Strike -> SpanStyle(textDecoration = TextDecoration.LineThrough)
                    CellMark.Link -> SpanStyle(fontWeight = FontWeight.Medium)
                }
                addStyle(style, run.start, run.end)
            }
            for (input in listOf(search.trim(), filter.trim()).distinct()) {
                if (input.isEmpty()) continue
                val needle = TableNeedle(input)
                var at = 0
                var count = 0
                while (count++ < 32) {
                    val hit = needle.find(str, at)
                    if (hit < 0) break
                    at = hit + needle.length
                    addStyle(SpanStyle(background = colors.tertiaryContainer, color = colors.onTertiaryContainer,
                        fontWeight = FontWeight.SemiBold), hit, at)
                }
            }
        }
    }
    val align = when (alignment) {
        CellAlignment.Right -> TextAlign.End
        CellAlignment.Center -> TextAlign.Center
        else -> TextAlign.Start
    }
    val style = if (header) MaterialTheme.typography.labelLarge else MaterialTheme.typography.bodyMedium
    Text(annotated, Modifier.fillMaxWidth().then(if (preview) Modifier else Modifier.clearAndSetSemantics { }),
        style = style.copy(fontFeatureSettings = "tnum"), fontSize = font.sp, lineHeight = (font + 5).sp,
        fontWeight = if (header) FontWeight.SemiBold else FontWeight.Normal, textAlign = align,
        maxLines = if (preview) 3 else if (header) 3 else 64, overflow = TextOverflow.Ellipsis, inlineContent = math)
}

internal fun keyMove(key: AKey): GridMove? = when (key.keyCode) {
    AKey.KEYCODE_DPAD_UP -> GridMove.UP
    AKey.KEYCODE_DPAD_DOWN -> GridMove.DOWN
    AKey.KEYCODE_DPAD_LEFT -> GridMove.LEFT
    AKey.KEYCODE_DPAD_RIGHT -> GridMove.RIGHT
    AKey.KEYCODE_MOVE_HOME -> if (key.isCtrlPressed || key.isMetaPressed) GridMove.FIRST else GridMove.HOME
    AKey.KEYCODE_MOVE_END -> if (key.isCtrlPressed || key.isMetaPressed) GridMove.LAST else GridMove.END
    AKey.KEYCODE_PAGE_UP -> GridMove.PAGE_UP
    AKey.KEYCODE_PAGE_DOWN -> GridMove.PAGE_DOWN
    else -> null
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun TableGridCell(
    view: TableView, address: TableAddress, visibleRow: Int, visibleColumn: Int, width: Int,
    background: Color, marked: Boolean, request: Boolean, modifier: Modifier, onFocusDone: () -> Unit,
    activate: () -> Unit, review: () -> Unit, navigate: (GridMove) -> Boolean,
) {
    val row = address.row
    val column = address.column
    val header = row == null
    val name = view.table.name(column)
    val cell = if (row == null) view.table.header[column] else view.table.rows[row][column]
    val sort = view.query.sort?.takeIf { it.column == column }
    val status = when (sort?.ascending) {
        true -> "Ascending"
        false -> "Descending"
        null -> if (view.query.sort == null) "Original order" else "Unsorted"
    }
    val focus = remember { FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    val label = if (row == null) "Sort by $name" else "Row ${row + 1}, $name: ${cell.words.ifBlank { "Empty" }}"
    LaunchedEffect(request) {
        if (request) {
            focus.requestFocus()
            onFocusDone()
        }
    }
    val outline = when {
        focused -> Modifier.border(2.dp, colors.onSurface)
        marked -> Modifier.border(2.dp, readable(colors.primary, background))
        else -> Modifier
    }
    Row(modifier.width(width.dp).heightIn(min = 48.dp).fillMaxHeight().background(background)
        .then(outline).focusRequester(focus).onFocusChanged { focused = it.isFocused }
        .onPreviewKeyEvent { event ->
            val key = event.nativeKeyEvent
            val move = keyMove(key)
            when {
                key.action != AKey.ACTION_DOWN -> false
                move != null -> navigate(move)
                (key.keyCode == AKey.KEYCODE_C && (key.isCtrlPressed || key.isMetaPressed)) ||
                    (key.keyCode == AKey.KEYCODE_F10 && key.isShiftPressed) || key.keyCode == AKey.KEYCODE_MENU -> {
                    if (key.repeatCount == 0) review()
                    true
                }
                else -> false
            }
        }
        .combinedClickable(role = Role.Button, onClick = activate, onLongClick = review,
            onLongClickLabel = if (header) "Review column" else "Review cell")
        .semantics {
            contentDescription = label
            if (header) { heading(); stateDescription = status } else selected = marked
            collectionItemInfo = CollectionItemInfo(visibleRow, 1, visibleColumn, 1)
        }
        .padding(horizontal = 9.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) {
            CellWords(cell, view.table.alignment(column), header, width - if (header) 38 else 18,
                preview = false, fallback = name,
                search = if (header) "" else view.query.search,
                filter = if (header) "" else view.query.filters[column].orEmpty())
        }
        if (header) {
            Spacer(Modifier.width(3.dp))
            val icon = when (sort?.ascending) {
                true -> Icons.Outlined.ArrowUpward
                false -> Icons.Outlined.ArrowDownward
                null -> Icons.Outlined.UnfoldMore
            }
            Icon(icon, null, Modifier.size(16.dp), tint = if (sort == null) colors.onSurfaceVariant else colors.onSurface)
        }
    }
}
