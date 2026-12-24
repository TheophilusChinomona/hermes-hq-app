package com.hqbot.android.projects

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.HqApi
import com.hqbot.android.LocalSessionDirectory
import com.hqbot.android.pullToSearch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/**
 * Hosted below the parent's Sessions switch and top bar. A nonblank ID is the root of a direct search route.
 * The parent owns the chat stack and must resolve the selected profile before opening a new chat or staging a draft.
 */
@Composable
internal fun ProjectsPage(
    api: HqApi,
    project: String,
    source: ProjectSource,
    directoryHeader: (@Composable (@Composable () -> Unit) -> Unit)?,
    canStart: Boolean,
    onOpen: (profile: String, sessionId: String) -> Unit,
    onNew: (profile: String, folder: Project, current: () -> Boolean) -> Unit,
    onDraft: (String) -> Unit,
    onDirectory: (Map<String, List<ProjectSummary>>) -> Unit = {},
) {
    key(api.accountId, api.profile, api.demo, project) {
        val initial = project.takeIf { it.isNotBlank() }?.let { projectSelection(api.profile, it) }
        val scope = rememberCoroutineScope()
        val selection = rememberSaveable { mutableStateOf(initial) }
        var directoryOpened by rememberSaveable { mutableStateOf(initial == null) }
        val state = remember(source) { ProjectsState(source, scope, selection) }
        val callbacks = ProjectCallbacks(onOpen, { bot, folder ->
            val selectedAtStart = state.selected
            val revision = state.epoch
            val settings = state.prefs[folder.key]
            onNew(bot, folder) {
                state.selected == selectedAtStart && state.canEdit && revision == state.epoch &&
                    state.prefs[folder.key] == settings && state.sheet == null && state.decision == null
            }
        }, onDraft)
        val directoryPosition = rememberLazyListState()
        val parent = LocalSessionDirectory.current
        var localQuery by rememberSaveable { mutableStateOf("") }
        val directoryQuery = parent?.query ?: localQuery
        LaunchedEffect(directoryQuery, parent?.profile, parent?.filter) {
            if (directoryQuery.isNotBlank() || parent?.filter?.let { it != "All" } == true)
                directoryPosition.requestScrollToItem(0)
        }
        var archived by rememberSaveable { mutableStateOf(false) }
        var filter by remember { mutableStateOf(ProjectFilter()) }
        val selected = state.selected
        var chatQuery by rememberSaveable(selected) { mutableStateOf("") }
        val search = remember { FocusRequester() }
        val focus = LocalFocusManager.current
        val hasQuery = if (selected == null) directoryQuery.isNotEmpty() else chatQuery.isNotEmpty()
        val root = initial.takeUnless { directoryOpened }
        val canBack = state.writing || hasQuery || (selected != null && selected != root)
        fun back() {
            if (state.writing) return
            focus.clearFocus()
            when {
                selected != null && chatQuery.isNotEmpty() -> chatQuery = ""
                selected != null && selected != root -> state.selected = root
                selected == null -> {
                    if (parent == null) localQuery = "" else parent.clear()
                    directoryPosition.requestScrollToItem(0)
                }
            }
        }

        LaunchedEffect(state, state.epoch) { state.read() }
        LaunchedEffect(selected) { if (selected == null) directoryOpened = true }
        BackHandler(enabled = canBack && state.sheet == null && state.decision == null && state.writeError == null) { back() }
        val dir = state.directory
        LaunchedEffect(dir, state.prefs, state.settingsReady, state.loadedEpoch, state.epoch) {
            if (dir != null && state.settingsReady && state.loadedEpoch == state.epoch) {
                val index = if (source is SessionProjects) source.summaries(state.prefs)
                    else dir.projects.map { it.summary(state.prefs[it.key]) }.groupBy { it.profile }
                onDirectory(index)
            }
        }
        val current = selected?.let { choice ->
            if (api.demo && choice == initial) dir?.projects?.singleOrNull { it.id == project } else dir?.find(choice)
        }
        // Keep Chats and Projects at the same height. On compact displays or
        // at large font scales, put the extra controls on their own row.
        val compact = LocalDensity.current.fontScale > 1.25f ||
            androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp < 385
        if (directoryHeader != null && selected == null) directoryHeader {
            if (!compact) ProjectActions(state, canStart)
        }
        Box(Modifier.fillMaxSize().imePadding().onPreviewKeyEvent { event ->
            when {
                event.type != KeyEventType.KeyDown -> false
                event.key == Key.Escape && canBack -> { back(); true }
                event.key == Key.F && event.isCtrlPressed && dir != null && (selected == null || current != null) -> {
                    if (selected == null && parent != null) parent.open() else search.requestFocus()
                    true
                }
                else -> false
            }
        }, contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 780.dp).fillMaxSize().padding(horizontal = 14.dp)) {
                if (directoryHeader != null && selected != null && current == null)
                    ProjectTopBar(state, null, false, callbacks, ::back)
                if (state.loading || (state.writing && state.sheet == null)) {
                    BusyLine(if (state.writing) "Saving changes" else "Loading projects")
                }
                if (dir == null) {
                    if (!state.loading) {
                        RetryNote(state.readError ?: "Couldn’t load projects.") { state.refresh() }
                    }
                } else if (selected == null) {
                    DirectoryView(state, dir, compact, canStart, directoryQuery, {
                        localQuery = it
                        directoryPosition.requestScrollToItem(0)
                    }, parent?.let { it.filter == "Archived" } ?: archived, {
                        archived = it
                        directoryPosition.requestScrollToItem(0)
                    }, filter, {
                        filter = it
                        directoryPosition.requestScrollToItem(0)
                    }, directoryPosition, search, callbacks)
                } else if (current != null) {
                    key(current.id, current.profile) {
                        ProjectDetail(state, current, dir, chatQuery, { chatQuery = it }, search, callbacks, canStart,
                            if (directoryHeader != null) ::back else null)
                    }
                } else if (!state.loading) {
                    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
                        EmptyProjectView("Project unavailable",
                            "It may have been removed or saved under another Bot. Check the selected Bot and try again.")
                        state.readError?.let { Hint(it, error = true) }
                        Button(onClick = { state.refresh() }) { Text("Refresh projects") }
                        TextButton(onClick = { state.selected = null }) { Text("Show all projects") }
                    }
                }
            }
        }
        ProjectSheets(state, callbacks)
    }
}

@Composable
private fun ProjectSheets(state: ProjectsState, callbacks: ProjectCallbacks) {
    val close = { state.sheet = null }
    when (val sheet = state.sheet) {
        is ProjectSheet.Editor -> EditProject(state, sheet.project, close)
        is ProjectSheet.Settings -> ProjectSettingsView(state, sheet.project, close)
        is ProjectSheet.Folders -> ProjectFoldersView(state, sheet.project, close)
        is ProjectSheet.Look -> {
            val row = sheet.project
            val options = state.prefs[row.key]
            LookPicker(state, row.name, row.effectiveLook(options), close, row.key) { look ->
                state.option(row, options.withLook(look), close)
            }
        }
        is ProjectSheet.Repository -> RepositoryEditor(state, sheet.project, close)
        is ProjectSheet.Bots -> ProjectBotPicker(state, sheet.project, sheet.chooseDefault, callbacks, close)
        is ProjectSheet.Review -> ChatReviewView(state, sheet.project, sheet.chat, callbacks, close)
        is ProjectSheet.Move -> MoveChatView(state, sheet.from, sheet.chat, close)
        null -> Unit
    }
    state.decision?.let { choice ->
        DecisionDialog(choice) { state.decision = null }
    }
    state.writeError?.let { message ->
        AlertDialog(
            onDismissRequest = { state.writeError = null },
            title = { Text("Couldn’t complete the change") },
            text = { Text(message) },
            confirmButton = { TextButton(onClick = { state.writeError = null }) { Text("OK") } },
        )
    }
    state.notice?.let { message ->
        AlertDialog(onDismissRequest = { state.notice = null }, text = { Text(message) },
            confirmButton = { TextButton(onClick = { state.notice = null }) { Text("OK") } })
    }
}

internal data class SearchResults(
    val query: String = "",
    val chats: List<ProjectChat> = emptyList(),
    val searching: Boolean = false,
    val failed: Boolean = false,
)

@Composable
internal fun searchChats(
    state: ProjectsState, directory: ProjectDirectory, scoped: Project?, text: String,
): SearchResults {
    val query = text.trim()
    var result by remember(query, scoped?.id, state.epoch, scoped?.hiddenKeys) {
        mutableStateOf(SearchResults(query, searching = query.isNotEmpty()))
    }
    LaunchedEffect(state, state.epoch, query, scoped?.id, scoped?.hiddenKeys, scoped?.chats, directory) {
        if (query.isBlank()) return@LaunchedEffect
        delay(320)
        val response = optionalRead { withContext(Dispatchers.IO) { state.source.search(query, directory, scoped) } }
        result = SearchResults(query, response?.chats.orEmpty(), failed = response == null || response.partial)
    }
    return result
}

@Composable
internal fun ProjectSearchBar(
    query: String, update: (String) -> Unit, label: String, focusRequester: FocusRequester,
    filtered: Boolean, submit: () -> Unit, menu: @Composable (dismiss: () -> Unit) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    val host = com.hqbot.android.LocalActionModel.current
    if (host != null) {
        com.hqbot.android.PageSearchBar(
            host, label, query, update, requested = false, onCancel = { update("") },
            focusRequester = focusRequester, onSubmit = submit, inset = 6.dp,
            leading = {
                Box {
                    PIcon(Icons.Filled.Tune, if (filtered) "Filter and sort, filters active" else "Filter and sort",
                        color = MaterialTheme.colorScheme.primary) { open = true }
                    DropdownMenu(expanded = open, onDismissRequest = { open = false }) { menu { open = false } }
                }
            },
        )
        return
    }
    val focus = LocalFocusManager.current
    OutlinedTextField(
        value = query, onValueChange = update,
        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp).focusRequester(focusRequester)
            .semantics { contentDescription = label },
        placeholder = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        singleLine = true, shape = RoundedCornerShape(28.dp),
        leadingIcon = {
            Box {
                PIcon(Icons.Filled.Tune, if (filtered) "Filter and sort, filters active" else "Filter and sort",
                    color = if (filtered) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant) { open = true }
                DropdownMenu(expanded = open, onDismissRequest = { open = false }) { menu { open = false } }
            }
        },
        trailingIcon = {
            if (query.isNotEmpty()) PIcon(Icons.Filled.Close, "Clear search") { update("") }
            else Icon(Icons.Filled.Search, null)
        },
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { focus.clearFocus(); if (query.isNotBlank()) submit() }),
    )
}

@Composable
internal fun ProjectWarnings(state: ProjectsState, directory: ProjectDirectory) {
    if (!state.loading) {
        val error = state.readError ?: directory.warning ?: if (!state.settingsReady) SETTINGS_UNAVAILABLE else null
        if (error != null) RetryNote(error) { state.refresh() }
    }
}

@Composable
private fun ProjectActions(state: ProjectsState, canStart: Boolean) {
    PIcon(Icons.Filled.Refresh, "Refresh projects", state.canRefresh) { state.refresh() }
    if (canStart) PIcon(Icons.Filled.CreateNewFolder, "New project", state.canEdit, MaterialTheme.colorScheme.primary) {
        state.sheet = ProjectSheet.Editor(null)
    }
}

@Composable
private fun ColumnScope.DirectoryView(
    state: ProjectsState, directory: ProjectDirectory, compact: Boolean, canStart: Boolean,
    query: String, changeQuery: (String) -> Unit, archived: Boolean, setArchived: (Boolean) -> Unit,
    filter: ProjectFilter, changeFilter: (ProjectFilter) -> Unit,
    position: LazyListState, search: FocusRequester, callbacks: ProjectCallbacks,
) {
    val prefs = state.prefs
    val parent = LocalSessionDirectory.current
    val matches = searchChats(state, directory, null, query)
    val searching = query.isNotBlank()
    val all = remember(directory, prefs, archived) { directory.sorted(prefs, archived) }
    val suffixes = remember(directory.projects) { projectSuffixes(directory.projects) }
    val owners = remember(directory.projects) { ProjectIndex(directory.projects) }
    fun eligible(chat: ProjectChat): Boolean =
        (filter.profile == null || chat.profile == filter.profile) &&
            (filter.chatState == null || chat.state == filter.chatState) &&
            parent?.matches(chat) != false && (searching || archived || !chat.archived)
    val rows = remember(all, filter, query, prefs, parent?.profile, parent?.filter) {
        all.filter { p ->
            (!filter.active || p.chats.any(::eligible) || (filter.chatState == null && p.profile == filter.profile)) &&
                (parent == null || (parent.filter in listOf("All", "Archived") &&
                    (parent.profile.isEmpty() || p.profile == parent.profile)) || p.chats.any(::eligible)) &&
                (!searching || p.matches(query) || matchesWords(query, p.name, prefs.botName(p.profile)))
        }
    }
    val results = remember(directory, all, query, matches, filter, archived, prefs, parent?.profile, parent?.filter) {
        if (!searching) {
            if (archived) emptyList() else directory.other.filter(::eligible)
        } else {
            val known = all.flatMap { it.chats } + if (archived) emptyList() else directory.other
            val allowed = all.map { it.selection }.toSet()
            val hits = matches.chats.filter { hit ->
                val owner = owners.owner(hit)
                hit.key !in directory.hiddenKeys && (if (owner != null) owner.selection in allowed else !archived)
            }
            mergeChats(known.filter { it.matches(query) || matchesWords(query, prefs.botName(it.profile), it.title) }, hits)
                .filter(::eligible)
        }
    }
    val focus = LocalFocusManager.current
    fun open(p: Project) { focus.clearFocus(); state.pick(p) }
    fun openChat(c: ProjectChat) { focus.clearFocus(); callbacks.open(c.profile, c.id) }
    LazyColumn(Modifier.weight(1f).fillMaxWidth().pullToSearch(parent != null && query.isEmpty()) { parent?.open?.invoke() }, state = position, contentPadding = PaddingValues(bottom = 20.dp)) {
        item(key = "heading") {
            if (parent == null || compact) Row(Modifier.fillMaxWidth().padding(start = 6.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(if (archived) "Archived" else "Projects", Modifier.semantics { heading() },
                        style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    if (parent == null || parent.profile.isNotBlank()) Text(prefs.botName(state.source.profile), style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                ProjectActions(state, canStart)
            }
            ProjectWarnings(state, directory)
            if (parent == null && (archived || filter.active)) {
                FilterSummary(listOfNotNull(if (archived) "Archived" else null, filter.profile?.let(prefs::botName),
                    filter.chatState?.label).joinToString(" · ")) {
                    changeFilter(ProjectFilter())
                    setArchived(false)
                }
            }
        }
        groupRows("project/", rows, { it.selection }) { project ->
            DirectoryRow(state, project, prefs[project.key], suffixes[project.selection], rows) { open(project) }
        }
        if (results.isNotEmpty()) {
            item(key = "chats") { SectionLabel((if (searching) "Chats" else "Other chats") + " · ${results.size}") }
            groupRows("chat/", results, { it.key }) { chat ->
                val owner = if (searching) owners.owner(chat) else null
                ProjectChatRow(state, chat, owner, null, false, showProject = searching, onOpen = { openChat(chat) })
            }
        }
        if (!searching && !archived && directory.home != null) {
            item(key = "other-page") {
                state.homePage?.warning?.let { Hint(it) }
                state.homeError?.let { Hint(it, error = true) }
                if (directory.home.hasMore) TextButton(onClick = state::moreHomeChats,
                    modifier = Modifier.fillMaxWidth(), enabled = !state.homePaging && state.canEdit) {
                    Text(if (state.homePaging) "Loading…" else "Show more chats")
                }
            }
        }
        if (matches.searching) item { BusyLine("Searching chats") }
        if (matches.failed) item { RetryNote("Some chats couldn’t be searched. Showing available matches.") { state.refresh() } }
        if (rows.isEmpty() && results.isEmpty() && !state.loading && !matches.searching && !matches.failed &&
            state.readError == null && directory.warning == null
        ) item {
            when {
                searching || filter.active -> EmptyProjectView("No matches", "Try another name, folder or chat, or clear a filter.", Icons.Filled.Search)
                archived -> EmptyProjectView("No archived projects", "Projects you archive will appear here.", Icons.Filled.Archive)
                else -> EmptyProjectView("No projects yet", "Create a project to keep folders and chats together.")
            }
        }
        if (rows.isEmpty() && !archived && !searching && !filter.active) item {
            PrimaryAction("New project", state.canEdit) { state.sheet = ProjectSheet.Editor(null) }
        }
    }
    if (parent != null) {
        parent.bar { if (rows.isNotEmpty()) open(rows.first()) else results.firstOrNull()?.let(::openChat) }
        return
    }
    ProjectSearchBar(query, changeQuery, "Search projects and chats", search, archived || filter.active, submit = {
        if (rows.isNotEmpty()) open(rows.first()) else results.firstOrNull()?.let(::openChat)
    }) { dismiss ->
        MenuItem(if (archived) "Show current projects" else "Show archived", if (archived) Icons.Filled.Folder else Icons.Filled.Archive) {
            setArchived(!archived)
            dismiss()
        }
        HorizontalDivider()
        listOf(ChatState.Needs, ChatState.New, ChatState.Working).forEach { status ->
            MenuItem(status.label, stateIcon(status), checked = filter.chatState == status) {
                changeFilter(filter.copy(chatState = status.takeUnless { it == filter.chatState }))
                dismiss()
            }
        }
        if (state.source.profiles.size > 1) {
            HorizontalDivider()
            state.source.profiles.forEach { id ->
                MenuItem(prefs.botName(id), Icons.Filled.Person, checked = id == filter.profile) {
                    changeFilter(filter.copy(profile = id.takeUnless { it == filter.profile }))
                    dismiss()
                }
            }
        }
        if (filter.active) MenuItem("Clear filters", Icons.Filled.FilterAltOff) { changeFilter(ProjectFilter()); dismiss() }
    }
}

@Composable
private fun DirectoryRow(
    state: ProjectsState, project: Project, options: ProjectOptions, suffix: String?, shown: List<Project>, open: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    val rows = project.chats.filterNot { it.archived }
    val working = rows.count { it.working }
    val unread = rows.count { it.unread }
    val needs = rows.any { it.needsInput }
    val count = project.chatCount()
    val stamp = remember(project.updated, rows.firstOrNull()?.time) { shortTime(rows.firstOrNull()?.time ?: project.updated) }
    val label = when {
        needs -> "Waiting for you"
        working > 0 -> "$working running"
        unread > 0 -> "$unread unread"
        count == 0 -> "No chats yet"
        stamp.isNotEmpty() -> "Updated $stamp"
        else -> project.root.ifBlank { project.description.ifBlank { state.prefs.botName(project.profile) } }
    }
    val large = LocalDensity.current.fontScale > 1.35f
    Row(Modifier.fillMaxWidth().heightIn(min = 60.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).rowClick(open) { menu = true }.heightIn(min = 60.dp).padding(start = 6.dp, top = 7.dp, bottom = 7.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            val look = project.effectiveLook(options)
            ProjectMark(project.name, project.key, if (look.empty) look.copy(style = "solid") else look, 32.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(project.name, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Medium, maxLines = if (large) 4 else 2, overflow = TextOverflow.Ellipsis)
                    if (options.favorite) Icon(Icons.Filled.Star, "Favorite", Modifier.padding(start = 4.dp).size(16.dp),
                        tint = MaterialTheme.colorScheme.primary)
                }
                if (suffix != null) Text(suffix, style = MaterialTheme.typography.bodySmall,
                    maxLines = if (large) 4 else 2, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text((if (project.active) "Active · " else "") + label, style = MaterialTheme.typography.bodySmall,
                    maxLines = if (large) 3 else 1, overflow = TextOverflow.Ellipsis,
                    color = when { needs -> MaterialTheme.colorScheme.tertiary; unread > 0 -> MaterialTheme.colorScheme.primary
                        else -> MaterialTheme.colorScheme.onSurfaceVariant })
            }
            if (count != null) Text(count.toString(), Modifier.clearAndSetSemantics {
                contentDescription = if (count == 1) "1 chat" else "$count chats"
            }, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Box {
            PIcon(Icons.Filled.MoreHoriz, "Actions for ${project.name}", state.canEdit) { menu = true }
            ProjectActionsMenu(state, project, menu, { menu = false }, onDirectory = true, shown = shown)
        }
    }
}

@Composable
internal fun FilterSummary(label: String, clear: () -> Unit) {
    Surface(Modifier.fillMaxWidth().padding(bottom = 6.dp), shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.secondaryContainer) {
        Row(Modifier.padding(start = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
            PIcon(Icons.Filled.Close, "Clear filters", color = MaterialTheme.colorScheme.onSecondaryContainer, click = clear)
        }
    }
}

internal fun stateIcon(status: ChatState): ImageVector = when (status) {
    ChatState.Needs -> Icons.Filled.HelpOutline
    ChatState.New -> Icons.Filled.MarkChatUnread
    ChatState.Working -> Icons.Filled.Timelapse
    ChatState.Quiet -> Icons.Filled.History
}
