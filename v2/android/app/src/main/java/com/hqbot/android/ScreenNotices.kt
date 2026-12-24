package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Computer
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

@Composable internal fun ScreenActivityEffects(m: HqModel) {
    val host = m.screens
    val state = host.state
    LaunchedEffect(host, state.tools, state.browsers, m.inForeground) { host.expire() }
    val api = (m.api as? HermesGateway)?.takeIf { m.online && m.inForeground && !m.credentialsForm && m.nav.page !in watchRoutes }
    LaunchedEffect(api) { if (api != null) host.follow(api) }
}

@Composable private fun WatchButton(m: HqModel, use: ScreenUse) {
    TextButton(onClick = { m.screens.watch(use) }, modifier = Modifier.testTag("presence.watch")) { Text("Watch") }
}

@Composable internal fun BrowserLine(m: HqModel, bot: Bot) {
    val use = m.screens.active(bot.key)?.takeIf { it.kind == WatchKind.BROWSER } ?: return
    if (!m.online || m.nav.page != "conversation") return
    Surface(color = MaterialTheme.colorScheme.secondaryContainer, modifier = Modifier.fillMaxWidth().testTag("presence.browser")) {
        Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Rounded.Language, null, Modifier.size(21.dp))
            Spacer(Modifier.width(10.dp))
            Text(use.detail, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
            WatchButton(m, use)
        }
    }
}

@Composable internal fun BoxScope.ScreenNotice(m: HqModel) {
    val use = m.screens.state.notice ?: return
    val bot = m.bots.find { it.key == use.profile && it.screenNotice }
    val visible = bot != null && m.inForeground && m.online && m.alerts.peek == null &&
        !m.credentialsForm && m.memoFor == null && m.activeMemo == null && !m.dictating && m.activeQuestion == null && m.prefs.optBoolean("banners", true) &&
        m.nav.page !in watchRoutes && m.nav.page != "call" &&
        !(use.kind == WatchKind.BROWSER && m.focused && m.selected?.profile == use.profile)
    var focused by remember(use) { mutableStateOf(false) }
    val manager = LocalAccessibilityManager.current
    LaunchedEffect(use, visible, focused) {
        if (visible) {
            if (focused) return@LaunchedEffect
            delay(manager?.calculateRecommendedTimeoutMillis(8000L, containsIcons = true,
                containsText = true, containsControls = true) ?: 8000L)
        }
        if (m.screens.state.notice == use) m.screens.dismiss()
    }
    if (!visible || bot == null) return
    ElevatedCard(Modifier.align(Alignment.TopCenter).widthIn(max = 540.dp).fillMaxWidth().padding(10.dp)
        .onFocusChanged { focused = it.hasFocus }.onPreviewKeyEvent {
            if (it.type == KeyEventType.KeyUp && it.key == Key.Escape) { m.screens.dismiss(); true } else false
        }.semantics { liveRegion = LiveRegionMode.Polite }.testTag("presence.banner")) {
        Row(Modifier.fillMaxWidth().padding(start = 14.dp, top = 8.dp, end = 4.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Face(m.styled(bot), 40.dp)
            Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
                Text(m.styled(bot).name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(use.detail, style = MaterialTheme.typography.bodyMedium, color = muted)
            }
            WatchButton(m, use)
            ActionIcon("Dismiss activity", Icons.Rounded.Close, m.screens::dismiss)
        }
    }
}

@Composable internal fun BotScreenInfo(m: HqModel, bot: Bot, heading: Boolean = true) {
    if (m.engine == Engine.OPENCLAW) return
    if (heading) Section("Computer")
    val use = m.screens.active(bot.key)
    if (use != null && m.online) Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(if (use.kind == WatchKind.BROWSER) Icons.Rounded.Language else Icons.Rounded.Computer, null, tint = accent)
        Text(use.detail, Modifier.weight(1f).padding(start = 10.dp))
        WatchButton(m, use)
    }
    if (m.online && bot.profileRevision >= 0 && !m.changing) {
        Toggle("Alert when it uses its computer", bot.screenNotice,
            "Show Watch notices for this Bot. This setting is shared with your other HQ devices.") {
            m.changeScreenNotice(bot, it)
        }
    } else {
        val reason = when {
            !m.online -> "Reconnect to change this setting."
            m.changing -> "Saving…"
            else -> "This gateway can’t save this setting."
        }
        LinkRow("Alert when it uses its computer", detail = reason, trailing = { Switch(bot.screenNotice, null, enabled = false) })
    }
}
