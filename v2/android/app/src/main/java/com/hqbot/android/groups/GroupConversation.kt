package com.hqbot.android.groups

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@Composable
internal fun GroupConversation(h: GroupHub, view: GroupView, conversation: LazyListState) {
    val r = view.room
    val focus = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    val query = h.find.trim()
    val thread = h.threadFilter
    val filtered = h.finding || thread.isNotEmpty()
    val results = rememberLazyListState()
    val list = if (filtered) results else conversation
    val entries = remember(view.entries, r, query, thread) {
        view.entries.asReversed().filter {
            (thread.isEmpty() || it.threadKey == thread) && (query.isEmpty() || it.displayText.contains(query, true) ||
                it.speaker(r).contains(query, true) || it.files.any { label -> label.contains(query, true) })
        }
    }
    val showStop = if (r.hosted) (view.working || view.blocked || view.pending) && view.allows("groups.stop")
        else h.interruptible || h.book.waiting != null
    val subtitle = when {
        thread.isNotEmpty() -> "Thread · ${entries.size} messages"
        !view.writable && !h.stale -> "Read-only · ${r.source}"
        else -> "${r.members.size} Bots · ${r.source}"
    }

    BoxWithConstraints(Modifier.fillMaxSize()) {
        val compact = maxHeight < 360.dp
        val tiny = maxHeight < 248.dp
        val hideSuggestions = maxHeight < 188.dp
        Column(Modifier.fillMaxSize().onPreviewKeyEvent {
            if (it.type == KeyEventType.KeyDown && (it.isCtrlPressed || it.isMetaPressed) && it.key == Key.F) {
                h.finding = true
                true
            } else false
        }) {
            GroupBar(r.name, subtitle, if (h.finding) "Close search" else if (thread.isNotEmpty()) "All messages"
                else "Back to groups", !h.busy, h::back, onTitle = { h.pane = GroupPane.Info }) {
                if (showStop && h.finding) GroupIcon(Icons.Outlined.StopCircle, "Stop discussion",
                    h.interruptible || h.writable, "groups.stop") { h.stop(view) }
                GroupIcon(if (h.finding) Icons.Outlined.Close else Icons.Outlined.Search,
                    if (h.finding) "Close find" else "Find messages") {
                    h.finding = !h.finding
                    h.find = ""
                }
                GroupIcon(Icons.Outlined.Info, "Group info", !h.busy, "groups.info") { h.pane = GroupPane.Info }
            }
            if (h.finding) {
                val search = remember { FocusRequester() }
                GroupSearch(h.find, "Search loaded messages", Modifier.padding(horizontal = 12.dp)
                    .focusRequester(search).testTag("groups.find")) { h.find = it }
                LaunchedEffect(search) { search.requestFocus() }
            }
            if (thread.isNotEmpty() && !tiny) {
                Row(Modifier.fillMaxWidth().padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Detail("Viewing one thread", 1, modifier = Modifier.weight(1f))
                    TextButton(onClick = { h.threadFilter = "" }) { Text("All messages") }
                }
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                LazyColumn(Modifier.fillMaxSize().testTag("groups.messages"), state = list, reverseLayout = true,
                    verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.Bottom),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp)) {
                    if (tiny && !h.finding) item("status") { DiscussionStatus(h, view) }
                    if (entries.isEmpty()) item {
                        when {
                            h.reading -> Detail("Loading messages…")
                            query.isNotEmpty() || thread.isNotEmpty() -> GroupEmpty("No matching messages", "Try a different word or load more history.")
                            h.stale -> Detail("Refresh to check the group history.")
                            else -> GroupEmpty("Start the conversation", "Type @ to choose who should reply. Everyone in the group can read the conversation.")
                        }
                    }
                    items(entries, key = { "entry/" + it.key }) { entry ->
                        GroupMessage(h, view, entry, focus)
                    }
                    if (view.earlier) item {
                        TextButton(onClick = { h.refresh(earlier = true) }, enabled = !h.reading && !h.busy,
                            modifier = Modifier.fillMaxWidth().testTag("groups.earlier")) { Text("Load earlier messages") }
                    }
                    if (r.omitted > 0 && !r.hosted) item {
                        Detail("The shared copy omits ${r.omitted} earlier messages. This device may have a longer history.")
                    }
                    if (!view.historyComplete) item { Detail("The gateway returned a partial history. Refresh before sending.", danger = true) }
                    item {
                        TextButton(onClick = { h.refresh() }, enabled = !h.busy && !h.reading,
                            modifier = Modifier.fillMaxWidth()) { Text("Refresh group") }
                    }
                }
                val away by remember(list) { derivedStateOf { list.firstVisibleItemIndex > 0 || list.firstVisibleItemScrollOffset > 120 } }
                if (away) FilledTonalButton(onClick = { scope.launch { list.scrollToItem(0) } },
                    modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 4.dp)) {
                    Text(if (query.isBlank()) "Latest message" else "Latest match")
                }
            }
            // Stable keys keep the reader's place while loading history. Follow new replies at the bottom only.
            LaunchedEffect(query, thread, filtered) {
                if (filtered && entries.isNotEmpty()) results.scrollToItem(0)
            }
            var newest by remember(list) { mutableStateOf(entries.firstOrNull()?.key) }
            LaunchedEffect(list, entries.firstOrNull()?.key) {
                val previous = newest
                newest = entries.firstOrNull()?.key
                if (previous != null && previous != newest && list.firstVisibleItemScrollOffset == 0 &&
                    entries.getOrNull(list.firstVisibleItemIndex - (if (tiny && !h.finding) 1 else 0))?.key == previous) list.scrollToItem(0)
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            if (h.finding) Detail("${entries.size} loaded matches", modifier = Modifier.padding(12.dp))
            else {
                if (!tiny) DiscussionStatus(h, view)
                GroupComposer(h, view, focus, showStop, compact, hideSuggestions)
            }
        }
    }
}

@Composable
private fun GroupMessage(h: GroupHub, view: GroupView, entry: GroupEntry, focus: FocusRequester) {
    val room = view.room
    val member = room.member(entry.member)
    val speaker = entry.speaker(room)
    val mine = entry.mine
    val colors = MaterialTheme.colorScheme
    var options by remember { mutableStateOf(false) }
    fun compose() {
        h.finding = false
        h.find = ""
        if (focusable(h)) runCatching { focus.requestFocus() }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        if (mine) Spacer(Modifier.weight(1f))
        else if (member != null) Initial(member, Modifier.padding(top = 6.dp))
        Column(Modifier.weight(8f), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Column(Modifier.weight(1f, fill = false), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
                    Text(speaker, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold,
                        color = if (mine) colors.onSurface else colors.primary)
                    Detail(groupTime(entry.at, full = true), 1)
                }
                Box {
                    GroupIcon(Icons.Outlined.MoreHoriz, "Options for $speaker at ${groupTime(entry.at, true)}",
                        enabled = !h.busy) { options = true }
                    DropdownMenu(expanded = options, onDismissRequest = { options = false }) {
                        DropdownMenuItem(text = { Text("Reply in thread") }, enabled = focusable(h),
                            onClick = { options = false; h.replyTo(entry); compose() })
                        if (entry.threadKey != h.threadFilter) DropdownMenuItem(text = { Text("View thread") },
                            onClick = { options = false; h.threadFilter = entry.threadKey; h.find = ""; h.finding = false })
                        if (member != null && member.available &&
                            addresses(member.tag, room.members).members == setOf(member.id))
                            DropdownMenuItem(text = { Text("Mention ${member.tag}") },
                            enabled = focusable(h), onClick = {
                                options = false
                                h.insert(member.tag + " ")
                                compose()
                            })
                        if (entry.draftText.isNotBlank()) {
                            DropdownMenuItem(text = { Text(if (mine) "Edit as new message" else "Add to group draft") },
                                enabled = focusable(h) && h.field.text.length + entry.draftText.length + 2 <= 64_000,
                                onClick = {
                                    options = false
                                    h.insert(entry.draftText)
                                    compose()
                                })
                            DropdownMenuItem(text = { Text("Use in @${h.selected} draft") }, onClick = {
                                options = false
                                h.open {
                                    GroupForm(h, "Add to @${h.selected} draft?", "Add to draft",
                                        onSubmit = { h.dismiss(); h.directDraft(entry.draftText) }) {
                                        Detail("Copy this message from ${room.name} into your direct chat draft. Nothing will be sent.")
                                        SelectionContainer { Text(entry.draftText) }
                                    }
                                }
                            })
                        }
                    }
                }
            }
            Surface(color = if (mine) colors.primaryContainer else colors.surfaceContainerHigh,
                contentColor = if (mine) colors.onPrimaryContainer else colors.onSurface,
                shape = RoundedCornerShape(16.dp, 16.dp, if (mine) 4.dp else 16.dp, if (mine) 16.dp else 4.dp)) {
                Column(Modifier.padding(horizontal = 12.dp, vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    PostedRecording(h, view, entry)
                    if (entry.displayText.isNotEmpty()) SelectionContainer { Text(entry.displayText, style = MaterialTheme.typography.bodyLarge) }
                    for (file in entry.files) Text("Attachment · $file", style = MaterialTheme.typography.labelMedium)
                    if (entry.truncated) Text("Shortened in shared history", style = MaterialTheme.typography.labelMedium)
                }
            }
        }
        if (!mine) Spacer(Modifier.weight(.6f))
    }
}

private fun focusable(h: GroupHub) = h.canEditDraft

@Composable
private fun GroupComposer(
    h: GroupHub, view: GroupView, focus: FocusRequester, showStop: Boolean, compact: Boolean, hideSuggestions: Boolean,
) {
    val field = h.field
    val draft = h.draft
    val r = view.room
    val mention = if (field.selection.collapsed) mentionEdit(field.text, field.selection.start) else null
    val suggestions: List<Pair<String, String>> = if (mention == null) emptyList() else buildList {
        if ("everyone".startsWith(mention.query, true)) add("everyone" to "@everyone · Every Bot")
        for (seat in r.members) {
            if (seat.available && addresses(seat.tag, r.members).members == setOf(seat.id) &&
                (seat.handle.startsWith(mention.query, true) || seat.label.contains(mention.query, true))) {
                add(seat.handle to seat.caption)
            }
        }
        if (mention.query.isNotBlank() && "all".startsWith(mention.query, true)) add("all" to "@all · Everyone")
    }
    val issue = remember(view, draft) { sendIssue(view, draft) }
    val canReview = h.writable && h.book.outbox == null && issue == null
    fun insert(handle: String) {
        val change = mention?.apply(field.text, handle) ?: return
        h.edit(TextFieldValue(change.first, TextRange(change.second)))
        focus.requestFocus()
    }
    fun review() {
        if (!canReview || showStop) return
        h.reviewMessage(view, draft)
    }
    Column(Modifier.fillMaxWidth().padding(start = 10.dp, end = 6.dp, bottom = 8.dp)) {
        if (draft.reply.isNotEmpty() && !compact) {
            val origin = view.entries.firstOrNull { it.key == draft.reply }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Detail(if (origin == null) "Reply · original message isn’t loaded" else
                    "Reply to ${origin.speaker(r)} · ${origin.displayText}", 1, modifier = Modifier.weight(1f))
                GroupIcon(Icons.Outlined.Close, "Remove reply", !h.busy) { h.replyTo(null) }
            }
        }
        draft.memo?.let { GroupRecording(h, view, it) }
        if (suggestions.isNotEmpty() && focusable(h) && !hideSuggestions) {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((handle, caption) in suggestions) AssistChip(onClick = { insert(handle) }, label = { Text(caption) })
            }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (!showStop) RecordForGroup(h, view)
            OutlinedTextField(value = field, onValueChange = h::edit, enabled = focusable(h),
                modifier = Modifier.weight(1f).testTag("groups.composer").focusRequester(focus).onPreviewKeyEvent { e ->
                    if (e.type != KeyEventType.KeyDown) false else when {
                        e.key == Key.Tab && !e.isShiftPressed && !hideSuggestions && suggestions.isNotEmpty() -> { insert(suggestions.first().first); true }
                        e.key == Key.Enter && (e.isCtrlPressed || e.isMetaPressed) -> { review(); true }
                        else -> false
                    }
                }, maxLines = if (compact) 1 else 4, shape = RoundedCornerShape(20.dp),
                trailingIcon = if (compact && draft.reply.isNotEmpty()) {
                    { GroupIcon(Icons.Outlined.Close, "Remove reply", !h.busy) { h.replyTo(null) } }
                } else null,
                label = { Text(if (draft.reply.isEmpty()) "Message ${r.name}" else "Reply in thread",
                    maxLines = 1, overflow = TextOverflow.Ellipsis) },
                placeholder = { Text("Type @ to mention a Bot", maxLines = 1, overflow = TextOverflow.Ellipsis) })
            if (showStop) GroupIcon(Icons.Outlined.StopCircle, "Stop discussion",
                h.interruptible || h.writable, "groups.stop") { h.stop(view) }
            else GroupIcon(Icons.AutoMirrored.Outlined.Send, "Review message", canReview, "groups.review", ::review)
        }
        if (issue != null && issue != CHECK_MEMO && issue != ROOM_CHANGED &&
            (field.text.isNotBlank() || draft.memo != null) && view.maySend && h.book.outbox == null) {
            Detail(issue, if (compact) 1 else 2, danger = true, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.padding(top = 4.dp))
        }
    }
}
