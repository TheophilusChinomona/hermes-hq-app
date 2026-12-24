package com.hqbot.android.projects

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private enum class SettingsChild { Look, Bot, Repository, Model, Guide }

@Composable
internal fun ProjectSettingsView(state: ProjectsState, project: Project, close: () -> Unit) {
    var child by remember { mutableStateOf<SettingsChild?>(null) }
    val options = state.prefs[project.key]
    val selected = state.defaultBot(project)
    val modelBot = selected ?: project.profile
    val enabled = state.canSet
    val look = project.effectiveLook(options)
    val notifications = listOf("all" to "All", "needsMe" to "Only when it needs me", "mute" to "Mute")
    val quiet = listOf(0 to "Never", 3 to "After 3 days", 7 to "After 7 days", 14 to "After 14 days")
    val reasoning = listOf("" to "Bot’s default") + reasoningChoices.toList()
    fun save(next: ProjectOptions) = state.option(project, next)
    ProjectDialog("Project settings", close, state.writing) {
        Hint(project.name)
        if (!state.settingsReady) {
            RetryNote(SETTINGS_UNAVAILABLE) { state.refresh() }
        } else {
            Hint("Changes apply immediately to this project in Sessions on your connected devices.")
        }
        SectionLabel("Appearance")
        Group {
            ProjectRow("Icon and color", lookName(look), Icons.Filled.Palette, enabled) { child = SettingsChild.Look }
            if (options.coding) {
                ToggleRow("Show branch on rows", "Include each chat’s branch in its preview.", options.branchRows, enabled) {
                    save(options.copy(branchRows = it))
                }
            }
        }
        SectionLabel("Chats")
        Group {
            ChoiceRow("Sort", options.sort.label, ProjectSort.entries.map { it to it.label }, options.sort, enabled) {
                save(options.copy(sort = it))
            }
            ToggleRow("Keep chats in this project", "Hide these chats from Recent and Pinned on supported devices. Requests for input still appear.",
                options.keep, enabled) { save(options.copy(keep = it)) }
            ToggleRow("Pins stay in project", "New pins from this page will appear only here.",
                options.localPins, enabled) { save(options.copy(localPins = it)) }
            val days = options.autoDone.days ?: 0
            ChoiceRow("Move quiet chats to Done", quiet.first { it.first == days }.second, quiet, days, enabled) {
                save(options.copy(autoDone = options.autoDone.copy(days = it.takeIf { n -> n != 0 })))
            }
            if (options.coding) ToggleRow("When the pull request merges", null, options.autoDone.merged, enabled) {
                save(options.copy(autoDone = options.autoDone.copy(merged = it)))
            }
        }
        Hint("Moving quiet chats to Done changes this page only. Chats stay in history.")
        SectionLabel("Coding")
        Group {
            ToggleRow("Coding project", "Group chats by review stage and show pull request status, checks and changes.",
                options.coding, enabled) { save(options.copy(coding = it)) }
            if (options.coding) ProjectRow("Repository and branches", icon = Icons.Filled.AccountTree,
                enabled = state.canEdit) { child = SettingsChild.Repository }
        }
        SectionLabel("Notifications")
        Group {
            ChoiceRow("Project notifications", notifications.firstOrNull { it.first == options.notify }?.second ?: "All",
                notifications, options.notify, enabled) { save(options.copy(notify = it)) }
        }
        Hint("Approval requests and questions always notify you on supported devices.")
        SectionLabel("New chats")
        Group {
            ProjectRow("Default Bot", selected?.let(state.prefs::botName) ?: "Ask every time", Icons.Filled.Person, enabled) {
                child = SettingsChild.Bot
            }
            ProjectRow("Model", listOfNotNull(options.provider, options.model).joinToString(" · ").ifBlank { "Bot’s default" },
                Icons.Filled.SmartToy, enabled) { child = SettingsChild.Model }
            ChoiceRow("Reasoning", options.reasoning?.let { reasoningChoices[it] ?: it } ?: "Bot’s default",
                reasoning, options.reasoning.orEmpty(), enabled) { save(options.copy(reasoning = it.ifBlank { null })) }
        }
        Hint("These defaults are for new chats. Available models are listed for ${state.prefs.botName(modelBot)}.")
        Spacer(Modifier.height(14.dp))
        Group { ProjectRow("Icon guide", icon = Icons.Filled.Info) { child = SettingsChild.Guide } }
    }
    val back = { child = null }
    when (child) {
        SettingsChild.Look -> LookPicker(state, project.name, look, back, project.key) { state.option(project, options.withLook(it), back) }
        SettingsChild.Repository -> RepositoryEditor(state, project, back)
        SettingsChild.Bot -> ProjectBotPicker(state, project, true, null, back)
        SettingsChild.Model -> ProjectModelList(state, project, modelBot, back)
        SettingsChild.Guide -> IconGuide(back)
        null -> Unit
    }
}

@Composable
private fun ProjectModelList(state: ProjectsState, project: Project, bot: String, close: () -> Unit) {
    val options = state.prefs[project.key]
    var query by remember { mutableStateOf("") }
    var models by remember { mutableStateOf<List<ProjectModel>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    LaunchedEffect(bot, retry) {
        error = null
        try {
            models = withContext(Dispatchers.IO) { state.source.models(bot) }
        } catch (e: Exception) {
            error = problem(e, "Couldn’t list models for ${state.prefs.botName(bot)}.")
        }
    }
    val available = models.orEmpty().filter { matchesWords(query, it.id, it.providerName, it.provider) }
    ProjectDialog("Model", close, state.writing, scroll = false) {
        OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth(), label = { Text("Search models and providers") }, singleLine = true)
        LazyColumn {
            item {
                ProjectRow("Bot’s default", state.prefs.botName(bot), selected = options.model == null, enabled = state.canSet) {
                    state.option(project, options.copy(provider = null, model = null), close)
                }
            }
            if (models == null && error == null) item { BusyLine("Loading models") }
            error?.let { message -> item { RetryNote(message) { retry++ } } }
            if (models != null && options.model != null && models.orEmpty().none { it.provider == options.provider && it.id == options.model }) {
                item { Hint("The saved model ${options.model} isn’t listed for this Bot.") }
            }
            if (models != null && available.isEmpty()) item { Hint("No matching models are available.") }
            items(available) { model ->
                ProjectRow(model.id, model.providerName, enabled = state.canSet,
                    selected = options.provider == model.provider && options.model == model.id) {
                    state.option(project, options.copy(provider = model.provider, model = model.id), close)
                }
            }
        }
    }
}

@Composable
private fun IconGuide(close: () -> Unit) {
    ProjectDialog("Icon guide", close) {
        Group {
            ProjectRow("Favorite", "Kept toward the top of your projects.", Icons.Filled.Star)
            ProjectRow("Pinned", "A chat you’ve kept close in this project or everywhere.", Icons.Filled.PushPin)
            ProjectRow("Needs you", "A question, an approval or a failing check needs attention.", Icons.Filled.HelpOutline)
            ProjectRow("Working", "A Bot is still working in this chat.", Icons.Filled.Timelapse)
            ProjectRow("Branch and pull requests", "Review changes and checks reported by the HQ add-on.", Icons.Filled.AccountTree)
            ProjectRow("Ready for review", "An open pull request has passed all reported checks.", Icons.Filled.CheckCircleOutline)
            ProjectRow("Done", "Quiet chats and finished changes. Expand the group to see them.", Icons.Filled.Archive)
        }
    }
}
