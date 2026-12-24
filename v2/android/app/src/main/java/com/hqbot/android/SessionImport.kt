package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import org.json.JSONObject

internal data class ForeignChat(val handle: String, val title: String, val label: String, val folder: String,
                                val excerpt: String, val count: Int) {
    fun matches(query: String) = listOf(title, folder, excerpt, label).any { it.contains(query.trim(), true) }
    companion object {
        fun parse(row: JSONObject): ForeignChat? {
            val handle = (row.opt("id") as? String)?.trim()?.takeIf { it.isNotEmpty() } ?: return null
            val label = row.text("label").ifEmpty {
                when (val source = row.text("source")) {
                    "codex" -> "Codex"
                    "claude" -> "Claude Code"
                    else -> source.ifEmpty { "External" }
                }
            }
            return ForeignChat(handle, row.text("title").replace(Regex("\\s+"), " ").ifEmpty { "$label conversation" },
                label, row.text("cwd"), row.text("excerpt").replace(Regex("\\s+"), " ").take(400),
                row.optInt("turn_count").coerceAtLeast(0))
        }
    }
}

internal data class ImportedTurn(val user: Boolean, val text: String)
internal data class ImportPreview(val turns: List<ImportedTurn>, val existing: String, val folder: String, val truncated: Boolean, val total: Int)
internal data class ImportPage(val chats: List<ForeignChat> = emptyList(), val next: Int? = null, val host: String = "", val unreadable: Int = 0)

/** Handles are issued by this gateway. Only the ID from a selected result goes back on preview or import. */
internal class SessionImporter(val api: HqApi) {
    suspend fun list(source: String, previous: ImportPage? = null): ImportPage {
        val offset = if (previous == null) 0 else previous.next ?: return previous
        val request = obj("source" to source.takeIf { it in setOf("claude", "codex") },
            "offset" to offset.takeIf { it > 0 }, "limit" to 50)
        val page = api.rpc("session.foreign.list", request)
        verifyProfile(page)
        if (page.optJSONArray("sessions") == null) throw GatewayError("The gateway didn’t return a list of conversations.")
        val merged = (previous?.chats.orEmpty() + page.rows("sessions").mapNotNull(ForeignChat::parse))
            .associateBy { it.handle }.values.toList()
        return ImportPage(merged, page.optInt("next_offset").takeIf { it > offset },
            page.text("host").ifEmpty { previous?.host.orEmpty() },
            maxOf(previous?.unreadable ?: 0, page.optInt("unreadable")))
    }

    private fun verifyProfile(answer: JSONObject) {
        if (answer.has("profile") && answer.opt("profile") != api.profile)
            throw GatewayError("That conversation belongs to another Bot. Check the destination.")
    }
    private fun destination(value: String) = com.hqbot.android.library.validSession(value) &&
        !value.startsWith("cron_output:")

    suspend fun preview(chat: ForeignChat): ImportPreview {
        val data = api.rpc("session.foreign.preview", obj("id" to chat.handle))
        verifyProfile(data)
        val items = data.rows("messages").mapNotNull { turn ->
            (turn.opt("content") as? String)?.takeIf { it.isNotBlank() }?.let { ImportedTurn(turn.text("role") == "user", it) }
        }
        val existing = (data.opt("already_imported") as? String)?.trim().orEmpty()
        if ((existing.isNotEmpty() && !destination(existing)) ||
            (data.opt("already_imported") == true && existing.isEmpty())) throw GatewayError("Couldn’t identify the imported chat.")
        return ImportPreview(items, existing, data.text("cwd").ifEmpty { chat.folder },
            data.optBoolean("truncated"), maxOf(data.optInt("total"), items.size))
    }
    suspend fun import(chat: ForeignChat, preview: ImportPreview): String {
        if (preview.existing.isNotBlank()) return preview.existing
        if (api.readOnly) throw GatewayError("This account is read-only.")
        val result = api.rpc("session.foreign.import", obj("id" to chat.handle))
        verifyProfile(result)
        return (result.opt("session_id") as? String)?.trim()?.takeIf(::destination)
            ?: throw GatewayError("Couldn’t confirm the import. Check the preview again before retrying.")
    }
}

@Composable internal fun SessionImport(m: HqModel, origin: MobileGateway) {
    WorkspaceBot(m, origin, "import-sessions", "Import into") { api, bot, active, chooser ->
        ImportList(m, origin, api, workspaceBotLabel(bot, workspaceBotChoices(m.bots, m.prefs).map(m::styled)), active, chooser)
    }
}

@Composable private fun ImportList(
    m: HqModel, origin: MobileGateway, api: MobileGateway, botName: String, active: () -> Boolean, chooser: @Composable () -> Unit,
) {
    val importer = remember(api) { SessionImporter(api) }
    val options = listOf("", "claude", "codex")
    var filter by remember { mutableIntStateOf(0) }
    var query by remember { mutableStateOf("") }
    var current by remember { mutableStateOf<ForeignChat?>(null) }
    val selected = current
    val listState = rememberLazyListState()
    Column(Modifier.fillMaxSize()) {
        if (selected == null) chooser()
        Remote(api, filter, read = { importer.list(options[filter]) }) { first, refresh ->
            var results by remember(first) { mutableStateOf(first) }
            if (selected == null) {
                val scope = rememberCoroutineScope()
                var fetching by remember { mutableStateOf(false) }
                val chats = results.chats.filter { it.matches(query) }
                Column {
                    Segments(listOf("All", "Claude Code", "Codex"), filter) { filter = it }
                    LazyColumn(modifier = Modifier.weight(1f), state = listState) {
                        item {
                            Section(results.host.ifBlank { "On your gateway" }) {
                                TextButton(refresh) { Text("Refresh") }
                            }
                            if (results.unreadable > 0) LinkRow("Couldn’t read " + results.unreadable + " conversations",
                                detail = "Check access on the gateway computer.")
                        }
                        if (chats.isEmpty()) item {
                            EmptyState(if (query.isBlank()) "No conversations found" else "No matches",
                                "Only conversations available to your gateway appear here.")
                        }
                        items(chats, key = { it.handle }) { row ->
                            val detail = listOf(row.label, row.folder.substringAfterLast('/'), row.count.toString() + " messages")
                                .filter { it.isNotBlank() }.joinToString(" · ")
                            LinkRow(row.title, detail = listOf(detail, row.excerpt.take(125)).filter { it.isNotEmpty() }.joinToString("\n"),
                                onClick = { current = row })
                        }
                        if (results.next != null) item {
                            TextButton(onClick = {
                                fetching = true
                                scope.launch {
                                    try { results = importer.list(options[filter], results) }
                                    catch (e: Exception) { m.warn(e) }
                                    finally { fetching = false }
                                }
                            }, enabled = !fetching, modifier = Modifier.fillMaxWidth()) {
                                Text(if (fetching) "Loading…" else "Load more")
                            }
                        }
                    }
                    SearchField(query, "Search conversations and folders", { query = it })
                }
            } else {
                BackHandler { current = null }
                Remote(importer, selected, read = { importer.preview(selected) }) { preview, check ->
                    var confirm by remember { mutableStateOf(false) }
                    var importing by remember { mutableStateOf(false) }
                    var importProblem by remember { mutableStateOf("") }
                    val checkResult = importProblem.isNotEmpty()
                    val scope = rememberCoroutineScope()
                    fun open(sid: String) {
                        if (active()) m.openImported(origin, api, sid, selected.title, preview.folder)
                    }
                    Column {
                        Section(selected.title) { TextButton({ current = null }, enabled = !importing) { Text("Close") } }
                        LazyColumn(Modifier.weight(1f)) {
                            item {
                                LinkRow(selected.label, detail = listOf(preview.folder, preview.total.toString() + " messages")
                                    .filter(String::isNotEmpty).joinToString(" · "))
                                if (preview.truncated) LinkRow("Showing part of this conversation")
                            }
                            items(preview.turns) { turn ->
                                Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) {
                                    Text(if (turn.user) "You" else selected.label, style = MaterialTheme.typography.labelLarge, color = muted)
                                    SelectionContainer { Text(turn.text) }
                                }
                            }
                        }
                        if (checkResult) LinkRow("Import not confirmed", detail = importProblem)
                        Button({
                            when {
                                checkResult -> check()
                                preview.existing.isNotEmpty() -> open(preview.existing)
                                else -> confirm = true
                            }
                        }, enabled = !importing && active() && (!api.readOnly || preview.existing.isNotEmpty()), modifier = Modifier.fillMaxWidth().padding(16.dp)) {
                            Text(when {
                                checkResult -> "Check again"
                                importing -> "Importing…"
                                preview.existing.isNotEmpty() -> "Open chat"
                                else -> "Import to $botName"
                            })
                        }
                    }
                    if (confirm) Confirm("Import this conversation?", "Copy the full conversation to $botName. The original stays on the gateway computer.",
                        "Import", { confirm = false }) {
                        confirm = false
                        if (importing || !active() || api.readOnly || m.readOnly) return@Confirm
                        importing = true
                        scope.launch {
                            try {
                                val sid = importer.import(selected, preview)
                                currentCoroutineContext().ensureActive()
                                open(sid)
                            } catch (e: Exception) {
                                if (e is CancellationException && e !is kotlinx.coroutines.TimeoutCancellationException) throw e
                                importProblem = e.notice()
                            } finally { importing = false }
                        }
                    }
                }
            }
        }
    }
}
