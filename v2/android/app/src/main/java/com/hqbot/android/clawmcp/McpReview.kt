package com.hqbot.android.clawmcp

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp

@Composable
internal fun McpReviewAction(change: McpChange, review: (McpEdit) -> Unit) {
    OutlinedButton(
        onClick = { review(change.edit) }, shape = MaterialTheme.shapes.small,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("mcp.review.${change.edit.name}"),
    ) { Text("${change.action}…") }
}

@Composable
internal fun McpServerDetail(
    owner: McpOwner, view: McpView, server: McpServer, back: () -> Unit, refresh: () -> Unit,
    review: (McpEdit) -> Unit,
) {
    val scroll = rememberScrollState()
    LaunchedEffect(view.work, view.notice, server.name) { scroll.scrollTo(0) }
    Column(
        Modifier.fillMaxSize().verticalScroll(scroll).semantics { paneTitle = "Server details" }.padding(mcpInsets),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        McpHeader(server.name, owner.scopeLabel(), back, refresh, !view.busy)
        McpFeedback(view, refresh)
        if (view.busy) return@Column
        McpPanel("Connection") {
            McpFact("Status", server.status)
            McpFact("Transport", server.transport.label)
            McpFact("Protocol", server.https?.let { if (it) "HTTPS" else "HTTP" })
            McpFact("TLS verification", server.tlsVerify?.let { if (it) "On" else "Off" })
            McpFact("Tool filter", if (server.filtered) "Configured" else "None reported")
            McpFact("Parallel tool calls", server.parallel?.let { if (it) "Supported" else "Unavailable" } ?: "Not reported")
        }
        if (view.stale) return@Column
        val state = view.offer(owner, McpEdit.ServerState)
        val transport = view.offer(owner, McpEdit.Transport)
        owner.restriction(view.config)?.let { McpNote(it) }
        if (state != null) {
            McpPanel("Shared settings") {
                McpNote("These settings affect everyone on this gateway. You’ll review each change before saving.")
                McpReviewAction(state, review)
                if (transport != null) McpReviewAction(transport, review)
            }
        } else if (server.locked) {
            McpNote("The gateway has locked this server’s settings.")
        } else if (owner.writable && view.config?.complete == true) {
            McpNote("This connection is available for inspection only. Only supported HTTPS servers with a verified target can be changed here.")
        }
    }
}

private val McpChange.effect: String get() = when (edit) {
    McpEdit.ServerState -> if (requireNotNull(server).enabled)
        "Bots on this gateway will lose access to this server’s tools."
    else "This removes the disabled setting. Bots on this gateway can use the server’s tools again."
    McpEdit.Transport -> "The gateway will use the new transport for this connection. If the server doesn’t support it, its tools may stop working."
    McpEdit.AppsState -> if (before.appsEnabled == true)
        "This turns off interactive MCP app views and their connection to servers for everyone on this gateway."
    else "This turns on the sample app list on this device."
}

@Composable
internal fun McpReviewPage(
    owner: McpOwner, review: McpReview, acknowledged: Boolean,
    acknowledge: (Boolean) -> Unit, cancel: () -> Unit, confirm: () -> Unit,
) {
    val change = review.change
    val sample = owner.demo
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).semantics { paneTitle = "Review MCP change" }
            .padding(mcpInsets),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        McpHeader("Review change", owner.scopeLabel(), back = cancel)
        McpPanel(change.title) {
            McpFact("Setting", when (change.edit) {
                McpEdit.AppsState -> "Interactive apps"
                McpEdit.ServerState -> "Server availability"
                McpEdit.Transport -> "Transport"
            })
            McpFact("Before", change.oldValue)
            McpFact("After", change.newValue)
            if (change.edit == McpEdit.ServerState) McpFact("Transport", change.server?.transport?.label)
            if (change.edit == McpEdit.Transport) McpFact("Status", change.server?.status)
        }
        Text(change.effect, style = MaterialTheme.typography.bodyLarge)
        McpNote(if (sample) "This is a local example. Closing MCP Servers resets the sample."
            else "OpenClaw may restart and interrupt active conversations.")
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("mcp.acknowledge")
                .toggleable(value = acknowledged, role = Role.Checkbox, onValueChange = acknowledge)
                .padding(vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(checked = acknowledged, onCheckedChange = null)
            Text(if (sample) "Apply to the sample on this device" else "Apply to everyone using this gateway",
                Modifier.weight(1f))
        }
        Button(
            onClick = confirm, enabled = acknowledged,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("mcp.confirm"),
        ) { Text(if (sample) "Apply to sample" else change.action) }
        TextButton(onClick = cancel, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            Text("Cancel")
        }
    }
}
