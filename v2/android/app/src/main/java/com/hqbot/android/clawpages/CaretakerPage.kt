package com.hqbot.android.clawpages

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hqbot.android.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

private data class Turn(val mine: Boolean, val message: String)
private fun CaretakerRef.title(): String =
    label.ifEmpty { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(started)) }

/** Lives only as long as this gateway, connection, page and agent. No composer text goes to disk. */
@Composable
internal fun CaretakerPage(model: HqModel, api: ClawGateway, current: () -> Boolean) {
    val scope = rememberCoroutineScope()
    val active by rememberUpdatedState(current)
    val route = "openclaw:custodian"
    var recent by remember { mutableStateOf(emptyList<CaretakerRef>()) }
    var loaded by remember { mutableStateOf(false) }
    var session by remember { mutableStateOf<CaretakerRef?>(null) }
    var reply by remember { mutableStateOf<CaretakerReply?>(null) }
    var turns by remember { mutableStateOf(emptyList<Turn>()) }
    var draft by remember { mutableStateOf("") }
    var issue by remember { mutableStateOf("") }
    var running by remember { mutableStateOf(false) }
    var review by remember { mutableStateOf<CaretakerReview?>(null) }
    var records by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    val state = rememberLazyListState()
    val ready = current() && api.can(CARETAKER)
    val hasArchive = workspaceAvailable(route, api::can)

    LaunchedEffect(Unit) {
        try {
            recent = model.caretakerIndex.recent(api.accountId)
            loaded = true
        } catch (cancel: CancellationException) { throw cancel }
        catch (_: Exception) { issue = "Unlock private storage to see your sessions." }
    }
    LaunchedEffect(ready) {
        if (!ready) {
            menu = false
            review = null
        }
    }

    fun exchange(request: CaretakerReview) {
        if (running || !ready || !active()) return
        val same = session?.id == request.ref.id
        if (!request.joining && (!same || request.prompt != reply?.prompt)) return
        running = true
        issue = ""
        scope.launch {
            var began = false
            try {
                if (request.joining) {
                    recent = model.caretakerIndex.remember(api.accountId, request.ref, active)
                    if (!same) {
                        turns = emptyList()
                        draft = ""
                        reply = null
                    }
                    session = request.ref
                }
                began = true
                val result = ReviewedCaretaker.run(request, { active() && api.can(CARETAKER) }, api::caretaker)
                if (!active()) return@launch
                val answer = result.reply
                reply = answer
                var visible = turns
                when {
                    result.changed -> issue = "The request changed. Check the latest message. Nothing was sent."
                    request.reset -> { visible = emptyList(); draft = "" }
                    !request.joining -> {
                        visible = visible + Turn(true, request.label)
                        if (request.writesDraft) draft = ""
                    }
                }
                answer.text?.let { text ->
                    val turn = Turn(false, text)
                    if (visible.lastOrNull() != turn) visible = visible + turn
                }
                turns = visible.takeLast(60)
                val label = answer.name ?: if (request.reset) "" else request.ref.label
                val updated = request.ref.copy(label = label)
                session = updated
                if (updated != request.ref) {
                    recent = model.caretakerIndex.remember(api.accountId, updated, active)
                }
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) {
                if (began) reply = null
                issue = when {
                    !began -> "Couldn’t save this session. Unlock private storage to continue."
                    request.joining -> "Couldn’t load this session. Reopen it when connected."
                    else -> "Delivery is uncertain. Reopen this session and check its history before continuing."
                }
            } finally { running = false }
        }
    }

    fun join(ref: CaretakerRef) {
        menu = false
        val request = CaretakerReview(ref, null, CaretakerAction.Join)
        if (session != null && session?.id != ref.id && draft.isNotBlank()) review = request else exchange(request)
    }
    fun prepare(action: CaretakerAction) {
        val ref = session ?: return
        val prompt = reply?.prompt ?: return
        if (ready && !running && review == null) review = CaretakerReview(ref, prompt, action)
    }

    BackHandler(enabled = records) { records = false }
    Column(Modifier.fillMaxSize().imePadding()) {
        if (hasArchive) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(!records, { records = false }, { Text("Conversation") })
                FilterChip(records, { records = true }, { Text("History & changes") }, enabled = !running)
            }
        }
        if (records && hasArchive) {
            ClawWorkspace(route, api, api::can, current) { if (active()) model.append(it) }
        } else {
            val ref = session
            if (ref != null) {
                Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 6.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    TextButton({ menu = true }, enabled = ready && !running, modifier = Modifier.weight(1f)) {
                        Text(ref.title(), maxLines = 2)
                        DropdownMenu(menu, { menu = false }) {
                            DropdownMenuItem({ Text("New session") }, { join(CaretakerRef.new()) })
                            recent.filterNot { it.id == ref.id }.forEach { saved ->
                                DropdownMenuItem({ Text(saved.title()) }, { join(saved) })
                            }
                            DropdownMenuItem({ Text("Reset session") }, {
                                menu = false
                                prepare(CaretakerAction.Reset)
                            }, enabled = reply != null)
                        }
                    }
                    IconButton({ join(ref) }, enabled = ready && !running) {
                        Icon(Icons.Outlined.Refresh, "Refresh session")
                    }
                }
            }
            if (running || !loaded && issue.isBlank()) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (issue.isNotBlank()) Text(issue, Modifier.padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite },
                color = MaterialTheme.colorScheme.error)
            if (ref == null) {
                LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(vertical = 12.dp)) {
                    item {
                        Text("Ask about this gateway", Modifier.padding(horizontal = 20.dp),
                            style = MaterialTheme.typography.titleLarge)
                        Text("OpenClaw’s caretaker can diagnose problems and change gateway settings. This conversation is separate from your Bot chat.",
                            Modifier.padding(horizontal = 20.dp, vertical = 12.dp), color = muted)
                        Button({ join(CaretakerRef.new()) }, enabled = ready && loaded && !running,
                            modifier = Modifier.padding(horizontal = 20.dp).heightIn(min = 48.dp)) { Text("New session") }
                    }
                    if (recent.isNotEmpty()) item { Section("Recent sessions") }
                    items(recent, key = { it.id }) { saved ->
                        LinkRow(saved.title(), detail = "Resume session", onClick = { if (!running) join(saved) })
                    }
                }
            } else {
                val answer = reply
                LaunchedEffect(answer, turns, records) { if (turns.isNotEmpty()) state.scrollToItem(turns.lastIndex) }
                LazyColumn(Modifier.fillMaxWidth().weight(1f), state = state, contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    items(turns) { turn ->
                        Column {
                            Text(if (turn.mine) "You" else "OpenClaw", fontWeight = FontWeight.SemiBold, color = muted,
                                style = MaterialTheme.typography.labelLarge)
                            SelectionContainer { Text(turn.message, Modifier.padding(top = 4.dp)) }
                        }
                    }
                    if (answer != null) item {
                        val target = answer.agent?.let { agent ->
                            model.threads.singleOrNull { it.profile == agent && it.sid == "agent:$agent:main" && !it.archived }
                        }
                        PromptBody(answer.prompt, !running && ready, ::prepare)
                        if (target != null && target.profile in api.profiles) {
                            TextButton({ if (active() && target in model.threads) model.open(target) }, enabled = !running) {
                                Text("Open chat with @" + target.profile)
                            }
                        }
                        if (answer.models && api.can("models.list")) TextButton({
                            if (active()) model.navigate("models")
                        }, enabled = !running) { Text("Open Models") }
                    }
                    if (answer == null && !running) item {
                        OutlinedButton({ join(ref) }, enabled = ready) { Text("Reopen session") }
                    }
                }
                if (answer?.prompt?.freeText == true) {
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                        OutlinedTextField(draft, { if (it.length <= 4000) draft = it }, enabled = ready && !running,
                            modifier = Modifier.fillMaxWidth().testTag("caretaker.message"), maxLines = 5,
                            label = { Text("Message for OpenClaw") },
                            supportingText = { Text("Keep passwords and sign-in codes out of this conversation.") })
                        Button({ prepare(CaretakerAction.Write(draft.trim())) }, modifier = Modifier.align(Alignment.End),
                            enabled = !running && ready && publicCaretakerText(draft.trim())) { Text("Review message") }
                    }
                }
            }
        }
    }
    review?.let { request ->
        AlertDialog(onDismissRequest = { review = null },
            title = { Text(when {
                request.joining -> "Discard this draft?"
                request.reset -> "Reset this session?"
                else -> "Send to OpenClaw?"
            }) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(request.ref.title(), fontWeight = FontWeight.SemiBold)
                    when {
                        request.joining -> Text("Opening this session will clear your unsent caretaker message.")
                        request.reset -> Text("This clears the conversation and the current setup step on the gateway.")
                        else -> {
                            request.prompt?.body?.takeIf(String::isNotBlank)?.let { Text(it) }
                            Text(request.label, fontWeight = FontWeight.SemiBold)
                            request.wireText?.let { Text("Value sent to the gateway\n" + it) }
                            Text("The caretaker can change settings for everyone on this gateway.")
                        }
                    }
                }
            },
            dismissButton = { TextButton({ review = null }) { Text("Back") } },
            confirmButton = {
                Button({
                    if (review === request) {
                        review = null
                        exchange(request)
                    }
                }, enabled = !running && ready) {
                    Text(when {
                        request.joining -> "Discard and open"
                        request.reset -> "Reset session"
                        else -> "Send to OpenClaw"
                    })
                }
            })
    }
}

@Composable private fun PromptBody(prompt: CaretakerPrompt, enabled: Boolean, onAction: (CaretakerAction) -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (prompt.kind == CaretakerKind.Private || prompt.kind == CaretakerKind.Unsupported) {
            Text("Continue this step in OpenClaw. Return here and refresh after finishing.", color = muted)
            return@Column
        }
        if (prompt.title.isNotBlank()) Text(prompt.title, style = MaterialTheme.typography.titleMedium)
        if (prompt.body.isNotBlank()) Text(prompt.body)
        prompt.options.forEach { choice ->
            OutlinedButton({ onAction(CaretakerAction.Choose(choice)) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                enabled = enabled) {
                Column {
                    Text(choice.label)
                    if (choice.recommended) Text("Recommended", style = MaterialTheme.typography.labelMedium)
                    choice.description?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                }
            }
        }
        if (prompt.skip != null) TextButton({ onAction(CaretakerAction.Skip) }, enabled = enabled) { Text("Skip for now") }
        if (prompt.proceed) Button({ onAction(CaretakerAction.Next) }, enabled = enabled) { Text("Continue setup") }
        if (prompt.kind == CaretakerKind.Setup) TextButton({ onAction(CaretakerAction.Cancel) }, enabled = enabled) {
            Text("Cancel setup")
        }
    }
}
