package com.hqbot.android.work

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import com.hqbot.android.gallery.AttachmentViewer
import com.hqbot.android.library.GatewayPath
import com.hqbot.android.library.LibraryFile
import org.json.JSONObject
import java.util.Locale

/** A revised deliverable replaces only an older result of the same kind and name. */
internal fun shownResults(task: JSONObject): List<JSONObject> =
    task.rows("made").asReversed().distinctBy { it.str("kind") to it.title.trim().lowercase(Locale.ROOT) }.asReversed()

internal fun deliverableFile(chat: PlanConversation, item: JSONObject): LibraryFile? {
    if (chat.kind != PlanKind.TASK || item.str("kind") != "file") return null
    val path = GatewayPath.fromReference(item.str("ref")) ?: return null
    if (path.endsWith('/') || path.endsWith('\\')) return null
    val folder = path.replace('\\', '/').substringBeforeLast('/')
    val attached = folder.endsWith("/task-files/" + chat.item)
    // Files put on the shared task by the user have a dedicated upload directory.
    // A result outside it must be attributed to this task's Bot, never an arbitrary profile.
    if ("/task-files/" in folder && !attached) return null
    if (!attached && item.str("by") !in listOf("", "bot", chat.profile)) return null
    return LibraryFile(chat.profile, path, chat.sid)
}

internal suspend fun PlanRepository.readResult(
    client: WorkClient, chat: PlanConversation, roster: List<String>, local: JSONObject, item: JSONObject,
): WorkFile {
    val file = deliverableFile(chat, item) ?: error("Open this file from its original conversation.")
    val fresh = verifyChat(chat, roster, local, exact = true, write = false)
    require(shownResults(fresh).any { sameValue(it, item) }) { "This file changed. Refresh the task." }
    val bytes = if (client.demo) client.download("/demo/files/" + segment(item.id), file.profile)
        else client.previewFile(file)
    return WorkFile(file.name, bytes)
}

private fun Planner.requestChanges(task: JSONObject, item: JSONObject, markup: WorkFile? = null) {
    val title = masked(item.title).trim().take(160)
    val prompt = if (title.isBlank()) "Changes to the draft: " else "Changes to “$title”: "
    conversation(PlanKind.TASK, task, prompt, markup = markup)
}

@Composable
internal fun ResultActions(state: Planner, task: JSONObject, item: JSONObject) {
    val host = state.host
    val link = host.planChats ?: return
    val canEdit = state.load.data?.canWrite == true && !host.client.readOnly
    val chat = runCatching {
        PlanConversation.read(host.client.account, PlanKind.TASK, task, link.profiles, link.local)
    }.getOrNull()
    if (item.str("kind") == "file") {
        val file = chat?.let { deliverableFile(it, item) }
        if (file != null) Action("View file") {
            val open = {
                host.submit({
                    state.repository.readResult(host.client, chat, link.profiles, link.local, item)
                }, state::failed) { fileResult ->
                    host.push { ResultPreview(state, task, item, fileResult, canEdit) }
                }
            }
            if (item.str("by") == "you") open()
            else host.ask("Open file from @" + chat.profile + "?", file.path, "View file") { open() }
        } else Hint("Open this file from its original conversation.")
    }
    if (canEdit && item.str("by") != "you" && chat != null && item.str("kind") != "file")
        Action("Ask for changes") { state.requestChanges(task, item) }
}

@Composable
private fun ResultPreview(
    state: Planner, task: JSONObject, item: JSONObject, file: WorkFile, editable: Boolean,
) {
    val host = state.host
    val panel = remember { host.stack.lastOrNull() }
    val accept: (suspend (String, String, ByteArray) -> Boolean)? = if (editable) {
        { name, _, bytes ->
            if (host.stack.lastOrNull() !== panel) false else {
                state.requestChanges(task, item, WorkFile(name, bytes))
                true
            }
        }
    } else null
    val excerpt: ((String) -> Unit)? = if (editable) {
        { words -> state.conversation(PlanKind.TASK, task, words) }
    } else null
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxWidth().weight(1f)) {
            AttachmentViewer(file.name, "", file.bytes, accept, excerpt) {
                // Markup can already have moved to draft review.
                if (host.stack.lastOrNull() === panel) host.pop()
            }
        }
        if (editable) {
            HorizontalDivider()
            FilledTonalButton({ state.requestChanges(task, item) }, Modifier.fillMaxWidth()) {
                Text("Ask for changes")
            }
        }
    }
}
