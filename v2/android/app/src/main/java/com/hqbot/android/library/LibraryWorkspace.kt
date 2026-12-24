package com.hqbot.android.library

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

internal class WorkspaceState(private val host: LibraryHost, val review: Boolean) {
    var bot by mutableStateOf(host.client.primary)
    var hidden by mutableStateOf(false)
    var filter by mutableStateOf("All changes")
    private val stack = mutableStateListOf(FolderStep())
    val current get() = stack.last()
    val root get() = stack.first().load.result?.path
    val nested get() = stack.size > 1
    val back: () -> Unit = { if (stack.size > 1) stack.removeAt(stack.lastIndex) }

    fun select(owner: String) {
        bot = owner
        reset()
    }
    fun reset() {
        host.notice = null
        filter = "All changes"
        stack.clear()
        stack.add(FolderStep())
    }
    fun enter(path: String) {
        host.clearFocus()
        stack.add(FolderStep(path))
    }
    fun choose(path: String?) {
        host.prefs.choose(bot, path)
        reset()
    }
}

internal class FolderStep(val path: String? = null) {
    val load = LibraryLoad<FolderContent>()
    val list = LazyListState()
    val finder = LibraryFinder()
}
internal data class FolderContent(
    val path: String, val source: String, val entries: List<DirectoryItem> = emptyList(), val changes: ChangeList? = null
)

internal fun fileIcon(name: String, kind: String = ""): ImageVector = when {
    kind == "link" -> Icons.Outlined.Link
    kind == "image" || name.extension() in rasterTypes -> Icons.Outlined.Image
    name.endsWith(".tile.json", true) -> Icons.Outlined.Dashboard
    name.extension() in setOf("csv", "tsv", "xlsx", "xls", "ods") -> Icons.Outlined.TableChart
    name.extension() in setOf("mp3", "wav", "m4a", "ogg", "flac", "opus") -> Icons.Outlined.AudioFile
    name.extension() in setOf("mp4", "mkv", "mov", "webm") -> Icons.Outlined.Movie
    name.extension() in setOf("htm", "html") -> Icons.Outlined.Web
    name.extension() in setOf("md", "markdown", "txt", "log") -> Icons.Outlined.Description
    name.extension() == "pdf" -> Icons.Outlined.PictureAsPdf
    name.extension() in setOf("zip", "gz", "tar") -> Icons.Outlined.FolderZip
    textCandidate(name) -> Icons.Outlined.Code
    else -> Icons.AutoMirrored.Outlined.InsertDriveFile
}

@Composable
internal fun positiveInk(): Color = if (MaterialTheme.colorScheme.surface.luminance() > .5f) Color(0xff08724d)
    else Color(0xff78dca8)

@Composable
private fun FileCounts(added: Int, removed: Int) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(horizontal = 10.dp)
        .semantics(mergeDescendants = true) { contentDescription = "$added added, $removed removed" }) {
        if (added > 0) Text("+$added", color = positiveInk(), style = MaterialTheme.typography.labelMedium)
        if (removed > 0) Text("−$removed", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelMedium)
        if (added == 0 && removed == 0) LibDetail("—")
    }
}

@Composable
internal fun WorkspacePage(host: LibraryHost, state: WorkspaceState) {
    val current = state.current
    val finder = current.finder
    val load = current.load
    val bot = state.bot
    val chosen = host.prefs.folder(bot)
    val review = state.review
    val title = if (review) "Changes" else "Files"
    val reload = { load.refresh() }
    LibraryKeys(host, finder, reload)
    DisposableEffect(state.nested) {
        host.rootBack = state.back.takeIf { state.nested }
        onDispose { host.rootBack = null }
    }
    load.read {
        val (path, source) = if (current.path != null) current.path to "Inside working folder" else host.client.root(bot, chosen)
        if (review) FolderContent(path, source, changes = host.client.changes(bot, path))
        else FolderContent(path, source, entries = host.client.directory(bot, path))
    }
    val result = load.result
    val q = finder.query.trim()
    val entries = remember(result, q, state.hidden) {
        result?.entries.orEmpty().filter { (state.hidden || !it.name.startsWith(".")) && it.name.contains(q, true) }
    }
    val list = result?.changes
    val changes = remember(list, q, state.filter) {
        list?.files.orEmpty().filter {
            (it.name.contains(q, true) || it.statusName.contains(q, true)) && when (state.filter) {
                "Staged" -> it.staged
                "Unstaged" -> it.working && it.status != "?"
                "New files" -> it.status == "?"
                "Conflicts" -> it.status == "U"
                else -> true
            }
        }
    }
    fun openFolder() {
        val start = host.client.chooserStart(bot, result?.path ?: current.path ?: chosen)
        host.push("Choose folder") {
            FolderChooser(host, state, bot, start)
        }
    }
    fun openEntry(row: DirectoryItem) {
        if (row.link) return
        if (row.directory) state.enter(row.path)
        else {
            val file = LibraryFile(bot, row.path, host.client.sessionFor(bot), bytes = row.size)
            host.showFile(file, route = NotebookRoute.start(file, state.root))
        }
    }
    fun openChange(row: GitChange) {
        if (list == null) return
        val file = GatewayPath.join(list.directory, row.name)?.let { LibraryFile(bot, it, host.client.sessionFor(bot)) }
        if (row.status == "?" && file != null) host.showFile(file)
        else host.push(GatewayPath.label(row.name)) { ChangeDetail(host, bot, list, row, file) }
    }
    finder.track(current.list, q, state.filter, state.hidden)
    Column(Modifier.fillMaxSize().testTag(if (review) "more.review" else "more.files")) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (state.nested) LibIcon(Icons.AutoMirrored.Outlined.ArrowBack, "Parent folder", action = state.back)
            LibMenu("Bot, ${host.botName(bot)}", Modifier.weight(1f), text = host.botName(bot)) { dismiss ->
                host.client.bots.forEach { owner ->
                    LibItem(host.botName(owner), dismiss, selected = bot == owner) { state.select(owner) }
                }
            }
            LibIcon(Icons.Outlined.Search, "Search $title") { finder.focus() }
            LibMenu("$title options") { dismiss ->
                LibItem("Refresh", dismiss, Icons.Outlined.Refresh, enabled = !load.loading, action = reload)
                LibItem("Choose folder", dismiss, Icons.Outlined.FolderOpen) { openFolder() }
                if (chosen != null) LibItem(if (host.client.demo || host.client.cwd.isBlank() || bot != host.client.profile) "Use gateway folder" else
                    "Use chat’s folder", dismiss, Icons.Outlined.Restore) { state.choose(null) }
                if (result != null && state.nested) {
                    LibItem("Use as starting folder", dismiss, Icons.Outlined.Home) { state.choose(result.path) }
                }
                if (!review) {
                    LibItem(if (state.hidden) "Hide hidden files" else "Show hidden files", dismiss,
                        if (state.hidden) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility) { state.hidden = !state.hidden }
                    LibItem("Open on this device", dismiss, Icons.Outlined.PhoneAndroid) { host.transfers.pick() }
                }
                if (result != null) LibItem("Copy folder path", dismiss, Icons.Outlined.ContentCopy) { host.transfers.copy(result.path) }
            }
        }
        LibSearch(finder, "Search $title", Modifier.padding(bottom = 8.dp)) {
            if (review) changes.firstOrNull()?.let { openChange(it) }
            else entries.firstOrNull { !it.link }?.let { openEntry(it) }
        }
        LazyColumn(Modifier.fillMaxSize().testTag("workspace.entries"), state = current.list, contentPadding = PaddingValues(bottom = 20.dp)) {
            if (result != null) item {
                LibSurface {
                    LibLine(result.path, joinDetails(result.source, list?.branch), Icons.Outlined.FolderOpen) { openFolder() }
                }
            }
            if (load.loading) item { LoadingLine(if (review) "Reading Git changes…" else "Opening folder…") }
            load.failure?.let { message ->
                item {
                    LibNotice(LibraryNotice(message, true, "Retry", reload))
                    if (result == null) TextButton(onClick = { openFolder() }) { Text("Choose folder") }
                }
            }
            if (result != null && review && list != null) {
                item {
                    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        LibMenu("Filter changes", Modifier.weight(1f), text = state.filter) { dismiss ->
                            listOf("All changes", "Staged", "Unstaged", "New files", "Conflicts").forEach { name ->
                                LibItem(name, dismiss, selected = state.filter == name) { state.filter = name }
                            }
                        }
                        LibDetail("${changes.size} " + if (changes.size == 1) "file" else "files")
                        FileCounts(changes.sumOf { it.added }, changes.sumOf { it.removed })
                    }
                }
                if (changes.isEmpty()) item {
                    if (list.files.isEmpty()) LibEmpty("No changes", "This folder has no uncommitted changes.", "Refresh", reload)
                    else LibEmpty("No matching changes", "Try another filter or search.", "Clear filters") {
                        state.filter = "All changes"; finder.close()
                    }
                }
                libRows(changes, { it.file }, q.isNotEmpty()) { row ->
                    val icon = when (row.status) {
                        "A", "?" -> Icons.Outlined.AddBox
                        "D" -> Icons.Outlined.IndeterminateCheckBox
                        "U" -> Icons.Outlined.WarningAmber
                        "R" -> Icons.Outlined.DriveFileRenameOutline
                        "C" -> Icons.Outlined.ContentCopy
                        else -> Icons.Outlined.Edit
                    }
                    LibLine(row.name, joinDetails(row.statusName, row.stageLabel), icon,
                        trailing = { FileCounts(row.added, row.removed) }) { openChange(row) }
                }
            } else if (result != null) {
                val groups = entries.partition { it.directory }
                listOf("Folders" to groups.first, "Files" to groups.second).forEach { (label, items) ->
                    if (items.isNotEmpty()) {
                        item { LibTitle("$label · ${items.size}") }
                        libRows(items, { it.path }, q.isNotBlank() && entries.firstOrNull() == items.first()) { row ->
                            val icon = when {
                                row.link -> Icons.Outlined.LinkOff
                                row.directory -> Icons.Outlined.Folder
                                else -> fileIcon(row.name)
                            }
                            val detail = when {
                                row.link -> "Symbolic link · Unavailable"
                                row.directory -> ""
                                else -> byteLabel(row.size)
                            }
                            LibLine(row.name, detail, icon, enabled = !row.link) { openEntry(row) }
                        }
                    }
                }
                if (entries.isEmpty()) item {
                    if (q.isNotBlank()) LibEmpty("No matching files", "Search this folder by name.", "Clear search") { finder.close() }
                    else LibEmpty("No visible files", "Choose another folder or refresh this one.", "Choose folder") { openFolder() }
                }
            }
        }
    }
}

@Composable
private fun FolderChooser(host: LibraryHost, workspace: WorkspaceState, bot: String, start: String) {
    val trail = remember { mutableStateListOf(GatewayPath.parent(start) ?: start) }
    val dir = trail.last()
    val load = remember(dir) { LibraryLoad<List<DirectoryItem>>() }
    val finder = remember { LibraryFinder(true) }
    var hidden by remember { mutableStateOf(workspace.hidden) }
    fun visit(path: String) {
        finder.close()
        host.clearFocus()
        val index = trail.indexOf(path)
        if (index >= 0) while (trail.lastIndex > index) trail.removeAt(trail.lastIndex) else trail.add(path)
    }
    GuardEdits(host, { false }) { if (trail.size > 1) trail.removeAt(trail.lastIndex) else host.pop() }
    LibraryKeys(host, finder) { load.refresh() }
    load.read { host.client.directory(bot, dir) }
    val folders = load.result.orEmpty().filter {
        it.directory && (hidden || !it.name.startsWith('.')) && it.name.contains(finder.query.trim(), true)
    }
    Column(Modifier.fillMaxSize()) {
        LibSearch(finder, "Find a folder") { folders.firstOrNull()?.let { visit(it.path) } }
        LazyColumn(Modifier.weight(1f), state = key(dir) { rememberLazyListState() }, contentPadding = PaddingValues(bottom = 12.dp)) {
            item {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).padding(start = 8.dp, top = 10.dp, bottom = 10.dp)) {
                        Text(dir, style = MaterialTheme.typography.titleSmall)
                        LibDetail(host.botName(bot))
                    }
                    LibIcon(if (hidden) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                        if (hidden) "Hide hidden folders" else "Show hidden folders") { hidden = !hidden }
                }
            }
            GatewayPath.parent(dir)?.let { parent ->
                item { LibLine("Up one folder", parent, Icons.Outlined.ArrowUpward) { visit(parent) } }
            }
            if (load.loading) item { LoadingLine("Reading folders…") }
            load.failure?.let { error -> item { LibNotice(LibraryNotice(error, true, "Retry") { load.refresh() }) } }
            libRows(folders, { it.path }, finder.query.isNotBlank()) {
                LibLine(it.name, icon = Icons.Outlined.Folder) { visit(it.path) }
            }
            if (load.result != null && folders.isEmpty()) item {
                LibDetail(if (finder.query.isBlank()) "No subfolders" else "No matching folders", Modifier.padding(12.dp))
            }
        }
        Button(onClick = {
            workspace.choose(dir)
            host.pop()
            host.message("Starting folder updated for ${host.botName(bot)}.")
        }, enabled = load.result != null && !load.loading && load.failure == null,
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp).testTag("workspace.use-folder")) {
            Text("Use this folder")
        }
    }
}

@Composable
private fun ChangeDetail(host: LibraryHost, owner: String, changes: ChangeList, row: GitChange, file: LibraryFile?) {
    val read = remember { LibraryLoad<List<Pair<DiffPart, List<DiffLine>>>>() }
    val finder = remember { LibraryFinder() }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    LibraryKeys(host, finder) { read.refresh() }
    read.read { host.client.diff(owner, changes, row).map { it to diffLines(it.text) } }
    val parts = read.result.orEmpty()
    val query = finder.query.trim()
    val matches = remember(parts, query) {
        var offset = 1
        buildList {
            for ((_, lines) in parts) {
                offset++
                if (query.isNotEmpty()) lines.forEachIndexed { i, line -> if (line.text.contains(query, true)) add(offset + i) }
                offset += lines.size
            }
        }
    }
    var selected by remember(query) { mutableIntStateOf(0) }
    fun jump(delta: Int) {
        if (matches.isEmpty()) return
        selected = (selected + delta).mod(matches.size)
        scope.launch { list.scrollToItem(matches[selected]) }
    }
    LaunchedEffect(matches) { if (matches.isNotEmpty()) { selected = 0; list.scrollToItem(matches[0]) } }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(start = 6.dp)) {
                Text(row.statusName, style = MaterialTheme.typography.titleSmall)
                LibDetail(joinDetails(host.botName(owner), row.stageLabel))
            }
            FileCounts(row.added, row.removed)
            LibIcon(Icons.Outlined.Search, "Find in diff") { finder.focus() }
            LibMenu("Change actions") { dismiss ->
                LibItem("Refresh", dismiss, Icons.Outlined.Refresh) { read.refresh() }
                if (file != null && row.status != "D") LibItem("Open current file", dismiss, Icons.Outlined.Description) { host.showFile(file) }
                if (file != null) LibItem("Copy path", dismiss, Icons.Outlined.ContentCopy) { host.transfers.copy(file.path) }
                if (host.client.readOnly) LibItem("Read-only gateway", dismiss, Icons.Outlined.Lock, enabled = false) {}
                else LibItem("Review in chat", dismiss, Icons.Outlined.ChatBubbleOutline) {
                    host.draft("Review the uncommitted changes to “${row.file}” in “${changes.root}”. Explain the impact and flag anything I should check.", owner)
                }
            }
        }
        if (finder.visible) {
            LibSearch(finder, "Find in diff") { jump(1) }
            if (query.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically) {
                LibDetail(if (matches.isEmpty()) "No matches" else "${selected + 1} of ${matches.size}", Modifier.weight(1f))
                LibIcon(Icons.Outlined.KeyboardArrowUp, "Previous match", matches.isNotEmpty()) { jump(-1) }
                LibIcon(Icons.Outlined.KeyboardArrowDown, "Next match", matches.isNotEmpty()) { jump(1) }
            }
        }
        if (read.loading) LoadingLine("Reading changes…")
        read.failure?.let { LibNotice(LibraryNotice(it, true, "Retry") { read.refresh() }) }
        LazyColumn(Modifier.weight(1f), state = list, contentPadding = PaddingValues(bottom = 20.dp)) {
            item { LibDetail(row.name, Modifier.padding(8.dp)) }
            for ((part, lines) in parts) {
                item { LibTitle(if (part.staged) "Staged" else "Unstaged") }
                if (part.text.isBlank()) item { LibDetail("No text differences for this change.", Modifier.padding(8.dp)) }
                else items(lines.size) { i -> DiffRow(lines[i], query) }
            }
        }
    }
}

@Composable
private fun DiffRow(line: DiffLine, query: String) {
    val colors = MaterialTheme.colorScheme
    val ink = when (line.marker) {
        '+' -> positiveInk()
        '-' -> colors.error
        '@' -> colors.primary
        else -> colors.onSurface
    }
    val background = when {
        query.isNotBlank() && line.text.contains(query, true) -> colors.tertiaryContainer
        line.marker == '+' || line.marker == '-' || line.marker == '@' -> ink.copy(alpha = .09f)
        else -> Color.Transparent
    }
    Row(Modifier.fillMaxWidth().background(background).padding(vertical = 2.dp, horizontal = 4.dp)) {
        if (line.before.isNotEmpty() || line.after.isNotEmpty()) {
            Text(line.before, color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelSmall,
                textAlign = TextAlign.End, modifier = Modifier.width(32.dp), maxLines = 1)
            Text(line.after, color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelSmall,
                textAlign = TextAlign.End, modifier = Modifier.width(32.dp).padding(end = 6.dp), maxLines = 1)
        }
        SelectionContainer(Modifier.weight(1f)) {
            Text(line.text, style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace, color = ink)
        }
    }
}
