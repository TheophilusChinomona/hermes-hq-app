package com.hqbot.android.clawmcp

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Apps
import androidx.compose.material.icons.filled.Dns
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp

internal enum class McpFilter(val label: String) {
    All("Servers"), Enabled("Enabled"), Disabled("Disabled"), Filtered("Tool filters");

    fun includes(server: McpServer): Boolean = when (this) {
        All -> true
        Enabled -> server.enabled
        Disabled -> !server.enabled
        Filtered -> server.filtered
    }
}

@Composable
private fun ServerCounts(servers: List<McpServer>, selected: McpFilter, choose: (McpFilter) -> Unit) {
    val scale = LocalDensity.current.fontScale
    BoxWithConstraints(Modifier.fillMaxWidth().selectableGroup()) {
        val columns = when {
            maxWidth >= 480.dp * scale -> 4
            maxWidth >= 220.dp * scale -> 2
            else -> 1
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (line in McpFilter.entries.chunked(columns)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (filter in line) {
                        val active = filter == selected
                        val count = servers.count(filter::includes)
                        Surface(
                            color = if (active) MaterialTheme.colorScheme.secondaryContainer
                                else MaterialTheme.colorScheme.surfaceContainer,
                            shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f),
                        ) {
                            Column(
                                Modifier.fillMaxWidth().heightIn(min = 48.dp)
                                    .testTag("mcp.filter.${filter.name}")
                                    .selectable(active, role = Role.RadioButton, onClick = { choose(filter) })
                                    .padding(horizontal = 12.dp, vertical = 8.dp),
                            ) {
                                Text(count.toString(), style = MaterialTheme.typography.titleLarge)
                                Text(filter.label, style = MaterialTheme.typography.labelLarge)
                            }
                        }
                    }
                }
            }
        }
    }
}

internal fun McpOwner.restriction(config: McpConfig?): String? = when {
    demo -> "Sample data stays in memory. Closing this page resets your changes."
    readOnly -> "This gateway is read-only."
    !reads(McpRead.Config) -> "This connection can browse apps. Server settings are unavailable."
    !writable -> "This connection allows browsing only."
    config == null -> null
    config.locked -> "The gateway has locked these settings."
    config.omitted > 0 -> "Some servers couldn’t be shown safely. Changes are unavailable for this reading."
    config.hash == null -> "The gateway didn’t supply a usable revision. Refresh before editing."
    else -> null
}

internal fun McpView.appsStatus(owner: McpOwner): String = when {
    !owner.reads(McpRead.Config) -> "Browse conversation apps"
    config?.appsEnabled == true -> if (owner.reads(McpRead.Discover)) "Enabled · Browse conversation apps" else "Enabled"
    config?.appsEnabled == false -> "Disabled"
    else -> "Disabled by default"
}

@Composable
internal fun McpDirectory(
    view: McpView, owner: McpOwner, list: LazyListState,
    query: String, setQuery: (String) -> Unit, filter: McpFilter, setFilter: (McpFilter) -> Unit,
    find: Boolean, found: () -> Unit, returning: McpTarget?, returned: () -> Unit,
    refresh: () -> Unit, select: (McpTarget) -> Unit,
) {
    val config = view.config
    val servers = config?.servers.orEmpty()
    val visible = remember(config, filter, query) { servers.filter { filter.includes(it) && it.matches(query) } }
    val canOpen = view.ready
    val showApps = config != null || !owner.reads(McpRead.Config) && owner.reads(McpRead.Discover)
    LaunchedEffect(query, filter, find) {
        if (find) list.scrollToItem(0)
    }
    LazyColumn(
        Modifier.fillMaxSize().semantics { paneTitle = "MCP servers" }, state = list,
        contentPadding = mcpInsets, verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                McpHeader("Gateway connections", owner.scopeLabel(),
                    refresh = refresh.takeIf { view.target == null }, enabled = !view.busy)
                if (view.target == null) McpFeedback(view, refresh)
                if (!view.busy) owner.restriction(config)?.let { McpNote(it) }
                if (servers.isNotEmpty()) {
                    ServerCounts(servers, filter, setFilter)
                    McpSearch("Search servers", "mcp.search", query, setQuery, find, found) {
                        if (canOpen) visible.firstOrNull()?.let { select(McpTarget.Server(it.name)) }
                    }
                }
            }
        }
        if (showApps) item {
            McpRow("MCP Apps", view.appsStatus(owner), "mcp.apps", Icons.Default.Apps,
                chosen = view.target == McpTarget.Apps, enabled = canOpen,
                restore = returning == McpTarget.Apps, restored = returned) { select(McpTarget.Apps) }
        }
        if (config != null) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    McpHeading("Configured servers")
                    if (config.omitted != 0) McpNote("Only the servers that can be shown safely are listed.")
                    if (filter != McpFilter.All || query.isNotBlank()) {
                        McpNote("${visible.size} of ${servers.size} servers", announce = true)
                    }
                }
            }
            when {
                servers.isEmpty() -> item {
                    McpNote(if (config.omitted != 0) "No server details are available."
                        else "No MCP servers are configured. A gateway administrator can add one in OpenClaw.")
                }
                visible.isEmpty() -> item {
                    McpNote("No matching servers.")
                    TextButton(onClick = { setQuery(""); setFilter(McpFilter.All) },
                        modifier = Modifier.heightIn(min = 48.dp)) { Text("Show all servers") }
                }
                else -> itemsIndexed(visible) { index, row ->
                    val target = McpTarget.Server(row.name)
                    McpRow(row.name, row.summary, "mcp.server.$index", Icons.Default.Dns,
                        chosen = target == view.target, enabled = canOpen, restore = returning == target,
                        restored = returned) { select(target) }
                }
            }
        }
    }
}
