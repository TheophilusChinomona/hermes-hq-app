package com.hqbot.android.clawchannels

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp

@Composable
internal fun ChannelHeading(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
}

@Composable
internal fun ChannelNote(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun ChannelGroup(content: @Composable ColumnScope.() -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
    }
}

@Composable
internal fun ChannelRefresh(enabled: Boolean, refresh: () -> Unit, settings: Boolean = false) {
    val tag = if (settings) "channels.configuration.refresh" else "channels.refresh"
    IconButton(onClick = refresh, enabled = enabled, modifier = Modifier.size(48.dp).testTag(tag)) {
        Icon(Icons.Default.Refresh, if (settings) "Refresh configuration" else "Refresh status without contacting providers")
    }
}

@Composable
internal fun ChannelFeedback(view: ChannelView, retry: () -> Unit) {
    val notice = view.notice
    val snapshot = view.snapshot
    val progress = view.work
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (progress != null) {
            Text(progress.text, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary)
        } else if (notice != null) {
            val stale = if (view.stale && snapshot != null) " Showing the previous status." else ""
            Text(notice.text + stale, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyMedium,
                color = if (notice.error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
            if (view.stale || notice == ChannelNotice.Settings || notice == ChannelNotice.Access) {
                TextButton(onClick = retry, modifier = Modifier.heightIn(min = 48.dp)) {
                    Text(if (view.inspecting) "Retry configuration" else "Retry status")
                }
            }
        }
        if (!view.inspecting && snapshot != null) {
            if (snapshot.partial || snapshot.warnings > 0 || snapshot.channels.any { it.incomplete }) {
                ChannelNote("Some details are unavailable or have warnings. Refresh status to check again.")
            }
            if (view.selection == null) {
                for (issue in snapshot.issues) ChannelNote("${issue.title}. ${issue.recovery}")
            }
        }
    }
}

@Composable
internal fun ChannelChoice(
    title: String,
    note: String,
    modifier: Modifier = Modifier,
    chosen: Boolean = false,
    enabled: Boolean = true,
    badge: String? = null,
    warning: Boolean = false,
    restore: Boolean = false,
    returned: () -> Unit = {},
    open: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val requester = remember { FocusRequester() }
    val input = LocalInputModeManager.current
    LaunchedEffect(restore, enabled) {
        if (restore && enabled) {
            if (input.inputMode == InputMode.Keyboard) requester.requestFocus()
            returned()
        }
    }
    Surface(
        modifier = modifier.fillMaxWidth().focusRequester(requester)
            .semantics { selected = chosen }
            .clickable(enabled = enabled, role = Role.Button, onClick = open),
        color = if (chosen) colors.secondaryContainer else colors.surfaceContainerLow,
        contentColor = if (chosen) colors.onSecondaryContainer else colors.onSurface,
        shape = MaterialTheme.shapes.medium,
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (badge != null) {
                Surface(
                    shape = MaterialTheme.shapes.small, color = colors.primaryContainer,
                    contentColor = colors.onPrimaryContainer, modifier = Modifier.clearAndSetSemantics { },
                ) {
                    Box(Modifier.sizeIn(minWidth = 36.dp, minHeight = 36.dp).padding(6.dp), contentAlignment = Alignment.Center) {
                        Text(badge, style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(title, style = MaterialTheme.typography.titleSmall)
                Text(note, style = MaterialTheme.typography.bodyMedium, color = when {
                    chosen -> colors.onSecondaryContainer
                    warning -> colors.error
                    else -> colors.onSurfaceVariant
                })
            }
            Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, modifier = Modifier.size(18.dp))
        }
    }
}

@Composable
internal fun CheckConnections(
    session: ReviewedChannelCheck.Session,
    view: ChannelView,
    row: ChannelRow?,
) {
    val snapshot = view.snapshot ?: return
    val owner = session.owner
    if (!owner.mayCheck || (row == null && snapshot.connected.isEmpty())) return
    if (row != null && !row.inUse && row.facts.configured == null && row.accounts.isEmpty()) return
    OutlinedButton(
        onClick = { session.review(snapshot, row) },
        enabled = view.mayReview(owner, row),
        modifier = Modifier.heightIn(min = 48.dp).testTag(if (row == null) "channels.check.all" else "channels.check.one"),
    ) {
        Text(if (row == null) "Check all channels" else "Check channel")
    }
}

private fun ChannelRow.badge() = when (id) {
    "telegram" -> "TG"
    "whatsapp" -> "WH"
    "imessage" -> "IM"
    else -> name.filter(Char::isLetter).ifEmpty { id }.take(2).uppercase()
}

@Composable
internal fun ChannelDirectory(
    session: ReviewedChannelCheck.Session,
    view: ChannelView,
    list: LazyListState,
    query: String,
    changeQuery: (String) -> Unit,
    searchFocus: FocusRequester,
    focused: (Boolean) -> Unit,
    refresh: () -> Unit,
    returnTo: String?,
    returned: () -> Unit,
    select: (ChannelRow) -> Unit,
) {
    val owner = session.owner
    val focus = LocalFocusManager.current
    val snapshot = view.snapshot
    val matches = snapshot?.channels.orEmpty().filter { it.matches(query.trim()) }
    val connected = matches.filter { it.inUse }
    val available = matches.filterNot { it.inUse }

    fun LazyListScope.section(title: String, rows: List<ChannelRow>) {
        if (rows.isEmpty()) return
        item(key = title) { ChannelHeading("$title (${rows.size})", Modifier.padding(top = 8.dp)) }
        items(rows, key = { "channel-" + it.id }) { row ->
            val detail = buildList {
                add(row.state)
                if (row.accounts.isNotEmpty()) add(if (row.accounts.size == 1) "1 account" else "${row.accounts.size} accounts")
                if (row.incomplete) add("Incomplete")
            }.joinToString(" · ")
            ChannelChoice(
                row.name, detail, Modifier.testTag("channels.row.${row.id}"),
                chosen = view.channel === row, enabled = view.interactive, badge = row.badge(),
                warning = row.needsAttention, restore = view.atRoot && returnTo == row.id, returned = returned,
            ) { select(row) }
        }
    }
    LazyColumn(
        state = list, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item(key = "summary") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        ChannelHeading(owner.gatewayName)
                        ChannelNote("Agent · ${owner.agentName}")
                    }
                    if (view.selection == null) ChannelRefresh(view.interactive, refresh)
                }
                if (owner.sample) ChannelNote("Fictional channels · Offline demo")
                when {
                    owner.readOnly -> ChannelNote("Read-only gateway. You can refresh status.")
                    !owner.mayCheck -> ChannelNote("Browsing only. Connection checks require write access and a verified agent.")
                }
                if (view.atRoot || view.review != null) ChannelFeedback(view, refresh)
            }
        }
        if (snapshot == null) return@LazyColumn
        if (snapshot.channels.isEmpty()) {
            item { ChannelNote("No channels were reported. Check the gateway’s channel setup, then refresh status.") }
            return@LazyColumn
        }
        item(key = "search") {
            OutlinedTextField(
                value = query, onValueChange = changeQuery, singleLine = true, enabled = view.review == null,
                modifier = Modifier.fillMaxWidth().focusRequester(searchFocus).onFocusChanged { focused(it.isFocused) },
                label = { Text("Search channels") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                trailingIcon = if (query.isEmpty()) null else {
                    { IconButton(onClick = { changeQuery("") }) { Icon(Icons.Default.Clear, "Clear search") } }
                },
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
            )
        }
        if (view.selection == null && query.isBlank() && snapshot.connected.isNotEmpty() && owner.mayCheck) {
            item {
                CheckConnections(session, view, null)
                if (!snapshot.canCheckAll) ChannelNote("Refresh for a complete list before checking all channels.")
            }
        }
        if (matches.isEmpty()) {
            item {
                ChannelGroup {
                    ChannelHeading("No matching channels")
                    TextButton(onClick = { changeQuery("") }) { Text("Clear search") }
                }
            }
        } else if (connected.isEmpty() && query.isBlank()) {
            item { ChannelNote("No connected channels were reported.") }
        }
        section("Connected channels", connected)
        section("Available channels", available)
    }
}
