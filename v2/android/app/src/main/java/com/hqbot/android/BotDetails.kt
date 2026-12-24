package com.hqbot.android

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hqbot.android.modelpolicies.Area

@Composable private fun InfoGroup(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    if (title != null) Text(title, color = muted, fontWeight = FontWeight.SemiBold, fontSize = 18.sp,
        modifier = Modifier.padding(start = 32.dp, end = 16.dp, top = 18.dp, bottom = 8.dp).semantics { heading() })
    val shape = RoundedCornerShape(25.dp)
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).clip(shape)
        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape), content = content)
}

@Composable private fun Line() {
    HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable private fun Item(
    title: String, icon: ImageVector? = null, value: String = "", subtitle: String = "",
    enabled: Boolean = true, destructive: Boolean = false, action: (() -> Unit)? = null,
) {
    val ink = when {
        !enabled -> muted
        destructive -> MaterialTheme.colorScheme.error
        else -> MaterialTheme.colorScheme.onSurface
    }
    Row(Modifier.fillMaxWidth()
        .then(if (action == null) Modifier else Modifier.clickable(enabled = enabled, role = Role.Button, onClick = action))
        .heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (icon != null) Icon(icon, null, tint = ink, modifier = Modifier.size(24.dp))
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 17.sp, lineHeight = 22.sp, color = ink)
            if (subtitle.isNotEmpty()) Text(subtitle, color = muted, style = MaterialTheme.typography.bodyMedium)
        }
        if (value.isNotBlank()) Text(value, Modifier.widthIn(max = 135.dp), color = muted, fontSize = 16.sp)
        if (action != null) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = muted, modifier = Modifier.size(19.dp))
    }
}

@Composable private fun Explanation(text: String) {
    Text(text, Modifier.padding(start = 32.dp, end = 24.dp, top = 4.dp, bottom = 8.dp),
        style = MaterialTheme.typography.bodyMedium, color = muted)
}

private fun HqModel.hasPage(id: String) = pages.any { it.id == id } && (origin == null || linkedRoute(id))

@Composable private fun ModelLabel(m: HqModel, label: String, bot: Bot, ready: Boolean, open: () -> Unit) {
    val names = (m.api as? HermesGateway)?.menuLabels
    val brand = com.hqbot.android.quota.providerBrand(bot.provider)
    val display = if (bot.model.isBlank()) "Gateway default" else modelTitle(bot.model, bot.provider, names)
    Row(Modifier.fillMaxWidth().clickable(enabled = ready, role = Role.Button, onClick = open)
        .heightIn(min = 76.dp).padding(horizontal = 18.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        if (brand == "custom") HqIcon("models", 27.dp, tint = accent)
        else Box(Modifier.size(27.dp), contentAlignment = Alignment.Center) {
            com.hqbot.android.quota.ProviderLogo(brand)
        }
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyMedium, color = muted)
            Text(display, fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
        }
        if (ready) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = muted, modifier = Modifier.size(20.dp))
    }
}

@Composable internal fun BotAbout(m: HqModel, bot: Bot, brain: () -> Unit) {
    val context = LocalContext.current
    val linked = m.origin != null
    val ready = m.online && m.api?.profile == bot.key
    InfoGroup {
        if (bot.description.isNotBlank()) {
            Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("About", color = muted, style = MaterialTheme.typography.bodyMedium)
                Text(bot.description, fontSize = 17.sp)
            }
            Line()
        }
        Item("Handle", value = "@" + bot.key) {
            m.notice = ToolClipboard.copy(context, "@" + bot.key, "Bot handle")
        }
        Line()
        ModelLabel(m, "Model & reasoning", bot, true, brain)
    }
    if (m.engine != Engine.OPENCLAW) {
        InfoGroup("Computer") {
            Item("View Screen", Icons.Rounded.DesktopWindows, subtitle = "See its desktop live", enabled = ready) {
                m.navigate("watch-computer")
            }
            Line()
            Item("Watch Browser", Icons.Rounded.Language, subtitle = "See its browser live, or take it over", enabled = ready) {
                m.navigate("watch-browser")
            }
            if (!linked && m.hasPage("browser-settings")) {
                Line()
                Item("Profile and Window", Icons.Rounded.Web, subtitle = "Choose how this Bot browses", enabled = ready) {
                    m.searchSetting(controls.first { it.page == "browser-settings" && it.key == "PROFILE" })
                }
            }
            if (m.hasPage("terminal")) {
                Line()
                Item("Terminal", Icons.Rounded.Terminal, subtitle = "Type commands on its computer", enabled = ready) {
                    m.navigate("terminal")
                }
            }
        }
        BotScreenInfo(m, bot, heading = false)
    }
    InfoGroup("Gateway") {
        if (linked) Item("Open Full Bot Info", Icons.Rounded.Launch, subtitle = "Switch to " + m.account?.name, action = m::fullLinkedInfo)
        else Item(m.account?.name.orEmpty(), Icons.Rounded.Dns) { m.navigate("gateway") }
    }
}

@Composable internal fun BotBrain(m: HqModel, bot: Bot) {
    val claw = m.engine == Engine.OPENCLAW
    val linked = m.origin != null
    val ready = m.api?.profile == bot.key && m.online
    val summary = rememberBrainSummary(m, bot)
    val canPick = !claw || (m.api as? ClawGateway)?.can("models.list") == true
    fun policy(area: Area) {
        if (m.bot?.key != bot.key || m.api?.profile != bot.key) return
        m.navigate("model-policies")
        if (m.nav.page == "model-policies") m.settingTarget = modelPolicyLinks.first { it.key == "modelPolicies." + area.name }
    }
    InfoGroup {
        ModelLabel(m, "Default model", bot, canPick && ready) { m.navigate("models") }
        if (bot.provider.isNotBlank()) {
            Line()
            Item("Provider", value = providerTitle(bot.provider, (m.api as? HermesGateway)?.menuLabels))
        }
        if (!claw && m.hasPage("config")) {
            Line()
            Item("Reasoning effort", Icons.Rounded.Psychology, value = summary?.effort.orEmpty(), enabled = ready) { m.searchSetting(controls.first { it.key == "agent.reasoning_effort" }) }
        }
    }
    Explanation("Applies to " + m.styled(bot).name + " only. A chat can still switch its own model.")
    if (!claw && !m.readOnly) {
        Spacer(Modifier.height(12.dp))
        InfoGroup {
            Item("Context window", Icons.Rounded.AspectRatio, value = summary?.context.orEmpty(), enabled = ready) { policy(Area.WINDOW) }
            Line()
            Item("Fallback models", Icons.Rounded.SwapVert, enabled = ready) { policy(Area.FALLBACKS) }
            Line()
            Item("Auxiliary models", Icons.Rounded.Layers, enabled = ready) { policy(Area.TASKS) }
            Line()
            Item("Subagents", Icons.Rounded.PeopleOutline, value = summary?.subagents.orEmpty(), enabled = ready) { policy(Area.LIMITS) }
        }
    }
    val pages = if (claw) listOf("openclaw:files" to "Agent Files & Workspace", "openclaw:skills" to "Skills",
        "openclaw:dreaming" to "Dreaming", "openclaw:memory" to "Memory & Wiki")
    else listOf("instructions" to "Instructions", "marketplace" to "Skills & Plugins", "memory" to "Memory",
        "plugin-page.hermes-hq-gbrain" to "GBrain", "capabilities" to "Capabilities", "connectors" to "Connectors")
    val visible = pages.filter { (route, _) -> m.hasPage(route) }
    if (visible.isNotEmpty() || linked) InfoGroup("Tools and memory") {
        for ((index, item) in visible.withIndex()) {
            if (index > 0) Line()
            Item(item.second, enabled = ready) { m.navigate(item.first) }
        }
        if (linked) {
            if (visible.isNotEmpty()) Line()
            Item("Open Full Bot Info", Icons.Rounded.Launch, subtitle = "Switch to " + m.account?.name, action = m::fullLinkedInfo)
        }
    }
}

@Composable internal fun BotConversations(m: HqModel, bot: Bot, all: () -> Unit) {
    val home = primaryThread(bot, m.threads)
    val chats = m.threads.filter {
        it.profile == bot.key && it.key != home.key && !it.fresh && !it.hidden && !it.archived &&
            it.key !in m.deletingKeys
    }.sortedByDescending { it.updated }.take(3)
    InfoGroup("Conversations") {
        Item("Bot Chat", Icons.Rounded.ChatBubbleOutline) { m.openBot(bot) }
        for (thread in chats) {
            Line()
            Item(thread.title, value = timeLabel(thread.updated)) { m.open(thread) }
        }
        Line()
        Item("All Chats with " + m.styled(bot).name, Icons.Rounded.Forum, action = all)
        if (m.canStartChat()) {
            Line()
            Item("New Chat", Icons.Rounded.Edit) { m.newChat(bot) }
        }
        if (!home.fresh && !home.archived && m.threads.any { it.key == home.key }) {
            Line()
            TextButton({ m.markRead(listOf(home), !home.unread) }, Modifier.padding(horizontal = 6.dp, vertical = 4.dp)) {
                Text(if (home.unread) "Mark Bot Chat as Read" else "Mark Bot Chat as Unread", fontSize = 16.sp)
            }
        }
    }
    if (m.hasPage("groups")) InfoGroup("Group Chats") {
        val source = m.api
        if (m.canStartChat() && source != null && source.profile == bot.key && m.currentGateway(source)) {
            var managing by remember(source, bot.key) { mutableStateOf(false) }
            Item("Add to Group Chat…", Icons.Rounded.GroupAdd) { managing = true }
            if (managing) {
                MultiBotPage(m, source, "groups", closeMembership = { managing = false })
            }
            Line()
        }
        Item("Group Chats", Icons.Rounded.Groups) { m.navigate("groups") }
    }
}

@Composable internal fun BotArtifacts(m: HqModel, bot: Bot) {
    val source = m.api
    if (source == null || source.profile != bot.key || m.origin != null || !m.currentGateway(source)) {
        EmptyState("Artifacts unavailable", "Reconnect to this Bot to load its files.")
        return
    }
    val thread = m.selected?.takeIf { it.profile == bot.key }
    fun current() = m.nav.page == "bot-info" && m.api === source && m.bot?.key == bot.key &&
        m.inForeground && !m.switching && m.currentGateway(source)
    CompositionLocalProvider(LocalWorkspaceChats provides m.workspaceChats(source, "bot-info")) {
        WithTileHost(m, source) {
            com.hqbot.android.library.LibraryPage("artifacts", source, thread?.sid.orEmpty(), thread?.cwd.orEmpty(),
                m.prefs.child("library"), mapOf(bot.key to bot.name), { key, value ->
                    if (current()) m.setScoped("library", key, value)
                }, { profile, sid, text ->
                    if (current() && profile == bot.key) m.libraryDraft(profile, sid, text)
                }, onBoard = { if (current()) m.widgetRevision++ }, artifactOwner = bot.key)
        }
    }
}

@Composable private fun BotOrganization(m: HqModel, bot: Bot, edit: () -> Unit) {
    val pinned = botPins(m.bots, m.prefs)
    val hidden = hiddenBots(m.bots, m.prefs)
    val editor = m.api?.takeIf { m.engine != Engine.OPENCLAW && !m.readOnly && !m.switching &&
        it.profile == bot.key && m.currentGateway(it) }
    var target by remember { mutableStateOf<SectionTarget?>(null) }
    InfoGroup("Organize") {
        Toggle("Pinned", bot.key in pinned) { value ->
            m.set("botPins", org.json.JSONArray(if (value) (pinned + bot.key).distinct() else pinned - bot.key))
        }
        Line()
        Toggle("Show in Bots", bot.key !in hidden) { value ->
            m.set("hiddenBots", org.json.JSONArray(if (value) hidden - bot.key else (hidden + bot.key).distinct()))
        }
        if (editor != null) {
            val rows = m.ordinaryThreads.asSequence().filter { it.key !in m.deletingKeys && !it.archived }
                .groupBy { it.profile }.mapValues { it.value.maxByOrNull(ThreadRef::updated) }
            val roster = orderedBots(m.bots.map(m::styled), m.prefs, rows).map(Bot::membership)
            val sections = com.hqbot.android.botsections.botSections(roster, m.sectionDocument)
            val group = sections.firstOrNull { bot.key in it.members }?.name.orEmpty()
            Line()
            Item("Section", value = group.ifBlank { "Unassigned" }) {
                target = SectionTarget(editor, "move", profile = bot.key)
            }
            target?.let { active -> RosterSectionEditor(m, active, roster) { target = null } }
        }
        Line()
        Item("Customize", Icons.Rounded.Palette, subtitle = "Name, face, section and color", action = edit)
    }
}

@Composable internal fun BotPreferences(m: HqModel, bot: Bot, edit: () -> Unit) {
    val isMuted = m.prefs.isMuted(bot.key)
    InfoGroup("Notifications") {
        Item("Mute Notifications", value = if (isMuted) "On" else "Off") { m.requestMute(bot.key) }
    }
    Explanation("Only on this device. Approval requests still notify you.")
    if (m.hasPage("voice")) InfoGroup("Talk") {
        if (m.engine != Engine.OPENCLAW) {
            var picking by remember(m.account?.key, bot.key) { mutableStateOf(false) }
            Item("Voice Model on This Device", subtitle = m.prefs.voiceChoice(bot.key)?.title ?: "Device Default") {
                picking = true
            }
            if (picking) VoiceModelPicker(m, bot) { picking = false }
            Line()
        }
        Item("Voice", Icons.Rounded.GraphicEq, value = "Text to Speech") {
            m.searchSetting(controls.first { it.key == BOT_SPEECH })
        }
    }
    if (!m.prefs.optBoolean(DESKTOP_LOOK)) {
        InfoGroup("Messages") { MessageSwatches(m, bot) }
        Explanation("The color of your messages in this Bot’s chats. Choose Chat Bubbles to follow the app or Face to match this Bot.")
    }
    BotOrganization(m, bot, edit)
    if (m.hasPage("profiles")) InfoGroup("Profile") {
        if (m.api?.profile == bot.key && m.online && !m.readOnly && !m.switching) {
            Item("Duplicate Bot", Icons.Rounded.ContentCopy) { m.reviewBotProfile(bot.key, deleting = false) }
            Line()
        }
        Item("Bot Profiles", Icons.Rounded.Badge) { m.navigate("profiles") }
        if (bot.key != "default" && !bot.isDefault && m.api?.profile == bot.key && m.engine != Engine.OPENCLAW &&
            m.origin == null && !m.readOnly) {
            Line()
            Item("Delete Bot", Icons.Rounded.DeleteOutline, enabled = m.online && !m.switching && !m.changing,
                destructive = true) { m.reviewBotProfile(bot.key, deleting = true) }
        }
    }
}
