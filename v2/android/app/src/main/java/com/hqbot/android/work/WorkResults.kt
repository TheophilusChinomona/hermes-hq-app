package com.hqbot.android.work

import androidx.compose.foundation.layout.*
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
import com.hqbot.android.LocalWorkspaceChats
import com.hqbot.android.WorkspaceDetail
import org.json.JSONObject

private val JSONObject.deliveryTitle: String get() =
    masked(str("job_name").orNull() ?: title.orNull() ?: str("job_id").orNull() ?: "Scheduled result")
private val JSONObject.activeResult: Boolean get() = optBoolean("running") || optBoolean("is_active") ||
    status.lowercase() in setOf("claimed", "running")

internal fun JSONObject.canContinue(session: String): Boolean =
    !activeResult && !readOnly() && !isOutput && !optBoolean("archived") &&
        com.hqbot.android.library.validSession(session) && !session.startsWith("cron_output:") &&
        (isNull("session_id") || str("session_id") == session)

@Composable
private fun ContinueResult(state: Schedules, owner: String, session: String, jobId: String, title: String, inbox: Boolean) {
    val chats = LocalWorkspaceChats.current ?: return
    val host = state.host
    if (host.client.readOnly || host.client.demo) return
    Action("Continue in chat") {
        host.submit({ state.repo.confirmConversation(owner, session, jobId, inbox) }, state::failed) {
            val location = if (inbox) WorkspaceDetail.Delivery(owner, session)
                else WorkspaceDetail.Run(owner, jobId, session)
            if (!chats.show(owner, session, title, location))
                host.problem("This chat is unavailable. Check the Bot and refresh the result.")
        }
    }
}

private fun Schedules.mark(owner: String, row: JSONObject, opened: Boolean = false) {
    val page = inbox.data ?: return
    if (page.readOnly || host.client.readOnly || inboxOwner != owner || row.readOnly()) return
    val session = row.str("session_id")
    val current = page.rows.singleOrNull { it.str("session_id") == session } ?: return
    val read = row.optBoolean("unread")
    if (current.optBoolean("unread") != read || opened && !read) return
    host.submit({ repo.setRead(owner, session, read) }, { error ->
        if (inboxOwner == owner) {
            inbox.refresh()
            host.problem(error.workReason())
        }
    }) {
        if (inboxOwner == owner) {
            inbox.update { it.withReadState(session, read) }
            inbox.refresh()
            if (!opened) host.info(if (read) "Marked as read." else "Marked as unread.")
        }
    }
}

@Composable
internal fun InboxBody(state: Schedules, nested: Boolean) {
    val host = state.host
    val owner = state.inboxOwner
    val load = state.inbox
    val inbox = load.data
    val finder = state.inboxFinder
    val query = finder.query.trim()
    val results = inbox?.rows.orEmpty().filter {
        (!state.onlyUnread || it.optBoolean("unread")) &&
            (query.isBlank() || masked(parts(it.deliveryTitle, it.str("preview"), it.str("job_id"))).contains(query, true))
    }
    fun open(row: JSONObject) {
        if (host.busy || state.inboxOwner != owner) return
        val session = row.str("session_id")
        host.push { DeliveryResult(state, owner, session) }
        // Mark only the user's explicit opening, never a refresh or activity recreation.
        state.mark(owner, row, opened = true)
    }
    Column(Modifier.fillMaxSize()) {
        if (nested) DetailTop("Inbox")
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            MenuButton("Bot · $owner", Modifier.weight(1f), tag = "inbox.owner") { close ->
                host.client.profiles.forEach { bot ->
                    MenuChoice(bot, bot == owner) { close(); state.switchInbox(bot) }
                }
            }
            WorkIcon(Icons.Outlined.Search, "Search deliveries", tag = "inbox.search") {
                if (finder.open) finder.close() else finder.open = true
            }
            WorkIcon(Icons.Outlined.Refresh, "Refresh Inbox", !load.loading) { load.refresh() }
        }
        SearchBox(finder, "Search deliveries") { results.firstOrNull()?.let { open(it) } }
        LoadStatus(load, "Inbox")
        if (inbox != null) {
            Chips(listOf("all" to "All (${inbox.rows.size})", "unread" to "Unread (${inbox.unread})"),
                if (state.onlyUnread) "unread" else "all") { state.onlyUnread = it == "unread" }
            key(owner, query, state.onlyUnread) {
                WorkList(Modifier.weight(1f)) {
                    if (results.isEmpty()) item {
                        when {
                            query.isNotBlank() -> EmptyGroup("No matching results", "Try another name or keyword.", "Clear search") { finder.close() }
                            state.onlyUnread -> EmptyGroup("You’re caught up", "No unread results for $owner.", "All results") {
                                state.onlyUnread = false
                            }
                            else -> EmptyGroup("No results yet", "Choose Inbox under Deliver to when scheduling a job for $owner.")
                        }
                    }
                    items(results) { row ->
                        val unread = row.optBoolean("unread")
                        WorkRow(row.deliveryTitle,
                            parts(if (unread) "Unread" else null, if (row.activeResult) "Running" else null, dateLabel(row.str("delivered_at"))),
                            onClick = { open(row) }, leading = {
                                Icon(if (unread) Icons.Outlined.MarkEmailUnread else Icons.Outlined.Drafts, null,
                                    Modifier.padding(10.dp).size(24.dp),
                                    tint = if (unread) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
                            }, trailing = {
                                if (!inbox.readOnly && !row.readOnly()) WorkIcon(if (unread) Icons.Outlined.MarkEmailRead else Icons.Outlined.MarkEmailUnread,
                                    if (unread) "Mark ${row.deliveryTitle} as read" else "Mark ${row.deliveryTitle} as unread",
                                    enabled = !load.loading) { state.mark(owner, row) }
                            }) {
                            row.str("preview").orNull()?.let {
                                Text(masked(it), style = MaterialTheme.typography.bodyMedium, maxLines = 3,
                                    fontWeight = if (unread) FontWeight.Medium else FontWeight.Normal)
                            }
                        }
                    }
                    if (inbox.rows.size >= 200) item { Hint("Showing up to 200 recent deliveries.") }
                }
            }
        }
    }
}

@Composable
internal fun DeliveryResult(state: Schedules, owner: String, session: String) {
    val host = state.host
    val inbox = state.inbox.data
    val row = inbox?.rows?.singleOrNull { it.str("session_id") == session }
    val output = remember(owner, session) { WorkLoad<String>() }
    fun refresh() {
        state.inbox.refresh()
        output.refresh()
    }
    Column(Modifier.fillMaxSize()) {
        DetailTop("Result") { WorkIcon(Icons.Outlined.Refresh, "Refresh delivery") { refresh() } }
        LoadStatus(state.inbox, "Inbox")
        if (row == null || owner != state.inboxOwner) {
            if (!state.inbox.loading) EmptyGroup("Result unavailable", "The delivery may have left this Inbox.", "Refresh") { refresh() }
            return@Column
        }
        output.Load { state.repo.delivery(owner, session) }
        RefreshRunning(row.activeResult && !output.loading && !state.inbox.loading &&
            state.inbox.error == null && output.error == null) { refresh() }
        ResultBody(output, output.data.orEmpty(), row.deliveryTitle, owner, row.str("delivered_at"), row.str("preview"), row.activeResult) {
            if (!inbox.readOnly && !state.inbox.loading && state.inbox.error == null && !output.loading &&
                output.error == null && output.data != null && row.canContinue(session)) {
                ContinueResult(state, owner, session, row.str("job_id"), row.deliveryTitle, inbox = true)
            }
            if (!inbox.readOnly && !row.readOnly()) Action(if (row.optBoolean("unread")) "Mark as read" else "Mark as unread", !state.inbox.loading) {
                state.mark(owner, row)
            }
            val id = row.str("job_id")
            if (validJobId(id)) Action("View job") {
                val nested = Schedules(host).apply { pick(owner) }
                val runs = WorkLoad<List<JSONObject>>()
                host.push {
                    nested.jobs.Load(owner) { nested.repo.list(owner) }
                    JobDetails(nested, owner, id, runs)
                }
            }
        }
    }
}

@Composable
internal fun RunResult(state: Schedules, job: JSONObject, run: JSONObject) {
    val output = remember { WorkLoad<RunOutput>() }
    output.Load { state.repo.output(job, run) }
    val current = output.data?.run ?: run
    RefreshRunning(current.activeResult && !output.loading && output.error == null) { output.refresh() }
    Column(Modifier.fillMaxSize()) {
        DetailTop("Run result") {
            WorkIcon(Icons.Outlined.Refresh, "Refresh result", !output.loading) { output.refresh() }
        }
        ResultBody(output, output.data?.text.orEmpty(), masked(job.jobName), job.owner,
            current.str("started_at"), current.str("preview"), current.activeResult) {
            if (!job.readOnly() && !output.loading && output.error == null && output.data != null &&
                current.canContinue(current.runId)) {
                ContinueResult(state, job.owner, current.runId, job.id, masked(job.jobName), inbox = false)
            }
        }
    }
}

@Composable
private fun ResultBody(
    output: WorkLoad<*>, text: String, title: String, owner: String, timestamp: String, preview: String,
    running: Boolean, actions: @Composable () -> Unit = {}
) {
    val host = LocalWork.current
    val date = dateLabel(timestamp)
    val blocks = remember(text) { text.chunked(6000) }
    WorkList(Modifier.fillMaxSize().testTag("work.result")) {
        item {
            WorkGroup {
                Text(title, style = MaterialTheme.typography.titleLarge)
                Hint(parts(owner, date, if (running) "Running" else null))
                Actions {
                    actions()
                    if (!running && !output.loading && output.error == null && text.isNotBlank()) Action("Draft a follow-up") {
                        val prompt = "Help me follow up on “$title” (${parts(owner, date)}). Here’s the result I want to discuss."
                        val excerpt = text.take(5000) + if (text.length > 5000) "\n[Excerpt shortened]" else ""
                        host.draft("$prompt\n\n$excerpt")
                    }
                }
            }
            LoadStatus(output, "result")
            if (running) Hint("This job is still running. Refresh for new output.")
            if (text.isBlank() && preview.isNotBlank()) WorkGroup {
                Hint("Preview")
                SelectionContainer { Text(masked(preview)) }
            }
            if (output.data != null && text.isBlank() && !running) {
                EmptyGroup("No saved response", "This run hasn’t produced an assistant response.", "Refresh") { output.refresh() }
            }
        }
        // Bound layout work for long reports and allow selection without rendering remote content.
        items(blocks) { block ->
            SelectionContainer {
                Text(block, Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
                    style = MaterialTheme.typography.bodyLarge)
            }
        }
    }
}
