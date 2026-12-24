package com.hqbot.android

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

internal fun HqModel.canChooseGateway() = origin == null && engine != Engine.DEMO &&
    accounts.any { it.key == account?.key } && accounts.any { it.key != account?.key && it.engine != Engine.DEMO }

/** Present the same account names as Gateways without inserting addresses or login names
 * into the compact title. The regular departure review owns interrupted work. */
@Composable
internal fun GatewaySwitcher(m: HqModel, close: () -> Unit) {
    val owner = m.account ?: return
    val choices = remember(m.accounts) { m.accounts.filter { it.engine != Engine.DEMO }.distinctBy { it.key } }
    val allowed = m.inForeground && !m.changing && !m.switching
    DropdownMenu(expanded = true, onDismissRequest = close, modifier = Modifier
        .widthIn(min = 220.dp).testTag("header.gatewayOptions")) {
        for ((index, account) in choices.withIndex()) {
            val active = owner.key == account.key
            val title = if (choices.count { it.name == account.name } > 1)
                account.name + " · " + (index + 1) else account.name
            DropdownMenuItem(modifier = Modifier.testTag("header.gateway." + index).semantics { selected = active },
                text = {
                    Column(Modifier.padding(vertical = 5.dp)) {
                        Text(title, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text((if (account.engine == Engine.OPENCLAW) "OpenClaw" else "Hermes") +
                            if (account.readOnly) " · Read-only" else "",
                            color = muted, style = MaterialTheme.typography.bodySmall)
                    }
                }, enabled = allowed,
                trailingIcon = { if (active) Icon(Icons.Rounded.Check, "Current gateway") },
                onClick = {
                    close()
                    if (!active && owner == m.account && account in m.accounts && m.canChooseGateway()) m.switch(account)
                })
        }
        HorizontalDivider()
        DropdownMenuItem(text = { Text("Manage gateways") }, leadingIcon = { HqIcon("gateway") },
            enabled = allowed, onClick = { close(); if (owner == m.account) m.navigate("gateway") })
    }
}
