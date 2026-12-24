package com.hqbot.android

import android.text.format.DateUtils
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal enum class BrainDetail(val title: String) {
    MODEL("Default model"), EFFORT("Reasoning effort")
}

/** The same destinations remain full pages when opened from Settings, search or a pin. */
internal val HqModel.brainDetail: BrainDetail?
    get() {
        if (engine == Engine.OPENCLAW || nav.stack.getOrNull(nav.stack.lastIndex - 1) != "bot-info") return null
        return when (nav.page) {
            "models" -> BrainDetail.MODEL
            "config" -> BrainDetail.EFFORT.takeIf { settingTarget?.key == "agent.reasoning_effort" }
            else -> null
        }
    }

@Composable internal fun BrainDetailBar(detail: BrainDetail, back: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp).testTag("bot.detail.header"),
        verticalAlignment = Alignment.CenterVertically) {
        PlateButton { ActionIcon("Back", Icons.AutoMirrored.Rounded.ArrowBack, back) }
        Text(detail.title, Modifier.weight(1f).padding(horizontal = 4.dp).semantics { heading() },
            style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center)
        Spacer(Modifier.width(48.dp))
    }
}

@Composable internal fun BotInfoBar(editing: Boolean, edit: (() -> Unit)?, back: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) {
            PlateButton { ActionIcon("Back", if (editing) Icons.AutoMirrored.Rounded.ArrowBack else Icons.Rounded.Close, back) }
        }
        Text(if (editing) "Edit Bot" else "Bot Info", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() }, textAlign = TextAlign.Center)
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterEnd) {
            if (edit != null) {
                TextButton(edit, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
                    contentPadding = PaddingValues(horizontal = 10.dp),
                    modifier = Modifier.widthIn(min = 68.dp).heightIn(min = 48.dp).controlPlate()
                        .semantics { contentDescription = "Customize" }) {
                    Text("Edit", fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

@Composable internal fun BotIdentity(m: HqModel, bot: Bot, edit: (() -> Unit)?) {
    val recent = m.threads.filter { it.profile == bot.key && !it.archived && it.key !in m.deletingKeys }
    val working = recent.any { it.working(m.chats[it.key]) }
    val main = rosterChat(bot, recent, m.deletingKeys)
    val shown = if (m.engine == Engine.HERMES) m.botPreviews.show(bot, main, main?.let { m.chats[it.key] }) else main
    val stamp = shown?.updated ?: 0L
    val status = when {
        !m.online -> "Offline"
        working -> "Working"
        stamp > 0L && timeNow() - stamp in 0 until DateUtils.MINUTE_IN_MILLIS -> "Active just now"
        stamp > 0L && stamp <= timeNow() ->
            "Active " + DateUtils.getRelativeTimeSpanString(stamp, timeNow(), DateUtils.MINUTE_IN_MILLIS,
                DateUtils.FORMAT_ABBREV_RELATIVE).toString()
        else -> "@" + bot.key
    }
    Row(Modifier.fillMaxWidth().padding(start = 18.dp, end = 18.dp, top = 12.dp, bottom = 20.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(74.dp).then(if (edit == null) Modifier else Modifier.clip(CircleShape)
            .clickable(role = Role.Button, onClick = edit).semantics { contentDescription = "Edit Bot face" })) {
            ActivityFace(bot, working, 70.dp)
            if (edit != null) Box(Modifier.align(Alignment.BottomEnd).size(27.dp)
                .background(MaterialTheme.colorScheme.surface, CircleShape).padding(2.dp)
                .background(accent, CircleShape), contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.Edit, null, tint = MaterialTheme.colorScheme.onPrimary, modifier = Modifier.size(14.dp))
            }
        }
        Column(Modifier.weight(1f).padding(start = 14.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(bot.name, fontWeight = FontWeight.Bold, fontSize = 28.sp, lineHeight = 32.sp, letterSpacing = (-.5).sp)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(9.dp).background(if (working) accent else muted, CircleShape))
                Text(status, Modifier.padding(start = 5.dp), color = muted, style = MaterialTheme.typography.bodyMedium)
            }
            m.origin?.let {
                Text("Linked from " + it.source.name, color = muted, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable internal fun BotShortcuts(m: HqModel, bot: Bot) {
    val mutedBot = m.prefs.isMuted(bot.key)
    val voice = m.engine != Engine.OPENCLAW && !m.readOnly
    val ready = m.online && m.api?.profile == bot.key && !m.switching && !m.changing
    val shape = RoundedCornerShape(18.dp)
    Row(Modifier.fillMaxWidth().padding(horizontal = 17.dp).clip(shape)
        .background(MaterialTheme.colorScheme.onSurface.copy(alpha = if (darkMode) .09f else .045f))) {
        @Composable fun item(label: String, icon: ImageVector, enabled: Boolean, action: () -> Unit) {
            Column(Modifier.weight(1f).heightIn(min = 69.dp).clickable(enabled, role = Role.Button, onClick = action)
                .padding(vertical = 8.dp, horizontal = 2.dp), horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterVertically)) {
                val tint = if (enabled) MaterialTheme.colorScheme.onSurface else muted
                Icon(icon, null, modifier = Modifier.size(23.dp), tint = tint)
                Text(label, textAlign = TextAlign.Center, color = tint, fontSize = 13.sp, lineHeight = 16.sp,
                    fontWeight = FontWeight.Medium)
            }
        }
        if (voice) {
            item("Talk", Icons.Rounded.GraphicEq, ready) { m.openInfoVoice(bot, false) }
            item("Memo", Icons.Rounded.Mic, ready) { m.openInfoVoice(bot, true) }
        } else {
            item("Message", Icons.Rounded.ChatBubbleOutline, true) { m.openBot(bot) }
            if (m.canStartChat()) item("New Chat", Icons.Rounded.Edit, true) { m.newChat(bot) }
        }
        if (m.engine != Engine.OPENCLAW)
            item("Screen", Icons.Rounded.DesktopWindows, ready) { m.navigate("watch-computer") }
        item(if (mutedBot) "Unmute" else "Mute",
            if (mutedBot) Icons.Rounded.NotificationsOff else Icons.Rounded.Notifications, true) { m.requestMute(bot.key) }
    }
}

@Composable internal fun BotSectionsBar(tabs: List<InfoTab>, selected: InfoTab, select: (InfoTab) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
        val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
        val scroll = maxWidth < (tabs.size * 58 * scale).dp
        val ink = MaterialTheme.colorScheme.onSurface
        HorizontalDivider(Modifier.align(Alignment.BottomCenter), color = ink.copy(alpha = .12f))
        Row(Modifier.fillMaxWidth().selectableGroup().then(if (scroll) Modifier.horizontalScroll(rememberScrollState()) else Modifier),
            horizontalArrangement = if (scroll) Arrangement.spacedBy(12.dp) else Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Bottom) {
            for (tab in tabs) {
                val current = selected == tab
                Box(Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp).testTag("bot.tab." + tab.name)
                    .selectable(current, role = Role.Tab) { select(tab) }, contentAlignment = Alignment.Center) {
                    Text(tab.title, fontSize = 16.sp, lineHeight = 20.sp,
                        fontWeight = if (current) FontWeight.SemiBold else FontWeight.Normal,
                        color = if (current) ink else muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (current) Box(Modifier.align(Alignment.BottomCenter).width(45.dp).height(3.dp).background(ink, CircleShape))
                }
            }
        }
    }
}
