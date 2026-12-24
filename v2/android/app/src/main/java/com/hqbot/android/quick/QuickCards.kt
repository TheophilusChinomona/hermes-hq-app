@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package com.hqbot.android.quick

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
internal fun FavoriteCard(session: QuickSession, tile: QuickTile, showPage: Boolean) {
    val board = session.board
    val scope = session.scope
    val scheme = MaterialTheme.colorScheme
    val available = tile.belongsTo(scope)
    val name = if (available) tile.title else "Another gateway"
    val problem = remember(tile, scope, board.root, session.feed) { issue(tile, scope, board.prompts, session.feed) }
    var menu by remember(tile.id) { mutableStateOf(false) }
    val section = tile.section && available
    val mini = tile.size == "mini"
    val shape = RoundedCornerShape(if (mini) 16.dp else 20.dp)
    val border = if (!section && scheme.surface.luminance() > .4f)
        BorderStroke(1.dp, scheme.outlineVariant.copy(alpha = .52f)) else null
    val bg = when {
        section -> androidx.compose.ui.graphics.Color.Transparent
        tile.kind in asks && problem == null -> scheme.primaryContainer.copy(alpha = .33f)
        else -> scheme.surfaceContainerLow
    }
    val collapsed = tile.data.flag("collapsed")
    val touch = Modifier.combinedClickable(
        onClickLabel = when {
            section && collapsed -> "Expand $name"
            section -> "Collapse $name"
            problem != null -> "Review $name"
            else -> "Open $name"
        },
        role = Role.Button,
        onLongClickLabel = "Options for $name", onLongClick = { menu = true },
        onClick = {
            if (problem != null) menu = true
            else session.activate(tile)
        }
    )
    Surface(Modifier.fillMaxWidth().testTag("quick.tile.${tile.id}"), shape = shape,
        color = bg, contentColor = scheme.onSurface, border = border) {
        if (section) {
            Row(Modifier.fillMaxWidth().then(touch).semantics {
                heading()
                stateDescription = if (collapsed) "Collapsed" else "Expanded"
            }.padding(start = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(if (collapsed) Icons.Rounded.ChevronRight else Icons.Rounded.ExpandMore, null)
                Spacer(Modifier.width(6.dp))
                Text(name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Hint(board.sectionCount(tile.id).toString())
                ActionIcon("Options for $name", Icons.Rounded.MoreHoriz) { menu = true }
                CardMenu(session, tile, menu) { menu = false }
            }
        } else {
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                val tight = maxWidth < 230.dp * LocalDensity.current.fontScale.coerceAtLeast(1f)
                val avatar = if ((tile.data.flag("showAvatar") || tile.kind == "bot-card") && available) tile.bot else ""
                val glyph = if (problem == null) tile["symbol"].ifBlank { tile.type?.symbol.orEmpty() } else "questionmark"
                val shade = if (problem == null) tile["color"] else "gray"
                val height = when {
                    mini -> 84.dp
                    tile.short -> 68.dp
                    tile.size in doubleHeights -> 278.dp
                    tile.card && tight -> 158.dp
                    tile.card -> 118.dp
                    tight -> 120.dp
                    else -> 88.dp
                }
                Column(
                    Modifier.fillMaxWidth().heightIn(min = height).then(touch)
                        .padding(horizontal = if (mini) 4.dp else 12.dp, vertical = if (mini) 9.dp else 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
                    horizontalAlignment = if (mini) Alignment.CenterHorizontally else Alignment.Start
                ) {
                    if (mini) {
                        QuickGlyph(glyph, shade, 34.dp, avatar)
                        Text(name, style = MaterialTheme.typography.labelMedium, maxLines = 2,
                            overflow = TextOverflow.Ellipsis, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                        if (problem != null) Hint("Unavailable", error = true)
                    } else if (tile.short && tight) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            QuickGlyph(glyph, shade, 28.dp, avatar)
                            Column(Modifier.weight(1f)) {
                                Text(name, style = MaterialTheme.typography.labelLarge,
                                    maxLines = 2, overflow = TextOverflow.Ellipsis)
                                if (problem != null) Hint("Unavailable", error = true)
                            }
                        }
                    } else {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            QuickGlyph(glyph, shade, if (tile.short) 32.dp else 38.dp, avatar)
                            if (!tight) {
                                Spacer(Modifier.width(10.dp))
                                Column(Modifier.weight(1f)) { FavoriteLabel(tile, name, scope, problem) }
                            } else Spacer(Modifier.weight(1f))
                            Box {
                                ActionIcon("Options for $name", Icons.Rounded.MoreHoriz) { menu = true }
                                CardMenu(session, tile, menu) { menu = false }
                            }
                        }
                        if (tight) FavoriteLabel(tile, name, scope, problem)
                        if (problem != null) {
                            Hint(problem, error = true)
                        } else if (tile.kind == "inline-ask") {
                            AskContent(session, tile, compact = true)
                        } else if (tile.card) {
                            PersonalCard(session, tile)
                        }
                    }
                    if (showPage) {
                        val parent = board.pages.firstOrNull { it.id == board.pageOf(tile) }
                        if (parent != null) Hint(parent.name)
                    }
                }
                if (mini || tile.short && tight) CardMenu(session, tile, menu) { menu = false }
            }
        }
    }
}

@Composable
private fun FavoriteLabel(tile: QuickTile, name: String, scope: QuickScope, problem: String?) {
    Text(name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold,
        maxLines = 3, overflow = TextOverflow.Ellipsis)
    if (problem == null && (!tile.card || tile.bot.isNotEmpty() && tile.kind != "bot-card")) {
        val detail = tile.subtitle(scope)
        if (detail.isNotBlank() && detail != name) Hint(detail)
    }
}

@Composable
private fun CardMenu(session: QuickSession, tile: QuickTile, open: Boolean, close: () -> Unit) {
    var mode by remember(open) { mutableStateOf("") }
    val board = session.board
    val editable = tile.belongsTo(session.scope) && tile.supported
    val host = com.hqbot.android.LocalFavoriteRows.current
    DropdownMenu(expanded = open, onDismissRequest = close) {
        when (mode) {
            "size" -> {
                DropdownMenuItem(text = { Text("Size") }, leadingIcon = { Icon(Icons.Rounded.ChevronLeft, null) },
                    onClick = { mode = "" })
                tile.type?.sizes.orEmpty().forEach { size ->
                    DropdownMenuItem(text = { Text(sizeNames.getValue(size)) },
                        trailingIcon = { if (size == tile.size) Icon(Icons.Rounded.Check, "Selected") }, onClick = {
                            close()
                            session.commit(board.put(tile.resize(size)))
                        })
                }
            }
            "move" -> {
                DropdownMenuItem(text = { Text("Move to page") }, leadingIcon = { Icon(Icons.Rounded.ChevronLeft, null) },
                    onClick = { mode = "" })
                for (page in board.pages) DropdownMenuItem(text = { Text(page.name) },
                    enabled = board.pageOf(tile) != page.id, onClick = {
                        close()
                        session.commit(board.put(tile.onPage(page.id)), "Moved to ${page.name}")
                    })
            }
            else -> {
                if (editable) {
                    DropdownMenuItem(text = { Text("Edit") }, leadingIcon = { Icon(Icons.Rounded.Edit, null) },
                        onClick = { close(); session.edit(tile) })
                    if (!tile.section && host != null) DropdownMenuItem(
                        text = { Text("Add to home screen") },
                        leadingIcon = { Icon(Icons.Rounded.AddToHomeScreen, null) },
                        modifier = Modifier.testTag("quick.pin"),
                        enabled = host.active() && !host.applying,
                        onClick = { close(); if (session.current()) host.pinning = tile })
                    if (!tile.section) DropdownMenuItem(text = { Text("Resize") },
                        leadingIcon = { Icon(Icons.Rounded.AspectRatio, null) }, onClick = { mode = "size" })
                    if (board.pages.size > 1) DropdownMenuItem(text = { Text("Move to page") },
                        leadingIcon = { Icon(Icons.Rounded.Layers, null) }, onClick = { mode = "move" })
                    if (tile.kind != "dashboard-tile") DropdownMenuItem(text = { Text("Duplicate") },
                        leadingIcon = { Icon(Icons.Rounded.ContentCopy, null) }, onClick = {
                            close()
                            session.commit(board.insertAfter(tile.id, tile.duplicate()), "Duplicated ${tile.title}")
                        })
                }
                DropdownMenuItem(text = { Text("Remove", color = MaterialTheme.colorScheme.error) },
                    leadingIcon = { Icon(Icons.Rounded.DeleteOutline, null, tint = MaterialTheme.colorScheme.error) },
                    onClick = { close(); session.remove(tile) })
            }
        }
    }
}

@Composable
private fun PersonalCard(session: QuickSession, tile: QuickTile) {
    val info = session.feed.summary(tile, session.scope)
    val expanded = tile.size in doubleHeights
    val demoTasks = session.scope.demo && tile.kind == "tasks" && tile.target() in setOf("today", "list:guide")
    val ink = quickTint(tile["color"])
    if (info == null) {
        val destination = tile.type?.route?.let { quickRoutes[it] }
        val fallback = when (tile.kind) {
            "bot-card" -> session.scope.recipient(tile.bot)
            "gateway-status" -> "${session.scope.choices.size} Bots in the roster"
            "chat-session" -> "Choose the conversation in Sessions."
            "group-chat" -> "Choose the group in Bots."
            "dashboard-tile" -> "Review previews in Tiles."
            "approvals" -> "Review requests in their original chat."
            "usage" -> "${tile.target()} days · Open Token Usage for totals."
            "goal", "tasks", "kanban", "job-card" -> listOf(tile.subtitle(session.scope),
                "Open $destination for details.").distinct().joinToString(" · ")
            else -> "Open $destination for details."
        }
        Hint(fallback)
        return
    }
    if (info.name.isNotBlank() && info.name != tile.title && info.name != tile.type?.title) {
        Hint(info.name)
    }
    if (info.summary.isNotBlank() || info.count != null) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(info.summary, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium,
                maxLines = if (expanded) 5 else 3, overflow = TextOverflow.Ellipsis)
            info.count?.takeIf { it >= 0 }?.let { n ->
                Surface(shape = RoundedCornerShape(24.dp), color = ink.copy(alpha = .12f), contentColor = ink) {
                    Text(n.toString(), Modifier.padding(horizontal = 9.dp, vertical = 3.dp), style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
    info.progress?.takeIf { it.isFinite() }?.let { value ->
        LinearProgressIndicator(progress = { value.coerceIn(0f, 1f) },
            modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), color = ink)
    }
    if (info.trend.isNotEmpty()) DailyTrend(info.trend, ink)
    if (demoTasks) {
        val done = session.board.demoDone()
        for (name in sampleTasks) {
            val checked = name in done
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, role = Role.Checkbox,
                onValueChange = { yes ->
                    session.commit(session.board.checkSample(name, yes))
                }), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Checkbox(checked = checked, onCheckedChange = null)
                Text(name, style = MaterialTheme.typography.bodyMedium, textDecoration = if (checked) TextDecoration.LineThrough else null)
            }
        }
    } else if (info.entries.isNotEmpty() && com.hqbot.android.LocalFavoriteRows.current != null) {
        com.hqbot.android.FavoriteControls(session, tile, info.entries, if (expanded) 6 else 3)
    } else {
        val limit = if (expanded) 6 else 3
        info.lines.take(limit).forEach { line ->
            Text(line, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
        if (info.lines.size > limit) Hint("+${info.lines.size - limit} more")
    }
}

@Composable
private fun DailyTrend(values: List<Float>, ink: androidx.compose.ui.graphics.Color) {
    val data = values.takeLast(90)
    if (data.isEmpty() || data.any { !it.isFinite() || it < 0 }) return
    val high = data.maxOrNull()?.coerceAtLeast(1f) ?: 1f
    Canvas(Modifier.fillMaxWidth().height(44.dp).padding(vertical = 4.dp).semantics {
        contentDescription = "Daily usage over ${data.size} days. Latest ${data.last()}, highest ${data.maxOrNull()}."
    }) {
        val step = size.width / data.size
        data.forEachIndexed { index, value ->
            val h = (size.height * (value / high)).coerceAtLeast(1f)
            drawRoundRect(ink.copy(alpha = if (index == data.lastIndex) 1f else .62f),
                Offset(index * step, size.height - h), Size(step * .72f, h), CornerRadius(step * .15f))
        }
    }
}
