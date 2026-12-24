package com.hqbot.android.clawfiles

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.*
import kotlinx.coroutines.CancellationException
import java.text.NumberFormat

@Composable
internal fun AgentFilesPage(api: ClawGateway, current: () -> Boolean) {
    var selected by remember { mutableStateOf(api.profile) }
    var choosing by remember { mutableStateOf(false) }
    val roster = api.profiles
    val attached by rememberUpdatedState(current)
    key(selected, roster) {
        val agent = selected
        val directory = remember { AgentDirectory(api, agent, api::can) { attached() && selected == agent } }
        var core by remember { mutableStateOf(api.can(CORE_LIST)) }
        var path by remember { mutableStateOf("") }
        var query by remember { mutableStateOf("") }
        var file by remember { mutableStateOf<FoundFile?>(null) }
        var revision by remember { mutableIntStateOf(0) }
        val list = rememberLazyListState()
        var pages by remember { mutableStateOf(emptyList<FoundFile>()) }
        var next by remember { mutableStateOf<Int?>(null) }
        var offset by remember { mutableIntStateOf(0) }
        var busy by remember { mutableStateOf(true) }
        var issue by remember { mutableStateOf(false) }

        fun load(showCore: Boolean = core, folder: String = path) {
            core = showCore
            path = folder
            busy = true
            pages = emptyList()
            offset = 0
            next = null
            query = ""
            revision++
        }

        LaunchedEffect(revision, offset) {
            busy = true
            issue = false
            try {
                val part = directory.list(if (core) null else path, offset)
                pages = (pages + part.entries).distinctBy { it.path }
                next = part.next
                if (offset == 0) list.scrollToItem(0)
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { issue = true }
            finally { busy = false }
        }

        BackHandler(path.isNotEmpty() || query.isNotEmpty()) {
            if (query.isNotEmpty()) query = "" else load(false, path.substringBeforeLast('/', ""))
        }
        Column(Modifier.fillMaxSize().imePadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) {
                    TextButton({ choosing = true }, enabled = roster.size > 1) {
                        Text("@$agent", maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (roster.size > 1) Icon(Icons.Outlined.ExpandMore, "Choose agent")
                    }
                    DropdownMenu(choosing, { choosing = false }) {
                        roster.forEach { id ->
                            DropdownMenuItem({ Text("@$id") }, onClick = { choosing = false; selected = id })
                        }
                    }
                }
                ActionIcon("Refresh files", Icons.Outlined.Refresh) { load() }
            }
            if (api.can(CORE_LIST) && api.can(DIRECTORY)) {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(core, { if (!core) load(true, "") }, { Text("Core files") })
                    FilterChip(!core, { if (core) load(false, "") }, { Text("Workspace") })
                }
            }
            if (path.isNotEmpty()) Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically) {
                ActionIcon("Parent folder", Icons.AutoMirrored.Outlined.ArrowBack) {
                    load(false, path.substringBeforeLast('/', ""))
                }
                Text(path, modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            SearchField(query, "Search these files", { query = it })
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            val visible = remember(pages, query) { pages.filter { it.name.contains(query.trim(), true) } }
            LazyColumn(Modifier.fillMaxWidth().weight(1f).testTag("agent.files"), state = list,
                contentPadding = PaddingValues(bottom = 28.dp)) {
                if (core) item {
                    Text("These files shape how @$agent behaves.", Modifier.padding(horizontal = 20.dp, vertical = 10.dp), color = muted)
                }
                for (optional in listOf(false, true)) {
                    val entries = visible.filter { it.optional == optional }
                    if (optional && entries.isNotEmpty()) item { Section("Optional files") }
                    items(entries, key = { it.path }) { entry ->
                        val readable = entry.directory || api.can(if (entry.core) CORE_READ else WORKSPACE_READ)
                        val status = when {
                            !readable -> "No preview access"
                            entry.directory -> "Folder"
                            entry.missing -> "Missing"
                            entry.bytes != null -> NumberFormat.getIntegerInstance().format(entry.bytes) + " bytes"
                            else -> ""
                        }
                        LinkRow(entry.name, if (entry.directory) "folder" else "files", status,
                            onClick = if (!readable) null else ({
                                if (entry.directory) load(false, entry.path) else file = entry
                            }))
                    }
                }
                if (issue) item {
                    Text("Couldn’t verify the file list for @$agent.", Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
                        color = MaterialTheme.colorScheme.error)
                    TextButton({ revision++ }, modifier = Modifier.padding(horizontal = 16.dp)) { Text("Try again") }
                }
                if (visible.isEmpty() && !busy && !issue) item {
                    Text(if (query.isEmpty()) "No files to show." else "No matches in the files loaded so far.",
                        Modifier.padding(20.dp), color = muted)
                }
                if (!issue && !busy && next != null) item {
                    TextButton({ next?.let { busy = true; offset = it } }, Modifier.padding(horizontal = 16.dp)) { Text("Load more files") }
                }
            }
        }
        file?.let { row ->
            key(row) {
                AgentFileWindow(directory, row, api::saveFile, onClose = { changed ->
                    file = null
                    if (changed) load()
                })
            }
        }
    }
}
