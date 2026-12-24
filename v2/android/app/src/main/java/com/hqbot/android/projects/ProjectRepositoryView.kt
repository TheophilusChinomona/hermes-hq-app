package com.hqbot.android.projects

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun RepositoryEditor(state: ProjectsState, project: Project, close: () -> Unit) {
    var links by remember { mutableStateOf<List<RepositoryLink>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var browsing by remember { mutableStateOf(false) }
    var allFolders by remember { mutableStateOf(false) }
    var chosenPath by remember { mutableStateOf<String?>(null) }
    var chosenName by remember { mutableStateOf<String?>(null) }
    val before = links?.firstOrNull { it.project == project.key }
    val savedPath = before?.path ?: project.root
    val savedName = before?.takeIf { it.mirror }?.publicRepo.orEmpty()
    val path = chosenPath ?: savedPath
    val name = chosenName ?: savedName
    val repo = publicRepository(name)
    val validKey = validFolder(project.key, false)
    val changed = normalized(savedPath) != normalized(path) || !savedName.equals(repo, ignoreCase = true)
    val enabled = !state.writing && !loading && links != null && validKey
    val canLink = enabled && validFolder(path, false) && repo != null && (before == null || changed)
    val suggestions = (listOfNotNull(before?.path) + project.repos.map { it.path } + project.folders.map { it.path } + project.root)
        .map(::normalized).filter { validFolder(it, false) }.distinct()
    val others = (links.orEmpty().map { it.path } + state.directory?.projects.orEmpty().flatMap { p -> p.repos.map { it.path } })
        .map(::normalized).distinct().filter { it !in suggestions && validFolder(it, false) }.sortedBy { folderName(it).lowercase() }
    val publicChoices = links.orEmpty().mapNotNull { it.publicRepo }.distinctBy { it.lowercase() }.sortedBy { it.lowercase() }
    val lanes = project.repos.flatMap { ref -> ref.lanes.map { lane -> ref.name to lane } }.ifEmpty {
        project.chats.mapNotNull { chat -> chat.branch.takeIf { it.isNotBlank() }?.let { project.name to BranchLane(it) } }
            .distinctBy { it.second.name }
    }
    fun dismiss() = if (changed && (chosenPath != null || chosenName != null)) state.discard(close) else close()
    fun save(remove: Boolean) {
        val target = if (remove) null else normalized(path)
        val message = if (remove) {
            "Remove the review link from ${project.name}. The Git repository, files and pull requests will stay in place."
        } else {
            "Use $target for reviews in ${project.name}.\n\n" +
                (if (repo.isNullOrBlank()) "Use the folder’s GitHub origin." else "Use $repo as the public repository.") +
                " Linking does not publish code."
        }
        state.decision = Decision(
            if (remove) "Unlink repository?" else if (before == null) "Link repository?" else "Update repository link?",
            message, if (remove) "Unlink" else if (before == null) "Link" else "Update link", destructive = remove,
        ) {
            state.write(operation = { state.source.forProject(project).link(project, before, target, name) }) { saved ->
                links = links.orEmpty().filterNot { it.project == project.key } + listOfNotNull(saved)
                state.reviewEpoch++
                chosenPath = null
                chosenName = null
                if (remove) close()
            }
        }
    }
    LaunchedEffect(retry) {
        loading = true
        error = null
        try {
            links = withContext(Dispatchers.IO) { state.source.forProject(project).links() }
        } catch (e: Exception) {
            error = problem(e, "Couldn’t read linked repositories. Check that the HQ add-on is available.")
        } finally {
            loading = false
        }
    }
    ProjectDialog("Repository and branches", ::dismiss, state.writing, scroll = false,
        footer = if (validKey && links != null) {
            { PrimaryAction(if (before == null) "Link repository" else "Update link", canLink) { save(false) } }
        } else null) {
        LazyColumn(Modifier.fillMaxWidth()) {
            item {
                Hint("${project.name} · ${state.prefs.botName(project.profile)}")
                if (loading) BusyLine("Reading linked repositories")
                error?.let { reason -> RetryNote(reason) { retry++ } }
                if (before != null) {
                    SectionLabel("Linked")
                    Group {
                        ProjectRow("Repository folder", before.path, Icons.Filled.Folder)
                        ProjectRow("Main branch", before.main, Icons.Filled.CallSplit)
                        if (before.publicRepo != null) ProjectRow(if (before.mirror) "Publishes to" else "On GitHub", before.publicRepo)
                    }
                }
                if (!validKey) Hint("Add an absolute working folder to this project before linking a repository.")
            }
            if (lanes.isNotEmpty()) {
                item { SectionLabel("Branches and worktrees") }
                items(lanes) { (parent, lane) ->
                    val details = listOfNotNull(
                        if (project.repos.size > 1) parent else null,
                        if (lane.main) "Main branch" else null,
                        lane.count?.let { if (it == 1) "1 chat" else "$it chats" },
                        lane.path.takeIf(String::isNotEmpty),
                    )
                    SelectionContainer { ProjectRow(lane.name, details.joinToString(" · "), Icons.Filled.CallSplit) }
                }
                item { Hint("Use Filter and sort on the project page to see chats on a branch.") }
            }
            if (validKey && links != null) {
                item {
                    SectionLabel("Folder on the gateway")
                    PathField(path, { chosenPath = it }, "Repository folder", enabled, homeAllowed = false)
                    ProjectRow("Choose folder", icon = Icons.Filled.FolderOpen, enabled = enabled) { browsing = true }
                }
                items(suggestions) { folder ->
                    ProjectRow(folderName(folder), parentFolder(folder), Icons.Filled.Folder, enabled,
                        selected = normalized(path) == folder) { chosenPath = folder }
                }
                if (others.isNotEmpty()) {
                    item { ProjectRow("Other repositories · ${others.size}", icon = if (allFolders) Icons.Filled.ExpandLess else Icons.Filled.ExpandMore,
                        enabled = enabled) { allFolders = !allFolders } }
                    if (allFolders) items(others) { folder ->
                        ProjectRow(folderName(folder), parentFolder(folder), Icons.Filled.Folder, enabled,
                            selected = normalized(path) == folder) { chosenPath = folder }
                    }
                }
                item {
                    SectionLabel("Public repository")
                    OutlinedTextField(name, { chosenName = it }, Modifier.fillMaxWidth(), enabled = enabled,
                        label = { Text("GitHub repository (optional)") }, placeholder = { Text("owner/repo or a GitHub link") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), singleLine = true, isError = repo == null)
                    if (repo == null) Hint("Use owner/repo or a GitHub link.", error = true)
                    ProjectRow("The folder’s own", "Use the repository’s origin.", selected = name.isBlank(),
                        enabled = enabled) { chosenName = "" }
                }
                items(publicChoices) { choice ->
                    ProjectRow(choice, selected = choice.equals(repo, ignoreCase = true), enabled = enabled) { chosenName = choice }
                }
                if (before != null) item {
                    ProjectRow("Unlink repository", icon = Icons.Filled.LinkOff, enabled = enabled, destructive = true) { save(true) }
                }
            }
        }
    }
    if (browsing) FolderPicker(state.source.forProject(project), path, { browsing = false }) { chosenPath = it; browsing = false }
}

@Composable
internal fun ReferenceText(text: String) {
    SelectionContainer {
        Text(text, Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), fontFamily = FontFamily.Monospace,
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
