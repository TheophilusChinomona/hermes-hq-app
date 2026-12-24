package com.hqbot.android.clawdevices

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

internal fun deviceDate(ms: Long): String =
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
        .withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli(ms))

private fun span(seconds: Long): String = when {
    seconds < 60 -> "$seconds sec"
    seconds < 3600 -> "${seconds / 60} min"
    seconds < 86_400 -> "${seconds / 3600} hr ${seconds % 3600 / 60} min"
    else -> "${seconds / 86_400} d ${seconds % 86_400 / 3600} hr"
}

@Composable
private fun DevicePanel(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        DeviceHeading(title, Modifier.padding(start = 12.dp))
        Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surfaceContainerLow) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
        }
    }
}

@Composable
private fun Field(label: String, value: String?, technical: Boolean = false) {
    if (value.isNullOrBlank()) return
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        val style = if (technical) MaterialTheme.typography.bodyMedium.copy(
            fontFamily = FontFamily.Monospace, textDirection = TextDirection.Ltr,
        ) else MaterialTheme.typography.bodyLarge
        Text(value, style = style)
    }
}

@Composable
private fun IdentityFields(identity: DeviceIdentity) {
    Field("Platform", identity.platform)
    Field("Device family", identity.family)
    Field("Model", identity.model)
    Field("Version", identity.version)
    Field("Client", deviceLine(identity.client, identity.mode))
}

@Composable
private fun DiagnosticFields(stats: DeviceStats?) {
    if (stats == null) return
    stats.cores?.let { Field("CPU cores", it.toString()) }
    stats.load?.let { load ->
        Field("One-minute load average", NumberFormat.getNumberInstance().apply { maximumFractionDigits = 2 }.format(load))
    }
    stats.cpuPercent?.let { Field("CPU use", "$it%") }
    stats.memoryPercent?.let { Field("Memory used", "$it%") }
    stats.diskPercent?.let { Field("Disk used", "$it%") }
    Field("Worker slots", stats.slots)
    stats.uptimeMs?.let { Field("Uptime", span(it / 1000)) }
    stats.sampledAt?.let { Field("Sampled", deviceDate(it)) }
}

@Composable
private fun PendingDetails(request: PairRequest, directory: DeviceInventory) {
    val id = request.deviceId
    val known = id?.let { directory.entries[it]?.device }
    DevicePanel("Pending approval") {
        Field(if (request.node) "Node" else "Device", request.name)
        Field("Reason", request.reason(known))
        if (request.repair) Field("Request type", "Repair")
        Field("Request ID", request.requestId, true)
        Field(if (request.node) "Node ID" else "Device ID", id ?: "Not reported", true)
        IdentityFields(request.identity)
        Field("Requested", request.requestedAt?.let(::deviceDate))
    }
    DevicePanel("Requested access") {
        Field("Roles", request.roles.joinToString().ifBlank { "Not reported" })
        Field("Scopes", request.scopes.joinToString().ifBlank { "Not reported" }, true)
        Field("Capabilities", request.capabilities.joinToString())
        if (!request.node && known != null) {
            Field("Current roles", known.roles.joinToString())
            Field("Current scopes", known.scopes.joinToString(), true)
        }
        DeviceNote("This request is for inspection only. It doesn’t grant access.")
    }
}

@Composable
private fun GatewayDetails(directory: DeviceInventory) {
    val live = directory.gateway
    val system = directory.system
    DevicePanel("OpenClaw gateway") {
        Field("Status", if (live == null) "Connection unknown" else "Connected")
        Field("Platform", live?.identity?.platform ?: system?.identity?.platform)
        Field("Version", live?.identity?.version ?: system?.identity?.version)
        Field("Model", live?.identity?.model ?: system?.identity?.model)
        Field("Live connections", directory.liveCount?.toString())
        Field("Last seen", live?.seenAt?.let(::deviceDate))
    }
    DevicePanel("Host diagnostics") {
        if (system?.stats == null) DeviceNote("No resource readings were reported.")
        DiagnosticFields(system?.stats)
        DeviceNote("Addresses, hostnames and raw reports are hidden.")
    }
}

@Composable
private fun MachineDetails(
    entry: DeviceEntry,
    view: DeviceView,
    owner: DeviceOwner,
    inspect: () -> Unit,
    review: (DeviceEntry, Unpair) -> Unit,
) {
    val own = entry.id == owner.self && authenticatedId(owner.self)
    DevicePanel(entry.name) {
        Field("Status", deviceLine(if (own) "This device" else null, entry.status, entry.kind))
        Field(if (entry.device == null) "Node ID" else "Device ID", entry.id, true)
        val display = entry.device?.identity?.displayName
        if (display != entry.name) Field("Reported name", display)
        val nodeName = entry.node?.identity?.displayName ?: entry.nodePair?.identity?.displayName
        if (nodeName != entry.name && nodeName != display) Field("Node name", nodeName)
        Field("Platform", entry.platform)
        Field("Device family", entry.family)
        Field("Model", entry.model)
        Field("Version", entry.version)
        Field("Client", deviceLine(entry.client, entry.mode))
        Field("Connected since", entry.node?.takeIf { it.connected == true }?.connectedAt?.let(::deviceDate))
        Field("Last seen", entry.seenAt?.let(::deviceDate))
        if (entry.connected == true) entry.presence?.idleSeconds?.let { Field("Time since input", span(it)) }
    }
    DevicePanel("Pairing and access") {
        Field("Approved roles", entry.roles.joinToString().ifBlank { "Not reported" })
        Field("Scopes", entry.scopes.joinToString().ifBlank { "Not reported" }, true)
        Field("Device approved", entry.device?.approvedAt?.let(::deviceDate))
        Field("Node approved", (entry.nodePair?.approvedAt ?: entry.node?.approvedAt)?.let(::deviceDate))
        Field("Approval method", entry.device?.approvedVia)
        if (entry.isNode) Field("Node pairing", when {
            entry.nodePair != null || entry.node?.paired == true -> "Paired"
            entry.node?.paired == false -> "Not paired"
            else -> "Not reported"
        })
    }
    if (entry.isNode) {
        DevicePanel("Node diagnostics") {
            val report = view.report
            val caps = (entry.capabilities + report?.capabilities.orEmpty()).distinct()
            Field("Capabilities", caps.joinToString().ifBlank { "None reported" })
            DiagnosticFields(report?.stats ?: entry.node?.stats ?: entry.nodePair?.stats)
            if (report != null) {
                DeviceHeading("Node description")
                IdentityFields(report.identity)
                if (report.identity == DeviceIdentity() && report.stats == null && report.capabilities.isEmpty()) {
                    DeviceNote("No additional public details were reported.")
                }
            }
            DeviceNote("Only public capabilities and system readings are shown. Addresses and raw reports are hidden.")
            if (view.diagnosticsFailed) Text(
                "Couldn’t verify the node description. Refresh the directory to check again.",
                color = MaterialTheme.colorScheme.error, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
            if (entry.node?.explicitId == true && DeviceRead.Describe.method in owner.grants) {
                OutlinedButton(
                    onClick = inspect, enabled = !view.busy && !view.stale,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("devices.inspect"),
                ) {
                    Text(when {
                        view.work == DeviceWork.Inspecting -> "Loading node diagnostics…"
                        report == null -> "Inspect node"
                        else -> "Refresh node diagnostics"
                    })
                }
            }
        }
    }
    val action = view.action(owner)
    val reason = view.inventory?.browsingReason(owner)
    when {
        own -> DeviceNote("This device is protected. You can’t unpair it from this session.")
        entry.id in view.uncertain -> DeviceNote("The last change is unconfirmed. Further changes to this device are blocked here.")
        view.stale -> DeviceNote("Refresh the directory before reviewing changes.")
        reason != null -> DeviceNote(reason)
        action == null -> DeviceNote("Browsing only. No pairing can be verified for removal with this access.")
        else -> DevicePanel("Manage access") {
            DeviceNote(
                if (action == Unpair.Node && entry.device != null) "Review the node pairing first. The device pairing is separate."
                else "After unpairing, this ${if (action == Unpair.Node) "node" else "device"} must pair again to reconnect.",
            )
            OutlinedButton(
                onClick = { review(entry, action) }, enabled = !view.busy,
                colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("devices.review"),
            ) { Text("${action.label}…") }
        }
    }
}

@Composable
internal fun DeviceDetailPage(
    view: DeviceView,
    owner: DeviceOwner,
    scroll: ScrollState,
    back: () -> Unit,
    refresh: () -> Unit,
    inspect: () -> Unit,
    review: (DeviceEntry, Unpair) -> Unit,
) {
    val directory = view.inventory ?: return
    LaunchedEffect(view.notice, view.work) {
        if (view.notice != null || view.work == DeviceWork.Checking) scroll.scrollTo(0)
    }
    Column(
        Modifier.fillMaxSize().verticalScroll(scroll)
            .semantics { paneTitle = view.machine?.name ?: view.request?.name ?: "Gateway details" }
            .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = back, modifier = Modifier.weight(1f, fill = false).heightIn(min = 48.dp)) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, null)
                Spacer(Modifier.width(8.dp))
                Text("All devices")
            }
            DirectoryRefresh(!view.busy, refresh)
        }
        DeviceNote(owner.scopeLabel())
        DeviceFeedback(view)
        view.request?.let { PendingDetails(it, directory) }
        view.machine?.let { MachineDetails(it, view, owner, inspect, review) }
        if (view.detail == DeviceDetail.Gateway) GatewayDetails(directory)
    }
}

@Composable
internal fun DeviceReviewPage(
    owner: DeviceOwner,
    review: DeviceReview,
    acknowledged: Boolean,
    acknowledge: (Boolean) -> Unit,
    cancel: () -> Unit,
    confirm: () -> Unit,
) {
    val node = review.kind == Unpair.Node
    val record = if (node) review.proof.nodePair else review.proof.device
    val entry = review.entry
    val what = if (node) "node" else "device"
    Column(
        Modifier.fillMaxSize().verticalScroll(remember { ScrollState(0) })
            .semantics { paneTitle = "Review unpairing" }
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text("Unpair this $what?", style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.semantics { heading() })
        DeviceNote(owner.scopeLabel())
        if (owner.fictional) DeviceNote("This changes only the fictional demo.")
        DevicePanel("Check the target") {
            Field("Name", entry.name)
            val pairingName = record?.identity?.name
            if (pairingName != entry.name) Field("Pairing name", pairingName)
            Field(if (node) "Node ID" else "Device ID", entry.id, true)
            Field("Platform", record?.identity?.platform ?: review.proof.node?.identity?.platform)
            Field("Connection", entry.status)
            Field(if (record?.approvedAt != null) "Pairing approved" else "Pairing created",
                (record?.approvedAt ?: record?.createdAt)?.let(::deviceDate))
            Field("Access", if (node) "Node" else entry.device?.roles.orEmpty().joinToString().ifBlank { "Device" })
            Field("Scopes", record?.scopes.orEmpty().joinToString(), true)
            Field("This device stays paired", owner.self.briefId(), true)
        }
        Text("This removes the $what pairing across the gateway. It can’t be undone. The $what must pair again to reconnect.")
        if (node && entry.device != null) DeviceNote("This request removes only the node pairing. Check other access separately.")
        Row(
            Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("devices.checkTarget")
                .toggleable(value = acknowledged, role = Role.Checkbox, onValueChange = acknowledge)
                .padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Checkbox(checked = acknowledged, onCheckedChange = null)
            Text("I checked the $what ID ending in ${entry.id.takeLast(8)}.", Modifier.weight(1f))
        }
        Button(
            onClick = confirm, enabled = acknowledged, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                .testTag("devices.confirm"),
            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error,
                contentColor = MaterialTheme.colorScheme.onError),
        ) { Text(review.kind.label) }
        TextButton(onClick = cancel, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Cancel") }
    }
}
