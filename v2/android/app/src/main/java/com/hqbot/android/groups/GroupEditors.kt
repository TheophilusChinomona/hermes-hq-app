package com.hqbot.android.groups

import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

@Composable
internal fun MembersForm(h: GroupHub, index: GroupIndex, before: GroupView? = null) {
    val room = before?.room
    val old = room?.members.orEmpty()
    val initial = remember {
        room?.members?.map { it.profile } ?: index.bots.filter {
            it.profile == h.selected && !it.hidden && !it.readOnly
        }.map { it.profile }
    }
    var picked by remember { mutableStateOf(initial) }
    var query by remember { mutableStateOf("") }
    var name by remember { mutableStateOf(room?.name.orEmpty()) }
    val caps = before?.features ?: index.features
    val hosted = room?.hosted ?: caps.hosts(picked)
    // A hosted photo must never silently become a shared photo after a roster change.
    var picture by remember(hosted) { mutableStateOf<String?>(null) }
    var preparing by remember(hosted) { mutableStateOf(false) }
    val lead = before?.context?.takeIf { it.routing == "lead" }?.lead
    val seats = runCatching { rosterFor(picked, index.bots, old) }.getOrNull()
    val nameIssue = if (room == null && name.isNotEmpty()) nextNameIssue(name, index.rooms) else null
    val issue = when {
        nameIssue != null -> nameIssue
        picked.size !in 2..6 -> "Choose two to six Bots."
        seats == null -> "Remove any unavailable Bot before saving."
        hosted && picked.any { !caps.canSeat(it) } -> "Choose Bots this gateway can seat."
        lead != null && seats.none { it.id == lead } ->
            "Choose another Lead Bot before removing this one."
        room == null && !hosted && !index.mirrorWritable -> "This selection can’t run on the gateway or in this app."
        room != null && !room.editableRoster -> "Manage these members on the original gateway."
        else -> null
    }
    val label = when {
        room != null -> "Save members"
        hosted -> "Create group"
        else -> "Create app-run group"
    }
    val dirty = picked != initial || name != room?.name.orEmpty() || picture != null
    GroupForm(h, if (room == null) "New group chat" else "Edit members", label,
        enabled = dirty && !preparing && issue == null && seats != null && name.isNotBlank() &&
            (room == null || before?.idle == true && h.writable), dirty = dirty, tag = "groups.members.save",
        onSubmit = {
            if (room == null) h.create(index, name.trim(), picked, picture)
            else if (before != null && seats != null) h.members(before, seats)
        }) {
        if (room == null) {
            OutlinedTextField(name, { name = it }, label = { Text("Group name") }, singleLine = true,
                isError = nameIssue != null, modifier = Modifier.fillMaxWidth().testTag("groups.name"),
                supportingText = { Text("${name.trim().points()} / 64") })
            val preview = GroupRoom(index.primary, "", name, seats.orEmpty(), null, hosted = hosted, picture = picture)
            key(hosted) {
                RoomPhotoPicker(h, preview, preparing, { preparing = it }) { picture = it }
            }
            Detail(if (hosted) "The photo stays on this device." else "The group photo is shared with members.")
        } else Text(room.name, style = MaterialTheme.typography.titleMedium)
        Caption("${picked.size} of 6 Bots selected")
        if (picked.isNotEmpty()) Detail(picked.joinToString(" · ") { id ->
            (seats?.singleOrNull { it.profile == id } ?: old.singleOrNull { it.profile == id })?.tag ?: "@$id"
        })
        if (room == null && picked.size >= 2 && issue == null) {
            Detail(if (hosted) "Hosted by @${index.primary}. Hermes runs this discussion on the gateway."
                else "The app will update Bot memberships and a shared history on @${index.primary}. Keep this page open for replies.")
        }
        if (issue != null) Detail(issue, danger = picked.size >= 2 || nameIssue != null)
        GroupSearch(query, "Search Bots") { query = it }
        val missing = picked.filter { id -> index.bots.none { it.profile == id } }
        for (id in missing) {
            GroupRow("@$id", "No longer available", action = { picked = picked - id },
                trailing = { Text("Remove", color = MaterialTheme.colorScheme.error) })
        }
        val term = query.trim().removePrefix("@")
        val visible = index.bots.filter { bot ->
            (!bot.hidden || bot.profile in initial) && (term.isEmpty() || bot.profile.contains(term, true) ||
                bot.display.contains(term, true) || old.any { it.profile == bot.profile && it.handle.contains(term, true) })
        }
        if (visible.isEmpty()) Detail("No matching Bots.")
        for (bot in visible) {
            val on = bot.profile in picked
            val former = old.singleOrNull { it.profile == bot.profile }
            val seat = seats?.singleOrNull { it.profile == bot.profile } ?: former ?:
                Seat(bot.profile, bot.profile, if (bot.profile == "default") "hermes" else bot.profile, bot.display)
            val unavailable = bot.readOnly || room?.hosted == true && !caps.canSeat(bot.profile)
            val enabled = !h.busy && (on || !unavailable && picked.size < 6)
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp)
                .testTag("groups.member.${bot.profile}")
                .toggleable(on, enabled = enabled, role = Role.Checkbox) {
                    picked = if (on) picked - bot.profile else picked + bot.profile
                }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Initial(seat)
                Column(Modifier.weight(1f)) {
                    Text(bot.display)
                    Detail(listOfNotNull(seat.tag, if (seat.handle != bot.profile) bot.profile else null,
                        if (unavailable) "Unavailable" else if (room == null && !caps.canSeat(bot.profile)) "App-run" else null)
                        .joinToString(" · "))
                }
                Checkbox(on, onCheckedChange = null, enabled = enabled)
            }
        }
    }
}

@Composable
internal fun RenameForm(h: GroupHub, view: GroupView) {
    var text by remember { mutableStateOf(view.room.name) }
    val original = remember { h.bookFor(view.room).forDisplay(view.room).picture }
    var picture by remember { mutableStateOf(original) }
    var preparing by remember { mutableStateOf(false) }
    val changed = text.trim() != view.room.name
    val issue = if (changed) nextNameIssue(text, h.directory?.rooms.orEmpty(), view.room.key) else null
    val photo = picture != original
    GroupForm(h, "Name and photo", "Save",
        issue == null && (changed || photo) && h.writable && !preparing,
        dirty = text != view.room.name || photo, onSubmit = { h.rename(view, text.trim(), picture) }) {
        OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth(), singleLine = true,
            label = { Text("Group name") }, isError = issue != null, supportingText = { Text("${text.trim().points()} / 64") })
        if (issue != null) Detail(issue, danger = true)
        RoomPhotoPicker(h, view.room.copy(picture = picture), preparing, { preparing = it }) { picture = it }
        Detail(if (view.room.hosted) "Everyone sees the name. The photo stays on this device."
            else "The name and photo are shared with the group. Members and history stay in place.")
    }
}

@Composable
internal fun OrganizeForm(h: GroupHub, room: GroupRoom) {
    val original = remember { h.bookFor(room) }
    var pin by remember { mutableStateOf(original.pinned > 0) }
    var hide by remember { mutableStateOf(original.hidden) }
    var unread by remember { mutableStateOf(original.unread) }
    var section by remember { mutableStateOf(original.section) }
    val dirty = pin != (original.pinned > 0) || hide != original.hidden || unread != original.unread ||
        section != original.section
    val valid = section.isBlank() || section.messageName().isNotBlank() &&
        section.trim().lowercase() !in setOf("hidden", "pinned", "group chats")
    GroupForm(h, room.name, "Save", dirty && valid, dirty, localOnly = true, onSubmit = {
        h.organize(room) {
            it.copy(pinned = if (pin) original.pinned.takeIf { time -> time > 0 } ?: System.currentTimeMillis() else 0,
                hidden = hide, unread = unread, section = section.trim(),
                lastRead = if (!unread) (if (room.hosted) room.latest else room.updated) else it.lastRead)
        }
        h.dismiss()
        if (unread && h.hasRoom) {
            h.pane = GroupPane.Conversation
            h.find = ""
            h.finding = false
            h.threadFilter = ""
            h.back()
        }
    }) {
        Detail("These choices stay on this device.")
        OptionSwitch("Pinned", pin) { pin = it; if (it) hide = false }
        OptionSwitch("Mark as unread", unread) { unread = it }
        OptionSwitch("Hidden", hide) { hide = it; if (it) pin = false }
        OutlinedTextField(section, { section = it }, Modifier.fillMaxWidth(), label = { Text("Section") },
            singleLine = true, isError = !valid, placeholder = { Text("Group chats") })
        if (!valid) Detail("Choose a different section name of up to 64 characters.", danger = true)
        val sections = h.directory?.rooms.orEmpty().map { h.bookFor(it).section }.filter { it.isNotBlank() }.distinct()
        for (option in sections) GroupRow(option, icon = Icons.Outlined.Folder, action = { section = option })
    }
}

@Composable
internal fun OptionSwitch(text: String, on: Boolean, update: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(on, role = Role.Switch, onValueChange = update),
        verticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f))
        Switch(on, onCheckedChange = null)
    }
}

@Composable
internal fun Choice(text: String, chosen: Boolean, enabled: Boolean = true, action: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(chosen, enabled = enabled, role = Role.RadioButton,
        onClick = action), verticalAlignment = Alignment.CenterVertically) {
        RadioButton(chosen, null, enabled = enabled)
        Spacer(Modifier.width(8.dp))
        Text(text, color = if (enabled) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

internal fun routingLabel(value: String) = when (value) {
    "lead" -> "Lead Bot"
    "auto" -> "Automatic"
    "everyone" -> "Everyone"
    else -> "Gateway setting"
}

@Composable
internal fun ContextForm(h: GroupHub, view: GroupView) {
    var draft by remember { mutableStateOf(view.context) }
    val dirty = draft != view.context
    val issue = draft.issue(view.room, view.modes)
    GroupForm(h, "Room context", "Save context", h.writable && draft.normalized() != view.context && issue == null,
        dirty, onSubmit = { h.context(view, draft) }) {
        Detail("Every Bot in ${view.room.name} can see this purpose and these notes.")
        OutlinedTextField(draft.purpose, { draft = draft.copy(purpose = it) }, Modifier.fillMaxWidth(),
            label = { Text("Purpose") }, maxLines = 5, isError = draft.normalizedPurpose.points() > MAX_PURPOSE,
            supportingText = { Text("${draft.normalizedPurpose.points()} / 500") })
        OutlinedTextField(draft.notes, { draft = draft.copy(notes = it) }, Modifier.fillMaxWidth(),
            label = { Text("Shared notes") }, minLines = 3, maxLines = 8, isError = draft.notesBytes > MAX_NOTES,
            supportingText = { Text("${draft.notesBytes} / 4,096 bytes") })
        if (view.modes.isNotEmpty()) {
            Caption("Who replies")
            for (mode in listOf("everyone", "auto", "lead").filter { it in view.modes }) {
                Choice(routingLabel(mode), draft.routing == mode) { draft = draft.copy(routing = mode) }
            }
        }
        if (draft.routing == "lead") {
            Caption("Lead Bot")
            for (member in view.room.members) {
                Choice(member.caption + if (member.available) "" else " · Unavailable",
                    draft.lead == member.id, member.available) { draft = draft.copy(lead = member.id) }
            }
        }
        if (issue != null) Detail(issue, danger = true)
    }
}

@Composable
internal fun ModeForm(h: GroupHub, view: GroupView, seat: Seat) {
    var original by remember { mutableStateOf("") }
    var mode by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    LaunchedEffect(Unit) {
        try {
            original = h.readMode(view, seat)
            mode = original
        } catch (e: Exception) {
            error = e.groupWords("Couldn’t check this Bot’s approval mode.")
        }
    }
    var confirmOff by remember { mutableStateOf(false) }
    val ready = h.writable && original.isNotEmpty() && mode != original && h.room?.member(seat.id) == seat
    if (!confirmOff) GroupForm(h, "Approvals for ${seat.label}", "Apply to @${seat.profile}", ready, dirty = mode != original, onSubmit = {
        if (mode == "off") confirmOff = true else h.mode(view, seat, original, mode)
    }) {
        Text("This changes every chat and job with @${seat.profile}.")
        if (error.isNotBlank()) Detail(error, danger = true)
        else if (original.isEmpty()) Detail("Checking the current mode…")
        else for (name in listOf("manual", "smart", "off")) {
            Choice(name.replaceFirstChar { it.uppercase() }, name == mode) { mode = name }
        }
        if (mode == "off") Detail("This Bot could act without asking for approval.", danger = true)
    }
    if (confirmOff) AlertDialog(onDismissRequest = { confirmOff = false },
        title = { Text("Turn off approvals for ${seat.label}?") },
        text = { Text("Commands could run without approval in all chats and jobs for @${seat.profile}.") },
        confirmButton = {
            TextButton(enabled = ready && mode == "off", onClick = {
                confirmOff = false
                h.mode(view, seat, original, "off")
            }) { Text("Turn off approvals", color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = { confirmOff = false }) { Text("Cancel") } })

}

@Composable
internal fun DisbandForm(h: GroupHub, view: GroupView) {
    var input by remember { mutableStateOf("") }
    val name = view.room.name
    GroupForm(h, "Disband $name?", "Disband group", h.writable && input == name && !h.draft.present,
        danger = true, onSubmit = { h.disband(view, input) }) {
        Text("This closes the group for all participants on this gateway. You won’t be able to reopen it here.")
        SelectionContainer { Text(name, style = MaterialTheme.typography.titleMedium) }
        OutlinedTextField(input, { input = it }, Modifier.fillMaxWidth(), label = { Text("Type the group name to confirm") },
            singleLine = true)
    }
}
