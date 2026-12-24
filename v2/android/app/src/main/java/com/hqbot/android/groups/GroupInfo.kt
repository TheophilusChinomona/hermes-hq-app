package com.hqbot.android.groups

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

@Composable
internal fun GroupInfo(h: GroupHub, view: GroupView) {
    val r = view.room
    val index = h.directory
    val idle = view.idle && h.book.outbox == null && h.book.plan == null
    val editing = h.writable && idle
    GroupBar("Group info", r.name, "Back to group", !h.busy, onBack = h::back) {
        GroupIcon(Icons.Outlined.Refresh, "Refresh group info", !h.busy && !h.reading) { h.refresh() }
    }
    LazyColumn(Modifier.fillMaxSize().testTag("groups.details"), contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                GroupPortrait(h.bookFor(r).forDisplay(r))
                Column(Modifier.weight(1f)) {
                    Text(r.name, style = MaterialTheme.typography.titleLarge)
                    Detail(r.source + " · ${r.members.size} Bots")
                }
                if (view.allows("groups.rename")) GroupIcon(Icons.Outlined.Edit, "Edit group name and photo", editing) {
                    h.open { RenameForm(h, view) }
                }
            }
        }
        if (!view.writable || !idle) item {
            Detail(when {
                r.revision == null -> NO_REVISION
                !view.writable -> READ_ONLY
                else -> BUSY
            })
        }
        item {
            GroupBox {
                GroupRow("Activity", view.activity.lastOrNull()?.text.orEmpty(), Icons.Outlined.History,
                    action = { h.pane = GroupPane.Activity })
                GroupRow("Mute group replies", muteLabel(h.mutedUntil(r)), Icons.Outlined.NotificationsOff,
                    enabled = h.stored && !h.busy, action = { h.open { MuteForm(h, r) } })
                GroupRow("Organize on this device", "Pin, unread, hidden and section", Icons.Outlined.PushPin,
                    enabled = h.stored, action = { h.open { OrganizeForm(h, r) } })
            }
        }
        item {
            GroupBox {
                Caption("Participants")
                for (seat in r.members) {
                    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(enabled = !h.busy,
                        onClickLabel = "View ${seat.caption}") { h.open { ParticipantForm(h, view, seat) } },
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Initial(seat, large = true)
                        Column(Modifier.weight(1f)) {
                            Text(seat.label, fontWeight = FontWeight.Medium)
                            Detail(listOfNotNull(seat.tag, if (seat.profile.isNotBlank() && seat.profile != seat.handle)
                                "Bot ${seat.profile}" else null, when {
                                seat.remote -> seat.sourceLabel.ifBlank { "Another gateway" }
                                !seat.available -> "No longer available"
                                seat.id in view.holds -> "Paused on this device"
                                view.live.any { it.first == seat.id } -> view.live.first { it.first == seat.id }.second
                                view.context.routing == "lead" && view.context.lead == seat.id -> "Lead Bot"
                                else -> null
                            }).joinToString(" · "))
                        }
                        if (r.hosted && h.gateway.policy.profileApprovalModes && seat.canDrive && view.writable) {
                            GroupIcon(Icons.Outlined.Security, "Approvals for ${seat.caption}", editing) {
                                h.open { ModeForm(h, view, seat) }
                            }
                        } else Icon(Icons.Outlined.ChevronRight, null)
                    }
                }
                when {
                    !r.editableRoster -> Detail("This roster includes remote or ambiguous members. Manage it on the original gateway.")
                    view.allows("groups.members.update") && index != null ->
                        OutlinedButton(onClick = { h.open { MembersForm(h, index, view) } },
                            enabled = editing && (!r.hosted || view.features.driver), modifier = Modifier.fillMaxWidth()) {
                            Text("Edit members")
                        }
                    else -> Detail("Member changes aren’t available on this connection.")
                }
            }
        }
        if (r.hosted && (view.features.methods.contains("groups.context") || view.context != GroupContext())) item {
            GroupBox {
                Caption("Room context")
                SelectionContainer {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(view.context.purpose.ifBlank { "No shared purpose" })
                        if (view.context.notes.isNotBlank()) Text(view.context.notes, style = MaterialTheme.typography.bodyMedium)
                    }
                }
                val lead = if (view.context.routing == "lead") " · " + r.titleFor(view.context.lead) else ""
                Detail("Who replies · " + routingLabel(view.context.routing) + lead)
                if (view.allows("groups.context")) OutlinedButton(
                    onClick = { h.open { ContextForm(h, view) } }, enabled = editing, modifier = Modifier.fillMaxWidth()
                ) { Text("Edit context") }
            }
        }
        if (!r.hosted) item {
            GroupBox {
                Caption("App-run discussion")
                Detail("The gateway shares a recent history with other devices. A longer copy and paused Bots stay here.")
                GroupRow("Detect pause requests", if (r.holdDetection) "On · Say “@name pause” to pause a Bot." else "Off",
                    icon = Icons.Outlined.PauseCircle, enabled = editing,
                    action = if (view.writable) ({
                        h.open {
                            GroupForm(h, "Pause detection", if (r.holdDetection) "Turn off" else "Turn on",
                                onSubmit = { h.detection(view, !r.holdDetection) }) {
                                Text("Change how ${r.name} handles pause, stop and halt near an @mention. Existing pauses can still be released.")
                            }
                        }
                    }) else null)
            }
        }
        if (view.allows("groups.disband")) item {
            GroupBox {
                GroupRow("Disband group", when {
                    h.draft.present -> "Clear this group’s draft first."
                    !idle -> BUSY
                    else -> "Close this group for everyone."
                }, Icons.Outlined.DeleteOutline, enabled = editing && !h.draft.present, danger = true,
                    action = { h.open { DisbandForm(h, view) } })
            }
        }
    }
}

@Composable
internal fun GroupActivityPage(h: GroupHub, view: GroupView) {
    GroupBar("Activity", view.room.name, "Back to group info", !h.busy, onBack = h::back) {
        GroupIcon(Icons.Outlined.Refresh, "Refresh activity", !h.busy && !h.reading) { h.refresh() }
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (view.error.isNotEmpty()) item { Detail(view.error, danger = true) }
        if (view.live.isNotEmpty()) item {
            GroupBox {
                Caption("Now")
                for ((id, status) in view.live) Text("${view.room.titleFor(id)} · $status")
            }
        }
        if (view.activity.isEmpty()) item { GroupEmpty("No recent activity", "Member turns and changes appear here.") }
        items(view.activity.asReversed()) { event ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                val seat = view.room.member(event.member)
                if (seat != null) Initial(seat) else Icon(Icons.Outlined.History, null, Modifier.size(24.dp))
                Column(Modifier.weight(1f)) {
                    Text(if (event.member.isEmpty()) event.text else "${view.room.titleFor(event.member)} · ${event.text}")
                    Detail(groupTime(event.at, full = true))
                }
            }
        }
        if (view.earlier) item {
            TextButton(onClick = { h.refresh(earlier = true) }, enabled = !h.reading && !h.busy) {
                Text("Load earlier activity")
            }
        }
    }
}


@Composable
private fun ParticipantForm(h: GroupHub, view: GroupView, seat: Seat) {
    val here = view.room
    val posts = view.entries.filter { it.member == seat.id }
    val openChat = LocalMemberChat.current
    val unambiguous = here.members.count { it.handle.equals(seat.handle, true) } == 1 &&
        addresses(seat.tag, here.members).members == setOf(seat.id)
    val mention = h.canEditDraft && seat.available && unambiguous && h.field.text.length + seat.tag.length + 3 <= 64_000
    GroupForm(h, seat.label, "Mention ${seat.tag}", enabled = mention, localOnly = true, cancel = "Close",
        onSubmit = {
            h.insert(seat.tag + " ")
            h.find = ""
            h.finding = false
            h.pane = GroupPane.Conversation
            h.dismiss()
        }) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Initial(seat, large = true)
            Column(Modifier.weight(1f)) {
                Text(seat.tag, style = MaterialTheme.typography.titleMedium)
                Detail(if (seat.remote) seat.sourceLabel.ifBlank { "Another gateway" } else "Profile · ${seat.profile}")
                Detail(if (view.context.routing == "lead" && view.context.lead == seat.id) "Lead Bot" else "Group member")
            }
        }
        if (openChat != null && seat.canDrive && seat.binding.isNotBlank() &&
            h.directory?.bots?.any { !it.hidden && it.profile == seat.profile && it.binding == seat.binding } == true) {
            TextButton(onClick = { h.openMember(view, seat, openChat) },
                enabled = h.usable && h.stored && h.room?.member(seat.id) == seat) {
                Text("Chat with ${seat.label}")
            }
        }
        if (seat.id in view.holds) Detail("Paused on this device. Mention this Bot in a message to resume.")
        if (!seat.available || !unambiguous) Detail("An individual mention isn’t available for this Bot.")
        if (seat.remote) Detail("This Bot runs on another gateway. Its connection settings stay there.")
        Caption("In ${here.name}")
        if (posts.isEmpty()) Detail("No replies in the loaded history.")
        for (post in posts.takeLast(3).asReversed()) {
            Detail(groupTime(post.at, true))
            SelectionContainer { Text(post.text, maxLines = 4, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis) }
        }
        TextButton(onClick = {
            h.threadFilter = ""
            h.find = seat.tag
            h.finding = true
            h.pane = GroupPane.Conversation
            h.dismiss()
        }) { Text("Find ${seat.tag} in chat") }
    }
}
