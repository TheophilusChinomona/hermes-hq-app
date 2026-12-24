package com.hqbot.android.groups

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

internal fun groupTime(millis: Long, full: Boolean = false): String {
    if (millis <= 0) return ""
    val local = Instant.ofEpochMilli(millis).atZone(ZoneId.systemDefault())
    val format = when {
        full -> DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT)
        local.toLocalDate() == LocalDate.now() -> DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)
        else -> DateTimeFormatter.ofPattern("MMM d")
    }
    return local.format(format)
}

@Composable
internal fun GroupIcon(
    icon: ImageVector, label: String, enabled: Boolean = true, tag: String = "", onClick: () -> Unit,
) {
    IconButton(onClick = onClick, enabled = enabled,
        modifier = (if (tag.isEmpty()) Modifier else Modifier.testTag(tag)).sizeIn(minWidth = 48.dp, minHeight = 48.dp)) {
        Icon(icon, contentDescription = label, modifier = Modifier.size(22.dp))
    }
}

@Composable
internal fun Detail(text: String, lines: Int = Int.MAX_VALUE, danger: Boolean = false, modifier: Modifier = Modifier) {
    if (text.isNotBlank()) Text(text, modifier, style = MaterialTheme.typography.bodySmall,
        maxLines = lines, overflow = TextOverflow.Ellipsis,
        color = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun Caption(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold)
}

@Composable
internal fun GroupBox(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Surface(modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = .45f))) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

@Composable
internal fun GroupRow(
    label: String, detail: String = "", icon: ImageVector? = null, enabled: Boolean = true,
    danger: Boolean = false, action: (() -> Unit)? = null, trailing: (@Composable () -> Unit)? = null,
) {
    val modifier = if (action != null) Modifier.clickable(enabled = enabled, onClick = action) else Modifier
    Row(modifier.fillMaxWidth().heightIn(min = 48.dp).padding(vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        val color = when {
            !enabled -> MaterialTheme.colorScheme.onSurfaceVariant
            danger -> MaterialTheme.colorScheme.error
            else -> MaterialTheme.colorScheme.onSurface
        }
        if (icon != null) Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(21.dp))
        Column(Modifier.weight(1f)) {
            Text(label, color = color, style = MaterialTheme.typography.bodyLarge)
            Detail(detail)
        }
        if (trailing != null) trailing()
        else if (action != null) Icon(Icons.Outlined.ChevronRight, contentDescription = null, tint = color)
    }
}

@Composable
internal fun Initial(seat: Seat, modifier: Modifier = Modifier, large: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    val (bg, fg) = when (Math.floorMod(seat.id.hashCode(), 3)) {
        0 -> colors.primaryContainer to colors.onPrimaryContainer
        1 -> colors.secondaryContainer to colors.onSecondaryContainer
        else -> colors.tertiaryContainer to colors.onTertiaryContainer
    }
    val letter = seat.label.trim().let { if (it.isEmpty()) "?" else it.substring(0, it.offsetByCodePoints(0, 1)).uppercase() }
    Surface(modifier.size(if (large) 40.dp else 30.dp), color = bg, contentColor = fg,
        shape = CircleShape, border = BorderStroke(1.dp, colors.surface)) {
        Box(contentAlignment = Alignment.Center) {
            Text(letter, style = if (large) MaterialTheme.typography.titleMedium else MaterialTheme.typography.labelLarge,
                maxLines = 1, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
internal fun GroupPortrait(room: GroupRoom) {
    if (room.picture != null) {
        val photo = rememberGroupImage(room.picture)
        if (photo != null) {
            RoomPhoto(photo)
            return
        }
    }
    Box(Modifier.size(46.dp), contentAlignment = Alignment.Center) {
        if (room.members.isEmpty()) Icon(Icons.Outlined.Groups, contentDescription = null)
        room.members.take(2).forEachIndexed { i, s ->
            Initial(s, Modifier.align(if (i == 0) Alignment.TopStart else Alignment.BottomEnd))
        }
    }
}

@Composable
internal fun GroupBar(
    title: String, subtitle: String, back: String, enabled: Boolean = true,
    onBack: () -> Unit, onTitle: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {},
) {
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
        GroupIcon(Icons.AutoMirrored.Outlined.ArrowBack, back, enabled, onClick = onBack)
        val touch = if (onTitle != null) Modifier.clickable(enabled = enabled, onClickLabel = "Group info", onClick = onTitle) else Modifier
        Column(Modifier.weight(1f).then(touch).heightIn(min = 48.dp), verticalArrangement = Arrangement.Center) {
            Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Detail(subtitle, 1)
        }
        actions()
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = .6f))
}

@Composable
internal fun StatusLine(h: GroupHub) {
    val error = h.issue.isNotBlank()
    val message = h.issue.ifBlank { h.notice }
    if (message.isBlank()) return
    Surface(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
        color = if (error) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer) {
        Row(Modifier.padding(start = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(message, Modifier.weight(1f).padding(vertical = 8.dp), style = MaterialTheme.typography.bodyMedium,
                color = if (error) MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.onSecondaryContainer)
            if (error) GroupIcon(Icons.Outlined.Refresh, "Refresh group", !h.busy && !h.reading) { h.refresh() }
            if (!h.stale) GroupIcon(Icons.Outlined.Close, "Dismiss notice") { h.issue = ""; h.notice = "" }
        }
    }
}

@Composable
internal fun GroupEmpty(title: String, help: String, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        Detail(help)
    }
}

@Composable
internal fun GroupSearch(value: String, label: String, modifier: Modifier = Modifier, change: (String) -> Unit) {
    OutlinedTextField(value, change, modifier.fillMaxWidth(), singleLine = true, label = { Text(label) },
        shape = RoundedCornerShape(16.dp), leadingIcon = { Icon(Icons.Outlined.Search, null) },
        trailingIcon = {
            if (value.isNotEmpty()) GroupIcon(Icons.Outlined.Close, "Clear search") { change("") }
        })
}

@Composable
internal fun GroupForm(
    h: GroupHub, title: String, submit: String, enabled: Boolean = true, dirty: Boolean = false,
    danger: Boolean = false, tag: String = "", cancel: String = "Cancel", localOnly: Boolean = false, secure: Boolean = false,
    onSubmit: () -> Unit,
    body: @Composable ColumnScope.() -> Unit,
) {
    var discard by remember { mutableStateOf(false) }
    fun leave() {
        if (!h.busy) {
            if (dirty) discard = true else h.dismiss()
        }
    }
    Dialog(onDismissRequest = ::leave, properties = DialogProperties(usePlatformDefaultWidth = false,
        securePolicy = if (secure && !h.demo) SecureFlagPolicy.SecureOn else SecureFlagPolicy.Inherit)) {
        Surface(Modifier.imePadding().padding(12.dp).widthIn(max = 520.dp).fillMaxWidth().heightIn(max = 740.dp)
            .onPreviewKeyEvent {
                if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) { leave(); true } else false
            }, shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh) {
            Column(Modifier.padding(horizontal = 18.dp, vertical = 12.dp)) {
                Text(title, Modifier.semantics { heading() }.padding(vertical = 6.dp), maxLines = 2,
                    overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleLarge)
                Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(vertical = 6.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    body()
                    if (!localOnly && h.stale && h.foreground) {
                        if (h.reading) Detail("Checking the group…")
                        else TextButton(onClick = { h.refresh() }) { Text("Refresh group") }
                    }
                    if (h.issue.isNotBlank()) Detail(h.issue, danger = true,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                }
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                    TextButton(onClick = ::leave, enabled = !h.busy) { Text(cancel) }
                    Button(onClick = onSubmit, enabled = enabled && (h.usable || localOnly && !h.busy && h.foreground),
                        modifier = (if (tag.isNotBlank()) Modifier.testTag(tag) else Modifier).weight(1f, fill = false),
                        colors = if (danger) ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error,
                            contentColor = MaterialTheme.colorScheme.onError) else ButtonDefaults.buttonColors()) {
                        Text(if (h.busy) "Working…" else submit, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
    if (discard) AlertDialog(onDismissRequest = { discard = false },
        title = { Text("Discard changes?") },
        confirmButton = { TextButton(onClick = { discard = false; h.dismiss() }) { Text("Discard changes") } },
        dismissButton = { TextButton(onClick = { discard = false }) { Text("Keep editing") } })
}
