@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package com.hqbot.android.projects

import com.hqbot.android.projectlook.accessibleLook

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import java.text.DateFormat
import java.util.Calendar
import java.util.Date

internal val GroupShape = RoundedCornerShape(18.dp)
internal fun lookName(look: ProjectLook): String = look.accessibleLook

@Composable
internal fun ProjectMark(name: String, key: String, look: ProjectLook, size: Dp = 36.dp) {
    com.hqbot.android.projectlook.ProjectEmblem(name, key, look, Modifier.size(size))
}

@Composable
internal fun BotMark(profile: String) {
    com.hqbot.android.LocalBotPortraits.current[profile]?.let {
        com.hqbot.android.Face(it, 32.dp)
        return
    }
    val colors = MaterialTheme.colorScheme
    val choice = (profile.hashCode() and Int.MAX_VALUE) % 3
    val fill = listOf(colors.primary, colors.tertiary, colors.secondary)[choice]
    val ink = listOf(colors.onPrimary, colors.onTertiary, colors.onSecondary)[choice]
    val shape = when (choice) {
        0 -> CircleShape
        1 -> RoundedCornerShape(10.dp)
        else -> RoundedCornerShape(topStart = 15.dp, topEnd = 15.dp, bottomStart = 15.dp, bottomEnd = 6.dp)
    }
    Canvas(Modifier.size(32.dp).clip(shape).background(fill)) {
        val w = size.width
        for (x in listOf(.37f, .61f)) {
            drawLine(ink, Offset(w * (x - .035f), w * .38f), Offset(w * (x + .035f), w * .55f),
                strokeWidth = w * .11f, cap = StrokeCap.Round)
        }
    }
}

@Composable
internal fun PIcon(
    icon: ImageVector,
    label: String,
    enabled: Boolean = true,
    color: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    click: () -> Unit,
) {
    IconButton(onClick = click, enabled = enabled, modifier = Modifier.size(48.dp)) {
        Icon(icon, label, Modifier.size(22.dp), tint = if (enabled) color else color.copy(alpha = .38f))
    }
}

@Composable
internal fun Group(content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = GroupShape, color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(content = content)
    }
}

@Composable
internal fun SectionLabel(text: String, end: @Composable RowScope.() -> Unit = {}) {
    Row(Modifier.fillMaxWidth().padding(start = 12.dp, top = 10.dp, bottom = 6.dp).heightIn(min = 32.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, fontWeight = FontWeight.SemiBold)
        end()
    }
}

@Composable
internal fun Hint(text: String, error: Boolean = false, modifier: Modifier = Modifier) {
    Text(text, modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp)
        .then(if (error) Modifier.semantics { liveRegion = LiveRegionMode.Polite } else Modifier),
        style = MaterialTheme.typography.bodySmall,
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun RetryNote(words: String, action: String = "Try again", onRetry: () -> Unit) {
    Surface(Modifier.fillMaxWidth().padding(vertical = 6.dp), shape = GroupShape,
        color = MaterialTheme.colorScheme.errorContainer, contentColor = MaterialTheme.colorScheme.onErrorContainer) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
            Text(words, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.bodyMedium)
            TextButton(onClick = onRetry, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onErrorContainer)) {
                Text(action, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
internal fun BusyLine(label: String) {
    LinearProgressIndicator(Modifier.fillMaxWidth().padding(vertical = 6.dp).semantics { contentDescription = label })
}

@Composable
internal fun EmptyProjectView(title: String, detail: String, icon: ImageVector = Icons.Filled.FolderOpen) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 36.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(icon, null, Modifier.size(38.dp), tint = MaterialTheme.colorScheme.primary)
        Spacer(Modifier.height(12.dp))
        Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
        Spacer(Modifier.height(4.dp))
        Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center)
    }
}

@Composable
internal fun ProjectRow(
    title: String,
    detail: String? = null,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    destructive: Boolean = false,
    selected: Boolean? = null,
    trailing: (@Composable () -> Unit)? = null,
    action: (() -> Unit)? = null,
) {
    val colors = MaterialTheme.colorScheme
    val color = when {
        !enabled -> colors.onSurface.copy(alpha = .46f)
        destructive -> colors.error
        else -> colors.onSurface
    }
    val click = if (action == null) Modifier else Modifier.clickable(enabled = enabled, role = Role.Button, onClick = action)
    val picked = selected
    val select = if (picked == null) Modifier else Modifier.semantics { this.selected = picked }
    Row(Modifier.fillMaxWidth().then(select).then(click).heightIn(min = 52.dp)
        .padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (icon != null) Icon(icon, null, Modifier.size(22.dp), tint = if (destructive || !enabled) color else colors.primary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, color = color, style = MaterialTheme.typography.bodyLarge)
            if (!detail.isNullOrBlank()) Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
        }
        when {
            trailing != null -> trailing()
            selected == true -> Icon(Icons.Filled.Check, null, tint = colors.primary)
            selected == null && action != null -> Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null,
                Modifier.size(20.dp), tint = colors.onSurfaceVariant)
        }
    }
}

@Composable
internal fun ToggleRow(title: String, detail: String?, checked: Boolean, enabled: Boolean, update: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp)
        .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = update)
        .padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Switch(checked, onCheckedChange = null, enabled = enabled)
    }
}

@Composable
internal fun <T> ChoiceRow(
    label: String, current: String, options: List<Pair<T, String>>, chosen: T, enabled: Boolean = true,
    choose: (T) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        ProjectRow(label, current, enabled = enabled, trailing = { Icon(Icons.Filled.ExpandMore, null) }) { open = true }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { (id, text) ->
                DropdownMenuItem(
                    text = { Text(text) },
                    modifier = Modifier.semantics { selected = id == chosen },
                    trailingIcon = { if (id == chosen) Icon(Icons.Filled.Check, null) },
                    onClick = { open = false; choose(id) },
                )
            }
        }
    }
}

@Composable
internal fun MenuItem(
    label: String,
    icon: ImageVector,
    enabled: Boolean = true,
    danger: Boolean = false,
    checked: Boolean? = null,
    action: () -> Unit,
) {
    val color = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
    DropdownMenuItem(
        text = { Text(label) },
        leadingIcon = { Icon(icon, null, Modifier.size(20.dp)) },
        trailingIcon = { if (checked == true) Icon(Icons.Filled.Check, null, Modifier.size(20.dp)) },
        modifier = Modifier.heightIn(min = 48.dp).then(if (checked == null) Modifier else Modifier.semantics { selected = checked }),
        enabled = enabled, colors = MenuDefaults.itemColors(textColor = color, leadingIconColor = color), onClick = action,
    )
}

@Composable
internal fun ProjectDialog(
    title: String,
    close: () -> Unit,
    busy: Boolean = false,
    scroll: Boolean = true,
    footer: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Dialog(onDismissRequest = { if (!busy) close() }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        BoxWithConstraints(Modifier.fillMaxSize().imePadding().padding(horizontal = 12.dp, vertical = 12.dp)
            .semantics { paneTitle = title }
            .onPreviewKeyEvent { event ->
                if (event.key == Key.Escape && event.type == KeyEventType.KeyDown) {
                    if (!busy) close()
                    true
                } else false
            },
            contentAlignment = Alignment.Center) {
            val limit = maxHeight
            val compact = maxHeight < 260.dp
            Surface(Modifier.widthIn(max = 560.dp).fillMaxWidth().heightIn(max = limit),
                shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surface,
                tonalElevation = 2.dp) {
                Column {
                    val pad = if (compact) 0.dp else 6.dp
                    Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 4.dp, top = pad, bottom = pad),
                        verticalAlignment = Alignment.CenterVertically) {
                        Text(title, Modifier.weight(1f).semantics { heading() },
                            style = if (compact) MaterialTheme.typography.titleMedium else MaterialTheme.typography.titleLarge,
                            maxLines = if (compact) 1 else 2, overflow = TextOverflow.Ellipsis)
                        PIcon(Icons.Filled.Close, "Close $title", !busy, click = close)
                    }
                    if (busy) BusyLine("Saving changes")
                    val scrolling = if (scroll) Modifier.verticalScroll(rememberScrollState()) else Modifier
                    Column(Modifier.weight(1f, fill = false).fillMaxWidth().then(scrolling)
                        .padding(start = 12.dp, end = 12.dp, bottom = 12.dp), content = content)
                    if (footer != null) Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = if (compact) 0.dp else 10.dp)) { footer() }
                }
            }
        }
    }
}

@Composable
internal fun PrimaryAction(label: String, enabled: Boolean = true, click: () -> Unit) {
    Button(onClick = click, enabled = enabled, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(label) }
}

@Composable
internal fun DecisionDialog(decision: Decision, dismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(decision.title, maxLines = 4, overflow = TextOverflow.Ellipsis) },
        text = { Text(decision.body, Modifier.verticalScroll(rememberScrollState())) },
        confirmButton = {
            TextButton(onClick = { dismiss(); decision.proceed() }) {
                Text(decision.accept, color = if (decision.destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
            }
        },
        dismissButton = { TextButton(onClick = dismiss) { Text(decision.cancel) } },
    )
}

internal fun <T> LazyListScope.groupRows(
    prefix: String,
    rows: List<T>,
    key: (T) -> String,
    content: @Composable (T) -> Unit,
) {
    items(rows, key = { row -> prefix + key(row) }) { row -> content(row) }
}

internal fun Modifier.rowClick(open: () -> Unit, more: () -> Unit): Modifier =
    combinedClickable(role = Role.Button, onClick = open, onLongClickLabel = "Show actions", onLongClick = more)

internal fun shortTime(millis: Long?): String {
    if (millis == null) return ""
    val day = Calendar.getInstance()
    val then = Calendar.getInstance().apply { timeInMillis = millis }
    fun sameDay() = day.get(Calendar.YEAR) == then.get(Calendar.YEAR) &&
        day.get(Calendar.DAY_OF_YEAR) == then.get(Calendar.DAY_OF_YEAR)
    if (sameDay()) return DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(millis))
    day.add(Calendar.DATE, -1)
    if (sameDay()) return "Yesterday"
    repeat(5) {
        day.add(Calendar.DATE, -1)
        if (sameDay()) return java.text.SimpleDateFormat("EEE", java.util.Locale.getDefault()).format(Date(millis))
    }
    return DateFormat.getDateInstance(DateFormat.SHORT).format(Date(millis))
}
