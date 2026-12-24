@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.hqbot.android

import android.content.Context
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import org.json.JSONObject

internal const val SHORTCUT_BOT = "shortcutBot"
internal const val PIN_SHORTCUTS = "pinShortcuts"
internal val botShortcuts = setOf("compose", "bot-chat", "voice-note")

internal fun shortcutRoster(bots: List<Bot>, prefs: JSONObject): List<Bot> {
    val hidden = hiddenBots(bots, prefs).toSet()
    val counts = bots.groupingBy(Bot::key).eachCount()
    return bots.filter { bot -> bot.key.isNotBlank() && bot.key !in hidden && counts[bot.key] == 1 }
}

internal fun shortcutBot(bots: List<Bot>, prefs: JSONObject): Bot? =
    shortcutRoster(bots, prefs).singleOrNull { it.key == prefs.text(SHORTCUT_BOT) }

internal data class BotShortcut(val account: String, val route: String)

/** Resolve the current account and Bot only inside HQ. The system intent is
 * stable across sign-out, renames and account switching and carries no identity. */
internal fun HqModel.beginShortcut(request: BotShortcut, chosen: String? = null) {
    if (account?.key != request.account || request.route !in botShortcuts || switching || credentialsForm) return
    val roster = shortcutRoster(bots, prefs)
    val target = roster.singleOrNull { it.key == (chosen ?: prefs.text(SHORTCUT_BOT)) }
    shortcutChoice = null
    when {
        roster.isEmpty() -> notice = "No visible Bots are available. Check the current gateway."
        target == null -> shortcutChoice = request
        request.route == "compose" -> newChat(target)
        request.route == "bot-chat" -> openBot(target)
        !online -> notice = "Reconnect before recording a voice note."
        else -> {
            openBot(target)
            memoFor = selected?.takeIf { it.profile == target.key }?.key
        }
    }
}

@Composable internal fun ShortcutPicker(m: HqModel, request: BotShortcut? = null, close: () -> Unit) {
    val bots = shortcutRoster(m.bots, m.prefs)
    val selected = if (request == null) shortcutBot(bots, m.prefs)?.key else null
    val owner = remember { m.account?.key }
    WorkspaceSheet(onDismissRequest = close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Section(if (request == null) "Shortcut Bot" else entryRoutes[request.route].orEmpty() + " · Choose a Bot")
        LazyColumn(Modifier.fillMaxWidth().padding(bottom = 22.dp).testTag("shortcut.picker")) {
            if (request == null) item {
                Row(Modifier.fillMaxWidth().clickable {
                    if (m.account?.key == owner) m.set(SHORTCUT_BOT, null)
                    close()
                }.padding(horizontal = 20.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(selected == null, null)
                    Text("Ask Every Time", Modifier.padding(start = 12.dp))
                }
            }
            items(bots, key = Bot::key) { bot ->
                val styled = m.styled(bot)
                Row(Modifier.fillMaxWidth().testTag("shortcut.bot." + bot.key).clickable {
                    close()
                    if (owner != m.account?.key || m.switching) return@clickable
                    if (request != null) m.beginShortcut(request, bot.key)
                    else if (bot.key in shortcutRoster(m.bots, m.prefs).map { it.key }) m.set(SHORTCUT_BOT, bot.key)
                }.padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (request == null) RadioButton(selected == bot.key, null, Modifier.padding(end = 12.dp))
                    Face(styled, 38.dp)
                    Column(Modifier.weight(1f).padding(start = 12.dp)) {
                        Text(styled.name, style = MaterialTheme.typography.titleMedium)
                        Text("@" + bot.key, color = muted, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
    }
}

private fun requestHomeShortcut(context: Context, route: String): Boolean {
    val label = entryRoutes[route] ?: return false
    return requestHomeShortcut(context, route, label, destination(context, route))
}

internal fun requestHomeShortcut(context: Context, route: String, label: String, intent: android.content.Intent): Boolean {
    return runCatching {
        val manager = context.getSystemService(ShortcutManager::class.java)
        if (!manager.isRequestPinShortcutSupported) return false
        val launcher = LauncherAccess(context).current().singleOrNull()?.component(context) ?: return false
        val item = ShortcutInfo.Builder(context, route).setActivity(launcher)
            .setShortLabel(label)
            .setIcon(Icon.createWithResource(context, R.drawable.hq_icon))
            .setIntent(intent).build()
        manager.requestPinShortcut(item, null)
    }.getOrDefault(false)
}

@Composable internal fun ShortcutSettings(m: HqModel) {
    val context = LocalContext.current
    var picker by remember(m.account?.key) { mutableStateOf(false) }
    var pin by remember(m.account?.key) { mutableStateOf(false) }
    val selected = shortcutBot(m.bots, m.prefs)
    SettingAnchor(m, "chat", SHORTCUT_BOT) {
        LinkRow("Shortcut Bot", "bots", selected?.let { m.styled(it).name } ?: "Ask Every Time", { picker = true })
    }
    SettingAnchor(m, "chat", PIN_SHORTCUTS) {
        LinkRow("Home screen shortcuts", "apps", "New chat, Bot Chat, voice notes and Favorites", { pin = true })
    }
    Text("New chat, Bot Chat and Voice note use this device’s choice for the current gateway. Recording always waits for you.",
        Modifier.padding(horizontal = 20.dp, vertical = 10.dp), style = MaterialTheme.typography.bodySmall, color = muted)
    if (picker) ShortcutPicker(m) { picker = false }
    if (pin) WorkspaceSheet({ pin = false }) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 18.dp)) {
            Section("Home screen shortcuts")
            val demo = m.engine == Engine.DEMO
            Text(if (demo) "Try a shortcut here. The sample won’t change your home screen."
                else "Choose a shortcut, then confirm on your home screen. Each opens the current gateway.",
                Modifier.padding(horizontal = 20.dp, vertical = 8.dp), color = muted)
            if (demo) m.sampleFavoriteLink?.let { link ->
                Box(Modifier.testTag("shortcut.pin.favorite")) {
                    LinkRow("Open saved Favorite", "favorites", "Last sample Favorite", {
                        pin = false
                        m.entry = "favorite/" + link
                    })
                }
            }
            if (demo) m.sampleWorkLink?.let { link ->
                Box(Modifier.testTag("shortcut.pin.sample")) {
                    LinkRow("Open saved shortcut", "pin", "Last sample item", {
                        pin = false
                        m.entry = "work/" + link
                    })
                }
            }
            for ((route, name) in entryRoutes) {
                if (route == ADD_TASK) {
                    if (m.readOnly || m.pages.none { it.id == "tasks" }) continue
                } else if (route !in botShortcuts && m.pages.none { it.id == route }) continue
                Box(Modifier.testTag("shortcut.pin." + route)) {
                    LinkRow(name, "pin", if (demo) "Try" else "Add", {
                        pin = false
                        if (demo) m.entry = route
                        else if (!requestHomeShortcut(context, route)) m.notice =
                            "This launcher can’t add that shortcut. Try holding the HQ icon on the home screen."
                    })
                }
            }
        }
    }
}
