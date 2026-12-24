@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

internal enum class RosterOption { CHATS, PINS, STYLE }

@Composable internal fun RosterAppearance(m: HqModel) {
    var sheet by remember { mutableStateOf<RosterOption?>(null) }
    Section("Bots")
    SettingAnchor(m, "appearance", "pinnedLook") {
        LinkRow("Pinned Bots", "pin", if (m.prefs.text("pinnedLook") == "rows") "Rows" else "Faces",
            { sheet = RosterOption.PINS })
    }
    SettingAnchor(m, "appearance", "chatsUnder") {
        LinkRow("Chats Under Bots", "sessions", ChatsUnder.all(m.prefs).title, { sheet = RosterOption.CHATS })
    }
    SettingAnchor(m, "appearance", "chatsUnderStyle") {
        LinkRow("Chat connectors", detail = ChatConnector.selected(m.prefs).title, onClick = { sheet = RosterOption.STYLE },
            trailing = { ChatBranch(ChatConnector.selected(m.prefs), false, Modifier.size(46.dp, 38.dp)) })
    }
    sheet?.let { RosterPicker(m, it, null) { sheet = null } }
}

@Composable internal fun RosterPicker(m: HqModel, option: RosterOption, bot: Bot?, close: () -> Unit) {
    val account = remember { m.account?.key }
    val title = when (option) {
        RosterOption.PINS -> "Pinned Bots"
        RosterOption.CHATS -> bot?.let { "Chats under " + it.name } ?: "Chats Under Bots"
        RosterOption.STYLE -> "Chat connectors"
    }
    val here = m.account?.key == account && (bot == null || m.bots.any { it.key == bot.key })
    if (!here) {
        LaunchedEffect(Unit) { close() }
        return
    }
    WorkspaceSheet(onDismissRequest = close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
            Text(title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
            when (option) {
                RosterOption.PINS -> {
                    val rows = m.prefs.text("pinnedLook") == "rows"
                    RosterRadio("Faces", "Up to six faces at the top. Extra pins appear in a list.", !rows) {
                        m.set("pinnedLook", "faces")
                        close()
                    }
                    RosterRadio("Rows", "Use the same pin order and show chats under each Bot.", rows) {
                        m.set("pinnedLook", "rows")
                        close()
                    }
                }
                RosterOption.CHATS -> {
                    val all = ChatsUnder.all(m.prefs)
                    val selected = if (bot == null) all else ChatsUnder.own(m.prefs, bot.key)
                    if (bot != null) RosterRadio("Use default", all.title, selected == null) {
                        m.setScoped("chatsUnderBots", bot.key, null)
                        close()
                    }
                    if (m.prefs.text("pinnedLook") != "rows" &&
                        (bot == null || bot.key in botPins(m.bots, m.prefs).take(6))) {
                        Text("Choose Rows in Pinned Bots to show chats under pinned faces.",
                            color = muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp))
                    }
                    for (mode in ChatsUnder.entries) RosterRadio(mode.title, when (mode) {
                        ChatsUnder.OFF -> "Only show shortcuts you’ve added."
                        ChatsUnder.ACTIVE -> "Waiting for you, working or unread."
                        ChatsUnder.PINNED -> "Up to five pinned chats."
                        else -> ""
                    }, mode == selected) {
                        if (bot == null) m.set("chatsUnder", mode.key)
                        else m.setScoped("chatsUnderBots", bot.key, mode.key)
                        close()
                    }
                }
                RosterOption.STYLE -> for (style in ChatConnector.entries) {
                    RosterRadio(style.title, "", style == ChatConnector.selected(m.prefs), style) {
                        m.set("chatsUnderStyle", style.name.lowercase())
                        close()
                    }
                }
            }
        }
    }
}

@Composable private fun RosterRadio(title: String, description: String, current: Boolean,
                                    sample: ChatConnector? = null, change: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(role = Role.RadioButton, onClick = change)
        .semantics { selected = current }.heightIn(min = 52.dp).padding(horizontal = 20.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically) {
        RadioButton(current, null)
        if (sample != null) ChatBranch(sample, false, Modifier.size(48.dp, 38.dp))
        Column(Modifier.padding(start = 14.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (description.isNotEmpty()) Text(description, style = MaterialTheme.typography.bodyMedium, color = muted)
        }
    }
}
