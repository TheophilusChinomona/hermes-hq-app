package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.hqbot.android.projects.EditProject
import com.hqbot.android.projects.ProjectSheet
import com.hqbot.android.projects.ProjectSummary
import com.hqbot.android.projects.ProjectsState
import com.hqbot.android.projects.projectSource
import kotlinx.coroutines.CancellationException

/** Asking for a project never opens the new draft until the last selection.
 * The previous tab, draft, runtime and project settings remain live on cancel. */
@Composable internal fun ColumnScope.NewChatProject(
    m: HqModel, chosen: Bot, back: () -> Unit, close: () -> Unit
) {
    val origin = m.api
    val owner = m.account?.key
    var transport by remember(origin, chosen.key) { mutableStateOf<MobileGateway?>(null) }
    var failed by remember(origin, chosen.key) { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    fun current() = owner != null && m.account?.key == owner && !m.switching &&
        shortcutRoster(m.bots, m.prefs).any { it.key == chosen.key } && m.api === origin
    LaunchedEffect(origin, chosen.key, attempt, m.online) {
        transport = null
        failed = false
        if (origin == null || !m.online) return@LaunchedEffect
        try {
            val resolved = m.profileGateway(origin, chosen.key)
            if (current()) transport = resolved
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { failed = true }
    }
    val api = transport
    fun start(project: ProjectSummary?) {
        if (!current()) { m.notice = "The selected Bot changed. Choose it again."; close(); return }
        if (project != null && (api == null || !m.currentGateway(api) || api.profile != chosen.key ||
                project.profile != chosen.key && !api.demo || project.archived)) {
            m.notice = "Refresh the project list before opening this chat."
            return
        }
        try {
            if (project == null) m.newChat(chosen) else m.beginProjectChat(project, chosen.key)
            m.set(LAST_BOT, chosen.key)
            m.setScoped(LAST_PROJECTS, chosen.key, project?.id)
            close()
        } catch (e: GatewayError) { m.notice = e.notice() }
    }

    Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("New chat with " + m.styled(chosen).name, Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
        TextButton(back) { Text("Change Bot") }
    }
    LinkRow("No project", "chat", "Use this Bot’s usual folder", { start(null) })
    if (api == null) {
        when {
            !m.online || origin == null -> Text("Reconnect to choose a project.", Modifier.padding(20.dp), color = muted)
            failed -> TextButton({ attempt++ }, Modifier.padding(horizontal = 16.dp)) { Text("Retry loading projects") }
            else -> LinearProgressIndicator(Modifier.fillMaxWidth())
        }
        return
    }
    key(api) {
        val scope = rememberCoroutineScope()
        val state = remember { ProjectsState(projectSource(api), scope, mutableStateOf(null)) }
        val directory = state.directory
        val previous = m.prefs.child(LAST_PROJECTS).text(chosen.key)
        var filter by remember { mutableStateOf("") }
        LaunchedEffect(state.epoch) { state.read() }
        val choices = directory?.sorted(state.prefs, false).orEmpty()
            .map { it.summary(state.prefs[it.key]) }
            .filter { (api.demo || it.profile == chosen.key) && !it.archived && (it.saved || it.folder.isNotBlank()) }
            .distinctBy { it.id }
        val filtered = choices.filter { it.name.contains(filter.trim(), true) || it.folder.contains(filter.trim(), true) }
        val created = state.selected
        LaunchedEffect(created, state.canEdit, choices) {
            if (state.canEdit && created != null) {
                state.selected = null
                val verified = choices.singleOrNull { it.id == created }
                if (verified != null) start(verified)
                else state.notice = "Check the new project in Sessions before starting a chat."
            }
        }
        if (choices.size > 5) SearchField(filter, "Find a project", { filter = it })
        if (state.loading || state.writing) LinearProgressIndicator(Modifier.fillMaxWidth())
        LazyColumn(Modifier.fillMaxWidth().weight(1f, fill = false).testTag("start.projects"),
            contentPadding = PaddingValues(bottom = 24.dp)) {
            state.notice?.let { note -> item { Text(note, Modifier.padding(18.dp), color = muted) } }
            if (state.readError != null) item {
                LinkRow("Retry loading projects", "refresh", state.readError.orEmpty(), { state.refresh() })
            }
            if (state.canEdit && !api.readOnly) item {
                LinkRow("New project", "add", onClick = { state.sheet = ProjectSheet.Editor(null) })
            }
            if (state.canEdit && filtered.isEmpty() && filter.isNotEmpty()) item {
                Text("No matching projects", Modifier.padding(18.dp), color = muted)
            }
            items(filtered, key = { it.id }) { item ->
                val subtitle = listOfNotNull("Last used".takeIf { previous == item.id },
                    item.folder.takeIf { it.isNotBlank() }).joinToString(" · ")
                LinkRow(item.name, "projects", subtitle, if (state.canEdit) ({ start(item) }) else null)
            }
        }
        if (state.sheet is ProjectSheet.Editor) EditProject(state, null) { state.sheet = null }
        state.writeError?.let { error ->
            AlertDialog({ state.writeError = null }, title = { Text("Check this project") }, text = { Text(error) },
                confirmButton = { TextButton({ state.writeError = null }) { Text("OK") } })
        }
    }
}
