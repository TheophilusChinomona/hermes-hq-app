package com.hqbot.android.linked

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private enum class RowMenu { ACTIONS, SECTIONS, REMOVE }

@OptIn(ExperimentalFoundationApi::class, androidx.compose.ui.ExperimentalComposeUiApi::class)
@Composable
internal fun LinkedBotItem(
    item: LinkedRow,
    choices: LinkedChoices,
    sections: List<String>,
    onChange: (LinkedChoices) -> Unit,
    onOpen: (LinkedRow) -> Unit,
    onInfo: (LinkedRow) -> Unit,
) {
    if (!choices.isCurrent(item)) return
    val bot = item.row.bot
    val large = LocalDensity.current.fontScale >= 1.5f
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val available = sections.filter { it.isNotBlank() && validSection(it) }.distinct()
    var menu by remember(item.owner, item.account, item.key, choices, sections) { mutableStateOf<RowMenu?>(null) }
    val current by rememberUpdatedState(item)
    fun change(next: LinkedChoices) {
        menu = null
        if (current === item && next != choices) onChange(next)
    }
    fun actions() { menu = RowMenu.ACTIONS }
    val label = "Actions for ${bot.name} on ${item.sourceTitle}"
    Row(Modifier.fillMaxWidth().semantics { testTagsAsResourceId = true }.padding(end = 6.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).testTag("bots.linked.row." + item.key)
                .onPreviewKeyEvent {
                    if (it.type == KeyEventType.KeyDown && it.isShiftPressed && it.key == Key.F10) {
                        actions()
                        true
                    } else false
                }
                .combinedClickable(
                    role = Role.Button, onClickLabel = "Open chat with ${bot.name} on ${item.sourceTitle}",
                    onClick = { if (current === item) onOpen(item) }, onLongClickLabel = label,
                    onLongClick = { actions() },
                )
                .heightIn(min = 76.dp).padding(start = 20.dp, end = 6.dp, top = 10.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            LinkedFace(bot, 55.dp)
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(bot.name, Modifier.weight(1f), fontWeight = FontWeight.Medium, fontSize = 17.sp,
                        letterSpacing = (-0.15).sp, maxLines = if (large) 2 else 1, overflow = TextOverflow.Ellipsis)
                    if (item.row.pinned) Icon(Icons.Rounded.PushPin, "Pinned", Modifier.size(16.dp), tint = muted)
                }
                Text(bot.description, color = muted, fontSize = 15.sp, lineHeight = 20.sp,
                    maxLines = if (large) 3 else 2, overflow = TextOverflow.Ellipsis)
            }
        }
        Box {
            IconButton(onClick = { actions() }, modifier = Modifier.testTag("bots.linked.menu." + item.key)) {
                Icon(Icons.Rounded.MoreHoriz, label, tint = muted)
            }
            DropdownMenu(
                expanded = menu == RowMenu.ACTIONS || menu == RowMenu.SECTIONS,
                onDismissRequest = { menu = null },
                modifier = Modifier.testTag("bots.linked.actions").semantics { testTagsAsResourceId = true }
                    .onPreviewKeyEvent {
                        if (it.type == KeyEventType.KeyDown && it.key == Key.DirectionLeft && menu == RowMenu.SECTIONS) {
                            actions()
                            true
                        } else false
                    },
            ) {
                if (menu == RowMenu.SECTIONS) {
                    DropdownMenuItem(
                        text = { Text("Back") }, onClick = { actions() },
                        leadingIcon = { Icon(Icons.AutoMirrored.Rounded.ArrowBack, null) },
                        modifier = Modifier.testTag("bots.linked.sections.back"),
                    )
                    HorizontalDivider()
                    for (section in available) {
                        val here = section == item.section
                        DropdownMenuItem(
                            text = { Text(section) },
                            leadingIcon = { Icon(if (here) Icons.Rounded.Check else Icons.Rounded.Folder, null) },
                            modifier = Modifier.testTag("bots.linked.section." + linkedId(section))
                                .semantics { selected = here },
                            onClick = { change(choices.place(item, section = section)) },
                        )
                    }
                    if (item.assignedSection.isNotEmpty()) {
                        DropdownMenuItem(
                            text = { Text("Remove from Section") },
                            leadingIcon = { Icon(Icons.Rounded.FolderOff, null) },
                            modifier = Modifier.testTag("bots.linked.unassign"),
                            onClick = { change(choices.place(item)) },
                        )
                    }
                } else {
                    DropdownMenuItem(
                        text = { Text(if (item.row.pinned) "Unpin" else "Pin") },
                        leadingIcon = { Icon(Icons.Rounded.PushPin, null) },
                        modifier = Modifier.testTag("bots.linked.pin"),
                        onClick = { change(choices.place(item, pinned = !item.row.pinned)) },
                    )
                    DropdownMenuItem(
                        text = { Text("Bot Info") }, leadingIcon = { Icon(Icons.Rounded.Info, null) },
                        modifier = Modifier.testTag("bots.linked.info"),
                        onClick = {
                            menu = null
                            if (current === item) onInfo(item)
                        },
                    )
                    for (delta in listOf(-1, 1)) {
                        if (!item.canMove(delta)) continue
                        val earlier = delta < 0
                        val title = if (item.row.pinned) {
                            if (earlier) "Move Earlier" else "Move Later"
                        } else if (earlier) "Move Up" else "Move Down"
                        DropdownMenuItem(
                            text = { Text(title) },
                            leadingIcon = { Icon(if (earlier) Icons.Rounded.ArrowUpward else Icons.Rounded.ArrowDownward, null) },
                            modifier = Modifier.testTag(if (earlier) "bots.linked.up" else "bots.linked.down"),
                            onClick = { change(choices.move(item, delta)) },
                        )
                    }
                    if (available.isNotEmpty() || item.assignedSection.isNotEmpty()) {
                        DropdownMenuItem(
                            text = { Text("Move to Section") }, leadingIcon = { Icon(Icons.Rounded.Folder, null) },
                            trailingIcon = { Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null) },
                            modifier = Modifier.testTag("bots.linked.sections"),
                            onClick = { menu = RowMenu.SECTIONS },
                        )
                    }
                    HorizontalDivider()
                    DropdownMenuItem(
                        text = { Text("Remove Link", color = MaterialTheme.colorScheme.error) },
                        leadingIcon = { Icon(Icons.Rounded.LinkOff, null, tint = MaterialTheme.colorScheme.error) },
                        modifier = Modifier.testTag("bots.linked.unlink"),
                        onClick = { menu = RowMenu.REMOVE },
                    )
                }
            }
        }
    }
    if (menu == RowMenu.REMOVE) {
        AlertDialog(
            onDismissRequest = { menu = null },
            modifier = Modifier.testTag("bots.linked.remove").semantics { testTagsAsResourceId = true },
            title = { Text("Remove link to ${bot.name}?") },
            text = { Text("This Bot and its chats will stay on the original gateway, ${item.sourceTitle}.") },
            confirmButton = {
                TextButton(onClick = { change(choices.unlink(item)) }, modifier = Modifier.testTag("bots.linked.confirm")) {
                    Text("Remove Link", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { menu = null }, modifier = Modifier.testTag("bots.linked.cancel")) {
                    Text("Cancel")
                }
            },
        )
    }
}
