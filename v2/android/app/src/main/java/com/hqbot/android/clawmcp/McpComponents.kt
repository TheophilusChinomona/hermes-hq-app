package com.hqbot.android.clawmcp

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp

internal val mcpInsets = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp)

internal fun McpOwner.scopeLabel(): String {
    val gateway = when {
        demo -> "Sample gateway"
        account.length <= 28 && '.' !in account && mcpId(account) != null -> "Gateway $account"
        else -> "Current gateway"
    }
    return "$gateway · Profile $profile"
}

@Composable
internal fun McpHeading(label: String) {
    Text(label, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
}

@Composable
internal fun McpNote(text: String, error: Boolean = false, announce: Boolean = false) {
    Text(text, Modifier.semantics { if (announce) liveRegion = LiveRegionMode.Polite },
        style = MaterialTheme.typography.bodyMedium,
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun McpHeader(
    title: String, subtitle: String, back: (() -> Unit)? = null,
    refresh: (() -> Unit)? = null, enabled: Boolean = true,
) {
    val first = remember { FocusRequester() }
    val keyboard = LocalInputModeManager.current.inputMode == InputMode.Keyboard
    LaunchedEffect(title) {
        if (keyboard && back != null) first.requestFocus()
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        if (back != null) {
            IconButton(onClick = back, modifier = Modifier.size(48.dp).focusRequester(first)) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
            }
        }
        Column(Modifier.weight(1f)) {
            McpHeading(title)
            McpNote(subtitle)
        }
        if (refresh != null) {
            IconButton(onClick = refresh, enabled = enabled,
                modifier = Modifier.size(48.dp).testTag("mcp.refresh")) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh MCP settings")
            }
        }
    }
}

@Composable
internal fun McpPanel(title: String, content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            McpHeading(title)
            content()
        }
    }
}

@Composable
internal fun McpFact(label: String, value: String?) {
    if (value == null) return
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
internal fun McpRow(
    title: String,
    note: String,
    tag: String,
    icon: ImageVector,
    chosen: Boolean = false,
    enabled: Boolean = true,
    restore: Boolean = false,
    restored: () -> Unit = {},
    open: () -> Unit,
) {
    val focus = remember { FocusRequester() }
    val keyboard = LocalInputModeManager.current.inputMode == InputMode.Keyboard
    LaunchedEffect(restore, enabled) {
        if (restore && enabled) {
            if (keyboard) focus.requestFocus()
            restored()
        }
    }
    val colors = MaterialTheme.colorScheme
    Surface(shape = RoundedCornerShape(14.dp),
        color = if (chosen) colors.secondaryContainer else colors.surfaceContainer) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).focusRequester(focus).testTag(tag)
                .semantics { if (chosen) selected = true }
                .clickable(enabled = enabled, role = Role.Button, onClick = open).padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, contentDescription = null, tint = colors.primary)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(title, style = MaterialTheme.typography.titleSmall)
                McpNote(note)
            }
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = colors.onSurfaceVariant)
        }
    }
}

@Composable
internal fun McpSearch(
    label: String, tag: String, value: String, update: (String) -> Unit,
    focusRequested: Boolean = false, focused: () -> Unit = {}, enabled: Boolean = true,
    submit: () -> Unit,
) {
    val focus = remember { FocusRequester() }
    val manager = LocalFocusManager.current
    LaunchedEffect(focusRequested, enabled) {
        if (focusRequested && enabled) {
            focus.requestFocus()
            focused()
        }
    }
    OutlinedTextField(
        value, { if (it.length <= 96) update(it) },
        modifier = Modifier.fillMaxWidth().testTag(tag).focusRequester(focus),
        enabled = enabled, singleLine = true, label = { Text(label) },
        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
        trailingIcon = {
            if (value.isNotEmpty()) {
                IconButton(onClick = { update("") }, enabled = enabled, modifier = Modifier.size(48.dp)) {
                    Icon(Icons.Default.Clear, contentDescription = "Clear search")
                }
            }
        },
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { manager.clearFocus(); submit() }),
    )
}

@Composable
internal fun McpFeedback(view: McpView, refresh: () -> Unit) {
    val work = view.work
    val notice = view.notice
    if (work != null) {
        McpNote(work.label, announce = true)
        if (view.pending != null) McpNote("Leaving now may interrupt verification. The gateway may already have saved this change.")
    } else if (notice != null) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            McpNote(notice.text, error = notice.problem, announce = true)
            view.pending?.let { McpFact("Awaiting verification", "${it.title} · ${it.oldValue} → ${it.newValue}") }
            if (view.stale && view.config != null) McpNote("Showing the last reading.")
            if (view.stale || notice == McpNotice.Discovery) {
                OutlinedButton(onClick = refresh, modifier = Modifier.heightIn(min = 48.dp).testTag("mcp.recover")) {
                    Text(if (view.pending != null) "Check saved settings" else "Refresh")
                }
            }
        }
    }
}
