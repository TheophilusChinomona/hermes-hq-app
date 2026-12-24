package com.hqbot.android.library

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.progressSemantics
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt

@Composable
internal fun TileFace(
    tiles: TileWorkspace, board: TileBoard, pins: List<TilePin>, pin: TilePin, modifier: Modifier,
    tall: Boolean, selected: Boolean = false
) {
    val state = tiles.preview(pin)
    val available = board.available(pin)
    val approve = available && pin.needsApproval && !state.approved
    val editing = tiles.editing
    val cards = tiles.layout == "Cards"
    val data = state.reading
    val document = data?.document
    val open = {
        if (editing) tiles.host.editPin(tiles, board, pin) else tiles.open(board, pin)
    }
    WatchPreview(tiles, pin, state, enabled = available && !editing)
    val action = when {
        editing -> "Edit ${pin.name}"
        approve -> "Show preview for ${pin.name}"
        else -> "Open ${pin.name}"
    }
    LibSurface(modifier.testTag("pin-card-" + pin.name), selected = selected) {
        Column(Modifier.then(if (cards) Modifier else Modifier.fillMaxSize())
            .tileWash(document?.cards?.firstOrNull()?.takeIf { !editing && !approve && available })
            .clickable(onClickLabel = action, role = Role.Button, onClick = open)
            .semantics { contentDescription = pin.name }
            .padding(start = 12.dp, end = 6.dp, bottom = 9.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                if (cards) Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
                    Text(pin.name, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    LibDetail(joinDetails(tiles.host.botName(pin.profile), pin.chat), lines = 2)
                } else LibDetail(if (editing) pin.size.title else tiles.host.botName(pin.profile), Modifier.weight(1f), lines = 1)
                if (state.loading && data != null) CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                TileMenu(tiles, board, pins, pin)
            }
            val slot = if (cards) Modifier.fillMaxWidth().heightIn(min = 108.dp) else Modifier.weight(1f).fillMaxWidth()
            Box(slot.padding(end = 6.dp).clipToBounds(), contentAlignment = Alignment.CenterStart) {
                when {
                    editing -> Column {
                        Text(pin.name, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        LibDetail(pin.size.shape)
                        TextButton(onClick = open, contentPadding = PaddingValues(horizontal = 2.dp)) { Text("Edit tile") }
                    }
                    !available -> Column {
                        Text(pin.name, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        LibDetail("Source unavailable", error = true)
                    }
                    approve -> Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        Icon(Icons.Outlined.Dashboard, null, Modifier.size(25.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(pin.name, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text("Show preview", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
                    }
                    document != null -> DashboardSection(document.cards.first(), false, tall = tall)
                    data?.image != null -> RasterPreview(data.image, pin.name,
                        if (cards) Modifier.fillMaxWidth().height(220.dp) else Modifier.fillMaxSize(), true)
                    data?.page != null -> {
                        val text by produceState("", data) {
                            value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
                                runCatching { formatHtml(data.page.take(30_000)).text.trim() }.getOrDefault("")
                            }
                        }
                        Column {
                            Text(pin.name, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            LibDetail(text.ifBlank { "Static page" }, lines = if (tall) 7 else 3)
                        }
                    }
                    !pin.needsApproval -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(fileIcon(pin.value, pin.kind), null, Modifier.size(30.dp), tint = MaterialTheme.colorScheme.primary)
                        Text(pin.name, style = MaterialTheme.typography.titleSmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
                        LibDetail(if (pin.kind == "link") webLink(pin.value)?.host.orEmpty() else pin.label, lines = 1)
                    }
                    state.error != null -> Column {
                        Text(pin.name, style = MaterialTheme.typography.titleSmall, maxLines = 2)
                        TextButton(onClick = state::retry, enabled = !state.loading) { Text("Try again") }
                    }
                    else -> CircularProgressIndicator(Modifier.align(Alignment.Center).size(24.dp), strokeWidth = 2.dp)
                }
            }
            if (!editing && state.error != null) LibDetail("Refresh failed", error = true)
            else if (!editing && document != null && document.cards.size > 1) LibDetail("+ ${document.cards.size - 1} more")
        }
    }
}

@Composable
internal fun TileMenu(tiles: TileWorkspace, board: TileBoard, pins: List<TilePin>, pin: TilePin) {
    val state = tiles.preview(pin)
    val host = tiles.host
    val index = pins.indexOf(pin)
    val canOpen = board.available(pin)
    val file = pin.file
    val canMove = tiles.search.query.isBlank()
    LibMenu("Actions for ${pin.name}", enabled = !host.busy && !tiles.load.loading) { dismiss ->
        if (!board.readOnly) {
            LibItem("Edit tile", dismiss, Icons.Outlined.Edit) { host.editPin(tiles, board, pin) }
            if (canMove && index > 0) LibItem("Move earlier", dismiss, Icons.Outlined.ArrowUpward) {
                tiles.save(board, BoardEdit.Move(pin.id, pins[index - 1].id), success = "Tile moved")
            }
            if (canMove && index in 0 until pins.lastIndex) LibItem("Move later", dismiss, Icons.Outlined.ArrowDownward) {
                tiles.save(board, BoardEdit.Move(pin.id, pins[index + 1].id), success = "Tile moved")
            }
        }
        if (canOpen && pin.needsApproval) {
            if (state.approved) {
                LibItem("Refresh preview", dismiss, Icons.Outlined.Refresh, enabled = !state.loading) { state.retry() }
                LibItem("Hide preview", dismiss, Icons.Outlined.VisibilityOff) { tiles.allow(pin, false) }
            } else LibItem("Show preview", dismiss, Icons.Outlined.Visibility) { tiles.allow(pin, true) }
        }
        if (canOpen && !board.readOnly) com.hqbot.android.tilecreation.TileCreationMenuItems(tiles, board, pin, dismiss)
        if (canOpen && file != null) {
            LibItem(if (file.kind == "link") "View link" else "View file", dismiss, Icons.AutoMirrored.Outlined.OpenInNew) {
                host.showFile(file, false)
            }
            LibItem(if (file.kind == "link") "Copy link" else "Copy path", dismiss, Icons.Outlined.ContentCopy) {
                host.transfers.copy(file.path)
            }
        }
        if (canOpen && pin.kind == "file" && pin.live == null && (pin.isDocument || pin.jobId.isNotBlank())) {
            LibItem("Tile updates", dismiss, Icons.Outlined.Schedule) { host.updates(tiles, board, pin) }
        }
        if (canOpen && pin.kind == "file" && pin.isHtml) {
            LibItem("Versions", dismiss, Icons.Outlined.History) { tiles.showVersions(pin, state) }
        }
        if (canOpen && !board.readOnly && pin.live == null && file != null) {
            LibItem("Ask for a change", dismiss, Icons.Outlined.ChatBubbleOutline) { host.tileFeedback(pin) }
        }
        LibItem("Tile details", dismiss, Icons.Outlined.Info) { host.tileDetails(pin, canOpen) }
        if (!board.readOnly) {
            HorizontalDivider()
            LibItem("Remove tile", dismiss, Icons.Outlined.DeleteOutline, danger = true) { tiles.remove(board, pin) }
        }
    }
}

@Composable
private fun toneColor(tone: String): Color = when (tone) {
    "good" -> positiveInk()
    "bad" -> MaterialTheme.colorScheme.error
    else -> MaterialTheme.colorScheme.onSurface
}

@Composable
internal fun DashboardSection(card: TileCard, full: Boolean, modifier: Modifier = Modifier, tall: Boolean = false,
                              selectedMail: Set<String> = emptySet(), toggleMail: ((String) -> Unit)? = null) {
    val colors = MaterialTheme.colorScheme
    val text = MaterialTheme.typography
    val largeText = LocalDensity.current.fontScale > 1.3f
    val compact = !full && !tall
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(if (full) 10.dp else 4.dp)) {
        Text(card.title, Modifier.semantics { heading() }, style = if (full) text.titleMedium else text.titleSmall,
            fontWeight = FontWeight.SemiBold, maxLines = if (full) Int.MAX_VALUE else if (compact) 1 else 2, overflow = TextOverflow.Ellipsis)
        if (card.mailbox.isNotEmpty() && full) TileEmailRows(card, selectedMail, toggleMail)
        else if (card.mailbox.isNotEmpty() && card.items.isEmpty()) LibDetail("No emails to review.")
        else when (card.kind) {
            "metric", "trend" -> {
                val metricStyle = if (full) text.headlineLarge else if (card.value.length > 7) text.titleLarge else text.headlineSmall
                if (full || largeText || card.value.length + card.change.length > 13) {
                    Text(card.value, style = metricStyle, fontWeight = FontWeight.SemiBold, maxLines = if (full) Int.MAX_VALUE else 2,
                        overflow = TextOverflow.Ellipsis)
                    if (card.change.isNotEmpty()) Text(card.change, color = toneColor(card.tone), style = text.labelLarge,
                        maxLines = if (full) Int.MAX_VALUE else 1, overflow = TextOverflow.Ellipsis)
                } else Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(card.value, Modifier.weight(1f, fill = false), style = metricStyle, fontWeight = FontWeight.SemiBold,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (card.change.isNotEmpty()) Text(card.change, color = toneColor(card.tone), style = text.labelMedium, maxLines = 1)
                }
                if (card.points.size > 1) TilePlot(card, full, tall)
            }
            "chart" -> TilePlot(card, full, tall)
            "progress" -> {
                val percent = "${(card.progress * 100).roundToInt()}%"
                if (card.style == "ring") {
                    val side = if (full) 200.dp else if (tall) 124.dp else if (largeText) 70.dp else 72.dp
                    val tint = cardInk(card)
                    Box(Modifier.size(side).align(Alignment.CenterHorizontally).progressSemantics(card.progress),
                        contentAlignment = Alignment.Center) {
                        Canvas(Modifier.fillMaxSize().padding(if (full) 8.dp else 4.dp)) {
                            val stroke = Stroke(if (full) 12.dp.toPx() else 6.dp.toPx(), cap = StrokeCap.Round)
                            drawCircle(colors.onSurface.copy(alpha = .12f), style = stroke)
                            drawArc(tint, -90f, card.progress * 360f, useCenter = false, style = stroke)
                        }
                        Text(percent, style = if (full) text.headlineMedium else text.titleSmall, fontWeight = FontWeight.SemiBold)
                    }
                } else {
                    Text(percent, style = text.headlineSmall, fontWeight = FontWeight.SemiBold)
                    LinearProgressIndicator(progress = { card.progress }, modifier = Modifier.fillMaxWidth().height(7.dp),
                        color = cardInk(card))
                }
                LibDetail("${numberLabel(card.value.toDouble())} of ${numberLabel(card.maximum)}",
                    if (card.style == "ring") Modifier.align(Alignment.CenterHorizontally) else Modifier, lines = if (compact) 1 else Int.MAX_VALUE)
            }
            "text" -> Text(card.text, style = if (full) text.bodyLarge else text.bodyMedium,
                maxLines = if (full) Int.MAX_VALUE else if (tall) 10 else 4, overflow = TextOverflow.Ellipsis)
            "metrics" -> {
                val cols = if (largeText) 1 else 2
                val items = if (full || tall) card.items else card.items.take(if (largeText) 2 else 4)
                for (values in items.chunked(cols)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (item in values) Column(Modifier.weight(1f)) {
                            LibDetail(item.label, lines = if (full) Int.MAX_VALUE else 1)
                            Text(item.value, style = text.titleMedium, color = toneColor(item.tone), maxLines = if (full) Int.MAX_VALUE else 1,
                                overflow = TextOverflow.Ellipsis)
                        }
                        if (values.size < cols) Spacer(Modifier.weight(1f))
                    }
                }
            }
            else -> {
                val limit = if (full) 24 else if (tall) 8 else 3
                for (item in card.items.take(limit)) {
                    val color = toneColor(item.tone)
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        if (card.kind == "status") Surface(Modifier.size(7.dp), shape = CircleShape, color = color) {}
                        Text(item.label, Modifier.weight(1f), style = if (full) text.bodyMedium else text.bodySmall,
                            color = colors.onSurfaceVariant, maxLines = if (full) Int.MAX_VALUE else if (compact) 1 else 2, overflow = TextOverflow.Ellipsis)
                        Text(item.value, Modifier.weight(1f, fill = false), style = if (full) text.bodyMedium else text.labelMedium,
                            fontWeight = FontWeight.SemiBold, color = color, textAlign = TextAlign.End,
                            maxLines = if (full) Int.MAX_VALUE else if (compact) 1 else 2, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (card.items.size > limit) LibDetail("+ ${card.items.size - limit} more")
            }
        }
        if (card.caption.isNotEmpty() && (!compact || card.kind !in setOf("metrics", "list", "status")))
            LibDetail(card.caption, lines = if (full) Int.MAX_VALUE else if (compact) 1 else 2)
    }
}

@Composable
private fun TilePlot(card: TileCard, full: Boolean, tall: Boolean) {
    val values = card.points
    if (values.size < 2) return
    val labels = card.labels
    val bar = card.style == "bar"
    val color = cardInk(card)
    val low = if (bar) minOf(0.0, values.min()) else values.min()
    val high = if (bar) maxOf(0.0, values.max()) else values.max()
    val height = when {
        full -> 165.dp
        tall -> 92.dp
        card.kind == "chart" -> 68.dp
        else -> 38.dp
    }
    val spoken = "${if (bar) "Bar" else "Line"} chart, ${values.size} values. Low ${decimal(low)}, high ${decimal(high)}."
    Canvas(Modifier.fillMaxWidth().height(height).semantics { contentDescription = spoken }) {
        val width = size.width
        val h = size.height
        fun y(n: Double): Float = if (high == low) h / 2f else h * (.94 - .88 * (n - low) / (high - low)).toFloat()
        for (line in listOf(.06f, .5f, .94f)) {
            drawLine(color.copy(alpha = .2f), Offset(0f, h * line), Offset(width, h * line), 1.dp.toPx(),
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 4.dp.toPx())))
        }
        if (bar) {
            val step = width / values.size
            val radius = minOf(4.dp.toPx(), step / 6)
            values.forEachIndexed { i, point ->
                val top = y(point)
                val zero = y(0.0)
                drawRoundRect(color, Offset((i + .12f) * step, minOf(top, zero)),
                    Size(step * .76f, maxOf(1f, abs(top - zero))), CornerRadius(radius, radius))
            }
        } else {
            val path = Path()
            values.forEachIndexed { index, value ->
                val x = index * width / values.lastIndex
                if (index == 0) path.moveTo(x, y(value)) else path.lineTo(x, y(value))
            }
            drawPath(path, color, style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
            path.lineTo(width, h)
            path.lineTo(0f, h)
            path.close()
            drawPath(path, Brush.verticalGradient(listOf(color.copy(alpha = .26f), color.copy(alpha = .015f))))
        }
    }
    if (labels.size == values.size) Row(Modifier.fillMaxWidth()) {
        LibDetail(labels.first(), Modifier.weight(1f), lines = 1)
        Text(labels.last(), Modifier.weight(1f), textAlign = TextAlign.End, maxLines = 1, overflow = TextOverflow.Ellipsis,
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (full) {
        var expanded by rememberSaveable { mutableStateOf(false) }
        TextButton(onClick = { expanded = !expanded }, contentPadding = PaddingValues(horizontal = 2.dp)) {
            Text("Chart values")
            Icon(if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null)
        }
        if (expanded) values.forEachIndexed { i, value ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(labels.getOrNull(i) ?: (i + 1).toString(), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                Text(decimal(value), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.End)
            }
        }
    }
}
