@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.quick

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

internal fun symbolFor(symbol: String): ImageVector = when (symbol) {
    "square.and.pencil" -> Icons.Rounded.EditNote
    "mic.fill" -> Icons.Rounded.Mic
    "waveform" -> Icons.Rounded.GraphicEq
    "paperplane.fill" -> Icons.Rounded.NearMe
    "bubble.left.fill" -> Icons.Rounded.ChatBubble
    "checklist" -> Icons.Rounded.Checklist
    "bolt.fill" -> Icons.Rounded.Bolt
    "square.grid.2x2.fill" -> Icons.Rounded.GridView
    "magnifyingglass" -> Icons.Rounded.Search
    "chart.xyaxis.line" -> Icons.Rounded.ShowChart
    "target" -> Icons.Rounded.TrackChanges
    "bell.badge.fill" -> Icons.Rounded.NotificationsActive
    "person.crop.circle.fill" -> Icons.Rounded.Face
    "person.2.fill" -> Icons.Rounded.Group
    "bubble.left.and.bubble.right.fill" -> Icons.Rounded.Forum
    "calendar.badge.clock", "calendar" -> Icons.Rounded.CalendarMonth
    "rectangle.split.3x1.fill" -> Icons.Rounded.ViewKanban
    "gauge.with.dots.needle.67percent" -> Icons.Rounded.Speed
    "chart.bar.fill" -> Icons.Rounded.BarChart
    "checkmark.shield.fill" -> Icons.Rounded.VerifiedUser
    "bolt.horizontal.circle.fill" -> Icons.Rounded.Hub
    "text.bubble.fill" -> Icons.Rounded.QuestionAnswer
    "display" -> Icons.Rounded.DesktopWindows
    "clock.badge.checkmark" -> Icons.Rounded.Schedule
    "text.quote" -> Icons.Rounded.FormatQuote
    "command" -> Icons.Rounded.KeyboardCommandKey
    "sparkles", "wand.and.stars" -> Icons.Rounded.AutoAwesome
    "rectangle.3.group.fill" -> Icons.Rounded.Dashboard
    "folder.fill" -> Icons.Rounded.Folder
    "globe" -> Icons.Rounded.Language
    "line.3.horizontal" -> Icons.Rounded.ViewAgenda
    "heart.fill" -> Icons.Rounded.Favorite
    "star.fill" -> Icons.Rounded.Star
    "house.fill" -> Icons.Rounded.Home
    "briefcase.fill" -> Icons.Rounded.Work
    "sun.max.fill", "sun.horizon" -> Icons.Rounded.WbSunny
    "terminal.fill", "apple.terminal.fill" -> Icons.Rounded.Terminal
    "chevron.left.forwardslash.chevron.right" -> Icons.Rounded.Code
    "plus.forwardslash.minus" -> Icons.Rounded.Difference
    "plus.circle.fill" -> Icons.Rounded.AddCircle
    else -> Icons.Rounded.Bookmark
}

@Composable
internal fun quickTint(key: String): Color {
    val scheme = MaterialTheme.colorScheme
    val dark = scheme.surface.luminance() < 0.4f
    return when (key) {
        "red" -> scheme.error
        "orange" -> if (dark) Color(0xFFFFBD88) else Color(0xFF943F00)
        "yellow" -> if (dark) Color(0xFFFFD873) else Color(0xFF795900)
        "green" -> if (dark) Color(0xFF8FDEAB) else Color(0xFF19653D)
        "teal" -> if (dark) Color(0xFF78DAD8) else Color(0xFF006968)
        "indigo" -> if (dark) Color(0xFFBBBCFF) else Color(0xFF5045AB)
        "pink" -> if (dark) Color(0xFFFFB1D4) else Color(0xFF9E235E)
        "accent" -> scheme.primary
        else -> scheme.onSurfaceVariant
    }
}

@Composable
internal fun QuickGlyph(symbol: String, color: String, size: Dp = 38.dp, avatar: String = "") {
    com.hqbot.android.LocalBotPortraits.current[avatar]?.let {
        com.hqbot.android.Face(it, size)
        return
    }
    val ink = quickTint(when (avatar) {
        "ivy" -> "green"
        "wren" -> "indigo"
        "herald" -> "orange"
        "juno" -> "pink"
        "default" -> "teal"
        else -> color
    })
    val fill = ink.copy(alpha = 0.12f).compositeOver(MaterialTheme.colorScheme.surfaceContainerLow)
    if (avatar.isNotEmpty()) {
        Canvas(Modifier.size(size).background(fill, CircleShape)) {
            val d = this.size.minDimension
            drawRoundRect(ink, Offset(.15f * d, .21f * d), Size(.70f * d, .58f * d), CornerRadius(.25f * d))
            val eye = if (ink.luminance() < .4f) Color.White else Color.Black
            for (x in listOf(.39f, .61f)) {
                drawLine(eye, Offset(d * x, .46f * d), Offset(d * x, .55f * d),
                    d * .07f, cap = androidx.compose.ui.graphics.StrokeCap.Round)
            }
        }
    } else {
        Box(Modifier.size(size).background(fill, RoundedCornerShape(size * .31f)), contentAlignment = Alignment.Center) {
            Icon(symbolFor(symbol), null, tint = ink, modifier = Modifier.size(size * .56f))
        }
    }
}

@Composable
internal fun ActionIcon(
    label: String,
    icon: ImageVector,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onClick: () -> Unit
) {
    IconButton(onClick = onClick, modifier = modifier.size(48.dp), enabled = enabled) {
        Icon(icon, contentDescription = label, modifier = Modifier.size(22.dp))
    }
}

@Composable
internal fun Hint(text: String, modifier: Modifier = Modifier, error: Boolean = false) {
    Text(text, modifier, style = MaterialTheme.typography.bodySmall,
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.SemiBold)
}

@Composable
internal fun PanelHeader(
    title: String,
    close: () -> Unit,
    action: String? = null,
    enabled: Boolean = true,
    submit: () -> Unit = {}
) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        ActionIcon("Close $title", Icons.Rounded.Close, onClick = close)
        Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (action != null) {
            Spacer(Modifier.width(6.dp))
            Button(onClick = submit, enabled = enabled, contentPadding = PaddingValues(horizontal = 16.dp)) {
                Text(action)
            }
        }
    }
}

@Composable
internal fun FormBody(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.widthIn(max = 720.dp).fillMaxWidth().verticalScroll(rememberScrollState())
            .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp), content = content
    )
}

@Composable
internal fun QuickField(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    lines: Int = 1,
    limit: Int = 120,
    placeholder: String = "",
    onEdit: (String) -> Unit
) {
    OutlinedTextField(
        value = value, onValueChange = { if (it.length <= limit || it.length < value.length) onEdit(it) },
        modifier = modifier.fillMaxWidth(), label = { Text(label) }, singleLine = lines == 1,
        minLines = lines, maxLines = if (lines == 1) 1 else 9,
        placeholder = { if (placeholder.isNotEmpty()) Text(placeholder) },
        shape = RoundedCornerShape(14.dp)
    )
}

@Composable
internal fun Choice(
    label: String,
    value: String,
    choices: Map<String, String>,
    modifier: Modifier = Modifier,
    empty: String = "Choose…",
    onPick: (String) -> Unit
) {
    var expanded by remember { mutableStateOf(false) }
    Box(modifier.fillMaxWidth()) {
        Surface(
            onClick = { expanded = true }, enabled = choices.isNotEmpty(),
            color = MaterialTheme.colorScheme.surfaceContainer, shape = RoundedCornerShape(14.dp)
        ) {
            Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(horizontal = 14.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Column(Modifier.weight(1f)) {
                    Hint(label)
                    Text(choices[value] ?: if (value.isEmpty()) empty else "Unavailable",
                        style = MaterialTheme.typography.bodyLarge, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
                Icon(Icons.Rounded.ExpandMore, null)
            }
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false },
            modifier = Modifier.widthIn(min = 200.dp, max = 312.dp).heightIn(max = 400.dp)) {
            choices.forEach { (key, name) ->
                DropdownMenuItem(
                    text = { Text(name, maxLines = 3, overflow = TextOverflow.Ellipsis) },
                    trailingIcon = { if (key == value) Icon(Icons.Rounded.Check, "Selected") },
                    onClick = { expanded = false; onPick(key) }
                )
            }
        }
    }
}

@Composable
internal fun ToggleRow(title: String, checked: Boolean, change: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).toggleable(
            value = checked, role = Role.Switch, onValueChange = change
        ).padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(title, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
        Switch(checked, onCheckedChange = null)
    }
}

@Composable
internal fun OptionChips(
    items: Map<String, String>,
    selected: String,
    onSelect: (String) -> Unit
) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { (key, label) ->
            FilterChip(selected = key == selected, onClick = { onSelect(key) }, label = { Text(label) })
        }
    }
}

@Composable
internal fun ConfirmChange(
    title: String, detail: String, action: String, cancel: () -> Unit, confirm: () -> Unit
) {
    AlertDialog(
        onDismissRequest = cancel,
        title = { Text(title) },
        text = { Text(detail, Modifier.verticalScroll(rememberScrollState())) },
        confirmButton = { TextButton(onClick = confirm) { Text(action, color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton(onClick = cancel) { Text("Cancel") } }
    )
}
