package com.hqbot.android.clawpages

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

@Composable
internal fun ClawMessage(title: String, detail: String, retry: (() -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
        Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (retry != null) OutlinedButton(onClick = retry) { Text("Retry") }
    }
}

@Composable
internal fun ClawInlineNotice(text: String, action: () -> Unit, label: String = "Retry") {
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite })
        TextButton(onClick = action) { Text(label) }
    }
}

@Composable
internal fun ClawHeading(title: String) {
    Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium,
        modifier = Modifier.padding(start = 12.dp, top = 16.dp, end = 12.dp, bottom = 7.dp).semantics { heading() })
}

@Composable
internal fun ClawFootnote(note: String) {
    Text(note, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 4.dp))
}

@Composable
internal fun ClawPanel(content: @Composable ColumnScope.() -> Unit) {
    Surface(modifier = Modifier.fillMaxWidth().padding(top = 8.dp), shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

@Composable
internal fun ClawNoteCard(note: ClawNote) {
    if (note.heading != null) ClawHeading(note.heading)
    ClawPanel {
        SelectionContainer {
            Text(note.text, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
private fun ClawBadge(value: String) {
    val tone = when (value.lowercase()) {
        "error", "failed", "needs attention", "blocked", "unavailable", "invalid", "quarantined" ->
            MaterialTheme.colorScheme.error
        "active", "selected", "on", "enabled", "live", "running", "ready", "available", "online", "in progress" ->
            MaterialTheme.colorScheme.primary
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    Text(value, color = tone, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Medium,
        modifier = Modifier.background(tone.copy(alpha = 0.09f), RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 4.dp))
}

@Composable
internal fun ClawListRow(
    row: ClawRow, first: Boolean, last: Boolean, open: (ClawLink) -> Unit, reader: () -> ClawReader,
) {
    val top = if (first) 14.dp else 0.dp
    val bottom = if (last) 14.dp else 0.dp
    val corners = RoundedCornerShape(topStart = top, topEnd = top, bottomStart = bottom, bottomEnd = bottom)
    val action = if (row.next == null) Modifier else Modifier.clickable(
        role = Role.Button, onClickLabel = "Open ${row.label}",
    ) { open(row.next) }
    Column(Modifier.fillMaxWidth().clip(corners).background(MaterialTheme.colorScheme.surfaceContainerLow)
        .then(action).semantics(mergeDescendants = true) {}) {
        BoxWithConstraints(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 11.dp)) {
            val stacked = maxWidth < 300.dp || LocalDensity.current.fontScale > 1.25f || (row.badge?.length ?: 0) > 18
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (row.preview != null) BoardPreview(row.preview, reader)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(row.label, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium,
                            maxLines = if (row.next != null) 4 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
                        if (row.detail != null) Text(row.detail, style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = if (row.next != null) 3 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
                        if (row.caption != null) Text(row.caption, style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                        if (stacked && row.badge != null) ClawBadge(row.badge)
                    }
                    if (!stacked && row.badge != null) ClawBadge(row.badge)
                    if (row.next != null) Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null,
                        modifier = Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (row.fraction != null) LinearProgressIndicator(
                    progress = { row.fraction.coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth(),
                )
            }
        }
        if (!last) HorizontalDivider(Modifier.padding(start = 14.dp), color = MaterialTheme.colorScheme.outlineVariant)
    }
}

@Composable
private fun BoardPreview(link: ClawLink, reader: () -> ClawReader) {
    var preview by remember(link) { mutableStateOf<ClawBlock?>(null) }
    LaunchedEffect(link) {
        preview = try {
            withContext(Dispatchers.IO) { reader().load(link).blocks.firstOrNull() }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The gallery entry still opens a full board with its own retry control.
            null
        }
    }
    when (val block = preview) {
        is ClawStats -> MetricGrid(block.items, compact = true)
        is ClawChart -> Plot(block, compact = true)
        is ClawNote -> Text(block.text, maxLines = 3, overflow = TextOverflow.Ellipsis,
            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        else -> Unit
    }
}

@Composable
internal fun ClawMetrics(block: ClawStats) {
    if (block.heading != null) ClawHeading(block.heading)
    Box(Modifier.padding(top = 8.dp)) { MetricGrid(block.items, compact = false) }
}

@Composable
private fun MetricGrid(items: List<ClawStat>, compact: Boolean) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val large = LocalDensity.current.fontScale >= 1.35f
        val columns = when {
            large || maxWidth < 272.dp -> 1
            maxWidth >= 740.dp -> 4
            maxWidth >= 500.dp -> 3
            else -> 2
        }.coerceAtMost(items.size.coerceAtLeast(1))
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items.chunked(columns).forEach { cells ->
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    cells.forEach { item ->
                        val color = if (compact) MaterialTheme.colorScheme.surfaceContainerHigh
                            else MaterialTheme.colorScheme.surfaceContainerLow
                        Column(
                            Modifier.weight(1f).fillMaxHeight().background(color, RoundedCornerShape(12.dp))
                                .padding(12.dp).semantics(mergeDescendants = true) {},
                            verticalArrangement = Arrangement.spacedBy(3.dp),
                        ) {
                            Text(item.label, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.bodySmall)
                            Text(item.value, style = if (compact) MaterialTheme.typography.titleMedium
                                else MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                            if (item.detail != null && !compact) Text(item.detail,
                                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    repeat(columns - cells.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
internal fun ClawReportTable(table: ClawTable) {
    if (table.title != null) ClawHeading(table.title)
    ClawPanel {
        val widths = table.columns.indices.map { i ->
            val longest = max(table.columns[i].length, table.rows.maxOfOrNull { it.getOrNull(i)?.length ?: 0 } ?: 0)
            (longest.coerceIn(9, 30) * 8 + 16).dp
        }
        Column(Modifier.horizontalScroll(rememberScrollState())) {
            (listOf(table.columns) + table.rows).forEachIndexed { index, values ->
                Row(Modifier.semantics(mergeDescendants = true) { if (index == 0) heading() }) {
                    values.forEachIndexed { i, text ->
                        Text(text, Modifier.width(widths[i]).padding(horizontal = 6.dp, vertical = 8.dp),
                            style = if (index == 0) MaterialTheme.typography.labelLarge else MaterialTheme.typography.bodyMedium)
                    }
                }
                if (index < table.rows.size) HorizontalDivider(Modifier.width(widths.fold(0.dp) { a, b -> a + b }))
            }
        }
    }
}

@Composable
internal fun ClawGraph(chart: ClawChart) {
    var values by remember(chart) { mutableStateOf(false) }
    ClawHeading(chart.title)
    ClawPanel {
        Plot(chart, compact = false)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(chart.points.first().label, style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (chart.points.size > 1) Text(chart.points.last().label, style = MaterialTheme.typography.bodySmall,
                maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 160.dp))
        }
        TextButton(onClick = { values = !values }) { Text(if (values) "Hide values" else "Show values") }
        if (values) chart.points.forEach { point ->
            Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(point.label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                Text(number(point.value), style = MaterialTheme.typography.labelLarge)
            }
        }
    }
}

@Composable
private fun Plot(chart: ClawChart, compact: Boolean) {
    val points = chart.points
    if (points.isEmpty()) return
    val high = max(0.0, points.maxOf { it.value })
    val low = min(0.0, points.minOf { it.value })
    val range = (high - low).takeIf { it > 0.0 } ?: 1.0
    val summary = remember(chart) {
        points.joinToString(", ") { "${it.label} ${number(it.value)}" }
    }
    val positive = MaterialTheme.colorScheme.primary
    val negative = MaterialTheme.colorScheme.tertiary
    val grid = MaterialTheme.colorScheme.outlineVariant
    val axis = MaterialTheme.colorScheme.outline
    if (!compact) Text("${number(low)} to ${number(high)}", style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant)
    Canvas(Modifier.fillMaxWidth().height(if (compact) 52.dp else 144.dp).padding(vertical = 5.dp)
        .semantics { contentDescription = "${chart.title}. $summary" }) {
        val pitch = size.width / points.size
        fun y(value: Double): Float = ((high - value) / range * size.height).toFloat()
        val zero = y(0.0)
        if (!compact) {
            for (i in 0..4) {
                val y = size.height * i / 4
                drawLine(grid, Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
            }
        }
        drawLine(axis, Offset(0f, zero), Offset(size.width, zero), 1.dp.toPx())
        var prior: Offset? = null
        points.forEachIndexed { i, point ->
            val center = Offset((i + .5f) * pitch, y(point.value))
            if (chart.line) {
                prior?.let { drawLine(positive, it, center, 2.dp.toPx(), cap = StrokeCap.Round) }
                drawCircle(positive, radius = if (compact) 2.dp.toPx() else 3.dp.toPx(), center = center)
                prior = center
            } else {
                val width = min(pitch * .68f, 36.dp.toPx())
                drawRect(if (point.value < 0) negative else positive,
                    topLeft = Offset(center.x - width / 2, min(zero, center.y)),
                    size = Size(width, abs(zero - center.y)))
            }
        }
    }
}

@Composable
internal fun ClawBubble(turn: ClawTurn) {
    val color = if (turn.user) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerLow
    val ink = if (turn.user) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
    Column(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalAlignment = if (turn.user) Alignment.End else Alignment.Start) {
        Text(listText(if (turn.user) "You" else "OpenClaw", turn.time).orEmpty(),
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
        Box(Modifier.fillMaxWidth(.88f), contentAlignment = if (turn.user) Alignment.CenterEnd else Alignment.CenterStart) {
            Surface(shape = RoundedCornerShape(16.dp), color = color, contentColor = ink) {
                SelectionContainer {
                    Text(turn.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp))
                }
            }
        }
    }
}
