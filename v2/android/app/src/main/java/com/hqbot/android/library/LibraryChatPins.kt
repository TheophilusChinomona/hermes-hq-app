package com.hqbot.android.library

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.hqbot.android.ChatMedia
import com.hqbot.android.child
import com.hqbot.android.Engine
import com.hqbot.android.HqModel
import com.hqbot.android.ThreadRef
import com.hqbot.android.draftLink
import kotlinx.coroutines.*

/** The shared Tiles document is authoritative. A pin identifies a Bot and file, even when
 * it no longer appears in the recent transcript window. No file contents are copied. */
internal fun TileBoard.pinnedArtifacts(filter: String): List<Artifact> = pins.mapNotNull { pin ->
    if (pin.profile !in owners || filter != "all" && filter != pin.profile) return@mapNotNull null
    val file = pin.file ?: return@mapNotNull null
    Artifact(file.copy(title = pin.title.ifBlank { pin.pageTitle }.ifBlank { file.name }))
}

internal fun ChatMedia.pinFile(thread: ThreadRef): LibraryFile? {
    if (thread.fresh || thread.archived || !validBot(thread.profile) || !validSession(thread.sid) ||
        inline.isNotEmpty() || folder || sampleFile.isNotEmpty()) return null
    val value = if (website.isNotEmpty()) draftLink(website) ?: return null
        else GatewayPath.normal(path)?.takeIf { it == path && it.isNotBlank() } ?: return null
    return LibraryFile(thread.profile, value, thread.sid, thread.title, title = name)
}

@Composable internal fun ChatPinButton(m: HqModel, media: ChatMedia) {
    val thread = m.selected ?: return
    val api = m.api ?: return
    if (m.engine == Engine.OPENCLAW || api.profile != thread.profile || !m.currentGateway(api)) return
    val file = remember(media, thread) { media.pinFile(thread) } ?: return
    var open by remember(api, thread.key, file.id) { mutableStateOf(false) }
    IconButton({ open = true }, Modifier.testTag("chat.pin." + media.name)) {
        Icon(Icons.Outlined.PushPin, "Pin options for " + media.name)
    }
    if (!open) return
    val scope = rememberCoroutineScope()
    val client = remember(api, thread.key) { LibraryClient(api, thread.sid, thread.cwd) }
    val load = remember(api, thread.key) { LibraryLoad<TileBoard>() }
    load.read { client.board() }
    var busy by remember { mutableStateOf(false) }
    var issue by remember { mutableStateOf("") }
    val board = load.result
    val existing = board?.pins?.firstOrNull { it.profile == file.profile && it.value == file.path }
    val page = board?.page(m.prefs.child("library").text("page"))
    fun current() = m.api === api && m.currentGateway(api) && m.selected?.key == thread.key &&
        m.chat?.rows?.any { media in it.media } == true
    fun change() {
        if (board == null || page == null || busy || !current() || board.readOnly || load.loading || issue.isNotBlank()) return
        val edit = if (existing != null) BoardEdit.Remove(existing.id)
        else BoardEdit.Add(listOf(file), page.id, TileSize.Small)
        busy = true
        scope.launch {
            try {
                val updated = withContext(Dispatchers.IO) { client.commit(board, edit) }
                if (current()) {
                    if (updated.contains(file) == (existing != null)) error("Refresh Tiles before trying again.")
                    m.notice = if (existing != null) "Unpinned from Tiles." else "Pinned to " + page.name + " in Tiles."
                    open = false
                }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { issue = e.reason() }
            finally { busy = false }
        }
    }
    val error = issue.ifBlank { load.failure.orEmpty() }
    AlertDialog(onDismissRequest = { if (!busy) open = false }, title = {
        Text(when {
            board == null -> "Tiles"
            existing != null -> "Unpin from Tiles?"
            else -> "Pin to Tiles?"
        })
    }, text = {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(file.name, style = MaterialTheme.typography.titleMedium)
            Text(file.path, style = MaterialTheme.typography.bodySmall)
            Text((m.bots.firstOrNull { it.key == file.profile }?.let { m.styled(it).name } ?: file.profile) + " · " + thread.title)
            when {
                error.isNotEmpty() -> Text(error, color = MaterialTheme.colorScheme.error)
                load.loading || busy -> LinearProgressIndicator(Modifier.fillMaxWidth())
                board == null -> Unit
                board.readOnly -> Text("This board is read-only.")
                file.profile !in board.owners -> Text("This Bot isn’t available in Tiles.")
                existing != null -> Text("Remove the tile from “" + board.page(existing.page).name +
                    "” on connected devices. The original file and its scheduled jobs stay in place.")
                else -> Text("Add to “" + page?.name + "” and the top of Artifacts. Connected devices will see the path and chat title.")
            }
            if (media.website != file.path && media.website.isNotEmpty()) Text("Query and fragment removed from the link.")
        }
    }, confirmButton = {
        if (error.isNotEmpty()) TextButton({ issue = ""; load.refresh(true) }) { Text("Refresh Tiles") }
        else if (board != null && !board.readOnly && file.profile in board.owners)
            Button(::change, enabled = !busy && !load.loading, modifier = Modifier.testTag("chat.pin.confirm")) {
                Text(if (existing == null) "Pin" else "Unpin")
            }
    }, dismissButton = {
        TextButton({ open = false }, enabled = !busy) { Text("Cancel") }
    })
}
