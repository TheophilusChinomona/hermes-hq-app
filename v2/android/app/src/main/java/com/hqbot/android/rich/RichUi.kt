package com.hqbot.android.rich

import android.view.KeyEvent as AKey
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.SaveAlt
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

@Composable
internal fun RichIcon(icon: ImageVector, label: String, enabled: Boolean = true, action: () -> Unit) {
    IconButton(onClick = action, enabled = enabled, modifier = Modifier.size(48.dp)) {
        Icon(icon, contentDescription = label, modifier = Modifier.size(21.dp))
    }
}

@Composable
internal fun RichDialog(
    title: String, back: () -> Unit, maximumWidth: Dp = 960.dp,
    shortcut: (AKey) -> Boolean = { false },
    content: @Composable ColumnScope.() -> Unit,
) {
    Dialog(onDismissRequest = back, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding().imePadding(), contentAlignment = Alignment.Center) {
            val inset = this.maxWidth >= 600.dp && maxHeight >= 480.dp
            val cap = if (inset) maximumWidth else this.maxWidth
            Surface(
                modifier = Modifier.padding(if (inset) 22.dp else 0.dp)
                    .sizeIn(maxWidth = cap, maxHeight = 900.dp).fillMaxSize()
                    .semantics { paneTitle = title }
                    .onPreviewKeyEvent { event ->
                        val key = event.nativeKeyEvent
                        when {
                            key.action != AKey.ACTION_DOWN -> false
                            key.keyCode == AKey.KEYCODE_ESCAPE -> { if (key.repeatCount == 0) back(); true }
                            else -> shortcut(key)
                        }
                    },
                shape = if (inset) RoundedCornerShape(20.dp) else RectangleShape,
                color = MaterialTheme.colorScheme.surface,
                contentColor = MaterialTheme.colorScheme.onSurface,
            ) { Column(content = content) }
        }
    }
}

@Composable
internal fun RichTopBar(
    title: String, back: () -> Unit, subtitle: String? = null,
    actions: @Composable RowScope.() -> Unit = {},
) {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        RichIcon(Icons.AutoMirrored.Outlined.ArrowBack, "Back", action = back)
        Column(Modifier.weight(1f).padding(horizontal = 4.dp, vertical = 5.dp)) {
            Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        actions()
    }
}

@Composable
internal fun Notice(message: String) {
    if (message.isNotBlank()) Text(message, Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }
        .padding(horizontal = 16.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall)
}

@Composable
internal fun RichCard(content: @Composable ColumnScope.() -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.fillMaxWidth().padding(vertical = 4.dp), shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, colors.outlineVariant), color = colors.surface, contentColor = colors.onSurface,
    ) { Column(content = content) }
}

@Composable
internal fun DefinitionText(text: String, modifier: Modifier = Modifier, selectable: Boolean = true) {
    LazyColumn(modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp)) {
        items(if (text.isEmpty()) 0 else 1 + (text.length - 1) / 2_048) { i ->
            val part = remember(i, text) { sourceChunk(text, i) }
            val draw: @Composable () -> Unit = {
                Text(part, Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace)
            }
            if (selectable) SelectionContainer(content = draw) else draw()
        }
    }
}

@Composable
internal fun SourceCard(source: String, title: String) {
    var open by remember(source) { mutableStateOf(false) }
    RichCard {
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            TextButton(onClick = { open = true }) { Text("View source") }
        }
        HorizontalDivider()
        SelectionContainer {
            Text(remember(source) { sourceChunk(source, 0) }, Modifier.fillMaxWidth().padding(12.dp),
                fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall,
                maxLines = 9, overflow = TextOverflow.Ellipsis)
        }
    }
    if (open) RichDialog(title, { open = false }) {
        val transfers = rememberRichTransfers()
        RichTopBar(title, { open = false }) {
            RichIcon(Icons.Outlined.ContentCopy, "Copy source", !transfers.busy) { transfers.copy(source, title) }
            RichIcon(Icons.Outlined.SaveAlt, "Save source", !transfers.busy) { transfers.saveText(source, "source.txt", "text/plain") }
        }
        HorizontalDivider()
        DefinitionText(source, Modifier.weight(1f))
        Notice(transfers.notice)
    }
}

@Composable
internal fun ActionStrip(content: @Composable RowScope.() -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), content = content)
}
