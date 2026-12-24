package com.hqbot.android.clawdevices

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp

internal fun deviceLine(vararg parts: String?): String =
    parts.filterNotNull().filter { it.isNotBlank() }.joinToString(" · ")

private fun deviceIcon(platform: String?, family: String?, model: String?): ImageVector {
    val type = deviceLine(platform, family, model).lowercase()
    return when {
        "ipad" in type || "tablet" in type -> Icons.Default.Tablet
        "watch" in type -> Icons.Default.Watch
        "iphone" in type || "android" in type || "ios" in type -> Icons.Default.Smartphone
        "mac" in type || "laptop" in type -> Icons.Default.LaptopMac
        "linux" in type || "windows" in type || "desktop" in type -> Icons.Default.DesktopWindows
        else -> Icons.Default.Devices
    }
}

internal fun DeviceOwner.scopeLabel() = deviceLine(
    if (fictional) "Fictional gateway" else "This gateway",
    deviceLabel(profile)?.let { "Profile $it" },
)

internal fun DeviceInventory.browsingReason(owner: DeviceOwner): String? = when {
    owner.readOnly -> "Read-only gateway. You can inspect pairings here."
    DeviceRead.Devices.method !in owner.grants -> "Browsing only. Device pairings require operator.pairing access."
    !owner.allows(Unpair.Device) && !owner.allows(Unpair.Node) -> "This connection allows browsing only."
    verifiedSelf(owner.self) == null -> "Browsing only. This device’s identity couldn’t be verified in the paired list."
    else -> null
}

@Composable
internal fun DeviceNote(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun DeviceHeading(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
}

@Composable
internal fun DeviceFeedback(view: DeviceView) {
    val notice = view.notice
    val message = view.work?.label ?: notice?.text ?: return
    Text(
        message, Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
        style = MaterialTheme.typography.bodyMedium,
        color = if (view.work == null && notice?.error == true) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
    )
}

@Composable
internal fun DirectoryRefresh(enabled: Boolean, refresh: () -> Unit) {
    IconButton(onClick = refresh, enabled = enabled, modifier = Modifier.size(48.dp).testTag("devices.refresh")) {
        Icon(Icons.Default.Refresh, contentDescription = "Refresh devices and nodes")
    }
}

private data class DirectoryItem(
    val key: String,
    val icon: ImageVector,
    val title: String,
    val status: String,
    val facts: String,
    val detail: DeviceDetail? = null,
    val expanded: Boolean = false,
)

private fun DeviceEntry.row(self: String, older: Boolean) = DirectoryItem(
    key = "entry/$id", icon = deviceIcon(platform, family, model), title = name,
    status = deviceLine(if (id == self && authenticatedId(self)) "This device" else null, status, kind,
        if (older) "Older pairing" else null),
    facts = deviceLine(platform, roles.joinToString(), if (automatic) "Auto-paired" else null,
        if (connected != true) seenAt?.let { "Seen ${deviceDate(it)}" } else null, id.briefId()),
    detail = DeviceDetail.Machine(id),
)

private fun DeviceInventory.directoryRows(query: String, self: String, expanded: Set<String>): List<DirectoryItem> {
    val older = if (query.isBlank()) emptySet() else groups.flatMap { it.older }.mapTo(mutableSetOf()) { it.id }
    return buildList {
        for ((main, previous) in filtered(query, self)) {
            add(main.row(self, main.id in older))
            if (previous.isEmpty()) continue
            val open = main.groupKey in expanded
            val count = if (previous.size == 1) "1 older pairing" else "${previous.size} older pairings"
            add(DirectoryItem("older/${main.groupKey}", Icons.Default.History, "$count of ${main.name}",
                "", "", expanded = open))
            if (open) previous.forEach { add(it.row(self, true)) }
        }
    }
}

private fun DeviceInventory.pendingRows(query: String) = requests.mapNotNull { request ->
    val reason = request.reason(request.deviceId?.let { entries[it]?.device })
    if (!request.matches(query) && !reason.contains(query.trim(), ignoreCase = true)) return@mapNotNull null
    DirectoryItem(
        "pending/${request.key}", Icons.Default.PendingActions, request.name,
        deviceLine(reason, if (request.repair) "Repair" else null),
        deviceLine(request.identity.platform, request.roles.joinToString(), request.deviceId?.briefId(),
            request.requestedAt?.let { deviceDate(it) }),
        DeviceDetail.Pending(request.key),
    )
}

private fun DeviceInventory.gatewayRow(query: String): DirectoryItem? {
    if (gateway == null && system == null) return null
    val facts = deviceLine(gateway?.identity?.platform ?: system?.identity?.platform, gateway?.identity?.version)
    if ("OpenClaw gateway $facts".contains(query.trim(), ignoreCase = true)) {
        return DirectoryItem("gateway", Icons.Default.Dns, "OpenClaw gateway",
            if (gateway != null) "Connected" else "Host diagnostics", facts, DeviceDetail.Gateway)
    }
    return null
}

@Composable
internal fun DeviceDirectory(
    view: DeviceView,
    owner: DeviceOwner,
    list: LazyListState,
    query: String,
    expanded: Set<String>,
    searchFocus: FocusRequester,
    onSearchFocus: (Boolean) -> Unit,
    search: (String) -> Unit,
    refresh: () -> Unit,
    resetDemo: (() -> Unit)?,
    toggle: (String) -> Unit,
    returning: DeviceDetail?,
    returned: () -> Unit,
    open: (DeviceDetail) -> Unit,
) {
    val directory = view.inventory
    val focus = LocalFocusManager.current
    val pending = remember(directory, query) { directory?.pendingRows(query).orEmpty() }
    val gateway = remember(directory, query) { listOfNotNull(directory?.gatewayRow(query)) }
    val machines = remember(directory, query, expanded) {
        directory?.directoryRows(query, owner.self, expanded).orEmpty()
    }
    val select: (DirectoryItem) -> Unit = {
        if (it.detail != null) open(it.detail) else toggle(it.key.removePrefix("older/"))
    }
    val returnFocus = remember { FocusRequester() }
    val keyboard = LocalInputModeManager.current.inputMode == InputMode.Keyboard
    LaunchedEffect(returning) {
        if (returning != null) {
            if (keyboard && view.notice == null && !view.busy) {
                withFrameNanos { }
                val visible = list.layoutInfo.visibleItemsInfo.map { it.key }
                if ((pending + gateway + machines).any { it.detail == returning && it.key in visible }) {
                    returnFocus.requestFocus()
                }
            }
            returned()
        }
    }
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("devices.list").semantics { paneTitle = "Device directory" },
        state = list, contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
    ) {
        item("summary") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        DeviceHeading("Paired devices")
                        DeviceNote(owner.scopeLabel())
                    }
                    DirectoryRefresh(!view.busy, refresh)
                }
                if (resetDemo != null) {
                    DeviceNote("Demo changes stay here until you leave.")
                    TextButton(onClick = resetDemo, enabled = !view.busy) { Text("Reset demo") }
                }
                DeviceFeedback(view)
                if (directory != null) {
                    val count = directory.entries.size
                    val waiting = directory.requests.size
                    DeviceNote(deviceLine(
                        "${directory.connectedCount} of $count connected",
                        if (waiting > 0) "$waiting awaiting approval" else null,
                        directory.liveCount?.let { if (it == 1) "1 live connection" else "$it live connections" },
                    ))
                    directory.browsingReason(owner)?.let { DeviceNote(it) }
                    OutlinedTextField(
                        value = query, onValueChange = search, singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("devices.search")
                            .focusRequester(searchFocus).onFocusChanged { onSearchFocus(it.isFocused) },
                        label = { Text("Search devices and nodes") },
                        leadingIcon = { Icon(Icons.Default.Search, null) },
                        trailingIcon = if (query.isEmpty()) null else {
                            { IconButton(onClick = { search("") }) { Icon(Icons.Default.Close, "Clear search") } }
                        },
                        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
                    )
                } else if (!view.busy) {
                    TextButton(onClick = refresh) { Text("Refresh directory") }
                }
            }
        }
        if (directory != null) {
            section("Pending approval", pending, !view.busy, returning, returnFocus, select)
            section("Gateway", gateway, !view.busy, returning, returnFocus, select)
            section("Machines", machines, !view.busy, returning, returnFocus, select)
            if (machines.isEmpty() && pending.isEmpty() && (query.isBlank() || gateway.isEmpty())) {
                item("empty") {
                    Column(Modifier.padding(top = 20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (query.isNotBlank()) {
                            DeviceHeading("No matches")
                            DeviceNote("Search for a name, ID, platform, role or scope.")
                            TextButton(onClick = { search("") }) { Text("Clear search") }
                        } else if (directory.problems.isEmpty() && !view.stale) {
                            DeviceHeading("No devices or nodes")
                            DeviceNote("Refresh after a device pairs with this gateway.")
                        }
                    }
                }
            }
        }
    }
}

private fun LazyListScope.section(
    heading: String,
    entries: List<DirectoryItem>,
    enabled: Boolean,
    returning: DeviceDetail?,
    focus: FocusRequester,
    select: (DirectoryItem) -> Unit,
) {
    if (entries.isEmpty()) return
    item("heading/$heading") { DeviceHeading(heading, Modifier.padding(start = 12.dp, top = 20.dp, bottom = 8.dp)) }
    itemsIndexed(entries, key = { _, row -> row.key }) { index, row ->
        val top = if (index == 0) 14.dp else 0.dp
        val bottom = if (index == entries.lastIndex) 14.dp else 0.dp
        val disclosure = row.detail == null
        Surface(
            shape = RoundedCornerShape(top, top, bottom, bottom),
            color = MaterialTheme.colorScheme.surfaceContainerLow,
        ) {
            Column {
                if (index > 0) HorizontalDivider(Modifier.padding(start = 56.dp), color = MaterialTheme.colorScheme.outlineVariant)
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 52.dp)
                        .then(if (row.detail != null && row.detail == returning) Modifier.focusRequester(focus) else Modifier)
                        .semantics {
                            if (disclosure) stateDescription = if (row.expanded) "Expanded" else "Collapsed"
                        }
                        .clickable(enabled = enabled, role = Role.Button,
                            onClickLabel = if (disclosure) {
                                if (row.expanded) "Hide older pairings" else "Show older pairings"
                            } else "View details",
                            onClick = { select(row) })
                        .padding(horizontal = 12.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(row.icon, null, Modifier.size(28.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(row.title, style = MaterialTheme.typography.titleSmall)
                        if (row.status.isNotBlank()) Text(row.status, style = MaterialTheme.typography.bodyMedium)
                        if (row.facts.isNotBlank()) DeviceNote(row.facts)
                    }
                    val icon = when {
                        !disclosure -> Icons.AutoMirrored.Filled.KeyboardArrowRight
                        row.expanded -> Icons.Default.ExpandLess
                        else -> Icons.Default.ExpandMore
                    }
                    Icon(icon, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}
