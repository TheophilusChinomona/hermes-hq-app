package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun SideQuestionSheet(m: HqModel, ref: ThreadRef, request: SideRequest, close: () -> Unit) {
    val gateway = m.api
    val claw = gateway as? ClawGateway
    val desk = m.sideDesk
    val kind = request.kind
    val key = ref.key to kind
    val scope = rememberCoroutineScope()
    val rows = desk.chats[ref.key].orEmpty()
    val turns = rows.filter { it.kind == kind }
    val list = rememberLazyListState()
    var words by remember(key) { mutableStateOf(request.text.ifBlank { desk.drafts[key].orEmpty() }) }
    var source by remember(key) { mutableStateOf(request.source) }
    var selection by remember(key) { mutableStateOf(request.selection) }
    var status by remember(key) { mutableStateOf("") }
    var loading by remember(key) { mutableStateOf(false) }
    var refresh by remember { mutableIntStateOf(0) }
    var clear by remember { mutableStateOf<List<SideExchange>?>(null) }
    val pending = turns.any { it.pending }
    val limit = if (claw != null) 400 else 16000
    val focus = remember { FocusRequester() }
    val online = gateway != null && m.currentGateway(gateway) && gateway.profile == ref.profile &&
        m.selected?.key == ref.key && !m.chat?.runtime.isNullOrEmpty() && !ref.fresh
    val canRead = claw?.canSide(ref, "state") == true
    val canAsk = online && !ref.protected && !ref.archived && (claw == null || claw.canSide(ref, "ask"))
    fun valid() = m.selected?.key == ref.key && m.api === gateway && gateway != null && m.currentGateway(gateway)
    LaunchedEffect(gateway, key, refresh, canRead) {
        if (claw == null || !canRead || !online || pending || !valid()) return@LaunchedEffect
        val baseline = desk.chats[ref.key].orEmpty()
        loading = true
        try {
            val history = claw.sideCall(ref, "state", companionParams(ref))
            val current = desk.chats[ref.key].orEmpty()
            if (valid() && current.map { it.copy(unread = false) } == baseline.map { it.copy(unread = false) }) {
                desk.merge(ref.key, companionHistory(history, ref, current))
                status = ""
            }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { status = "Couldn’t load Side Chat. Reload before asking again." }
        finally { loading = false }
    }
    LaunchedEffect(turns) {
        desk.markRead(ref.key, kind)
        if (turns.isNotEmpty()) list.scrollToItem(turns.lastIndex)
    }
    WorkspaceSheet(onDismissRequest = close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(.9f).imePadding().padding(horizontal = 16.dp)
            .padding(bottom = 20.dp).testTag("side-question")) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(if (claw == null) kind.title else "Side Chat", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                if (canRead && !loading && !pending) ActionIcon("Reload side chat", Icons.Rounded.Refresh) { refresh++ }
                if (turns.isNotEmpty() && !pending && !loading && (claw == null || claw.canSide(ref, "reset"))) {
                    TextButton({ clear = turns }) { Text("Clear") }
                }
                ActionIcon("Close side question", Icons.Rounded.Close, close)
            }
            Text(when {
                ref.fresh -> "Start this chat before asking a side question."
                !online -> "Reconnect to this conversation first."
                !canAsk -> "This conversation is read-only for side questions."
                kind == SideKind.BACKGROUND -> "A separate Bot runs this task without the main chat’s history."
                else -> "Ask about the current chat without interrupting it."
            }, color = muted, style = MaterialTheme.typography.bodySmall)
            if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
            LazyColumn(Modifier.fillMaxWidth().weight(1f), state = list, verticalArrangement = Arrangement.spacedBy(12.dp),
                contentPadding = PaddingValues(vertical = 14.dp)) {
                items(turns, key = SideExchange::id) { turn ->
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        SelectionContainer { Text(turn.question, style = MaterialTheme.typography.titleMedium) }
                        when {
                            turn.pending -> LinearProgressIndicator(Modifier.fillMaxWidth())
                            turn.issue.isNotBlank() -> {
                                Text(turn.issue, color = MaterialTheme.colorScheme.error)
                                TextButton({
                                    words = turn.question
                                    selection = turn.selection
                                    desk.drafts[key] = words
                                    focus.requestFocus()
                                }, enabled = canAsk && words.isEmpty()) { Text("Review question") }
                            }
                            else -> {
                                SelectionContainer { Text(turn.answer) }
                                TextButton({
                                    if (valid()) { close(); m.append(turn.answer) }
                                }, enabled = online && !m.draft().uncertain) { Text("Add answer to draft") }
                            }
                        }
                    }
                }
            }
            if (status.isNotEmpty()) Text(status, color = MaterialTheme.colorScheme.error)
            if (selection.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically) {
                Text(selection, Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis, color = muted)
                ActionIcon("Remove excerpt", Icons.Rounded.Close) { selection = "" }
            }
            OutlinedTextField(words, { value ->
                words = value
                if (value.isBlank()) desk.drafts.remove(key) else desk.drafts[key] = value
            }, Modifier.fillMaxWidth().focusRequester(focus).testTag("side-input"),
                label = { Text(if (kind == SideKind.QUESTION) "Question" else "Task") },
                maxLines = 4, isError = words.length > limit, enabled = !ref.protected)
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(if (words.length > limit || claw != null) words.length.toString() + " / " + limit
                    else if (claw == null) "History stays in this workspace until you switch accounts." else "",
                    Modifier.weight(1f).padding(end = 10.dp), color = muted, style = MaterialTheme.typography.labelSmall)
                Button({
                    try {
                        if (m.askSide(ref, SideRequest(kind, words.trim(), selection, source))) {
                            status = ""
                            source = ""
                            words = ""
                            selection = ""
                        } else status = "Reopen this chat and try again."
                    } catch (e: Exception) { status = e.notice() }
                }, enabled = canAsk && !loading && !pending && words.isNotBlank() && words.length <= limit,
                    modifier = Modifier.testTag("side-ask")) {
                    Text(if (kind == SideKind.QUESTION) "Ask" else "Start task")
                }
            }
        }
    }
    clear?.let { reviewed ->
        Confirm(if (claw == null) "Clear local history?" else "Clear Side Chat?",
            if (claw == null) "Remove these answers from this device." else "Remove this conversation’s side questions and answers from the gateway.",
            "Clear", { clear = null }, true) {
            if (reviewed != turns || !valid()) {
                status = "The conversation changed. Review it again."
                return@Confirm
            }
            scope.launch {
                loading = true
                try {
                    if (claw != null && !claw.sideCall(ref, "reset", companionParams(ref)).optBoolean("ok"))
                        throw statusError(409)
                    if (valid() && desk.chats[ref.key].orEmpty().filter { it.kind == kind } == reviewed) {
                        desk.merge(ref.key, desk.chats[ref.key].orEmpty().filterNot { it.kind == kind })
                        status = ""
                    }
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { status = "Couldn’t confirm the change. Reload Side Chat before trying again." }
                finally { loading = false }
            }
        }
    }
}

@Composable internal fun SideStatus(m: HqModel, ref: ThreadRef, open: (SideRequest) -> Unit) {
    val rows = m.sideDesk.chats[ref.key].orEmpty()
    for (kind in SideKind.entries) {
        val active = rows.lastOrNull { it.kind == kind && (it.unread || it.pending) } ?: continue
        val detail = if (active.pending) "Working…" else active.issue.ifBlank { active.answer }.take(100)
        LinkRow(kind.title, "sessions", detail, { open(SideRequest(kind, "")) })
    }
}
