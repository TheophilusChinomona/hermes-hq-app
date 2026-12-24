@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private fun starterImage(name: String): ImageVector = when (name) {
    "folder" -> Icons.Rounded.Folder
    "email" -> Icons.Rounded.MailOutline
    "changes" -> Icons.Rounded.Difference
    "compare" -> Icons.Rounded.ViewColumn
    "search" -> Icons.Rounded.Search
    "checklist" -> Icons.Rounded.Checklist
    "edit" -> Icons.Rounded.Edit
    else -> Icons.Rounded.Description
}

@Composable
internal fun SessionIntroduction(m: HqModel, ref: ThreadRef, bot: Bot, draft: Draft, locked: Boolean) {
    val account = remember { m.account?.key }
    var choose by remember { mutableStateOf(false) }
    var projects by remember { mutableStateOf(false) }
    var naming by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val intro = m.prefs.optBoolean(EMPTY_GREETING, true)
    val eligible = m.canStartChat() && !locked && !m.changing && !draft.uncertain &&
        m.pendingPicker == null && m.activeMemo == null
    val candidates = mainBotChoices(m.bots, m.prefs).map(m::styled)
    val projectLabel = ref.project.ifBlank { ref.cwd.substringAfterLast('/') }
    val starters = remember(bot.name, bot.description, projectLabel) {
        sessionStarters(bot, projectLabel.isNotBlank())
    }
    fun current() = m.account?.key == account && m.selected?.key == ref.key && m.nav.page == "conversation" &&
        m.inForeground && !m.switching && m.sending[ref.key] != true && m.loading[ref.key] != true &&
        m.drafts[ref.key]?.input == draft.input && m.drafts[ref.key]?.uncertain == false
    BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        val roomy = maxHeight >= 415.dp
        val showFace = intro && maxHeight >= 250.dp
        Column(Modifier.widthIn(max = 490.dp).fillMaxWidth().verticalScroll(rememberScrollState())
            .padding(horizontal = if (maxWidth < 350.dp) 19.dp else 36.dp, vertical = 14.dp),
            horizontalAlignment = Alignment.CenterHorizontally) {
            if (showFace) {
                Face(bot, if (roomy) 78.dp else 54.dp)
                Spacer(Modifier.height(10.dp))
            }
            Box {
                Row(Modifier.testTag("chat.start.bot").clickable(enabled = eligible, role = Role.Button) {
                    focus.clearFocus()
                    choose = true
                }.heightIn(min = 48.dp).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Chat with " + bot.name, Modifier.weight(1f, false), fontWeight = FontWeight.SemiBold,
                        fontSize = 22.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    if (eligible) Icon(Icons.Rounded.ExpandMore, null, tint = muted)
                }
                DropdownMenu(choose, { choose = false }) {
                    val counts = candidates.groupingBy { it.name }.eachCount()
                    candidates.forEach { next ->
                        val chosen = next.key == ref.profile
                        DropdownMenuItem(text = {
                            Text(if (counts[next.name] == 1) next.name else next.name + " · @" + next.key)
                        }, leadingIcon = { Face(next, 30.dp) },
                            trailingIcon = { if (chosen) Icon(Icons.Rounded.Check, "Selected", tint = accent) },
                            modifier = Modifier.testTag("chat.start.bot." + next.key).semantics { selected = chosen },
                            onClick = {
                                choose = false
                                if (!chosen && eligible && current() &&
                                    mainBotChoices(m.bots, m.prefs).any { it.key == next.key }) {
                                    // A different Bot has its own projects. A matching title or id is insufficient.
                                    m.newChat(next)
                                }
                            })
                    }
                }
            }
            if (m.engine != Engine.OPENCLAW) {
                TextButton(onClick = { focus.clearFocus(); projects = true }, enabled = eligible,
                    modifier = Modifier.testTag("chat.start.project").semantics {
                        contentDescription = "Choose a Project"
                        if (projectLabel.isNotEmpty()) stateDescription = projectLabel
                    }) {
                    Icon(Icons.Rounded.FolderOpen, null, tint = muted)
                    Spacer(Modifier.width(8.dp))
                    Text(projectLabel.ifBlank { "Choose a Project" }, color = muted, fontSize = 17.sp,
                        maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            if (intro && m.prefs.optBoolean(IN_APP_TIPS, true) && draft.acceptsStarter() &&
                !locked && !m.readOnly && ref.key in m.drafts) {
                HorizontalDivider(Modifier.padding(top = 12.dp, bottom = 6.dp))
                starters.forEachIndexed { index, example ->
                    Row(Modifier.fillMaxWidth().testTag("chat.intro.starter." + index)
                        .clickable(role = Role.Button, onClickLabel = "Insert in draft") {
                            val latest = m.drafts[ref.key]
                            if (current() && latest != null && latest.acceptsStarter()) {
                                m.edit(latest.copy(text = example.message))
                                m.keyboard.focus = WorkspaceKeyboard.FocusRequest(KeyIntent.MESSAGE)
                            }
                        }.heightIn(min = if (roomy) 54.dp else 48.dp).padding(vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        val color = when (index) {
                            0 -> accents.getValue("orange")
                            1 -> accents.getValue("green")
                            else -> accent
                        }
                        Icon(starterImage(example.symbol), null, Modifier.size(22.dp),
                            tint = if (darkMode && index != 2) color.lift(.48f) else color)
                        Text(example.title, Modifier.weight(1f).padding(horizontal = 12.dp), fontSize = 17.sp)
                        Icon(Icons.Rounded.NorthEast, null, Modifier.size(18.dp), tint = muted)
                    }
                }
            }
            if (draft.title.isEmpty()) TextButton({ focus.clearFocus(); naming = true }, enabled = !locked) {
                Icon(Icons.Rounded.Edit, null, Modifier.size(18.dp))
                Spacer(Modifier.width(5.dp))
                Text("Name Chat")
            }
            if (!m.online) Text("You can keep writing a draft while offline.", color = muted)
        }
    }
    if (projects) WorkspaceSheet(onDismissRequest = { projects = false },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        NewChatProject(m, bot, { projects = false; choose = true }, { projects = false })
    }
    if (naming) ChatOptions(m, ref, naming = true) { naming = false }
}
