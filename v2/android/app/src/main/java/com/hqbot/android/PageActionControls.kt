package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

internal fun HqModel.resting(page: ActionPage, create: Boolean = !readOnly && online): PageAction =
    pageActions.resting(page, create, canStartChat())

private fun HqModel.mainLabel(): String = when {
    prefs.opt(MAIN_CHAT_BOT) == "" -> "Ask Every Time"
    else -> mainBot(bots, prefs, engine)?.let { styled(it).name } ?: "Choose a Bot"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MainBotPicker(m: HqModel, open: Boolean, dismiss: () -> Unit) {
    val owner = remember { m.account?.key }
    val candidates = mainBotChoices(m.bots, m.prefs).map(m::styled)
    val names = candidates.groupingBy { it.name }.eachCount()
    val active = mainBot(m.bots, m.prefs, m.engine)?.key
    fun choose(key: String) {
        if (m.account?.key != owner || m.switching || !m.inForeground ||
            key.isNotEmpty() && mainBotChoices(m.bots, m.prefs).none { it.key == key }) return
        dismiss()
        if (open) m.openPrimary(key) else m.set(MAIN_CHAT_BOT, key)
    }
    WorkspaceSheet(dismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyColumn(Modifier.fillMaxWidth().testTag("main.picker"), contentPadding = PaddingValues(bottom = 20.dp)) {
            item { Section(if (open) "Chat with…" else "Main Bot") }
            items(candidates, key = Bot::key) { bot ->
                val chosen = !open && active == bot.key
                Row(Modifier.fillMaxWidth().testTag("main.choice." + bot.key)
                    .clickable(role = Role.Button) { choose(bot.key) }.semantics { selected = chosen }
                    .heightIn(min = 58.dp).padding(horizontal = 20.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Face(bot, 38.dp)
                    Text(if (names[bot.name] == 1) bot.name else bot.name + " · @" + bot.key,
                        Modifier.weight(1f).padding(horizontal = 12.dp))
                    if (chosen) Icon(Icons.Rounded.Check, "Selected", tint = accent)
                }
            }
            if (!open) item {
                LinkRow("Ask Every Time", "bots", "Choose a Bot when opening chat from a page.", { choose("") }) {
                    if (m.prefs.opt(MAIN_CHAT_BOT) == "") Icon(Icons.Rounded.Check, "Selected", tint = accent)
                }
            }
            item { TextButton(dismiss, Modifier.fillMaxWidth()) { Text("Cancel") } }
        }
    }
}

@Composable
internal fun MainBotSetting(m: HqModel) {
    var choose by remember { mutableStateOf(false) }
    SettingAnchor(m, "chat", MAIN_CHAT_BOT) {
        LinkRow("Main Bot", "bots", m.mainLabel(), { choose = true })
    }
    if (choose) MainBotPicker(m, false) { choose = false }
}

/** Always opens the primary chat. Choosing a recipient for this visit leaves the saved choice intact. */
@Composable
internal fun PageChatButton(page: ActionPage, m: HqModel) {
    var pick by remember { mutableStateOf(false) }
    var change by remember { mutableStateOf(false) }
    val target = mainBot(m.bots, m.prefs, m.engine)
    val label = if (target != null) "Chat with " + m.styled(target).name else "Chat with…"
    fun launch() {
        if (target == null || mainBot(m.bots, m.prefs, m.engine)?.key != target.key) pick = true
        else m.openPrimary(target.key)
    }
    Box(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 7.dp)
        .controlPlate(m.prefs.optBoolean("contrast"))) {
        Row(Modifier.heightIn(min = 50.dp), verticalAlignment = Alignment.CenterVertically) {
            ActionIcon("Choose Main Bot", Icons.Rounded.PeopleOutline) { change = true }
            Row(Modifier.weight(1f).testTag("page.chat." + page.id)
                .clickable(role = Role.Button) { launch() }.heightIn(min = 48.dp).padding(end = 15.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = muted,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                HqIcon("sessions")
            }
        }
    }
    if (pick) MainBotPicker(m, true) { pick = false }
    if (change) MainBotPicker(m, false) { change = false }
}

@Composable
internal fun PageActionSettings(m: HqModel) {
    val settings = m.pageActions
    var expand by remember { mutableStateOf(true) }
    val ids = m.pages.map { it.id }.toSet()
    Section("Quick Actions by Page")
    SettingAnchor(m, "appearance", PAGE_ACTIONS) {
        Toggle("Show Quick Action Field", settings.enabled, if (settings.enabled)
            "Choose a shortcut for each page on this device." else
            "Keep a shortcut above the tabs. Turning it off saves your choices and keeps the chat composer.") {
            m.savePageActions(settings.copy(enabled = it))
            expand = true
        }
    }
    if (!settings.enabled) return
    LinkRow(if (expand) "Hide page choices" else "Choose page actions", "more", onClick = { expand = !expand }) {
        Icon(if (expand) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, null)
    }
    if (expand) for (page in ActionPage.entries) {
        val eligible = when (page) {
            ActionPage.MORE -> true
            ActionPage.JOBS -> "jobs" in ids || "openclaw:jobs" in ids
            else -> page.id in ids
        }
        if (eligible) key(page) {
            val selectedChoice = settings.preference(page)
            var menu by remember { mutableStateOf(false) }
            val value = if (selectedChoice == PageAction.CHAT)
                mainBot(m.bots, m.prefs, m.engine)?.let { "Chat with " + m.styled(it).name } else null
            Box(Modifier.testTag("page.settings." + page.id)) {
                LinkRow(page.title, page.icon, value ?: page.label(selectedChoice), { menu = true })
                DropdownMenu(menu, { menu = false }) {
                    page.choices.forEach { choice ->
                        DropdownMenuItem(text = { Text(page.label(choice) + if (choice == page.original) " (Default)" else "") },
                            onClick = {
                                menu = false
                                m.savePageActions(settings.copy(values = settings.values + (page to choice)))
                            }, modifier = Modifier.testTag("page.choice." + choice.name.lowercase()).semantics {
                                selected = choice == selectedChoice
                            }, trailingIcon = { if (choice == selectedChoice) Icon(Icons.Rounded.Check, "Selected") })
                    }
                }
            }
        }
    }
}
