package com.hqbot.android.agenda

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

@Composable
internal fun agendaFocus(request: Boolean): Modifier {
    val focus = remember { FocusRequester() }
    val input = LocalInputModeManager.current
    LaunchedEffect(Unit) {
        if (request && input.inputMode == InputMode.Keyboard) focus.requestFocus()
    }
    return Modifier.focusRequester(focus)
}

@Composable
internal fun AgendaFrame(
    title: String,
    demo: Boolean,
    backLabel: String,
    back: () -> Unit,
    focusBack: Boolean,
    scroll: ScrollState,
    content: @Composable (wide: Boolean) -> Unit,
) {
    BackHandler(onBack = back)
    BoxWithConstraints(
        Modifier.fillMaxWidth().navigationBarsPadding().imePadding().testTag("agenda_picker")
            .semantics { paneTitle = title }
            .onPreviewKeyEvent {
                if (it.key != Key.Escape) false
                else {
                    if (it.type == KeyEventType.KeyUp) back()
                    true
                }
            },
        contentAlignment = Alignment.TopCenter,
    ) {
        val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
        val compact = maxHeight < (280 * scale).dp || maxWidth < (250 * scale).dp
        val wide = minOf(maxWidth, 680.dp) >= (560 * scale).dp
        Column(
            Modifier.widthIn(max = 680.dp).fillMaxWidth().heightIn(max = 900.dp)
                .then(if (compact) Modifier.verticalScroll(scroll) else Modifier)
        ) {
            Row(
                Modifier.fillMaxWidth().padding(start = 4.dp, end = 16.dp, top = 4.dp, bottom = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(
                    onClick = back,
                    modifier = agendaFocus(focusBack).testTag("agenda_back"),
                ) {
                    Icon(Icons.AutoMirrored.Outlined.ArrowBack, backLabel)
                }
                Column(Modifier.weight(1f)) {
                    Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                    if (demo) Text(
                        "Demo · Five-Bot studio", Modifier.testTag("agenda_demo"),
                        style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
            Column(
                Modifier.fillMaxWidth().then(if (compact) Modifier else Modifier.verticalScroll(scroll))
                    .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) { content(wide) }
        }
    }
}

@Composable
internal fun AgendaColumns(wide: Boolean, first: @Composable () -> Unit, second: @Composable () -> Unit) {
    if (wide) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(12.dp)) { first() }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(12.dp)) { second() }
        }
    } else {
        first()
        second()
    }
}

@Composable
internal fun AgendaGroup(content: @Composable () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        contentColor = MaterialTheme.colorScheme.onSurface,
    ) { Column { content() } }
}

@Composable
internal fun AgendaHint(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun AgendaProblem(message: String, tag: String) {
    Surface(
        modifier = Modifier.fillMaxWidth().testTag(tag).semantics { liveRegion = LiveRegionMode.Polite },
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.errorContainer,
        contentColor = MaterialTheme.colorScheme.onErrorContainer,
    ) {
        Text(message, Modifier.padding(12.dp), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun AgendaAction(label: String, tag: String, primary: Boolean = false, onClick: () -> Unit) {
    val modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag(tag)
    val shape = RoundedCornerShape(12.dp)
    if (primary) {
        Button(onClick = onClick, modifier = modifier, shape = shape) {
            Text(label, textAlign = TextAlign.Center)
        }
    } else {
        OutlinedButton(onClick = onClick, modifier = modifier, shape = shape) {
            Text(label, textAlign = TextAlign.Center)
        }
    }
}

@Composable
internal fun AgendaField(label: String, value: String, tag: String, checked: Boolean, change: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().testTag(tag).toggleable(checked, role = Role.Switch, onValueChange = change)
            .heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(label, style = MaterialTheme.typography.titleMedium)
            AgendaHint(value)
        }
        Switch(checked = checked, onCheckedChange = null)
    }
}
