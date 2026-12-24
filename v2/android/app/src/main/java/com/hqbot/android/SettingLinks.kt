package com.hqbot.android

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.delay

internal data class SettingLink(val page: String, val key: String, val title: String, val words: String = "") {
    fun matches(query: String) = query.isNotBlank() && query.trim().split(Regex("\\s+")).all {
        "$title $words".contains(it, ignoreCase = true)
    }
}

internal val controls = listOf(
    SettingLink("edit-tabs", DOCK_COUNTS, "Always Show Counts", "tab bar badge numbers unread blue dots orange requests"),
    SettingLink("config", "agent.reasoning_effort", "Reasoning effort", "Bot default thinking level Hermes Agent"),
    SettingLink("command-center", RECENT_LOGS, "Recent Logs", "gateway errors warnings agent log history"),
    SettingLink("command-center", MAINTENANCE, "Gateway maintenance", "restart Hermes gateway update progress"),
    SettingLink("gateway", READ_ONLY, "Read-only gateway", "view only allow changes restricted account"),
    SettingLink("gateway", "myAccount", "Account", "signed in as sign out logout personal identity chat display name my photo"),
    SettingLink("gateway", "allGateways", "All Gateways Together", "multiple accounts unified bots background connections"),
    SettingLink("gateway", "cloud", "Hermes Cloud", "Nous Portal hosted agents machines provisioning desktop"),
    SettingLink("profiles", "compareBots", "Compare Bots", "compare profiles handles models folders servers skills toolsets"),
    SettingLink("profiles", "manageProfiles", "Manage profiles", "bot template duplicate transfer rename delete"),
    SettingLink("about", "whats-new", "What’s new", "release notes version history updates"),
    SettingLink("about", "privacy", "Privacy", "privacy policy data processing information"),
    SettingLink("about", "licenses", "Open-source licenses", "notices dependencies licences acknowledgements credits"),
    SettingLink("backup-reset", BOT_BACKUP, "Bot settings backup", "export import reset Hermes settings profile JSON restore"),
    SettingLink("about", "support", "Help and diagnostics", "support report troubleshooting feedback discord"),
    SettingLink("chat", LINK_PREVIEWS, "Show link cards", "load page titles website previews rich links"),
    SettingLink("chat", "showTaskProgress", "Show Task Progress", "OpenClaw hide progress card progress pill"),
    SettingLink("appearance", "clawLines", "OpenClaw pattern", "OpenClaw plain background contour lines hide pattern"),
    SettingLink("appearance", LAUNCHER_PAGE, "App Icon", "Home screen launcher artwork logo light dark"),
    SettingLink("appearance", APP_BACKGROUND, "App Background", "wallpaper wash blur picture custom solid color glass cards"),
    SettingLink("appearance", CHAT_BACKGROUND, "Chat Background", "wallpaper wash blur picture custom color chat wallpaper"),
    SettingLink("appearance", THEME_PAGE, "Themes", "skin palette desktop look"),
    SettingLink("appearance", DENSITY, "Spacing", "density compact roomy comfortable layout"),
    SettingLink("appearance", ACTIVITY_RING, "Working ring", "busy activity indicator Bot face"),
    SettingLink("appearance", TOP_EDGE, "Top edge activity", "working progress line"),
    SettingLink("appearance", "resetAppearance", "Reset appearance", "Restore defaults for theme backgrounds"),
    SettingLink("appearance", "tintedChat", "Tint chat background"),
    SettingLink("appearance", "pinnedLook", "Pinned Bots", "layout rows faces"),
    SettingLink("appearance", "chatsUnder", "Chats Under Bots", "recent pinned active shortcuts"),
    SettingLink("appearance", "chatsUnderStyle", "Chat connectors", "branches arrows curves quill dots rail dividers"),
    SettingLink("appearance", "showFaces", "Show Bot faces", "avatars"),
    SettingLink("appearance", "contrast", "Increase contrast", "accessibility"),
    SettingLink("appearance", USAGE_LISTS, USAGE_LABEL, "provider usage usage rings usage limits usage remaining plan limits More Bots and Sessions"),
    SettingLink("appearance", "reduceMotion", "Reduce motion", "animations"),
    SettingLink("appearance", REDUCE_TRANSPARENCY, "Reduce transparency", "solid backdrop sheet blur accessibility"),
    SettingLink("chat", EMPTY_GREETING, "Greeting on Empty Chats", "splash intro blank welcome"),
    SettingLink("chat", IN_APP_TIPS, "In-App Tips", "hints guidance"),
    SettingLink("chat", ASK_PROJECT, "New Chat Asks for a Project", "sessions choose folder project prompt"),
    SettingLink("chat", RESUME_LAST, "Reopen Last Chat on Launch", "startup resume session starting tab"),
    SettingLink("chat", OPEN_NEW, "Open on a New Chat", "startup fresh draft"),
    SettingLink("chat", SHORTCUT_BOT, "Shortcut Bot", "side button action button default bot voice note ask every time widget"),
    SettingLink("chat", PIN_SHORTCUTS, "Home screen shortcuts", "launcher pin shortcut widget bot chat voice note quick actions add task home screen job"),
    SettingLink("chat", MAIN_CHAT_BOT, "Main Bot", "chat with ask every time default primary recipient"),
    SettingLink("appearance", PAGE_ACTIONS, "Show Quick Action Field", "Quick Actions by Page bottom field hide search shortcuts"),
    SettingLink("chat", "swipeLeft", "Swipe Left in a Bot’s Chat", "edge right edge gesture drawer chats side question btw threads browser off tab"),
    SettingLink("chat", "plainReplies", "Plain replies", "bubbles background"),
    SettingLink("chat", "messageReactions", "Message reactions", "emoji heart thumbs up tapback"),
    SettingLink("chat", "markdown", "Format Markdown", "rich text"),
    SettingLink("chat", "links", "Open links after review", "browser URL"),
    SettingLink("chat", "timestamps", "Show message times", "timestamps"),
    SettingLink("chat", "tools", "Show tool activity", "steps"),
    SettingLink("chat", FILE_CHANGES, "File Changes", "show file changes folded collapse diffs edits review"),
    SettingLink("chat", "rememberFlash", "Remember Flash Setting", "camera photo auto light"),
    SettingLink("chat", "toolStyle", "Live tool calls", "layout rows bubbles bottom header"),
    SettingLink("chat", "keepSteps", "Tool calls after reply", "hide keep steps completed"),
    SettingLink("chat", "reasoning", "Show thinking", "reasoning"),
    SettingLink("chat", BUSY_SETTING, "Send While Replying", "send while busy auto steer queue"),
    SettingLink("chat", COMPOSER_LAYOUT, "Composer layout", "classic compact message toolbar"),
    SettingLink("chat", "keyboardHelp", "Keyboard shortcuts", "hardware keys hotkeys ctrl meta open quickly"),
    SettingLink("chat", DICTATION_KEY, "Dictation shortcut", "dictate keyboard key speech microphone"),
    SettingLink("chat", "returnSends", "Return sends a message", "enter key"),
    SettingLink("chat", "quickThinking", "Show model and effort above the composer"),
    SettingLink("chat", "attachmentMB", "Largest Attachment", "photo file upload size megabytes"),
    SettingLink("chat", "offline", "Keep recent messages offline", "cache local history"),
    SettingLink("device-access", "deviceHistory", "Recent access", "device history access log activity clear"),
    SettingLink("device-access", "personalTools", "Personal tools", "contacts location calendar events schedule agenda reminders email text drafts clock alarms timers movement steps music"),
    SettingLink("workspace", WIDGET_SETTINGS, "Home screen widgets", "Tasks widget Tiles widget launcher dashboard"),
    SettingLink("workspace", GATEWAY_TASKS, "Tasks for all Bots", "turn off disable shared gateway task tools"),
    SettingLink("workspace", "showTasks", "Show Tasks", "visibility hide tasks"),
    SettingLink(SESSION_SETTINGS, "autoArchive", "Auto-Archive Stale Chats", "old chats retention inactive"),
    SettingLink(SESSION_SETTINGS, "defaultFolder", "Default Project Folder", "directory cwd workspace new chat"),
    SettingLink("messaging", "telegramChannel", "Telegram", "channel setup QR code botfather pairing"),
    SettingLink("messaging", "channelPairing", "Pairing requests", "channels messaging approvals paired users"),
    SettingLink("browser-settings", "PROFILE", "Browser profile", "profile and window Chrome sign-ins choose refresh ownership"),
    SettingLink("browser-settings", "NETWORK", "Local & private URLs", "browser localhost network restrictions opens private addresses routing"),
    SettingLink("browser-settings", "CLOUD", "Browser Use Cloud", "hosted browser account exceptions billing scope"),
    SettingLink("voice", "phoneCalls", "Phone calls", "samplehost phone setup calls history supervision dial"),
    SettingLink("voice", VOICE_ENGINE, "Voice Model", "calls talk standard chained GPT-Live Grok Live engine voice chat mode"),
    SettingLink("voice", BOT_SPEECH, "Read aloud", "text to speech voice speed output TTS playback"),
    SettingLink("voice", READ_REPLIES, READ_REPLIES_TITLE, "automatic reading hands free speak new replies"),
    SettingLink("voice", SEND_MEMO_ON_RELEASE, SEND_MEMO_TITLE, "hold microphone lift voice note recording gesture"),
    SettingLink("voice", "liveWords", "Show live words", "dictation voice prefer offline speech recognition transcription"),
    SettingLink("sounds", "sendSound", "Message sent sound", "audio"),
    SettingLink("sounds", "replySound", "New reply sound", "audio"),
    SettingLink("sounds", REPLY_VARIANT, "Completion sound", "reply cue tone two-note comfort melody"),
    SettingLink("sounds", "haptics", "Haptic feedback", "vibration"),
    SettingLink("notifications", "notifications", "Show alerts", "enable notifications"),
    SettingLink("notifications", INBOX_PREFERENCE, "Gateway alerts", "android background push notifications firebase"),
    SettingLink("notifications", "liveReplies", "Live replies", "background progress lock screen live activities"),
    SettingLink("notifications", "banners", "Bot activity banners", "reply peek"),
    SettingLink("notifications", "previews", "Show message previews", "alert previews")
) + modelPolicyLinks + AlertKind.entries.map { SettingLink("notifications", it.preference, it.label, "notification events") }

internal fun searchControls(query: String, pages: List<Place>, engine: Engine) = controls.filter { hit ->
    pages.any { it.id == hit.page } && !(engine == Engine.OPENCLAW && hit.page == "models") && when (hit.key) {
        SEND_MEMO_ON_RELEASE -> engine != Engine.OPENCLAW
        BOT_BACKUP, INBOX_PREFERENCE, ASK_PROJECT, "messageReactions", WIDGET_SETTINGS, GATEWAY_TASKS, "showTasks", "attachmentMB", "manageProfiles", "compareBots", "phoneCalls", "notify-credits", "notify-backgroundDone", "notify-task" -> engine != Engine.OPENCLAW
        "telegramChannel", "allGateways" -> engine == Engine.HERMES
        READ_ONLY -> engine != Engine.DEMO
        "showTaskProgress", "clawLines" -> engine == Engine.OPENCLAW
        else -> true
    } && hit.matches(query)
} + themeMatches(query, pages, engine)

@Composable internal fun SettingAnchor(m: HqModel, page: String, key: String, content: @Composable () -> Unit) {
    val target = m.settingTarget
    val focused = target?.page == page && target.key == key
    val requester = remember { BringIntoViewRequester() }
    LaunchedEffect(focused) {
        if (focused) {
            withFrameNanos { }
            requester.bringIntoView()
            delay(2600)
            if (m.settingTarget == target) m.settingTarget = null
        }
    }
    Box(Modifier.fillMaxWidth().testTag("setting-$key").bringIntoViewRequester(requester)
        .background(if (focused) accent.copy(alpha = .14f) else Color.Transparent)) { content() }
}
