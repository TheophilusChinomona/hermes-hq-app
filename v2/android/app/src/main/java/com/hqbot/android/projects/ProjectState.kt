package com.hqbot.android.projects

import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal sealed interface ProjectSheet {
    data class Editor(val project: Project?) : ProjectSheet
    data class Folders(val project: Project) : ProjectSheet
    data class Settings(val project: Project) : ProjectSheet
    data class Look(val project: Project) : ProjectSheet
    data class Repository(val project: Project) : ProjectSheet
    data class Bots(val project: Project, val chooseDefault: Boolean) : ProjectSheet
    data class Review(val project: Project, val chat: ProjectChat) : ProjectSheet
    data class Move(val from: Project?, val chat: ProjectChat) : ProjectSheet
}

internal class ProjectsState(
    val source: ProjectSource,
    private val scope: CoroutineScope,
    selection: MutableState<String?>,
) {
    var selected by selection
    var directory by mutableStateOf<ProjectDirectory?>(null)
    var prefs by mutableStateOf(ProjectPreferences())
    var settingsReady by mutableStateOf(false)
    var loading by mutableStateOf(true)
    var readError by mutableStateOf<String?>(null)
    var writeError by mutableStateOf<String?>(null)
    var notice by mutableStateOf<String?>(null)
    var writing by mutableStateOf(false)
    var decision by mutableStateOf<Decision?>(null)
    var sheet by mutableStateOf<ProjectSheet?>(null)
    var epoch by mutableIntStateOf(0)
    var reviewEpoch by mutableIntStateOf(0)
    var loadedEpoch by mutableIntStateOf(-1)
        private set
    var homePage by mutableStateOf<ChatPage?>(null)
        private set
    var homePaging by mutableStateOf(false)
        private set
    var homeError by mutableStateOf<String?>(null)
        private set
    val canRefresh get() = !writing && !loading
    val canEdit get() = canRefresh && readError == null && loadedEpoch == epoch
    val canSet get() = canEdit && settingsReady

    fun refresh() {
        if (canRefresh) epoch++
    }

    suspend fun read() = supervisorScope {
        loading = true
        readError = null
        val generation = epoch
        val catalog = async(Dispatchers.IO) { source.directory() }
        val options = async(Dispatchers.IO) { optionalRead { source.preferences() } }
        try {
            val result = catalog.await()
            val settings = options.await()
            directory = result
            loadedEpoch = generation
            homePage = null
            homeError = null
            homePaging = false
            if (settings != null) prefs = settings
            settingsReady = settings != null
        } catch (e: Exception) {
            readError = problem(e, "Couldn’t load projects. Check the connection and try again.")
            settingsReady = false
            homePaging = false
        } finally {
            loading = false
        }
    }

    /** Paging belongs to the directory. A lazy footer can be recycled or leave composition mid-request. */
    fun moreHomeChats() {
        val snapshot = directory ?: return
        val home = snapshot.home ?: return
        if (!canEdit || homePaging || !home.hasMore) return
        val previous = homePage
        val generation = epoch
        homePaging = true
        homeError = null
        scope.launch {
            try {
                val next = withContext(Dispatchers.IO) { source.chats(home, previous) }
                if (generation != epoch || directory !== snapshot) return@launch
                val index = ProjectIndex(snapshot.projects)
                val rows = mergeChats(snapshot.other, next.chats).filterNot {
                    it.archived || it.key in next.hiddenKeys || index.owner(it) != null
                }
                homePage = next
                directory = snapshot.copy(other = rows, home = home.copy(hasMore = next.hasMore),
                    hiddenKeys = snapshot.hiddenKeys + next.hiddenKeys)
            } catch (e: Exception) {
                val message = problem(e, "Couldn’t load more chats.")
                if (generation == epoch) homeError = message
            } finally {
                if (generation == epoch) homePaging = false
            }
        }
    }

    fun <T> write(
        fallback: String = VERIFY_CHANGE,
        operation: suspend () -> T,
        onSuccess: (T) -> Unit,
    ) {
        if (writing) return
        writing = true
        writeError = null
        scope.launch {
            try {
                val answer = withContext(Dispatchers.IO) { operation() }
                onSuccess(answer)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                writeError = problem(e, fallback)
            } finally {
                writing = false
            }
        }
    }

    fun pick(project: Project) {
        if (writing) return
        selected = project.selection
        sheet = null
    }

    fun option(project: Project, next: ProjectOptions, after: () -> Unit = {}) {
        if (!canSet) return
        val key = project.key
        val before = prefs[key]
        if (before == next) {
            after()
            return
        }
        write("Couldn’t save this project setting. Refresh projects and try again.",
            { source.settings(key, before, next) }) {
            prefs = it
            after()
        }
    }

    fun reorder(order: List<String>) {
        if (!canSet) return
        val before = prefs.order
        if (before == order) return
        write("Couldn’t save the new project order.", { source.reorder(before, order) }) { prefs = it }
    }

    fun change(project: Project?, action: ProjectChange, look: ProjectLook? = null) {
        if (!canEdit) return
        val before = project?.let { prefs[it.key] }
        val syncArchive = action is ProjectChange.Archive && settingsReady && before?.archived != action.archived
        write(operation = {
            val saved = source.forProject(project).change(project.takeUnless { action is ProjectChange.Create }, action)
            val updated = when {
                look != null && !look.empty && saved != null -> optionalRead {
                    val existing = source.preferences()[saved.key]
                    source.settings(saved.key, existing, existing.withLook(look))
                }
                action is ProjectChange.Archive && syncArchive && before != null && saved != null -> optionalRead {
                    source.settings(saved.key, before, before.copy(archived = action.archived))
                }
                else -> null
            }
            saved to updated
        }) { (saved, updated) ->
            val original = directory
            if (original != null) {
                val rows = original.projects.mapNotNull { row ->
                    when {
                        action is ProjectChange.Create && row.selection == project?.selection -> null
                        row.selection == project?.selection -> saved?.copy(
                            chats = row.chats, sessionIds = row.sessionIds, count = row.count,
                            repos = row.repos, updated = row.updated,
                        )
                        action is ProjectChange.Activate && action.enabled && row.profile == saved?.profile -> row.copy(active = false)
                        else -> row
                    }
                }
                directory = original.copy(projects = if (action is ProjectChange.Create && saved != null) listOf(saved) + rows else rows)
            }
            if (updated != null) prefs = updated
            if (syncArchive && updated == null) {
                notice = "Hermes updated the saved project. Its archive setting in Sessions couldn’t sync. Refresh projects to check it."
            }
            if (look != null && !look.empty && updated == null) {
                notice = "Project created. Its icon and color couldn’t be saved. Try again in Project settings."
            }
            sheet = when {
                sheet is ProjectSheet.Folders && saved != null -> ProjectSheet.Folders(saved)
                else -> null
            }
            when (action) {
                ProjectChange.Delete -> if (selected == project?.selection) selected = null
                is ProjectChange.Create -> selected = saved?.selection
                else -> Unit
            }
            epoch++
        }
    }

    fun archive(project: Project) {
        val options = prefs[project.key]
        val archived = project.archived || options.archived
        val verb = if (archived) "Restore" else "Archive"
        decision = Decision(
            "$verb “${project.name}”?",
            (if (archived) "This project will return to your current projects."
            else "The project will move to Archived. Its chats and folders will stay on the gateway.") +
                when {
                    !project.saved || (options.archived && !project.archived) -> " This applies to this folder in Sessions on connected devices."
                    settingsReady -> " This updates the saved project for ${prefs.botName(project.profile)} and this folder in Sessions on connected devices."
                    else -> " This updates the saved project for ${prefs.botName(project.profile)} on Hermes."
                },
            verb,
        ) {
            if (!project.saved || (options.archived && !project.archived)) {
                option(project, options.copy(archived = !archived))
            } else {
                change(project, ProjectChange.Archive(!archived))
            }
        }
    }

    fun remove(project: Project) {
        decision = Decision(
            "Remove “${project.name}”?",
            "Remove this saved project and its folder links for ${prefs.botName(project.profile)}. " +
                "Its chats and files will stay on the gateway. The folder may still appear automatically.",
            "Remove project", destructive = true,
        ) { change(project, ProjectChange.Delete) }
    }

    fun togglePin(project: Project?, chat: ProjectChat) {
        if (!canEdit || chat.archived) return
        val options = project?.let { prefs[it.key] } ?: ProjectOptions()
        val local = chat.key in options.pins
        if (project != null && (local || (options.localPins && !chat.pinned))) {
            option(project, options.withPin(chat, !local))
        } else {
            val action = if (chat.pinned) "Unpin" else "Pin"
            decision = Decision("$action “${chat.title}” everywhere?",
                "This changes the pin in Sessions for ${prefs.botName(chat.profile)} on every device.", action) {
                write(operation = { source.pin(chat, !chat.pinned) }) { epoch++ }
            }
        }
    }

    fun move(from: Project?, chat: ProjectChat, target: Project) {
        decision = Decision(
            "Move “${chat.title}” to ${target.name}?",
            "The working folder for this chat will change to ${target.root}. Existing files will stay in place.",
            "Move chat",
        ) {
            val old = from?.let { prefs[it.key] }
            write(operation = {
                source.forProject(target).move(chat, target)
                if (from != null && old != null && chat.key in old.pins) {
                    optionalRead { source.settings(from.key, old, old.withPin(chat, false)) } != null
                } else true
            }) { cleaned ->
                if (!cleaned) notice = "Chat moved. Its old project pin couldn’t be cleared."
                sheet = null
                epoch++
            }
        }
    }

    fun discard(close: () -> Unit) {
        if (!writing) decision = Decision("Discard changes?", "Your unsaved edits will be lost.",
            "Discard", destructive = true, cancel = "Keep editing", proceed = close)
    }

    fun availableBots(project: Project): List<String> =
        (listOf(project.profile) + project.chats.map { it.profile } + source.profiles)
            .distinct().filter { it in source.profiles }

    fun defaultBot(project: Project): String? {
        val bots = availableBots(project)
        val own = (listOf(project.profile) + project.chats.map { it.profile }).distinct().filter { it in bots }
        return resolveDefaultBot(prefs[project.key].defaultBot, own, bots)
    }

    fun startChat(project: Project, callbacks: ProjectCallbacks) {
        val bot = if (settingsReady) defaultBot(project) else null
        if (bot == null) sheet = ProjectSheet.Bots(project, false) else callbacks.newChat(bot, project)
    }
}
