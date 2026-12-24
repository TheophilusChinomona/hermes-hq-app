package com.hqbot.android.groups

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.hqbot.android.MemoCaption
import com.hqbot.android.gallery.AttachmentViewer
import com.hqbot.android.memorecorder.MemoDialog
import kotlinx.coroutines.CancellationException

@Composable
internal fun RecordForGroup(h: GroupHub, view: GroupView) {
    if (view.room.hosted || view.room.members.any { it.remote } || !view.writable ||
        h.audio == null || h.draft.memo != null) return
    GroupIcon(Icons.Outlined.Mic, "Record a group voice memo", h.recordingAllowed(view, null), "groups.memo") {
        h.open {
            val owns = h.room?.identity == view.room.identity && h.panel != null && h.pane == GroupPane.Conversation
            if (!owns) LaunchedEffect(Unit) { h.dismiss() }
            else MemoDialog(demo = h.demo, current = {
                h.room?.identity == view.room.identity && h.panel != null && h.pane == GroupPane.Conversation
            }, onAccept = { bytes, mime -> h.record(view, bytes, mime) }, onClose = h::dismiss)
        }
    }
}

@Composable
internal fun GroupRecording(h: GroupHub, view: GroupView, clip: RoomMemo) {
    val owner = clip.roomIdentity == view.room.identity
    val editable = h.recordingAllowed(view, clip) && owner
    val pending = clip.phase == MemoPhase.Uploading
    val audio = h.audio
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
        GroupIcon(Icons.Outlined.PlayArrow, "Preview voice memo", owner && h.usable && audio != null, "groups.memo.preview") {
            h.open { RoomPlayback(h, view, draft = clip) }
        }
        if (pending) {
            TextButton(onClick = { h.checkMemo(view, clip) }, enabled = editable,
                modifier = Modifier.testTag("groups.memo.check")) { Text("Check upload") }
        } else {
            TextButton(onClick = {
                if (audio != null) h.open {
                    MemoCaption(audio.api, "default", clip.file, clip.words,
                        current = { h.recordingAllowed(view, clip) && h.panel != null },
                        read = { audio.local(clip) }, apply = { h.caption(view, clip, it) }, close = h::dismiss)
                }
            }, enabled = editable, modifier = Modifier.testTag("groups.memo.words")) {
                Text(if (clip.words.isBlank()) "Add transcript" else "Edit transcript")
            }
        }
        GroupIcon(Icons.Outlined.Close, "Remove voice memo", h.usable && h.book.outbox == null, "groups.memo.remove") {
            h.open {
                GroupForm(h, "Remove voice memo?", "Remove", danger = true, tag = "groups.memo.discard",
                    onSubmit = { h.discardMemo(view, clip) }) {
                    Text("This removes the local recording and transcript. Your typed message stays here.")
                    if (pending || clip.phase == MemoPhase.Ready)
                        Detail("Any copy already uploaded to the gateway stays in Files.")
                }
            }
        }
    }
    when {
        !owner -> Detail(ROOM_CHANGED, danger = true)
        pending -> Detail(CHECK_MEMO, danger = true)
        else -> Detail(clip.words.ifEmpty { "Voice memo · No transcript" }, 2)
    }
}

@Composable
internal fun PostedRecording(h: GroupHub, view: GroupView, entry: GroupEntry) {
    if (view.room.hosted || entry.source.isNotEmpty() || !entry.user || h.audio == null) return
    val path = entry.voice?.path ?: return
    if (roomAudioName(path) == null) return
    TextButton(onClick = { h.open { RoomPlayback(h, view, posted = entry) } },
        enabled = h.usable, modifier = Modifier.testTag("groups.memo.listen")) { Text("Open recording") }
}

/** Loading starts only after an explicit preview, and the player itself still requires Play. */
@Composable
private fun RoomPlayback(h: GroupHub, view: GroupView, draft: RoomMemo? = null, posted: GroupEntry? = null) {
    val source = h.audio
    fun current() = h.usable && h.room?.identity == view.room.identity && source?.current() == true &&
        if (draft != null) h.draft.memo == draft
        else posted != null && h.current?.entries?.any { it == posted } == true
    val path = posted?.voice?.path
    val name = draft?.file?.name ?: path?.let(::roomAudioName)
    var bytes by remember(draft, posted) { mutableStateOf<ByteArray?>(null) }
    var failed by remember { mutableStateOf(false) }
    if (source == null || name == null || !current()) {
        LaunchedEffect(Unit) { h.dismiss() }
        return
    }
    DisposableEffect(Unit) { onDispose { bytes?.fill(0) } }
    LaunchedEffect(source, name, draft, posted) {
        try {
            val result = if (draft != null) source.local(draft) else source.remote(requireNotNull(path))
            if (current()) bytes = result else result.fill(0)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) { failed = true }
    }
    val data = bytes
    if (data == null) {
        AlertDialog(onDismissRequest = h::dismiss, title = { Text("Voice memo") },
            text = {
                if (failed) Text("The recording isn’t available. The message and transcript stay in this group.")
                else LinearProgressIndicator(Modifier.fillMaxWidth())
            }, confirmButton = { TextButton(onClick = h::dismiss) { Text(if (failed) "Close" else "Cancel") } })
    } else AttachmentViewer(name, if (name.endsWith(".wav")) "audio/wav" else "audio/mp4", data,
        onDraft = null, onClose = h::dismiss)
}
