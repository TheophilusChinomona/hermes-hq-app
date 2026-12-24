package com.hqbot.android.groups

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

@Composable
internal fun MembershipPicker(h: GroupHub, profile: String, close: () -> Unit) {
    val index = h.directory
    val bot = index?.bots?.singleOrNull { it.profile == profile && it.profile == h.selected }
    val rows = remember(index, bot) {
        if (index == null || bot == null) emptyList() else memberships(index, profile)
            .sortedWith(compareBy<BotMembership> { it.adding }.thenBy { it.room.name.lowercase() })
    }
    val joined = rows.filterNot { it.adding }
    val ready = h.usable && !h.reading && bot != null
    val mirror = index?.mirrorWritable == true
    var search by remember { mutableStateOf("") }
    fun review(targets: List<BotMembership>) {
        if (ready && h.directory === index && h.panel == null) h.open { ReviewMembership(h, targets) }
    }
    Dialog(onDismissRequest = { if (!h.busy) close() }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().safeDrawingPadding().imePadding(), contentAlignment = Alignment.Center) {
            Surface(Modifier.padding(10.dp).widthIn(max = 560.dp).fillMaxWidth().fillMaxHeight(.92f)
                .testTag("bot.groups"), shape = RoundedCornerShape(24.dp)) {
                Column {
                    GroupBar(bot?.display ?: "Group Chats", "Group membership", "Back to Bot chats", !h.busy, close) {
                        GroupIcon(Icons.Outlined.Refresh, "Refresh group membership", !h.busy && !h.reading) { h.refresh() }
                    }
                    StatusLine(h)
                    if (h.reading || h.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                    if (index != null && bot != null) {
                        if (rows.isNotEmpty()) GroupSearch(search, "Find a group", Modifier.fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 8.dp)) { search = it }
                        val filtered = rows.filter { it.room.name.contains(search.trim(), ignoreCase = true) }
                        LazyColumn(Modifier.fillMaxWidth().weight(1f).testTag("bot.groups.list"),
                            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            if (index.warning.isNotEmpty()) item { Detail(index.warning) }
                            if (filtered.isEmpty()) item {
                                if (rows.isEmpty()) GroupEmpty("No group chats", "Create one in Group Chats, then return here to edit membership.")
                                else GroupEmpty("No matching groups", "Try another group name.")
                            }
                            items(filtered, key = { it.room.key }) { request ->
                                val room = request.room
                                val issue = request.restriction(mirror)
                                val enabled = ready && issue == null
                                GroupBox(Modifier.testTag("bot.groups.row." + room.key)
                                    .toggleable(!request.adding, enabled, Role.Switch) { review(listOf(request)) }) {
                                    Row(verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        GroupPortrait(h.bookFor(room).forDisplay(room))
                                        Column(Modifier.weight(1f)) {
                                            Text(room.name, style = MaterialTheme.typography.titleMedium)
                                            Detail(room.source + " · " + room.members.size + " Bots")
                                        }
                                        Switch(!request.adding, onCheckedChange = null, enabled = enabled)
                                    }
                                    issue?.let { Detail(it) }
                                }
                            }
                            if (joined.isNotEmpty() && search.isBlank()) item {
                                val all = index.warning.isBlank() && joined.all { it.restriction(mirror) == null }
                                TextButton({ review(joined) }, Modifier.fillMaxWidth(), enabled = ready && all,
                                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) {
                                    Text("Remove from All Group Chats")
                                }
                                if (!all) Detail("Every group must be editable and have at least two other Bots.")
                            }
                        }
                    } else if (index != null && !h.reading) {
                        GroupEmpty("Bot unavailable", "Refresh the Bot list before changing group membership.")
                    }
                }
            }
        }
    }
}

@Composable
private fun ReviewMembership(h: GroupHub, requests: List<BotMembership>) {
    val name = requests.first().bot.display
    val adding = requests.first().adding
    val verb = if (adding) "Add" else "Remove"
    GroupForm(h, "$verb $name?", if (adding) "Add Bot" else "Remove Bot", danger = !adding,
        tag = "bot.groups.confirm", onSubmit = { h.applyMembership(requests) }) {
        if (adding) Text("This Bot will be able to participate in the group.")
        if (requests.size > 1) Text("Groups update one at a time. If a change fails, earlier updates will stay in place.")
        for (request in requests) {
            Caption(request.room.name)
            Detail(request.room.source)
            val kept = request.room.members.filter { it.profile != request.bot.profile }.map { it.label }
            val members = if (adding) kept + name else kept
            Text("Members after this change")
            Text(members.joinToString(", "))
        }
    }
}
