package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.*
import org.json.JSONArray

private fun sampleLogs(filter: LogFilter): GatewayLog {
    val rows = listOf("09:04 INFO Calendar connected", "09:15 WARNING Slow inbox sync",
        "09:18 ERROR A sample job timed out", "09:19 INFO Inbox is up to date")
    return gatewayLog(obj("file" to "agent", "lines" to JSONArray(rows.filter {
        when (filter) {
            LogFilter.ALL -> true
            LogFilter.ERRORS -> "ERROR" in it
            LogFilter.WARNINGS -> "INFO" !in it
        }
    })), filter)
}

@Composable internal fun GatewayLogs(model: HqModel, api: HqApi, close: () -> Unit) = key(api) {
    var filter by remember { mutableStateOf(LogFilter.ALL) }
    var query by remember { mutableStateOf("") }
    var last by remember { mutableStateOf<GatewayLog?>(null) }
    var revision by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var reviewed by remember { mutableStateOf<GatewayLog?>(null) }
    var saving by remember { mutableStateOf<GatewayLog?>(null) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    fun current() = model.api === api && model.currentGateway(api) && model.nav.page == "command-center" &&
        !model.switching && !model.credentialsForm
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/plain")) { uri ->
        val data = saving
        saving = null
        if (data != null && uri?.scheme == "content" && current() && !api.demo) {
            scope.launch {
                try {
                    withContext(Dispatchers.IO) {
                        checkNotNull(context.contentResolver.openOutputStream(uri, "wt")).bufferedWriter().use { it.write(data.export()) }
                    }
                    if (current()) model.notice = "Log copy saved"
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { if (current()) model.notice = "Couldn’t save this copy. Choose another folder." }
            }
        }
    }
    BackHandler { if (query.isNotEmpty()) query = "" else close() }
    // Reusing a stale sheet after a filter change would misrepresent the displayed levels.
    LaunchedEffect(filter, revision, model.inForeground, model.online) {
        if (!model.inForeground || !current() || saving != null) return@LaunchedEffect
        loading = true
        try {
            val value = if (api.demo) sampleLogs(filter) else {
                val data = api.request(filter.path)
                withContext(Dispatchers.Default) { gatewayLog(data, filter) }
            }
            currentCoroutineContext().ensureActive()
            if (current()) { last = value; error = "" }
        } catch (e: Exception) {
            if (e is CancellationException && e !is TimeoutCancellationException) throw e
            val previous = last?.filter
            error = if (previous != null) "Couldn’t refresh. Showing the last update for " + previous.title + "."
                else e.notice()
        } finally { loading = false }
    }
    val snapshot = last
    val level = snapshot?.filter
    val lines = snapshot?.lines.orEmpty().filter { it.contains(query.trim(), ignoreCase = true) }
    Column(Modifier.fillMaxSize().testTag("logs.page")) {
        Section("Recent Logs") {
            ActionIcon("Refresh logs", Icons.Rounded.Refresh, { revision++ })
            TextButton(close) { Text("Done") }
        }
        Segments(LogFilter.entries.map { it.title }, filter.ordinal) { filter = LogFilter.entries[it] }
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (error.isNotEmpty() && !loading) Text(error, Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
            color = MaterialTheme.colorScheme.error)
        if (snapshot != null && level != null) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Text(level.title + " · " + lines.size + " shown · Newest first", Modifier.weight(1f),
                    style = MaterialTheme.typography.bodySmall, color = muted)
                if (!api.demo && lines.isNotEmpty()) TextButton({
                    reviewed = GatewayLog(level, lines)
                }, enabled = !loading && saving == null && current()) { Text("Save a copy") }
            }
        }
        if (snapshot != null && lines.isEmpty()) {
            Box(Modifier.weight(1f)) {
                if (query.isNotBlank()) EmptyState("No matches", "Search a different word or phrase.", "Clear search") { query = "" }
                else EmptyState("No entries", "There are no recent lines for this level.")
            }
        } else LazyColumn(Modifier.weight(1f).testTag("logs.lines"), contentPadding = PaddingValues(horizontal = 20.dp)) {
            items(lines) { line ->
                SelectionContainer {
                    Text(line, Modifier.fillMaxWidth().padding(vertical = 9.dp), color = ink,
                        style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace)
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
        }
        SearchField(query, "Search logs", { query = it })
    }
    reviewed?.let { copy ->
        Confirm("Save these logs?", "Save the " + copy.lines.size +
            " visible entries in time order. Common secrets are hidden. Your copy may still contain personal details.",
            "Choose file", { reviewed = null }) {
            reviewed = null
            if (current() && model.inForeground && !api.demo && saving == null) {
                saving = copy
                try { save.launch("HQ-logs.txt") }
                catch (_: Exception) { saving = null; model.notice = "Choose an app that saves text files." }
            }
        }
    }
}
