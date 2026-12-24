package com.hqbot.android.clawmcp

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Apps
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp

@Composable
private fun ConversationChoice(browser: McpBrowser, choose: (McpChat) -> Unit) {
    var open by remember(browser) { mutableStateOf(false) }
    val chats = browser.chats
    val label = browser.chat?.label ?: "Choose a conversation"
    if (chats.isEmpty()) {
        McpNote("Open a conversation with this Bot, then refresh to find apps.")
    } else if (chats.size == 1 && browser.chat != null) {
        McpFact("Conversation", label)
    } else {
        OutlinedButton(onClick = { open = true }, shape = MaterialTheme.shapes.small,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("mcp.chat")) {
            Text(label, Modifier.weight(1f))
            Icon(Icons.Default.ArrowDropDown, contentDescription = "Choose a conversation")
        }
    }
    if (open) {
        AlertDialog(
            onDismissRequest = { open = false },
            title = { Text("Conversation") },
            text = {
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 360.dp).selectableGroup()) {
                    itemsIndexed(chats) { index, chat ->
                        val selected = chat === browser.chat
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("mcp.chat.$index")
                                .selectable(selected, role = Role.RadioButton, onClick = {
                                    open = false
                                    if (!selected) choose(chat)
                                }).padding(vertical = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = selected, onClick = null)
                            Text(chat.label, Modifier.weight(1f))
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { open = false }) { Text("Cancel") } },
        )
    }
}

internal fun McpEntry.matches(query: String) =
    title.contains(query, ignoreCase = true) || detail.contains(query, ignoreCase = true)

private fun McpGroup.summary(query: String): String {
    val visible = if (name.contains(query, ignoreCase = true)) entries else entries.filter { it.matches(query) }
    return listOfNotNull(
        visible.take(3).joinToString(", ") { it.title }.takeIf { it.isNotEmpty() },
        if (visible.size > 3) "${visible.size - 3} more" else null,
        if (settings) "App settings" else null,
    ).joinToString(" · ").ifEmpty { "No apps listed" }
}

@Composable
internal fun McpApps(
    owner: McpOwner, view: McpView, list: LazyListState,
    query: String, update: (String) -> Unit, find: Boolean, found: () -> Unit,
    returning: McpGroup?, returned: () -> Unit,
    back: () -> Unit, refresh: () -> Unit, review: (McpEdit) -> Unit,
    choose: (McpChat) -> Unit, open: (McpGroup) -> Unit,
) {
    val browser = view.browser
    val catalog = browser?.catalog
    val term = query.trim()
    val groups = remember(catalog, term) {
        catalog?.groups.orEmpty().filter { group ->
            group.name.contains(term, ignoreCase = true) || group.entries.any { it.matches(term) }
        }
    }
    val offers = catalog?.offers.orEmpty().filter { it.contains(term, ignoreCase = true) }
    LaunchedEffect(find, view.notice, view.work, browser?.chat) {
        if (find || view.work != null || view.notice != null) list.scrollToItem(0)
    }
    LazyColumn(
        Modifier.fillMaxSize().semantics { paneTitle = "MCP Apps" }, state = list,
        contentPadding = mcpInsets, verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                McpHeader("MCP Apps", owner.scopeLabel(), back, refresh, !view.busy)
                McpFeedback(view, refresh)
                if (view.ready && owner.reads(McpRead.Config)) {
                    McpPanel("Interactive apps") {
                        McpNote(when (view.config?.appsEnabled) {
                            true -> "Enabled for this gateway. You can inspect apps here without opening them."
                            false -> "Disabled for this gateway."
                            null -> "Disabled by default. No shared override is set."
                        })
                        val change = view.offer(owner, McpEdit.AppsState)
                        if (change != null) McpReviewAction(change, review)
                        else if (view.config?.appsEnabled != true) {
                            McpNote("Enabling interactive content requires a trusted setup in OpenClaw.")
                        } else owner.restriction(view.config)?.let { McpNote(it) }
                    }
                }
                if (view.ready && !owner.reads(McpRead.Discover)) {
                    McpNote("App discovery is unavailable on this connection.")
                }
                if (browser != null) {
                    McpHeading("Conversation apps")
                    ConversationChoice(browser, choose)
                    if (catalog != null) {
                        McpSearch("Search apps", "mcp.apps.search", query, update, find, found) {
                            groups.firstOrNull()?.let(open)
                        }
                        if (catalog.omitted) McpNote("Some app details couldn’t be shown safely.")
                    }
                }
            }
        }
        if (catalog != null) {
            itemsIndexed(groups) { index, group ->
                McpRow(group.name, group.summary(term), "mcp.group.$index", Icons.Default.Apps,
                    restore = returning === group, restored = returned) { open(group) }
            }
            if (offers.isNotEmpty()) {
                item {
                    McpHeading("Available to set up")
                    McpNote("Setup is managed in OpenClaw.")
                }
                items(offers) { title -> Text(title, style = MaterialTheme.typography.bodyLarge) }
            }
            if (groups.isEmpty() && offers.isEmpty()) item {
                if (term.isEmpty()) {
                    McpNote("No apps were offered for this conversation.")
                } else {
                    McpNote("No matching apps.")
                    TextButton(onClick = { update("") }) { Text("Clear search") }
                }
            }
        }
    }
}

@Composable
private fun ResourceSearch(
    owner: McpOwner, view: McpView, browser: McpBrowser, group: McpGroup,
    query: String, update: (String) -> Unit, search: (String) -> Unit,
) {
    val trimmed = query.trim()
    val valid = mcpLabel(trimmed) != null
    val submit = { if (valid && !view.busy) search(trimmed) }
    McpPanel("Resource search") {
        McpNote(if (owner.demo) "Try “Studio” to find sample resources."
            else "Search sends your words to ${group.name} through this gateway. Only resource names are shown.")
        McpSearch("Resource name", "mcp.resources.query", query, update, enabled = !view.busy, submit = submit)
        if (trimmed.isNotEmpty() && !valid) {
            McpNote("Use a short name without links or private information.", error = true)
        }
        OutlinedButton(onClick = submit, enabled = valid && !view.busy,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("mcp.resources.search")) {
            Text("Search resources")
        }
        if (view.work == McpWork.Searching) McpNote(McpWork.Searching.label, announce = true)
        if (view.notice == McpNotice.Search) McpNote(McpNotice.Search.text, error = true, announce = true)
        val result = browser.resources
        if (result != null && trimmed == browser.searched) {
            McpNote(if (result.names.isEmpty()) "No matching names to show." else "${result.names.size} matching names",
                announce = true)
            if (result.omitted) McpNote("Some resource names were hidden.")
            for (name in result.names) Text(name, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
internal fun McpAppDetails(
    owner: McpOwner, view: McpView, browser: McpBrowser, group: McpGroup,
    query: String, update: (String) -> Unit, find: Boolean, found: () -> Unit,
    resourceQuery: String, setResourceQuery: (String) -> Unit,
    back: () -> Unit, settings: () -> Unit, search: (String) -> Unit,
) {
    val list = remember { LazyListState() }
    val visible = group.entries.filter { it.matches(query.trim()) }
    LaunchedEffect(find) { if (find) list.scrollToItem(0) }
    LazyColumn(
        Modifier.fillMaxSize().semantics { paneTitle = "App details" }, state = list,
        contentPadding = mcpInsets, verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                McpHeader(group.name, browser.chat?.label ?: owner.scopeLabel(), back)
                McpNote("App actions and file views stay in OpenClaw.")
                if (group.entries.isNotEmpty()) {
                    McpSearch("Filter apps", "mcp.entries.search", query, update, find, found) {}
                }
            }
        }
        item { McpHeading("Apps in this conversation") }
        if (visible.isEmpty()) item {
            McpNote(if (query.isBlank()) "No apps were listed." else "No matching apps.")
        }
        items(visible) { entry ->
            McpPanel(entry.title) {
                McpNote(entry.detail)
                if (entry.kind == McpEntryKind.File) McpNote("Requires a file from the session workspace.")
            }
        }
        if (group.grouped && group.settings && owner.reads(McpRead.Settings)) item {
            McpPanel("App settings") {
                val details = browser.settings
                if (details != null) {
                    McpFact("Status", details.enabled?.let { if (it) "Enabled" else "Disabled" })
                    McpFact("App settings entries", details.count?.toString())
                    if (details.enabled == null && details.count == null) McpNote("No public status was reported.")
                }
                if (view.work == McpWork.Settings) McpNote(McpWork.Settings.label, announce = true)
                if (view.notice == McpNotice.Details) McpNote(McpNotice.Details.text, error = true, announce = true)
                OutlinedButton(onClick = settings, enabled = !view.busy, modifier = Modifier
                    .fillMaxWidth().heightIn(min = 48.dp).testTag("mcp.app.settings")) {
                    Text(if (details == null) "Check app settings" else "Refresh app settings")
                }
            }
        }
        if (group.grouped && owner.reads(McpRead.Mentions)) item {
            ResourceSearch(owner, view, browser, group, resourceQuery, setResourceQuery, search)
        }
    }
}
