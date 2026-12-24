package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import org.json.JSONObject

internal const val EMPTY_GREETING = "introSplash"
internal const val IN_APP_TIPS = "inAppTips"
internal const val ASK_PROJECT = "newChatAsksProject"
internal const val RESUME_LAST = "resumeLastChat"
internal const val OPEN_NEW = "launchNewChat"
internal const val LAST_CHAT = "lastConversation"
internal const val LAST_PROJECTS = "newChatLastProjects"
internal const val LAST_BOT = "newChatLastBot"

/** No message text, file path, title or runtime is part of a startup choice. */
internal fun ThreadRef.startupKey(): JSONObject? =
    if (archived || fresh || protected || origin != null) null else obj("bot" to profile, "chat" to sid)

internal fun startupChat(prefs: JSONObject, bots: List<Bot>, chats: List<ThreadRef>,
                         readOnly: Boolean, engine: Engine = Engine.HERMES): ThreadRef? {
    val visible = shortcutRoster(bots, prefs)
    if (prefs.optBoolean(OPEN_NEW)) {
        if (readOnly) return null
        return mainBot(bots, prefs, engine)?.let { ThreadRef(it.key, "", "New chat") }
    }
    if (!prefs.optBoolean(RESUME_LAST)) return null
    val stored = prefs.child(LAST_CHAT)
    val owner = visible.singleOrNull { it.key == stored.opt("bot") } ?: return null
    val id = (stored.opt("chat") as? String)?.takeIf { it.isNotBlank() } ?: return null
    val matches = chats.filter { it.profile == owner.key && it.sid == id }
    if (matches.isEmpty() && owner.primaryChat == id) return ThreadRef(owner.key, id, "Bot Chat", hidden = true)
    return matches.singleOrNull()?.takeIf { it.startupKey() != null && (!it.hidden || it.sid == owner.primaryChat) }
}

internal fun HqModel.storeLastChat(thread: ThreadRef?) {
    if (!prefs.optBoolean(RESUME_LAST) || thread == null || selected?.key != thread.key) return
    val save = thread.startupKey() ?: return
    val prior = prefs.child(LAST_CHAT)
    if (prior.opt("bot") != thread.profile || prior.opt("chat") != thread.sid) set(LAST_CHAT, save)
}

@Composable internal fun StartupChoices(m: HqModel) {
    val p = m.prefs
    Section("Startup and tips")
    SettingAnchor(m, "chat", RESUME_LAST) {
        Toggle("Reopen Last Chat on Launch", p.optBoolean(RESUME_LAST),
            "Return to a saved chat on this gateway. If it’s unavailable, open your starting tab.") { on ->
            if (on && p.optBoolean(OPEN_NEW)) m.set(OPEN_NEW, false)
            m.set(RESUME_LAST, on)
            if (on) m.storeLastChat(m.selected) else m.set(LAST_CHAT, null)
        }
    }
    SettingAnchor(m, "chat", OPEN_NEW) {
        Toggle("Open on a New Chat", p.optBoolean(OPEN_NEW),
            "Open the new message draft for your main Bot. No chat is created until you send.") { on ->
            if (on && p.optBoolean(RESUME_LAST)) {
                m.set(RESUME_LAST, false)
                m.set(LAST_CHAT, null)
            }
            m.set(OPEN_NEW, on)
        }
    }
    SettingAnchor(m, "chat", IN_APP_TIPS) {
        Toggle("In-App Tips", p.optBoolean(IN_APP_TIPS, true), "Show tips for shortcuts and gestures.") { on ->
            if (on) {
                m.set("dismissedPinTip", null)
                m.set(TALK_TIP_SEEN, null)
            }
            m.set(IN_APP_TIPS, on)
        }
    }
}

@Composable internal fun PinTip(m: HqModel) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).testTag("tips.tabs"),
        verticalAlignment = Alignment.CenterVertically) {
        Text("Swipe left or hold a page to pin it. To move a tab, hold it and drag.",
            Modifier.weight(1f), color = muted, style = MaterialTheme.typography.bodySmall)
        IconButton({ m.set("dismissedPinTip", true) }) { Icon(Icons.Rounded.Close, "Dismiss tab tip", tint = muted) }
    }
}
