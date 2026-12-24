package com.hqbot.android

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal data class DrawerCounts(val chats: Int, val projects: Int, val needs: Int, val working: Int, val unread: Int) {
    val summary get() = "$chats " + (if (chats == 1) "chat" else "chats") +
        (if (projects == 0) "" else " · $projects " + if (projects == 1) "project" else "projects")
}

/** Counts use the unfiltered roster. A zero in one filter must not hide the way out. */
internal fun DrawerDirectory.counts(states: Map<String, ChatSnapshot>): DrawerCounts {
    val all = (primary.map { it.conversation } + conversations).distinctBy { it.key }
    val ordinary = conversations.filter { it.planChat == null }
    return DrawerCounts(ordinary.size, ordinary.mapNotNull { it.drawerProject() }.distinct().size,
        all.count { it.needsAnswer(states[it.key]) }, all.count { it.working(states[it.key]) }, all.count { it.unread })
}

@Composable
internal fun DrawerToolbar(
    m: HqModel, bot: Bot?, roster: List<Bot>, counts: DrawerCounts, filter: String,
    onFilter: (String) -> Unit, onScope: (String) -> Unit, close: () -> Unit,
    searching: Boolean, query: String, search: (String?) -> Unit,
) {
    val all = bot == null
    val label = bot?.name ?: "All Bots"
    var choose by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        IconButton(close, Modifier.controlPlate().size(48.dp)) { Icon(Icons.Rounded.Close, "Close chats") }
        Box(Modifier.weight(1f).padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
            Row(Modifier.controlPlate().testTag("drawer.scope")
                .clickable(enabled = m.origin == null, role = Role.Button, onClickLabel = "Choose Bot") { choose = true }
                .heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) {
                if (bot != null) Face(bot, 28.dp)
                else Icon(Icons.Rounded.People, null, Modifier.size(25.dp), tint = accent)
                Column(Modifier.weight(1f, false)) {
                    Text(label, maxLines = 1, fontSize = 15.sp, lineHeight = 18.sp,
                        fontWeight = FontWeight.SemiBold, overflow = TextOverflow.Ellipsis)
                    Text(counts.summary, maxLines = 2, fontSize = 12.sp, lineHeight = 15.sp,
                        color = muted, overflow = TextOverflow.Ellipsis)
                }
                if (m.origin == null) Icon(Icons.Rounded.ExpandMore, null, Modifier.size(16.dp), tint = muted)
            }
            DropdownMenu(choose, { choose = false }) {
                val names = roster.groupingBy { it.name }.eachCount()
                val scopes = listOf("" to "All Bots") + roster.map {
                    it.key to (if (names[it.name] == 1) it.name else it.name + " · " + it.key)
                }
                for ((id, name) in scopes) {
                    val active = (bot?.key ?: "") == id
                    DropdownMenuItem(text = { Text(name) },
                        modifier = Modifier.testTag("drawer.scope." + id.ifEmpty { "all" }).semantics { selected = active },
                        trailingIcon = { if (active) Icon(Icons.Rounded.Check, "Selected") },
                        onClick = { choose = false; onScope(id) })
                }
            }
        }
        if (m.canStartChat()) IconButton(onClick = {
            close()
            if (bot == null) m.composing = true else m.newChat(bot)
        }, modifier = Modifier.controlPlate().size(48.dp).semantics {
            contentDescription = if (all) "New Chat" else "New chat with $label"
        }) {
            HqIcon("edit", 23.dp)
        } else Spacer(Modifier.width(48.dp))
    }
    val hint = if (all) "Search all chats" else "Search this Bot’s chats"
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton({ search(if (searching) null else "") }, Modifier.testTag("drawer.search")) {
            Icon(if (searching) Icons.Rounded.Close else Icons.Rounded.Search, if (searching) "Close search" else hint)
        }
        Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            @Composable fun chip(tag: String, name: String, amount: Int) {
                val active = filter == name
                Row(Modifier.testTag("drawer." + tag).heightIn(min = 48.dp)
                    .semantics { selected = active }
                    .clickable(role = Role.Button) { onFilter(if (active) "All" else name) },
                    verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.clip(CircleShape).background(if (active) accent.copy(alpha = .13f) else well)
                        .padding(horizontal = 10.dp, vertical = 7.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        val color = if (active) accent else muted
                        Text(name, fontSize = 13.sp, lineHeight = 17.sp, color = color, fontWeight = FontWeight.Medium)
                        Text(amount.toString(), fontSize = 13.sp, lineHeight = 17.sp, color = color, fontWeight = FontWeight.Bold)
                    }
                }
            }
            chip("needs", "Needs You", counts.needs)
            chip("working", "Working", counts.working)
            chip("unread", "Unread", counts.unread)
        }
        MenuButton(if (all) "Filter chats" else "Filter this Bot’s chats") { done ->
            listOf("All", "Unread", "Working", "Needs You", "Pinned", "Drafts").forEach { name ->
                Choice(name, done) { onFilter(name) }
            }
        }
    }
    if (searching) {
        val focus = remember { FocusRequester() }
        Box(Modifier.focusRequester(focus)) { SearchField(query, hint, { search(it) }) }
        LaunchedEffect(focus) { focus.requestFocus() }
    }
}
