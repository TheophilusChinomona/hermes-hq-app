package com.hqbot.android.sessioninfo

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import kotlinx.coroutines.delay
import java.util.Locale

private const val SheetTitle = "Session Info"

@Composable
fun SessionInfoSheet(
    facts: SessionFacts,
    current: () -> Boolean,
    onCopy: (String) -> Boolean,
    onClose: () -> Unit,
) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val resumed = lifecycle.currentStateAsState().value == Lifecycle.State.RESUMED
    val now = cacheClock(facts.usage?.cacheDeadlineMillis(), resumed)
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val rows = SessionInfoRows.rows(facts, nowMillis = now, locale = locale)
    val latestRows by rememberUpdatedState(rows)
    val latestCurrent by rememberUpdatedState(current)
    val latestLive by rememberUpdatedState(facts.live)
    val latestCopy by rememberUpdatedState(onCopy)
    val copy = remember(lifecycle, facts.gateway, facts.profile, facts.sessionId) {
        SessionInfoCopy(
            rows = { latestRows },
            current = { latestCurrent() },
            live = { latestLive && lifecycle.currentState == Lifecycle.State.RESUMED },
            onCopy = { latestCopy(it) },
        )
    }
    DisposableEffect(copy) { onDispose { copy.close() } }

    var closed by remember { mutableStateOf(false) }
    if (closed) return
    val close = {
        if (!closed) {
            copy.close()
            closed = true
            onClose()
        }
    }
    val enabled = rows.isNotEmpty() && resumed && facts.live && current()
    var feedback by remember(copy) { mutableStateOf<CopyFeedback?>(null) }
    val report: (Boolean?) -> Unit = { result -> if (result != null) feedback = CopyFeedback(result) }
    LaunchedEffect(feedback) {
        if (feedback != null) {
            delay(2_500)
            feedback = null
        }
    }

    // Use the system dialog transition. The list, bars and copy feedback update without motion.
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        BoxWithConstraints(
            Modifier.safeDrawingPadding().padding(12.dp).widthIn(max = 560.dp).fillMaxWidth()
        ) {
            val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
            val stacked = maxWidth < 308.dp * scale || scale >= 1.35f
            val short = maxHeight < 280.dp * scale
            Surface(
                modifier = Modifier.fillMaxWidth().testTag("session.info")
                    .semantics { paneTitle = SheetTitle }
                    .onPreviewKeyEvent { event ->
                        if (event.key != Key.Escape) return@onPreviewKeyEvent false
                        if (event.type == KeyEventType.KeyUp) close()
                        true
                    },
                shape = MaterialTheme.shapes.extraLarge,
                color = MaterialTheme.colorScheme.surface,
            ) {
                Column {
                    if (!short) SheetHeader(close)
                    // In a short window all controls share the scroll, leaving room for the facts.
                    Column(
                        Modifier.weight(1f, fill = false).fillMaxWidth()
                            .verticalScroll(rememberScrollState())
                    ) {
                        if (short) SheetHeader(close)
                        Text(
                            SessionInfoRows.title(facts),
                            modifier = Modifier.padding(start = 24.dp, end = 24.dp, top = 4.dp, bottom = 12.dp)
                                .semantics { heading() },
                            style = MaterialTheme.typography.titleMedium,
                        )
                        if (rows.isEmpty()) {
                            Text(
                                "No session details are available yet.",
                                modifier = Modifier.padding(horizontal = 24.dp, vertical = 12.dp),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        } else {
                            // A selection toolbar belongs to the chat that created it.
                            key(copy, enabled) {
                                SelectionCopy(onSelect = { report(copy.selection(it)) }) {
                                    FactList(rows, stacked, enabled) { report(copy.id()) }
                                }
                            }
                        }
                        if (short) CopyAction(enabled, feedback) { report(copy.all()) }
                    }
                    if (!short) CopyAction(enabled, feedback) { report(copy.all()) }
                }
            }
        }
    }
}

/** Wake only at the next visible minute change or the instant the cache goes cold. */
@Composable
private fun cacheClock(deadline: Long?, resumed: Boolean): Long {
    var now by remember(deadline, resumed) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(deadline, resumed) {
        if (deadline == null || !resumed) return@LaunchedEffect
        while (now < deadline) {
            val remaining = deadline - now
            delay(if (remaining < 60_000L) remaining else remaining % 60_000L + 1L)
            now = System.currentTimeMillis()
        }
    }
    return now
}

@Composable
private fun SheetHeader(close: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = 8.dp, top = 8.dp, bottom = 8.dp, end = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = close, modifier = Modifier.size(48.dp).testTag("session.info.back")) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back to chat")
        }
        Text(
            SheetTitle, modifier = Modifier.padding(start = 8.dp).semantics { heading() },
            style = MaterialTheme.typography.titleLarge,
        )
    }
}

@Composable
private fun FactList(rows: List<SessionInfoRow>, stacked: Boolean, enabled: Boolean, copyId: () -> Unit) {
    Surface(
        modifier = Modifier.padding(horizontal = 12.dp).fillMaxWidth(),
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = MaterialTheme.shapes.large,
    ) {
        Column {
            rows.forEachIndexed { index, row ->
                key(row.identifier) {
                    if (index > 0) {
                        HorizontalDivider(
                            modifier = Modifier.padding(horizontal = 12.dp),
                            color = MaterialTheme.colorScheme.outlineVariant,
                        )
                    }
                    val action = if (row.copiesValue) {
                        Modifier.testTag("session.info.id").clickable(
                            enabled = enabled, role = Role.Button,
                            onClickLabel = "Copy session ID", onClick = copyId,
                        )
                    } else {
                        Modifier.testTag(row.identifier).semantics(mergeDescendants = true) {}
                    }
                    Column(
                        modifier = action.fillMaxWidth().heightIn(min = 48.dp).padding(12.dp)
                    ) {
                        if (stacked || row.mono) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(row.label, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                                if (row.copiesValue) {
                                    Icon(
                                        Icons.Outlined.ContentCopy, contentDescription = null,
                                        modifier = Modifier.size(20.dp),
                                        tint = if (enabled) MaterialTheme.colorScheme.primary
                                        else MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                            Spacer(Modifier.height(4.dp))
                            FactValue(row, TextAlign.Start, enabled)
                        } else {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(row.label, Modifier.weight(0.4f), style = MaterialTheme.typography.titleSmall)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(0.6f)) { FactValue(row, TextAlign.End, enabled) }
                            }
                        }
                        row.bar?.let { fraction ->
                            Spacer(Modifier.height(8.dp))
                            // The percentage already appears as accessible text in the same row.
                            LinearProgressIndicator(
                                progress = { fraction.toFloat() },
                                modifier = Modifier.fillMaxWidth().clearAndSetSemantics {},
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FactValue(row: SessionInfoRow, alignment: TextAlign, enabled: Boolean) {
    Selectable(row.value, enabled) {
        Text(
            row.value, modifier = Modifier.fillMaxWidth(), textAlign = alignment,
            style = if (row.mono) MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace)
            else MaterialTheme.typography.bodyLarge,
        )
    }
    row.note?.let { note ->
        Spacer(Modifier.height(2.dp))
        Selectable(note, enabled) {
            Text(
                note, modifier = Modifier.fillMaxWidth(), textAlign = alignment,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

@Composable
private fun Selectable(value: String, enabled: Boolean, content: @Composable () -> Unit) {
    if (enabled) {
        key(value) { SelectionContainer(content = content) }
    } else {
        content()
    }
}

private class CopyFeedback(val copied: Boolean)

@Composable
private fun CopyAction(enabled: Boolean, feedback: CopyFeedback?, copy: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (enabled && feedback != null) {
            Text(
                if (feedback.copied) "Copied" else "Couldn’t copy. Try again.",
                modifier = Modifier.padding(bottom = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
                color = if (feedback.copied) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        FilledTonalButton(
            onClick = copy, enabled = enabled,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("session.info.copy"),
        ) {
            Icon(Icons.Outlined.ContentCopy, contentDescription = null, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
            Text("Copy Session Info", textAlign = TextAlign.Center)
        }
    }
}
