package com.hqbot.android

import android.Manifest
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

@Composable internal fun GatewayList(m: HqModel) {
    var confirm by remember { mutableStateOf<RemovalReview?>(null) }
    var renaming by remember { mutableStateOf<Account?>(null) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Section("Current gateway")
        val current = m.account ?: return@Column
        LinkRow(current.name, "gateway", if (m.online) "Connected" else m.connectionMessage,
            trailing = { Icon(Icons.Rounded.CheckCircle, "Selected", tint = accent) })
        LinkRow("Account", "profile", current.accountLabel, { m.navigate(ACCOUNT_DETAIL) })
        LinkRow("Add gateway", "add", "Hermes or OpenClaw", { m.openLogin() })
        LinkRow("Hermes Cloud", "gateway", "Agents, machines and hosted Desktop", { m.navigate("cloud") })
        if (m.engine != Engine.DEMO) LinkRow("Sign in again", "access", onClick = { m.openLogin(m.account) })
        if (current.engine != Engine.DEMO) {
            var changingAccess by remember(current) { mutableStateOf(false) }
            SettingAnchor(m, "gateway", READ_ONLY) {
                Toggle("Read-only gateway", current.readOnly, "On this device, keep viewing chats and saving local drafts. Block messages and gateway changes.") {
                    if (!m.switching) changingAccess = true
                }
            }
            if (changingAccess) Confirm(if (current.readOnly) "Allow changes?" else "Make this gateway read-only?",
                if (current.readOnly) "Reconnect to " + current.name + " and allow sends, edits and enabled sync settings on this device."
                else "Reconnect to " + current.name + " without sending or changing gateway data. Work already running on the gateway will continue.",
                if (current.readOnly) "Allow changes" else "Use read-only",
                { changingAccess = false }) { changingAccess = false; m.changeReadOnly(current, !current.readOnly) }
        }
        TogetherSetting(m)
        if (m.accounts.isNotEmpty()) Section("Saved on this device")
        m.accounts.forEach { item ->
            LinkRow(item.name, "gateway", item.accountLabel + " · " + item.displayAddress + if (item.readOnly) " · Read-only" else "",
                { if (item != current) m.switch(item) else m.navigate(ACCOUNT_DETAIL) }, {
                IconButton({ renaming = item }) { Icon(Icons.Rounded.Edit, "Rename " + item.name) }
                IconButton({ confirm = m.removalReview(item) }) { Icon(Icons.Rounded.DeleteOutline, "Remove " + item.name) }
            })
        }
        if (m.engine == Engine.DEMO) LinkRow("Leave sample workspace", "close", onClick = { m.switch(m.accounts.firstOrNull()) })
        else LinkRow("Try a sample workspace", "bots", onClick = m::demo)
        LinkRow("HQ 2 guide", "about", onClick = { m.navigate("guide") })
    }
    renaming?.let { item ->
        var value by remember(item) { mutableStateOf(item.name) }
        val name = gatewayLabel(value)
        AlertDialog(onDismissRequest = { renaming = null }, title = { Text("Rename gateway") }, text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("This name is only used on this device. Your gateway address stays the same.")
                Input("Gateway name", value) { value = it }
                if (name == null && value.isNotBlank()) Text("Use a short name without links, passwords or codes.",
                    color = MaterialTheme.colorScheme.error)
            }
        }, dismissButton = { TextButton({ renaming = null }) { Text("Cancel") } }, confirmButton = {
            TextButton({ m.renameGateway(item, value); renaming = null }, enabled = name != null && name != item.name) { Text("Save") }
        })
    }
    confirm?.let { RemovalDialog(m, it) { confirm = null } }
}

@Composable internal fun Toggle(label: String, value: Boolean, detail: String = "", onChange: (Boolean) -> Unit) {
    LinkRow(label, detail = detail, onClick = { onChange(!value) }, trailing = { Switch(value, onChange) })
}

@Composable internal fun Preferences(m: HqModel, route: String) {
    val context = LocalContext.current
    val prefs = m.prefs
    val scope = rememberCoroutineScope()
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        m.set("notifications", allowed)
        if (!allowed) m.notice = "Allow notifications in Android settings to receive alerts."
    }
    var requestingProgress by remember { mutableStateOf<String?>(null) }
    val progressPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        if (m.account?.key == requestingProgress) {
            if (allowed) m.set("notifications", true)
            m.set("liveReplies", allowed)
            if (!allowed) m.notice = "Allow notifications in Android settings to follow replies."
        }
        requestingProgress = null
    }
    @Composable fun setting(key: String, label: String, default: Boolean = false, detail: String = "") =
        SettingAnchor(m, route, key) { Toggle(label, prefs.optBoolean(key, default), detail) { m.set(key, it) } }
    fun permissionStatus(name: String) = if (ContextCompat.checkSelfPermission(context, name) == PackageManager.PERMISSION_GRANTED)
        "Allowed" else "Not allowed"
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 34.dp)) {
        when (route) {
            "appearance" -> {
                Section("Appearance")
                val modes = listOf("system", "light", "dark")
                Segments(listOf("System", "Light", "Dark"), modes.indexOf(prefs.text("theme")).coerceAtLeast(0)) {
                    m.chooseTheme(prefs.activeSkin(m.engine).id, modes[it])
                }
                LinkRow("Themes", "appearance", prefs.activeSkin(m.engine).name, { m.navigate(THEME_PAGE) })
                val base = prefs.activeSkin(m.engine).colors(darkMode, prefs.optBoolean(DESKTOP_LOOK))
                ThemeOverride(m, "Accent", "accent", base.accent)
                Section("Outgoing messages")
                MessageSwatches(m)
                setting("tintedChat", "Tint chat background")
                BackgroundLinks(m)
                LinkRow("App Icon", "appearance", "Home screen artwork and appearance", { m.navigate(LAUNCHER_PAGE) })
                if (m.engine == Engine.OPENCLAW) SettingAnchor(m, route, "clawLines") {
                    Column {
                        Section("OpenClaw pattern")
                        Segments(listOf("Plain", "Contour Lines"), if (prefs.optBoolean("clawLines", true)) 1 else 0) {
                            m.set("clawLines", it == 1)
                        }
                    }
                }
                RosterAppearance(m)
                PageActionSettings(m)
                setting("showFaces", "Show Bot faces", false)
                Section("Text size")
                val sizes = listOf(.9, 1.0, 1.12, 1.25)
                Segments(listOf("Small", "System", "Large", "Larger"),
                    sizes.indexOf(prefs.optDouble("scale", 1.0)).let { if (it < 0) 1 else it }) { m.set("scale", sizes[it]) }
                Section("Accessibility")
                setting("contrast", "Increase contrast")
                SettingAnchor(m, route, USAGE_LISTS) {
                    Toggle(USAGE_LABEL, m.usageOnLists, "Move the provider usage rings from More.", m::moveUsage)
                }
                setting("reduceMotion", "Reduce motion")
                setting(REDUCE_TRANSPARENCY, "Reduce transparency",
                    detail = "Use a solid backdrop behind sheets on this device.")
                AppearanceLayout(m)
            }
            "chat" -> {
                Section("Messages")
                setting("markdown", "Format Markdown", true)
                setting(EMPTY_GREETING, "Greeting on Empty Chats", true)
                setting("plainReplies", "Plain replies", false, "Remove the background behind Bot replies.")
                if (m.engine != Engine.OPENCLAW) setting("messageReactions", "Message reactions", false,
                    "React to saved messages and let Bots react to yours. This choice applies to each Bot when you open its chat.")
                setting("links", "Open links after review", true)
                LinkPreferences(m)
                setting("timestamps", "Show message times")
                setting("tools", "Show tool activity", true)
                if (m.engine == Engine.OPENCLAW) setting("showTaskProgress", "Show Task Progress", true,
                    "Keep the current step above the composer. The full plan stays in Inspector.")
                SettingAnchor(m, route, FILE_CHANGES) { FileChangesPicker(m) }
                SettingAnchor(m, route, "toolStyle") { ToolStylePicker(m) }
                setting("keepSteps", "Tool calls after reply", true, "Keep completed steps in the chat. Failed steps stay visible.")
                setting("reasoning", "Show thinking")
                Section("Gestures")
                MainBotSetting(m)
                ChatEdgeChoice(m)
                SendingSettings(m)
                if (m.engine != Engine.OPENCLAW) setting(ASK_PROJECT, "New Chat Asks for a Project", false,
                    "Choose a Bot and project before opening a new Sessions draft.")
                StartupChoices(m)
                Section("Typing")
                setting("returnSends", "Return sends a message")
                LinkRow("Keyboard shortcuts", "chat", "Navigation, search and typing", { m.keyboard.help = true })
                SettingAnchor(m, route, DICTATION_KEY) { DictationShortcutSetting(m) }
                setting("quickThinking", "Show model and effort above the composer")
                Section("On this device")
                ShortcutSettings(m)
                SettingAnchor(m, route, "rememberFlash") {
                    Toggle("Remember Flash Setting", prefs.optBoolean("rememberFlash"),
                        "Use your last flash choice the next time you open Camera. Otherwise it starts on Auto.") { remember ->
                        if (!remember) m.set("cameraFlash", null)
                        m.set("rememberFlash", remember)
                    }
                }
                if (m.engine != Engine.OPENCLAW) SettingAnchor(m, route, "attachmentMB") {
                    val actual = prefs.fileLimit()
                    var limit by remember(actual) { mutableFloatStateOf(actual.toFloat()) }
                    Column(Modifier.padding(horizontal = 20.dp, vertical = 12.dp)) {
                        Text("Largest Attachment", style = MaterialTheme.typography.bodyLarge)
                        Text(limit.toInt().toString() + " MB · Up to 16 files per message", color = muted)
                        Slider(limit, { limit = kotlin.math.round(it) }, valueRange = 1f..100f, steps = 98,
                            onValueChangeFinished = { m.set("attachmentMB", limit.toInt()) })
                        if (m.engine == Engine.DEMO) Text("The sample workspace keeps up to 10 MB in memory.",
                            style = MaterialTheme.typography.bodySmall, color = muted)
                    }
                }
                setting("offline", "Keep recent messages offline", true, "Store up to 120 recent messages per opened conversation on this device.")
            }
            "notifications" -> {
                Section("On this device")
                SettingAnchor(m, route, "notifications") {
                    Toggle("Show alerts", prefs.optBoolean("notifications"),
                        if (m.engine == Engine.DEMO) "Practice choosing alerts here. The sample won’t notify this device."
                        else "Android can show alerts while HQ is connected. Open the chat to review requests.") { enabled ->
                        if (enabled && m.engine != Engine.DEMO && Build.VERSION.SDK_INT >= 33)
                            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                        else m.set("notifications", enabled)
                    }
                }
                if (m.engine != Engine.OPENCLAW) GatewayAlertsSetting(m)
                SettingAnchor(m, route, "liveReplies") {
                    Toggle("Live replies", prefs.optBoolean("liveReplies") && prefs.optBoolean("notifications"),
                        "Keep receiving a reply after you leave HQ. Android shows private progress until it finishes. Stop following to dismiss the update without canceling the reply.") { enabled ->
                        if (enabled && m.engine != Engine.DEMO && Build.VERSION.SDK_INT >= 33 &&
                            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                            requestingProgress = m.account?.key
                            progressPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                        } else {
                            if (enabled) m.set("notifications", true)
                            m.set("liveReplies", enabled)
                        }
                    }
                }
                setting("banners", "Bot activity banners", true, "See replies from other chats and notices when a Bot uses its computer.")
                setting("previews", "Show message previews", false,
                    "Include the chat title and part of the reply in alerts. Request details stay in HQ.")
                Section("Events")
                for (kind in AlertKind.entries) {
                    if (m.engine == Engine.OPENCLAW && kind in listOf(AlertKind.BACKGROUND, AlertKind.CREDIT, AlertKind.TASK)) continue
                    if (kind == AlertKind.TASK) {
                        setting(kind.preference, kind.label, false, "Check deadlines on this gateway, including in the background. Date-only tasks use 9 AM. Alerts need a connection and may arrive late.")
                    } else setting(kind.preference, kind.label, true)
                }
                LinkRow("Android notification settings", "notifications",
                    if (context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()) "Allowed" else "Not allowed",
                    { context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)) })
                Section("Muted Bots")
                m.bots.forEach { bot ->
                    Toggle(m.styled(bot).name, prefs.isMuted(bot.key), prefs.muteLabel(bot.key)) { m.requestMute(bot.key) }
                }
            }
            "sounds" -> {
                Section("While a chat is open")
                setting("sendSound", "Message sent sound")
                setting("replySound", "New reply sound", true)
                SettingAnchor(m, route, REPLY_VARIANT) { SoundOptions(m) }
                setting("haptics", "Haptic feedback", true, "Use Android’s touch feedback for gestures and actions.")
                val feedback = androidx.compose.ui.platform.LocalHapticFeedback.current
                LinkRow("Preview feedback", "audio", "Your device’s sound and vibration settings apply.", {
                    feedback.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress)
                    m.playChatSound(reply = true, preview = true)
                })
                Section("Background alerts")
                LinkRow("Notification sounds", "notifications", "Choose reply and request sounds in Android settings.", {
                    context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
                })
            }
            "voice" -> {
                if (m.engine != Engine.OPENCLAW) {
                    Section("Calls")
                    VoiceModelSetting(m)
                    LinkRow("Voice call", "audio", "In chat, tap the waveform or choose Talk from the + menu. Hold the waveform for voice options.")
                    LinkRow("Phone calls", "audio", "Phone setup, supervision and call history", { m.phones.show() })
                }
                Section("Dictation")
                setting("liveWords", "Show live words", m.engine == Engine.DEMO,
                    "Preview words as you speak. Choose on-device, Android or Hermes each time you dictate.")
                if (m.engine != Engine.OPENCLAW) {
                    Section("Voice memos")
                    setting(SEND_MEMO_ON_RELEASE, SEND_MEMO_TITLE, false,
                        "Hold the chat mic and release to send to the Bot shown. Slide left to cancel or up to lock. " +
                            "An existing draft or a locked recording always goes to review. Only on this device.")
                }
                Section("Read aloud")
                setting(READ_REPLIES, READ_REPLIES_TITLE, false,
                    "Read new replies in the open chat using an installed Android voice. Leaving the chat stops playback.")
                SettingAnchor(m, route, BOT_SPEECH) {
                    Column(Modifier.padding(horizontal = 18.dp, vertical = 8.dp)) {
                        m.bot?.let { bot ->
                            Text("Voice for " + m.styled(bot).name, color = muted)
                            com.hqbot.android.speech.SpeechSettings(rememberReader(m))
                        } ?: Text("Choose a Bot to set its voice.")
                    }
                }
                LinkRow("Microphone", "mic", permissionStatus(Manifest.permission.RECORD_AUDIO), { m.navigate("device-access") })
            }
            "device-access" -> {
                SettingAnchor(m, route, "personalTools") {
                    Column(Modifier.padding(16.dp)) { com.hqbot.android.device.DeviceAccess(m.engine == Engine.DEMO) }
                }
                LinkRow("Recent access", "access", "Personal tools history on this device", {
                    m.navigate(com.hqbot.android.device.DEVICE_HISTORY_ROUTE)
                })
                Section("Android permissions")
                LinkRow("Camera", "photos", permissionStatus(Manifest.permission.CAMERA))
                LinkRow("Microphone", "mic", permissionStatus(Manifest.permission.RECORD_AUDIO))
                LinkRow("Notifications", "notifications", if (context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()) "Allowed" else "Not allowed")
                LinkRow("Photos and files", "photos", "Only items you pick are available to HQ.")
                LinkRow("Manage permissions", "access", onClick = {
                    context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.packageName)))
                })
            }
            "workspace" -> {
                Section("Workspace")
                if (m.engine != Engine.OPENCLAW) {
                    SharedTaskSetting(m)
                    LinkRow("Home screen widgets", "apps", "Preview Tasks and Tiles on this device", { m.navigate(WIDGET_SETTINGS) })
                    setting("showTasks", "Show Tasks", true,
                        "On this device only. Hiding Tasks keeps your saved pin order.")
                }
                Section("Start on")
                m.pins.forEach { key ->
                    val current = prefs.text("start").ifEmpty { m.pins.first() } == key
                    LinkRow(m.placeFor(key)?.label ?: "More", m.placeFor(key)?.icon ?: "more", m.pluginDetail(key).orEmpty(), onClick = { m.set("start", key) },
                        trailing = { if (current) Icon(Icons.Rounded.Check, "Selected", tint = accent) })
                }
                LinkRow("Edit Tabs", "pin", onClick = { m.navigate("edit-tabs") })
            }
            "backup-reset" -> {
                var restore by remember { mutableStateOf<JSONObject?>(null) }
                var reset by remember { mutableStateOf(false) }
                val owner = m.account?.key
                val export = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
                    if (uri == null || owner != m.account?.key) return@rememberLauncherForActivityResult
                    scope.launch {
                        try {
                            val data = exportPreferences(prefs).toString(2)
                            withContext(Dispatchers.IO) {
                                val output = context.contentResolver.openOutputStream(uri, "wt") ?: throw GatewayError()
                                output.bufferedWriter().use { it.write(data) }
                            }
                            m.notice = "Settings exported."
                        } catch (_: Exception) { m.notice = "Couldn’t write this settings file." }
                    }
                }
                val import = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                    if (uri == null || owner != m.account?.key) return@rememberLauncherForActivityResult
                    scope.launch {
                        try {
                            val data = withContext(Dispatchers.IO) {
                                val input = context.contentResolver.openInputStream(uri) ?: throw GatewayError()
                                val buffer = CharArray(65_537)
                                var used = 0
                                input.bufferedReader().use { reader ->
                                    while (used < buffer.size) {
                                        val n = reader.read(buffer, used, buffer.size - used)
                                        if (n <= 0) break
                                        used += n
                                    }
                                }
                                require(used <= 65_536)
                                restorePreferences(JSONObject(String(buffer, 0, used)))
                            }
                            restore = data
                        } catch (_: Exception) { m.notice = "Choose a valid HQ Android settings backup." }
                    }
                }
                if (m.engine != Engine.OPENCLAW) {
                    Section("On the gateway")
                    LinkRow("Bot settings backup", "bots", "Export, import or reset settings for the current Bot.",
                        { m.navigate(BOT_BACKUP) })
                }
                Section("On this device")
                LinkRow("Export Settings", "backup", "Appearance, chat preferences and tabs only. Sign-ins, messages and drafts stay on this device.",
                    { export.launch("HQ-settings.json") })
                LinkRow("Import Settings", "files", "Review before applying.", { import.launch(arrayOf("application/json", "text/plain")) })
                LinkRow("Reset local preferences", "settings", "Restore the default appearance, chat preferences and tabs.", { reset = true })
                if (reset) Confirm("Reset preferences?", "Your conversations, drafts and saved gateways will stay on this device.",
                    "Reset", { reset = false }, true) { m.restoreSettings(JSONObject()) }
                restore?.let { data ->
                    Confirm("Apply these settings?", "Replace the local appearance, chat options and tabs for " + m.account!!.name + ".",
                        "Apply", { restore = null }) { m.restoreSettings(data) }
                }
            }
            "about" -> {
                Section("HQ Bot for Android")
                LinkRow("Version", "about", BuildConfig.VERSION_NAME + " (" + BuildConfig.VERSION_CODE + ")")
                com.hqbot.android.about.AboutSection.entries.forEach { page ->
                    LinkRow(page.title, if (page.route == "privacy") "access" else "about", onClick = { m.navigate(page.route) })
                }
                LinkRow("Help and diagnostics", "about", "Troubleshooting, support and privacy", { m.navigate("support") })
                CommunityLink(m)
                LinkRow("HQ 2 guide", "about", onClick = { m.navigate("guide") })
                LinkRow("Gateway", "gateway", m.account!!.name, { m.navigate("gateway") })
                LinkRow("Android", "devices", Build.VERSION.RELEASE)
            }
        }
    }
}

private val switches = setOf(DESKTOP_LOOK, "clawLines", "showTaskProgress", "contrast", "reduceMotion", REDUCE_TRANSPARENCY, "tintedChat", "showFaces", "timestamps",
    "markdown", "links", "haptics", "sendSound", "replySound", "returnSends", "quickThinking", "tools", "keepSteps", "plainReplies", "reasoning", "showTasks", "alphabetical", "oldest", ACTIVITY_RING, TOP_EDGE)
internal val portablePreferences = switches + setOf(SKIN, CLAW_SKIN, "theme", "toolStyle", FILE_CHANGES, "swipeLeft", "accent", "bubble", "pins", "scale", "rate", "start", "attachmentMB", REPLY_VARIANT, DENSITY, BUSY_SETTING, COMPOSER_LAYOUT)
internal fun exportPreferences(data: JSONObject): JSONObject {
    val safe = JSONObject()
    for (key in portablePreferences) if (data.has(key)) safe.put(key, data.get(key))
    return obj("format" to "hq.android.preferences.v1", "settings" to safe)
}
internal fun restorePreferences(data: JSONObject): JSONObject {
    require(data.text("format") == "hq.android.preferences.v1")
    val prefs = data.getJSONObject("settings")
    val accepted = JSONObject()
    for (key in portablePreferences) {
        if (!prefs.has(key)) continue
        val value = prefs.get(key)
        require(when (key) {
            "pins" -> value is JSONArray && value.length() in 1..32 &&
                value.strings().distinct().size == value.length() && value.strings().all(Directory::validPin)
            BUSY_SETTING -> value is String && ReplyMode.read(value) != null
            COMPOSER_LAYOUT -> value in setOf("classic", "compact")
            DENSITY -> value is String && RowSpacing.entries.any { it.name == value }
            SKIN -> value is String && value in hermesSkinIds
            CLAW_SKIN -> value is String && value in allSkinIds
            "theme" -> value in setOf("system", "light", "dark")
            "toolStyle" -> value is String && value in toolStyles
            FILE_CHANGES -> value is String && value in fileChangeStyles
            "swipeLeft" -> value is String && ChatEdge.entries.any { it.key == value }
            "accent" -> value is String && value in accents
            "bubble" -> value == "violet" || messageChoice(value, true) != null
            "start" -> value is String && (value == "more" || Directory.validPin(value))
            "attachmentMB" -> value is Int && value in 1..100
            REPLY_VARIANT -> validSound(value) != null
            "scale" -> value is Number && value.toDouble() in listOf(.9, 1.0, 1.12, 1.25)
            "rate" -> value is Number && value.toDouble() in listOf(.8, 1.0, 1.25, 1.5)
            else -> value is Boolean
        })
        accepted.put(key, value)
    }
    return accepted
}

@Composable internal fun Favorites(m: HqModel, close: () -> Unit = {}) {
    var text by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf<String?>(null) }
    val saved = m.prefs.child("saved")
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 20.dp)) {
        Section("Quick Actions")
        Column(Modifier.padding(horizontal = 20.dp)) {
            OutlinedTextField(text, { text = it }, modifier = Modifier.fillMaxWidth(), minLines = 2, maxLines = 6,
                label = { Text("Save a reusable prompt") })
            Button({ m.setScoped("saved", id(), text.trim()); text = "" }, enabled = text.isNotBlank(),
                modifier = Modifier.padding(top = 8.dp)) { Text("Save prompt") }
        }
        Section("Saved messages and prompts")
        if (saved.length() == 0) EmptyState("No favorites yet", "Save a prompt here or use the menu on any message.")
        for (key in saved.keys()) {
            val body = saved.text(key)
            LinkRow(body.take(140), "favorites", onClick = { selected = body },
                trailing = { IconButton({ m.setScoped("saved", key, null) }) { Icon(Icons.Rounded.RemoveCircleOutline, "Remove from Favorites") } })
        }
    }
    selected?.let { prompt ->
        Confirm("Insert in draft?", prompt.take(420), "Insert", { selected = null }) { close(); m.append(prompt) }
    }
}
