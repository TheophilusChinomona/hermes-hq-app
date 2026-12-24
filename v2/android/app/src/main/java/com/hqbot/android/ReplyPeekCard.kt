package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/** A tap changes conversations only while the originating chat still belongs to this gateway. */
@Composable internal fun BoxScope.ReplyPeekCard(m: HqModel) {
    val peek = m.alerts.peek ?: return
    val group = peek.target.room
    val thread = if (group.isEmpty()) m.threads.firstOrNull { it.key == peek.thread.key }
        else peek.thread.takeIf { m.roomInbox.mayNotify(it.profile, group) }
    val bot = m.bots.singleOrNull { it.key == thread?.profile }
    val showing = m.inForeground && m.online && m.account?.key == peek.target.accountKey && !m.credentialsForm &&
        m.nav.page != "call" && m.memoFor == null && m.activeMemo == null && !m.dictating && m.activeQuestion == null && thread?.archived == false &&
        !(m.focused && m.selected?.key == thread.key) && m.prefs.optBoolean("banners", true)
    var focused by remember(peek) { mutableStateOf(false) }
    val a11y = LocalAccessibilityManager.current
    LaunchedEffect(peek, showing, focused, bot) {
        if (showing && bot != null) {
            if (focused) return@LaunchedEffect
            delay(a11y?.calculateRecommendedTimeoutMillis(6000, containsIcons = true, containsText = true,
                containsControls = true) ?: 6000)
        }
        if (m.alerts.peek == peek) m.alerts.dismissPeek()
    }
    if (!showing || thread == null || bot == null) return
    ElevatedCard(Modifier.align(Alignment.TopCenter).widthIn(max = 540.dp).fillMaxWidth().padding(10.dp)
        .onFocusChanged { focused = it.hasFocus }
        .onPreviewKeyEvent {
            if (it.type == KeyEventType.KeyUp && it.key == Key.Escape) { m.alerts.dismissPeek(); true } else false
        }.semantics { liveRegion = LiveRegionMode.Polite }.testTag("reply-banner")) {
        Row(Modifier.fillMaxWidth().padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).clickable(role = Role.Button, onClickLabel = "Open chat") {
                if (m.alerts.peek == peek && m.account?.key == peek.target.accountKey && !thread.archived) {
                    m.alerts.dismissPeek()
                    if (group.isEmpty()) m.open(thread) else m.openRoom(group)
                }
            }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Face(bot, 38.dp)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(if (group.isEmpty()) m.styled(bot).name else thread.title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
                    Text(AlertKind.REPLY.copy(peek.thread, m.prefs.optBoolean("previews")).second, maxLines = 2,
                        overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                }
            }
            ActionIcon("Dismiss reply", Icons.Rounded.Close, m.alerts::dismissPeek)
        }
    }
}
