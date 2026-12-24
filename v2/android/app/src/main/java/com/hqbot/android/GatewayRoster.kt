package com.hqbot.android

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable internal fun TogetherSetting(m: HqModel) {
    if (m.engine != Engine.HERMES || eligibleGateways(m.accounts).size < 2) return
    SettingAnchor(m, "gateway", "allGateways") {
        Toggle("All Gateways Together", m.togetherEnabled,
            "Group Bots by gateway. While HQ is open, keep other Hermes gateways connected. Cloud agents open on request.",
            m::setTogether)
    }
}

@Composable private fun GatewayHeading(m: HqModel, section: GatewaySection, primary: Boolean, collapsed: Boolean,
                                      choose: (GatewayFocus) -> Unit) {
    val account = section.account
    val color = if (section.state == Standby.READY) accent else muted
    Row(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerLow)
        .testTag("gateway.group." + account.key).padding(end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).clickable(role = Role.Button, onClickLabel = if (collapsed) "Expand gateway" else "Collapse gateway") {
            m.updateSet("collapsedGateways", account.key)
        }.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (collapsed) Icons.Rounded.ChevronRight else Icons.Rounded.ExpandMore, null, tint = muted)
            Spacer(Modifier.width(6.dp))
            Column(Modifier.weight(1f)) {
                Text(account.name, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall, maxLines = 2,
                    overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold)
                Text((if (primary) "Current · " else "") + section.state.label,
                    style = MaterialTheme.typography.bodySmall, color = color)
            }
            if (section.unread > 0) Badge { Text(section.unread.toString()) }
        }
        MenuButton("Options for " + account.name) { close ->
            if (!primary) Choice("Switch gateway", close) { choose(GatewayFocus(account.key)) }
            if (primary || section.state in listOf(Standby.READY, Standby.CACHED)) Choice("Refresh", close) {
                if (primary) m.refresh() else m.pool.refresh(account.key)
            }
            if (section.state == Standby.CLOUD) Choice("Hermes Cloud", close) { m.navigate("cloud") }
            Choice("Manage gateways", close) { m.navigate("gateway") }
        }
    }
}

@Composable internal fun ActiveGatewayHeading(m: HqModel, collapsed: Boolean) {
    val account = m.account ?: return
    val state = when (m.link) {
        LinkState.CONNECTING, LinkState.STARTING -> Standby.CONNECTING
        LinkState.ONLINE -> Standby.READY
        LinkState.SIGN_IN -> Standby.SIGN_IN
        LinkState.OFFLINE -> Standby.CACHED
    }
    GatewayHeading(m, GatewaySection(account, state, unread = m.threads.count { it.unread && !it.archived }), true, collapsed) {}
}

@Composable private fun SecondaryBotRow(parent: Account, row: SecondaryBot, choose: (GatewayFocus) -> Unit) {
    val bot = row.bot
    val thread = row.recent
    Row(Modifier.fillMaxWidth().testTag("gateway.bot." + parent.key + "." + bot.key)
        .clickable(role = Role.Button, onClickLabel = "Open " + bot.name + " on " + parent.name) {
            choose(GatewayFocus(parent.key, bot.key))
        }.heightIn(min = 76.dp).padding(horizontal = 20.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Face(bot)
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                Text(bot.name, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleMedium)
                if (row.unread) Box(Modifier.size(8.dp).background(accent, CircleShape))
                if (row.pinned) Icon(Icons.Rounded.PushPin, "Pinned", Modifier.size(15.dp), tint = muted)
                if (thread != null && thread.updated > 0) Text(timeLabel(thread.updated), color = muted,
                    style = MaterialTheme.typography.labelMedium)
            }
            val line = thread?.preview?.takeIf(String::isNotBlank) ?: bot.description
            if (line.isNotBlank()) Text(line, maxLines = 2, overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.bodyMedium, color = muted)
        }
    }
}

internal fun HqModel.secondaryMatches(query: String): List<GatewaySection> {
    if (!together) return emptyList()
    return eligibleGateways(accounts).filter { it != account }.mapNotNull { target ->
        val parent = pool.sections[target.key] ?: GatewaySection(target)
        val filtered = parent.filtered(query)
        val rooms = parent.rooms.filter { parent.matches(query) || it.title.contains(query, true) }
        if (filtered.isEmpty() && rooms.isEmpty() && !parent.matches(query)) null
        else parent.copy(rows = filtered, rooms = rooms)
    }
}

internal fun LazyListScope.secondaryGateways(m: HqModel, sections: List<GatewaySection>, searching: Boolean) {
    for (section in sections) {
        val account = section.account
        val prefix = "gateway." + account.key
        val collapsed = !searching && account.key in m.prefs.namesOf("collapsedGateways")
        item(prefix) { GatewayHeading(m, section, false, collapsed, m::reviewFocus) }
        if (!collapsed) {
            items(section.rows, key = { prefix + ".bot." + it.bot.key }) { row ->
                SecondaryBotRow(account, row, m::reviewFocus)
            }
            items(section.rooms, key = { prefix + ".room." + it.key }) { room ->
                LinkRow(room.title, "group", account.name, { m.reviewFocus(GatewayFocus(account.key, room = room.key)) })
            }
            if (section.rows.isEmpty() && section.rooms.isEmpty()) item(prefix + ".fallback") {
                when (section.state) {
                    Standby.CONNECTING -> LinearProgressIndicator(Modifier.fillMaxWidth())
                    Standby.SIGN_IN -> LinkRow("Sign in again", "access", account.name, { m.openLogin(account) })
                    Standby.CLOUD -> LinkRow("Hermes Cloud", "gateway", "Check this agent’s status", { m.navigate("cloud") })
                    Standby.READY -> LinkRow("No visible Bots", "bots", "Switch to check hidden Bots", { m.reviewFocus(GatewayFocus(account.key)) })
                    else -> LinkRow("Reconnect", "gateway", account.name, { m.pool.refresh(account.key) })
                }
            }
        }
    }
}

internal fun HqModel.reviewFocus(target: GatewayFocus) {
    val section = pool.sections[target.account] ?: return
    when (section.state) {
        Standby.CLOUD -> cloudFocus = target
        Standby.SIGN_IN -> openLogin(section.account)
        else -> focusGateway(target)
    }
}

@Composable internal fun CloudFocusDialog(m: HqModel) {
    val focus = m.cloudFocus ?: return
    val section = m.pool.sections[focus.account]
    if (section == null || section.state != Standby.CLOUD) {
        LaunchedEffect(focus) { m.cloudFocus = null }
        return
    }
    Confirm("Open this Cloud agent?", "Connecting to " + section.account.name +
        " may wake a sleeping agent and incur charges. You can check its status in Hermes Cloud.",
        "Connect", { m.cloudFocus = null }) {
        m.cloudFocus = null
        m.focusGateway(focus)
    }
}
