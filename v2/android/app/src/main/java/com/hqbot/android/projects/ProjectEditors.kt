package com.hqbot.android.projects

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun EditProject(state: ProjectsState, project: Project?, close: () -> Unit) {
    val creating = project == null || !project.saved
    val title = when { project == null -> "New project"; creating -> "Save as project"; else -> "Edit project" }
    val startName = project?.name.orEmpty()
    val startDescription = project?.description.orEmpty()
    val startPath = if (project != null && !project.saved) project.root else ""
    var name by remember { mutableStateOf(startName) }
    var description by remember { mutableStateOf(startDescription) }
    var path by remember { mutableStateOf(startPath) }
    var look by remember { mutableStateOf(ProjectLook()) }
    var browsing by remember { mutableStateOf(false) }
    var editingLook by remember { mutableStateOf(false) }
    val requestFocus = remember { FocusRequester() }
    val changed = name != startName || description != startDescription || path != startPath || !look.empty
    val allowed = name.isNotBlank() && name.trim().length <= 96 && (path.isBlank() || validFolder(path))
    fun dismiss() = if (changed) state.discard(close) else close()
    ProjectDialog(title, ::dismiss, state.writing, footer = {
        PrimaryAction(if (creating) "Create project" else "Save project", state.canEdit && allowed && (creating || changed)) {
            if (creating) state.change(project, ProjectChange.Create(name.trim(), description.trim(), path.trim()), look)
            else state.change(project, ProjectChange.Edit(name.trim(), description.trim()))
        }
    }) {
        if (creating) ProjectPreview(name, look)
        Hint("For ${state.prefs.botName(project?.profile ?: state.source.profile)} on this gateway")
        OutlinedTextField(name, { if (it.length <= 96) name = it }, Modifier.fillMaxWidth().focusRequester(requestFocus),
            label = { Text("Project name") }, singleLine = true, enabled = !state.writing,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Next))
        LaunchedEffect(requestFocus) { if (startName.isBlank()) requestFocus.requestFocus() }
        Spacer(Modifier.height(10.dp))
        OutlinedTextField(description, { description = it }, Modifier.fillMaxWidth(),
            label = { Text("Description (optional)") }, minLines = 2, maxLines = 6, enabled = !state.writing)
        if (creating) {
            Spacer(Modifier.height(10.dp))
            PathField(path, { path = it }, label = "Folder (optional)", enabled = !state.writing,
                placeholder = if (name.isBlank()) "~/Projects" else suggestedFolder(name))
            ProjectRow("Choose folder", icon = Icons.Filled.FolderOpen, enabled = !state.writing) { browsing = true }
            Hint(if (path.isBlank() && name.isNotBlank())
                "Hermes will create ${suggestedFolder(name)} on the gateway. If that folder belongs to another project, Hermes will try a numbered name."
            else "Choose an existing gateway folder or leave this blank to make a new one.")
            if (state.settingsReady) {
                Group {
                    ProjectRow("Icon and color", lookName(look), Icons.Filled.Palette, enabled = !state.writing) { editingLook = true }
                }
            }
        } else {
            Hint("Manage linked folders from the project’s Folders page.")
        }
    }
    if (browsing) FolderPicker(state.source.forProject(project), path, { browsing = false }) { picked ->
        browsing = false
        path = picked
        if (name.isBlank()) name = folderName(picked).take(96)
    }
    if (editingLook) LookPicker(state, name, look, { editingLook = false }) { look = it; editingLook = false }
}

@Composable
internal fun PathField(
    value: String, update: (String) -> Unit, label: String, enabled: Boolean,
    placeholder: String = "/path/to/folder", homeAllowed: Boolean = true,
) {
    val invalid = value.isNotBlank() && !validFolder(value, homeAllowed)
    OutlinedTextField(
        value, update, Modifier.fillMaxWidth(), enabled = enabled, singleLine = true, label = { Text(label) },
        placeholder = { Text(placeholder) }, isError = invalid, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
    )
    if (invalid) Hint("Use an absolute folder path without . or .. segments.", error = true)
}

@Composable
internal fun FolderPicker(source: ProjectSource, typed: String, close: () -> Unit, use: (String) -> Unit) {
    var path by remember { mutableStateOf<String?>(null) }
    var result by remember { mutableStateOf<FolderPage?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var attempt by remember { mutableIntStateOf(0) }
    var filter by remember { mutableStateOf("") }
    val position = rememberLazyListState()
    fun visit(next: String) {
        path = next
        result = null
        error = null
        loading = true
        filter = ""
    }
    LaunchedEffect(path, attempt) {
        loading = true
        error = null
        try {
            val next = withContext(Dispatchers.IO) { source.folder(path, typed) }
            result = next
            position.scrollToItem(0)
        } catch (e: Exception) {
            error = problem(e, "Couldn’t open this folder on the gateway.")
        } finally {
            loading = false
        }
    }
    val current = result?.path ?: path
    val parent = current?.let(::parentFolder)
    val rows = result?.folders.orEmpty().filter { it.name.contains(filter.trim(), ignoreCase = true) }
    ProjectDialog("Choose folder", close, scroll = false, footer = {
        PrimaryAction("Use this folder", !loading && error == null && result != null && current != null && validFolder(current, false)) {
            current?.let(use)
        }
    }) {
        LazyColumn(state = position, modifier = Modifier.fillMaxWidth()) {
            if (current != null) item {
                SelectionContainer { Text(current, style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace,
                    modifier = Modifier.padding(12.dp)) }
            }
            if (parent != null) item {
                ProjectRow(if (parent == "/") "Up to /" else "Up to ${folderName(parent)}",
                    icon = Icons.Filled.ArrowUpward, enabled = !loading) { visit(parent) }
            }
            if (loading) item { BusyLine("Opening folder") }
            error?.let { reason -> item { RetryNote(reason) { attempt++ } } }
            if (!loading && error == null && result != null) {
                if (result!!.folders.size > 10) item {
                    OutlinedTextField(filter, { filter = it }, Modifier.fillMaxWidth(), label = { Text("Filter folders") }, singleLine = true)
                }
                if (rows.isEmpty()) item { Hint(if (filter.isBlank()) "No folders in here." else "No matching folders.") }
                items(rows, key = { it.path }) { row ->
                    ProjectRow(row.name, icon = Icons.Filled.Folder) { visit(row.path) }
                }
            }
        }
    }
}

@Composable
internal fun ProjectFoldersView(state: ProjectsState, project: Project, close: () -> Unit) {
    var adding by remember(project.folders) { mutableStateOf(false) }
    val paths = if (project.folders.isNotEmpty()) project.folders else
        listOfNotNull(project.root.takeIf(String::isNotBlank)?.let { ProjectFolder(it, primary = true) })
    ProjectDialog("Folders", close, state.writing, footer = if (project.saved) {
        { PrimaryAction("Add folder", state.canEdit) { adding = true } }
    } else null) {
        Hint("${project.name} · ${state.prefs.botName(project.profile)}")
        if (paths.isEmpty()) Hint("No folders linked yet. Add a working folder for new chats.")
        paths.forEach { folder ->
            Group {
                ProjectRow(folder.name, if (folder.primary) "Primary folder" else "Linked folder", Icons.Filled.Folder)
                SelectionContainer {
                    Text(folder.path, Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp),
                        fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyMedium)
                }
                if (project.saved) {
                    if (!folder.primary) ProjectRow("Make primary", icon = Icons.Filled.StarBorder, enabled = state.canEdit) {
                        state.decision = Decision("Make “${folder.name}” primary?",
                            "New chats will use ${folder.path}. The project’s folder-based settings and repository link may change.",
                            "Make primary") { state.change(project, ProjectChange.Primary(folder.path)) }
                    }
                    ProjectRow("Unlink folder", icon = Icons.Filled.LinkOff, destructive = true, enabled = state.canEdit) {
                        state.decision = Decision("Unlink “${folder.name}”?",
                            "Remove ${folder.path} from ${project.name}. The files on disk will stay in place." +
                                (if (paths.size == 1) " New project chats will need a working folder." else ""),
                            "Unlink", destructive = true) { state.change(project, ProjectChange.Unlink(folder.path)) }
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
        }
        if (!project.saved) Hint("Save this folder as a project to manage its links.")
        val names = project.chats.map { state.prefs.botName(it.profile) }.distinct()
        if (names.isNotEmpty()) Hint("Chats with " + names.joinToString(", "))
    }
    if (adding) AddFolder(state, project) { adding = false }
}

@Composable
private fun AddFolder(state: ProjectsState, project: Project, close: () -> Unit) {
    var path by remember { mutableStateOf("") }
    var label by remember { mutableStateOf("") }
    var browsing by remember { mutableStateOf(false) }
    val duplicate = project.folders.any { it.path == normalized(path) }
    fun dismiss() = if (path.isNotBlank() || label.isNotBlank()) state.discard(close) else close()
    ProjectDialog("Add folder", ::dismiss, state.writing, footer = {
        PrimaryAction("Link folder", validFolder(path) && !duplicate && state.canEdit) {
            state.decision = Decision("Link folder to ${project.name}?", normalized(path), "Link folder") {
                state.change(project, ProjectChange.Link(normalized(path), label.trim()))
            }
        }
    }) {
        PathField(path, { path = it }, "Gateway folder", !state.writing)
        if (duplicate) Hint("This folder is already linked.", error = true)
        ProjectRow("Choose folder", icon = Icons.Filled.FolderOpen, enabled = !state.writing) { browsing = true }
        OutlinedTextField(label, { label = it }, Modifier.fillMaxWidth(), singleLine = true, enabled = !state.writing,
            label = { Text("Folder label (optional)") })
    }
    if (browsing) FolderPicker(state.source.forProject(project), path.ifBlank { project.root }, { browsing = false }) {
        path = it
        browsing = false
    }
}

@Composable
internal fun ProjectBotPicker(
    state: ProjectsState, project: Project, chooseDefault: Boolean, callbacks: ProjectCallbacks?, close: () -> Unit,
) {
    val options = state.prefs[project.key]
    val resolved = state.defaultBot(project)
    val owners = state.availableBots(project)
    ProjectDialog(if (chooseDefault) "Default Bot" else "New chat with", close, state.writing, scroll = false) {
        LazyColumn {
            item { Hint(project.name + if (project.root.isBlank()) "" else " · ${project.root}") }
            if (chooseDefault) item {
                ProjectRow("Ask every time", icon = Icons.Filled.People, selected = resolved == null, enabled = state.canSet) {
                    state.option(project, options.copy(defaultBot = "ask"), close)
                }
            }
            items(owners, key = { it }) { profile ->
                val label = state.prefs.botName(profile)
                val detail = listOfNotNull(
                    "@$profile".takeIf { it != "@$label" },
                    if (profile == project.profile) "Project Bot" else null,
                    if (!chooseDefault && resolved == profile) "Default" else null,
                ).joinToString(" · ")
                ProjectRow(label, detail, icon = Icons.Filled.Person,
                    selected = if (chooseDefault) profile == resolved else null, enabled = !state.writing) {
                    if (chooseDefault) state.option(project, options.copy(defaultBot = profile), close)
                    else if (callbacks != null) { close(); callbacks.newChat(profile, project) }
                }
            }
            if (owners.isEmpty()) item { Hint("No Bots are available on this gateway.") }
        }
    }
}

@Composable
internal fun MoveChatView(state: ProjectsState, from: Project?, chat: ProjectChat, close: () -> Unit) {
    var query by remember { mutableStateOf("") }
    val projects = state.directory?.sorted(state.prefs, false).orEmpty().filter {
        it.selection != from?.selection && (it.profile != chat.profile || it.id != chat.projectId) && validFolder(it.root) &&
            (it.profile == chat.profile || state.source is DemoProjects) && it.matches(query)
    }
    ProjectDialog("Move to project", close, state.writing, scroll = false) {
        OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Search projects") })
        LazyColumn {
            items(projects, key = { it.id }) { project ->
                ProjectRow(project.name, project.root, Icons.Filled.Folder, enabled = state.canEdit) { state.move(from, chat, project) }
            }
            if (projects.isEmpty()) item { Hint("No other current projects match for this Bot.") }
        }
    }
}

@Composable
private fun ProjectPreview(name: String, look: ProjectLook) {
    Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        ProjectMark(name, name, look, 44.dp)
        Column(Modifier.weight(1f)) {
            Text(name.trim().ifBlank { "New project" }, style = MaterialTheme.typography.titleMedium)
            Text(lookName(look), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
internal fun LookPicker(
    state: ProjectsState, name: String, start: ProjectLook, close: () -> Unit,
    key: String = name, apply: (ProjectLook) -> Unit,
) {
    com.hqbot.android.projectlook.ProjectAppearancePicker(name, key, start, state.writing, close, apply)
}
