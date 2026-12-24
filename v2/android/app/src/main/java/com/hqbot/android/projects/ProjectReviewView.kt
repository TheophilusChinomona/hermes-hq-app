package com.hqbot.android.projects

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun ChatReviewView(
    state: ProjectsState, project: Project, chat: ProjectChat, callbacks: ProjectCallbacks, close: () -> Unit,
) {
    var review by remember { mutableStateOf<ReviewStatus?>(null) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var index by remember { mutableIntStateOf(0) }
    var runsOpen by remember { mutableStateOf(false) }
    var file by remember { mutableStateOf<ChangedFile?>(null) }
    var repoOpen by remember { mutableStateOf(false) }
    val bot = state.prefs.botName(chat.profile)
    val position = rememberLazyListState()
    val selected = review?.items?.getOrNull(index)
    val manual = review?.manual == true && index == 0
    val enabled = !loading && !state.writing && error == null
    val editable = enabled && !chat.archived
    fun open() {
        close()
        callbacks.open(chat.profile, chat.id)
    }
    fun stage(words: String, title: String, warning: String? = null) {
        state.decision = reviewDraft(project, chat, bot, title, words, warning, callbacks, close)
    }
    fun mark(next: Boolean) {
        val title = if (next) "Mark this chat closed?" else "Remove your closed mark?"
        state.decision = Decision(title,
            "This changes the HQ review label for “${chat.title}”. It leaves GitHub and the branch unchanged.",
            if (next) "Mark closed" else "Remove mark") {
            state.write(operation = { state.source.mark(chat, next) }) {
                state.reviewEpoch++
                reload++
            }
        }
    }
    LaunchedEffect(reload) {
        loading = true
        error = null
        try {
            val answer = withContext(Dispatchers.IO) { state.source.reviews(listOf(chat), detail = true)[chat.key] }
                ?: throw ProjectFailure("Hermes couldn’t verify review status for this chat.")
            review = answer
            index = 0
            runsOpen = false
        } catch (e: Exception) {
            error = problem(e, "Couldn’t load this review. Check the HQ add-on and try again.")
        } finally {
            loading = false
        }
    }
    LaunchedEffect(index) { position.requestScrollToItem(0) }
    ProjectDialog("Branch and pull requests", close, state.writing, scroll = false) {
        LazyColumn(Modifier.fillMaxWidth(), state = position) {
            item {
                ProjectRow(chat.title, "$bot · ${project.name}", Icons.Filled.ChatBubbleOutline,
                    enabled = !state.writing) { open() }
                if (loading) BusyLine("Reading review status")
                error?.let { message -> RetryNote(message) { reload++ } }
                if (chat.branch.isNotBlank()) ReferenceText(chat.branch)
                if (chat.repo.isNotBlank() && chat.repo != selected?.repo) ReferenceText(chat.repo)
            }
            if (selected != null) {
                val pr = selected
                item {
                    SectionLabel(if (manual) "Closed by you" else pr.label) {
                        PIcon(Icons.Filled.Refresh, "Refresh review", !loading && !state.writing) { reload++ }
                    }
                    Group {
                        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(pr.title.ifBlank { chat.title }, style = MaterialTheme.typography.titleMedium,
                                modifier = Modifier.semantics { heading() })
                            if (pr.place.isNotEmpty()) SelectionContainer {
                                Text(pr.place, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyMedium)
                            }
                            if (pr.state == PullState.None) Text("No pull request has been reported for this chat.")
                            if (pr.state == PullState.Unknown) Text("No linked repository matched this branch.")
                        }
                        pr.url?.let { ReferenceText(it) }
                    }
                }
                val checks = pr.checks
                if (checks != null && pr.pending) {
                    item {
                        SectionLabel("Checks")
                        Group {
                            ProjectRow(checks.words, icon = checkIcon(checks.state),
                                destructive = checks.state == CheckState.Failed,
                                action = if (checks.runs.isNotEmpty()) ({ runsOpen = !runsOpen }) else null)
                        }
                    }
                    if (runsOpen) items(checks.runs) { run ->
                        ProjectRow(run.name, listOf(run.state.label, run.summary).filter { it.isNotBlank() }.joinToString(" · "),
                            checkIcon(run.state), destructive = run.state == CheckState.Failed)
                        run.url?.let { ReferenceText(it) }
                    }
                }
                if (pr.files.isNotEmpty() || pr.size != null) {
                    item {
                        val info = pr.size
                        SectionLabel(if (info == null) "Changes" else
                            "Changes · ${info.files} ${if (info.files == 1L) "file" else "files"} · ${info.counts}")
                    }
                    items(pr.files) { changed ->
                        ProjectRow(changed.path, changed.detail, Icons.Filled.InsertDriveFile,
                            action = if (changed.patch != null) ({ file = changed }) else null)
                    }
                    val omitted = (pr.size?.files ?: 0L) - pr.files.size
                    if (omitted > 0 && pr.files.isNotEmpty()) item {
                        Hint(if (omitted == 1L) "1 more file" else "$omitted more files")
                    }
                }
                if (pr.comments.isNotEmpty()) {
                    item { SectionLabel("Comments") }
                    items(pr.comments) { comment -> SelectionContainer { Text(comment, Modifier.padding(12.dp)) } }
                }
                val others = review?.items.orEmpty().withIndex().filter { it.index != index }
                if (others.isNotEmpty()) {
                    item { SectionLabel("Also in this chat") }
                    items(others) { other ->
                        ProjectRow(if (other.index == 0 && review?.manual == true) "Closed by you" else other.value.label,
                            other.value.title.ifBlank { other.value.place }, Icons.Filled.AccountTree, enabled = enabled) {
                            index = other.index
                            runsOpen = false
                        }
                    }
                }
                item {
                    SectionLabel("Actions")
                    Group {
                        val fix = pr.request(fix = true, manual = manual)
                        val merge = pr.request(fix = false, manual = manual)
                        if (fix != null) ProjectRow("Draft a request to fix checks", "For $bot", Icons.Filled.Build, editable) {
                            stage(fix, "Ask $bot to fix checks?")
                        }
                        if (merge != null) ProjectRow("Draft a merge request", "For $bot", Icons.Filled.Edit, editable) {
                            val warning = when {
                                pr.checks?.state == CheckState.Failed -> "Checks are failing. Review them before requesting a merge."
                                pr.state == PullState.Draft && pr.number == null -> "This branch has no open pull request."
                                pr.state == PullState.Draft -> "This pull request is still a draft."
                                chat.working -> "$bot is still working in this chat."
                                else -> null
                            }
                            stage(merge, "Ask $bot to merge?", warning)
                        }
                        if (index == 0 && review?.canMark == true) {
                            ProjectRow(if (manual) "Remove closed mark" else "Mark closed in HQ",
                                "Only the chat’s review label changes.", Icons.Filled.CheckCircleOutline, enabled) { mark(!manual) }
                        }
                        ProjectRow("Repository and branches", icon = Icons.Filled.AccountTree,
                            enabled = !state.writing) { repoOpen = true }
                    }
                    if (chat.archived) Hint("Open the archived chat to review its history.")
                }
            } else if (error != null) item {
                ProjectRow("Repository and branches", icon = Icons.Filled.AccountTree) { repoOpen = true }
            }
        }
    }
    file?.let { selectedFile ->
        FilePatchView(state, selectedFile, editable, { file = null }) { words -> stage(words, "Draft a comment for $bot?") }
    }
    if (repoOpen) RepositoryEditor(state, project) { repoOpen = false; reload++ }
}

private fun checkIcon(result: CheckState) = when (result) {
    CheckState.Passed -> Icons.Filled.CheckCircleOutline
    CheckState.Failed -> Icons.Filled.ErrorOutline
    CheckState.Running -> Icons.Filled.Timelapse
}

@Composable
private fun FilePatchView(
    state: ProjectsState, file: ChangedFile, editable: Boolean, close: () -> Unit, stage: (String) -> Unit,
) {
    var commenting by remember { mutableStateOf<DiffLine?>(null) }
    val lines = remember(file.patch) { diffLines(file.patch.orEmpty()) }
    val colors = MaterialTheme.colorScheme
    ProjectDialog(file.path.substringAfterLast('/'), close, scroll = false) {
        LazyColumn {
            item {
                ReferenceText(file.path)
                if (file.cut) Hint("Only part of this change is available.")
                if (editable) Hint("Select a numbered line to draft a comment for the Bot.")
            }
            items(lines) { line ->
                val background = when (line.kind) {
                    DiffKind.Header -> colors.surfaceContainerHighest
                    DiffKind.Added -> colors.tertiaryContainer
                    DiffKind.Removed -> colors.errorContainer
                    DiffKind.Context -> colors.surface
                }
                val foreground = when (line.kind) {
                    DiffKind.Added -> colors.onTertiaryContainer
                    DiffKind.Removed -> colors.onErrorContainer
                    else -> colors.onSurface
                }
                val canComment = editable && line.number != null && lineRequest(file.path, line, "note") != null
                val clickable = if (canComment) Modifier.clickable(role = Role.Button,
                    onClickLabel = "Draft a line comment") { commenting = line } else Modifier
                Row(Modifier.fillMaxWidth().background(background).then(clickable)
                    .heightIn(min = if (canComment) 48.dp else 32.dp).padding(8.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    if (line.number != null) Text("${line.number}  ", color = foreground, fontWeight = FontWeight.SemiBold,
                        fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.labelMedium)
                    Text(line.text, Modifier.weight(1f), color = foreground, fontFamily = FontFamily.Monospace,
                        style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
    commenting?.let { line ->
        var note by remember(line) { mutableStateOf("") }
        val words = lineRequest(file.path, line, note)
        fun cancel() {
            if (note.isBlank()) commenting = null else state.discard { commenting = null }
        }
        ProjectDialog("Comment on line ${line.number}", ::cancel, footer = {
            PrimaryAction("Review draft", enabled = words != null) { if (words != null) stage(words) }
        }) {
            ReferenceText(line.text)
            OutlinedTextField(note, { note = it }, Modifier.fillMaxWidth(), label = { Text("Comment for the Bot") },
                minLines = 3, maxLines = 8)
        }
    }
}
