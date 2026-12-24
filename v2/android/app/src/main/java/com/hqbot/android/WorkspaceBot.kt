package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

/** A page owns its own selection. Reading another Bot's workspace never moves the current chat. */
internal fun workspaceBotChoices(bots: List<Bot>, preferences: org.json.JSONObject) =
    mainBotChoices(bots, preferences).filterNot { it.hidden }

internal fun workspaceBotLabel(bot: Bot, choices: List<Bot>) =
    if (choices.count { it.name.equals(bot.name, ignoreCase = true) } > 1) bot.name + " · @" + bot.key else bot.name

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun WorkspaceBot(
    m: HqModel, origin: MobileGateway, route: String, title: String,
    content: @Composable (api: MobileGateway, bot: Bot, current: () -> Boolean, chooser: @Composable () -> Unit) -> Unit,
) = key(origin, route) {
    val choices = workspaceBotChoices(m.bots, m.prefs).map(m::styled)
    var profile by remember { mutableStateOf(m.prefs.child("pageBots").text(route).ifEmpty { origin.profile }) }
    var picking by remember { mutableStateOf(false) }
    val bot = choices.singleOrNull { it.key == profile }
    val generation = m.workEpoch
    fun present() = m.account?.key == origin.accountId && m.api === origin && m.nav.page == route &&
        m.currentGateway(origin) && m.workEpoch == generation && !m.switching && !m.credentialsForm && m.inForeground
    val chooser: @Composable () -> Unit = {
        if (choices.size > 1 && bot != null) {
            Box(Modifier.testTag("workspace.bot")) {
                LinkRow(title, "bots", workspaceBotLabel(bot, choices), { picking = true })
            }
        }
    }
    if (picking) {
        WorkspaceSheet({ picking = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
            var query by remember { mutableStateOf("") }
            Column(Modifier.fillMaxWidth()) {
                Section(title) { TextButton({ picking = false }) { Text("Done") } }
                LazyColumn(Modifier.weight(1f, fill = false).testTag("workspace.bots")) {
                    val matching = choices.filter { it.name.contains(query, true) || it.key.contains(query, true) }
                    if (matching.isEmpty()) item { EmptyState("No matching Bots", "Try a different name.") }
                    items(matching, key = Bot::key) { choice ->
                        Box(Modifier.testTag("workspace.choose." + choice.key)) {
                            LinkRow(workspaceBotLabel(choice, choices), "bots", if (choice.key == profile) "Selected" else "", {
                                if (present() && workspaceBotChoices(m.bots, m.prefs).any { it.key == choice.key }) {
                                    profile = choice.key
                                    m.setScoped("pageBots", route, profile)
                                    picking = false
                                }
                            })
                        }
                    }
                }
                if (choices.size > 6) SearchField(query, "Search Bots", { query = it })
                Spacer(Modifier.height(12.dp))
            }
        }
    }
    if (bot == null) {
        EmptyState("Choose another Bot", "The selected Bot is hidden or unavailable.", "Choose Bot") { picking = true }
    } else key(profile, generation) {
        val intended = profile
        var attempt by remember { mutableIntStateOf(0) }
        var transport by remember(attempt) { mutableStateOf(origin.takeIf { it.profile == intended }) }
        var error by remember(attempt) { mutableStateOf("") }
        LaunchedEffect(attempt) {
            if (transport == null) {
                try { transport = m.profileGateway(origin, intended) }
                catch (e: kotlinx.coroutines.CancellationException) { throw e }
                catch (e: Exception) { error = e.notice() }
            }
        }
        val target = transport
        if (target != null && m.currentGateway(target)) {
            val current = {
                present() && profile == intended && target.profile == intended && m.currentGateway(target) &&
                    workspaceBotChoices(m.bots, m.prefs).any { it.key == intended }
            }
            content(target, bot, current, chooser)
        } else Column(Modifier.fillMaxSize()) {
            chooser()
            if (target == null && error.isEmpty()) LinearProgressIndicator(Modifier.fillMaxWidth().padding(20.dp))
            else EmptyState("Couldn’t reach this Bot", error.ifEmpty { "The connection ended." }, "Retry") { attempt++ }
        }
    }
}
