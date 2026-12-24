package com.hqbot.android.clawinfo

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

@Composable
internal fun InfoList(
    frame: InfoFrame,
    navigation: InfoNavigation,
    selected: InfoRequest?,
    toolbar: (@Composable () -> Unit)?,
    activate: () -> Unit,
    open: (InfoRow) -> Unit,
    refresh: () -> Unit,
) {
    val page = frame.page
    val issue = frame.failure
    val scroll = frame.scroll
    // Expire allowances locally even if the user leaves the page open. No network polling.
    var now by remember(page) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(page, now) {
        val next = page?.groups?.asSequence()?.flatMap { it.rows.asSequence() }
            ?.mapNotNull { it.expires }?.filter { it > now }?.minOrNull()
        if (next != null) {
            delay((next - System.currentTimeMillis()).coerceAtLeast(1L))
            now = System.currentTimeMillis()
        }
    }
    val groups = remember(page, frame.filter, frame.category, frame.sort, now) {
        page?.filtered(frame.filter, frame.category, frame.sort, now).orEmpty()
    }
    LaunchedEffect(frame.focusRequest) {
        if (frame.focusRequest > 0) scroll.scrollToItem(0)
    }
    val hasFilter = frame.filter.isNotBlank() || frame.category != null
    val rowsOnly = hasFilter
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("clawinfo.list"),
        state = scroll,
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 32.dp),
    ) {
        if (toolbar != null) item { toolbar() }
        item {
            InfoControls(frame, navigation, activate)
        }
        when {
            issue != null -> item {
                InfoMessage(issue.description, problem = true, retry = if (frame.refreshable) refresh else null)
            }
            page == null -> item {
                InfoMessage("Loading…")
            }
            else -> {
                page.notices.forEach { note -> item { Notice(note) } }
                if (!rowsOnly && page.stats.isNotEmpty()) item { Metrics(page.stats) }
                if (!rowsOnly && page.series != null) item {
                    InfoChart(page.series, frame.chartIndex) { frame.chartIndex = it }
                }
                if (groups.isEmpty()) item {
                    if (hasFilter) {
                        InfoMessage("No matching items.")
                        TextButton(onClick = {
                            frame.category = null
                            frame.closeFilter()
                        }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Clear filters") }
                    } else if (page.stats.isEmpty() || frame.tab != InfoTab.Usage) {
                        InfoMessage(page.empty)
                    }
                }
                groups.forEach { group ->
                    item { GroupHeading(group.title) }
                    itemsIndexed(group.rows) { index, row ->
                        val last = index == group.rows.lastIndex
                        InfoCell(
                            row, first = index == 0, last = last,
                            selected = selected != null && row.target === selected,
                            onClick = { open(row) },
                        )
                    }
                }
                if (page.excerpt != null && navigation.visible === frame) item {
                    FilledTonalButton(
                        onClick = { navigation.review(frame) },
                        modifier = Modifier.padding(top = 16.dp).heightIn(min = 48.dp).testTag("clawinfo.reviewDraft"),
                    ) { Text("Review excerpt for chat") }
                }
            }
        }
    }
}

@Composable
internal fun InfoMessage(text: String, problem: Boolean = false, retry: (() -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().padding(vertical = 20.dp, horizontal = 4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(text, style = MaterialTheme.typography.bodyMedium,
            color = if (problem) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (retry != null) {
            OutlinedButton(onClick = retry, modifier = Modifier.heightIn(min = 48.dp)) { Text("Try again") }
        }
    }
}

@Composable
private fun Notice(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(top = 10.dp, start = 4.dp, end = 4.dp))
}

@Composable
private fun GroupHeading(label: String) {
    Text(label, color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleSmall,
        modifier = Modifier.padding(start = 12.dp, top = 20.dp, bottom = 8.dp).semantics { heading() })
}

@Composable
private fun Metrics(stats: List<InfoStat>) {
    BoxWithConstraints(Modifier.fillMaxWidth().padding(top = 14.dp)) {
        val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
        val count = ((maxWidth.value / scale + 8) / 142).toInt().coerceIn(1, minOf(stats.size, 4))
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            stats.chunked(count).forEach { line ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    line.forEach { reading ->
                        Surface(Modifier.weight(1f), color = MaterialTheme.colorScheme.surfaceContainerLow,
                            shape = RoundedCornerShape(14.dp)) {
                            Column(Modifier.padding(12.dp).semantics(mergeDescendants = true) {}) {
                                Text(reading.label, style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                                Spacer(Modifier.height(4.dp))
                                Text(reading.value, style = MaterialTheme.typography.titleLarge)
                            }
                        }
                    }
                    repeat(count - line.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun InfoCell(row: InfoRow, first: Boolean, last: Boolean, selected: Boolean, onClick: () -> Unit) {
    val top = if (first) 14.dp else 0.dp
    val bottom = if (last) 14.dp else 0.dp
    val colors = MaterialTheme.colorScheme
    val highlight = selected || row.emphasized
    val background = if (highlight) colors.secondaryContainer else colors.surfaceContainerLow
    val titleColor = if (highlight) colors.onSecondaryContainer else colors.onSurface
    val muted = if (highlight) colors.onSecondaryContainer else colors.onSurfaceVariant
    val click = if (row.target != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(top, top, bottom, bottom))
            .background(background).then(click).semantics(mergeDescendants = true) {
                if (row.target != null) this.selected = selected
            },
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            BoxWithConstraints(Modifier.weight(1f)) {
                val valueWidth = maxWidth * .52f
                val inline = row.value != null && row.value.length <= 22 &&
                    maxWidth.value / LocalDensity.current.fontScale >= 260
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Text(row.title, modifier = Modifier.weight(1f), color = titleColor,
                            style = MaterialTheme.typography.bodyLarge)
                        if (inline && row.value != null) {
                            Text(row.value, color = titleColor, style = MaterialTheme.typography.labelLarge,
                                modifier = Modifier.widthIn(max = valueWidth))
                        }
                    }
                    if (!inline && row.value != null) {
                        Text(row.value, color = titleColor, style = MaterialTheme.typography.labelLarge)
                    }
                    if (!row.detail.isNullOrBlank()) {
                        Text(row.detail, color = muted, style = MaterialTheme.typography.bodyMedium,
                            maxLines = if (row.target != null) 3 else Int.MAX_VALUE,
                            overflow = TextOverflow.Ellipsis)
                    }
                    row.fraction?.let { reported ->
                        val fraction = reported.coerceIn(0f, 1f)
                        Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).height(6.dp)
                            .clip(RoundedCornerShape(3.dp)).background(colors.surfaceVariant)) {
                            if (fraction > 0f) Box(Modifier.fillMaxWidth(fraction).fillMaxHeight().background(colors.primary))
                        }
                    }
                }
            }
            if (row.target != null) {
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null,
                    tint = muted, modifier = Modifier.size(20.dp))
            }
        }
        if (!last) HorizontalDivider(Modifier.padding(start = 12.dp), color = colors.outlineVariant)
    }
}

/** A native adjustable control gives touch, keyboard and TalkBack the same exact bucket readings. */
@Composable
private fun InfoChart(series: InfoSeries, cursor: Int, onMove: (Int) -> Unit) {
    val points = remember(series) { series.points.takeLast(90) }
    if (points.isEmpty()) return
    val position = cursor.takeIf { it in points.indices } ?: points.lastIndex
    val active = points[position]
    val reading = active.label + " · " + number(active.value)
    val max = points.maxOf { it.value }.coerceAtLeast(1L)
    val colors = MaterialTheme.colorScheme
    GroupHeading(series.title)
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp), color = colors.surfaceContainerLow) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
            Text(reading, style = MaterialTheme.typography.titleSmall)
            if (points.size < series.points.size) {
                Text("Most recent 90 readings", style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant)
            }
            Canvas(Modifier.fillMaxWidth().padding(top = 10.dp).height(88.dp)) {
                val width = size.width / points.size
                val gap = minOf(width * .32f, 5.dp.toPx())
                val activeColor = colors.primary
                val normalColor = colors.onSurfaceVariant.copy(alpha = .50f)
                points.forEachIndexed { index, point ->
                    val height = if (point.value == 0L) 1.dp.toPx()
                        else maxOf(2.dp.toPx(), (point.value.toDouble() / max * size.height).toFloat())
                    val x = if (layoutDirection == LayoutDirection.Ltr) index else points.lastIndex - index
                    drawRect(if (index == position) activeColor else normalColor,
                        topLeft = Offset(x * width + gap * .5f, size.height - height),
                        size = Size(width - gap, height))
                }
            }
            if (points.size > 1) {
                Slider(
                    value = position.toFloat(),
                    onValueChange = { onMove(it.roundToInt().coerceIn(points.indices)) },
                    valueRange = 0f..points.lastIndex.toFloat(),
                    steps = points.size - 2,
                    modifier = Modifier.fillMaxWidth().semantics {
                        contentDescription = series.title
                        stateDescription = reading
                    },
                )
            }
        }
    }
}
