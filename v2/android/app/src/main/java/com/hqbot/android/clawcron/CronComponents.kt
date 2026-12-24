@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.clawcron

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Clear
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

internal val cronSpace = Arrangement.spacedBy(12.dp)
internal val cronInset = PaddingValues(horizontal = 16.dp, vertical = 12.dp)

@Composable
internal fun CronHeading(label: String, large: Boolean = false) {
    Text(label, modifier = Modifier.semantics { heading() },
        style = if (large) MaterialTheme.typography.titleLarge else MaterialTheme.typography.titleMedium,
        fontWeight = FontWeight.SemiBold)
}

@Composable
internal fun Hint(text: String, warn: Boolean = false) {
    Text(text, style = MaterialTheme.typography.bodyMedium,
        color = if (warn) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun Actions(content: @Composable () -> Unit) {
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)) { content() }
}

@Composable
internal fun JobCard(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (title != null) CronHeading(title)
            content()
        }
    }
}

@Composable
internal fun Fact(label: String, value: String?, mono: Boolean = false) {
    if (value.isNullOrEmpty()) return
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyLarge, fontFamily = if (mono) FontFamily.Monospace else null)
    }
}

@Composable
internal fun Badge(label: String, warn: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    Surface(
        shape = MaterialTheme.shapes.small,
        color = if (warn) colors.errorContainer else colors.secondaryContainer,
        contentColor = if (warn) colors.onErrorContainer else colors.onSecondaryContainer,
    ) {
        Text(label, modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
            style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
internal fun CronNotice(text: String, error: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
        shape = MaterialTheme.shapes.medium,
        color = if (error) colors.errorContainer else colors.secondaryContainer,
        contentColor = if (error) colors.onErrorContainer else colors.onSecondaryContainer,
    ) {
        Text(text, modifier = Modifier.padding(12.dp), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun CronFeedback(view: CronView, refresh: () -> Unit) {
    if (view.notice != null) CronNotice(view.notice, view.error)
    if (view.uncertain && view.screen != CronScreen.Jobs) {
        Hint("Go back to Jobs and refresh to check the result.")
    } else if (view.stale || view.error && view.screen != CronScreen.Editor && view.screen != CronScreen.Notes) {
        OutlinedButton(onClick = refresh, enabled = !view.busy) {
            Text(if (view.dirty) "Compare with latest" else "Refresh")
        }
    }
}

@Composable
internal fun NestedHeading(title: String, backLabel: String, back: () -> Unit, busy: Boolean,
                           refresh: (() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = back) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, backLabel) }
        Box(Modifier.weight(1f)) { CronHeading(title, large = true) }
        if (refresh != null) RefreshAction(!busy, refresh)
    }
}

@Composable
internal fun RefreshAction(enabled: Boolean, refresh: () -> Unit) {
    IconButton(onClick = refresh, enabled = enabled) { Icon(Icons.Outlined.Refresh, "Refresh jobs") }
}

@Composable
internal fun JobLink(
    label: String,
    enabled: Boolean,
    open: () -> Unit,
    modifier: Modifier = Modifier,
    highlighted: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = if (highlighted) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Row(modifier.fillMaxWidth().heightIn(min = 56.dp).semantics { selected = highlighted }
            .clickable(enabled = enabled, role = Role.Button, onClickLabel = label, onClick = open)
            .padding(start = 16.dp, top = 14.dp, end = 12.dp, bottom = 14.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp), content = content)
            Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = null)
        }
    }
}

@Composable
internal fun ToggleLine(
    label: String,
    checked: Boolean,
    change: (Boolean) -> Unit,
    enabled: Boolean = true,
    checkbox: Boolean = false,
    modifier: Modifier = Modifier,
) {
    Row(modifier.fillMaxWidth().heightIn(min = 48.dp)
        .toggleable(value = checked, enabled = enabled, onValueChange = change,
            role = if (checkbox) Role.Checkbox else Role.Switch),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (checkbox) Checkbox(checked = checked, onCheckedChange = null, enabled = enabled)
        Text(label, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
        if (!checkbox) Switch(checked = checked, onCheckedChange = null, enabled = enabled)
    }
}

@Composable
internal fun <T> Choice(
    title: String, picked: T, choices: List<T>, label: (T) -> String, choose: (T) -> Unit,
    enabled: Boolean = true,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { open = true }, enabled = enabled,
            modifier = Modifier.heightIn(min = 48.dp).semantics { stateDescription = "$title, ${label(picked)}" }) {
            Text(label(picked), Modifier.weight(1f, fill = false), maxLines = 3, overflow = TextOverflow.Ellipsis)
            Icon(Icons.Outlined.ArrowDropDown, null)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            choices.forEach { value ->
                DropdownMenuItem(text = { Text(label(value)) },
                    modifier = Modifier.semantics { selected = value == picked },
                    trailingIcon = if (value == picked) ({ Icon(Icons.Outlined.Check, null) }) else null,
                    onClick = { open = false; choose(value) })
            }
        }
    }
}

@Composable
internal fun CronSearch(
    title: String, text: String, change: (String) -> Unit,
    request: FocusRequester, focused: (Boolean) -> Unit, openFirst: () -> Unit,
) {
    OutlinedTextField(
        value = text, onValueChange = { change(it.take(256)) }, label = { Text(title) }, singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { openFirst() }),
        modifier = Modifier.fillMaxWidth().testTag(title).focusRequester(request).onFocusChanged { focused(it.isFocused) }
            .onPreviewKeyEvent {
                if (it.key == Key.Enter && !it.isCtrlPressed && !it.isMetaPressed && !it.isAltPressed) {
                    if (it.type == KeyEventType.KeyDown && it.nativeKeyEvent.repeatCount == 0) openFirst()
                    true
                } else false
            },
        leadingIcon = { Icon(Icons.Outlined.Search, null) },
        trailingIcon = if (text.isNotEmpty()) ({
            IconButton(onClick = { change("") }) { Icon(Icons.Outlined.Clear, "Clear search") }
        }) else null,
    )
}

@Composable
internal fun DangerButton(label: String, enabled: Boolean = true, click: () -> Unit) {
    OutlinedButton(onClick = click, enabled = enabled,
        colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error)) {
        Text(label)
    }
}
