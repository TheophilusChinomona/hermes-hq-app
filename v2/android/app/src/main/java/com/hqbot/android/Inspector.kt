package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable internal fun Inspector(m: HqModel, startOnTools: Boolean = false) {
    val chat = m.chat
    val thread = m.selected
    var tab by rememberSaveable(thread?.key) { mutableIntStateOf(if (startOnTools) 2 else 0) }
    var filter by rememberSaveable(thread?.key, tab) { mutableStateOf("") }
    var tool by remember { mutableStateOf<Bubble?>(null) }
    var promptSheet by remember { mutableStateOf(false) }
    var info by remember(thread?.key) { mutableStateOf(false) }
    if (info && thread != null) SessionInfoHost(m, thread) { info = false }
    val tools = chat?.rows.orEmpty().filter { it.role == "tool" }.asReversed()
    val roster = m.threads.filter { it.profile == thread?.profile && !it.hidden && !it.archived &&
        (it.title.contains(filter, true) || it.preview.contains(filter, true)) }
    val bot = m.bot?.let(m::styled)
    Column(Modifier.fillMaxSize()) {
        Header("Inspector", thread?.title.orEmpty(), m::back)
        Segments(listOf("Activity", "Library", "Tools", "Chats"), tab) { tab = it }
        if (tab != 0) SearchField(filter, when (tab) {
            1 -> "Search bookmarks, links and files"
            2 -> "Search tool calls"
            else -> "Search conversations"
        }, { filter = it })
        key(tab, thread?.key) {
            if (tab == 1 && thread != null) InspectorLibrary(m, thread, filter) { promptSheet = true }
            else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 20.dp)) {
                when (tab) {
                    0 -> {
                        item {
                            LinkRow("Bot Info", "profile", bot?.name.orEmpty(), { m.navigate("bot-info") })
                            if (thread != null) LinkRow("Session Info", "info",
                                chat?.model?.model?.ifBlank { bot?.model.orEmpty() }.orEmpty(), { info = true })
                            LinkRow("Browser", "browser", m.browserTabs[thread?.key.orEmpty()]?.active?.title.orEmpty(), { m.navigate("browser") })
                            if (m.engine != Engine.OPENCLAW && m.origin == null) LinkRow("Jobs", "jobs", onClick = { m.navigate("jobs") })
                            Section("This conversation")
                            ClawChatProgress(m, inspector = true)
                            LocalChatTeam.current?.let { com.hqbot.android.teammates.TeammateInspector(it) }
                            val status = when {
                                chat?.questions?.isNotEmpty() == true -> "Waiting for your answer"
                                chat?.running == true -> chat.providerWait ?: "Working"
                                !m.online -> "Offline"
                                else -> "Ready"
                            }
                            LinkRow(status, "activity", listOfNotNull(
                                chat?.rows?.count { it.role == "user" || it.role == "assistant" }?.let { "$it messages" },
                                chat?.queue?.size?.takeIf { it > 0 }?.let { "$it queued" }).joinToString(" · "))
                            LinkRow("Tool Calls", "terminal", if (tools.size == 1) "1 step" else tools.size.toString() + " steps", { tab = 2 })
                        }
                        if (m.prefs.optBoolean("reasoning")) {
                            val notes = chat?.rows.orEmpty().filter { it.role == "reasoning" }.asReversed()
                            items(notes) { row ->
                                LinkRow(listOfNotNull("Thinking", row.thinkingTime()).joinToString(" · "),
                                    "activity", row.text.take(130), { tool = row })
                            }
                        }
                    }
                    2 -> {
                        val rows = tools.filter { it.label.contains(filter, true) || it.text.contains(filter, true) }
                        if (rows.isEmpty()) item {
                            EmptyState(if (filter.isBlank()) "No tool calls yet" else "No matching tool calls",
                                "Tool calls from this conversation appear here, including hidden steps.")
                        }
                        if (rows.isNotEmpty()) item {
                            val context = androidx.compose.ui.platform.LocalContext.current
                            LinkRow("Copy step summaries", "copy", if (rows.size == 1) "1 loaded step" else "${rows.size} loaded steps", {
                                m.notice = ToolClipboard.copy(context, stepSummary(rows.asReversed()), "Step summaries")
                            })
                        }
                        items(rows) { row ->
                            LinkRow(row.label.ifBlank { "Tool call" }, "terminal",
                                listOf(if (row.failed) "Failed" else if (row.partial) "Working" else "Completed",
                                    row.text.take(180)).joinToString(" · "), { tool = row },
                                trailing = { if (row.failed) Icon(Icons.Rounded.ErrorOutline, "Failed", tint = MaterialTheme.colorScheme.error)
                                    else Icon(Icons.Rounded.UnfoldMore, "Details", tint = muted) })
                        }
                        if (chat?.older != null) item { TextButton(m::loadOlder) { Text("Load earlier calls") } }
                    }
                    else -> {
                        item { LinkRow("New Chat", "edit", bot?.name.orEmpty(), { if (bot != null) m.newChat(bot) }) }
                        items(roster, key = ThreadRef::key) { row ->
                            LinkRow(row.title, "sessions", row.preview.take(72), { if (row.key == thread?.key) m.back() else m.open(row) })
                        }
                    }
                }
            }
        }
    }
    tool?.let { ToolDetail(m, it) { tool = null } }
    if (promptSheet) PromptLibrary(m) { promptSheet = false }
}
