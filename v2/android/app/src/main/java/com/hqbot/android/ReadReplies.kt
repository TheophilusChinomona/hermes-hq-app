package com.hqbot.android

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import com.hqbot.android.speech.SpeechReader
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first

internal const val READ_REPLIES = "readRepliesAloud"
internal const val READ_REPLIES_TITLE = "Read Replies Aloud"

// Never retain message text in a playback queue. Resolve the identity against the
// current conversation again when speech becomes idle.
internal class AudibleReply(
    private val owner: String,
    private val chat: String,
    private val runtime: String,
    private val generation: Long,
    private val message: String,
    private val fingerprint: String,
) {
    fun resolve(account: String?, state: ChatSnapshot?): Bubble? {
        if (state == null || account != owner || state.thread.key != chat || state.runtime != runtime ||
            state.generation != generation || state.running || state.voiceBlocked() || state.questions.isNotEmpty()) return null
        return state.rows.lastOrNull { it.role == "assistant" && !it.commentary }?.takeIf {
            it.key == message && it.readableAloud && digest(it.text) == fingerprint
        }
    }
}

/** Called only for a newly accepted event, never for a transcript load or resume. */
internal fun audibleCompletion(owner: String, before: ChatSnapshot, after: ChatSnapshot,
                               event: GatewayEvent, row: Bubble): AudibleReply? {
    if (event.replayed || event.name != "message.complete" || !before.running || after.running ||
        before.runtime != after.runtime || before.thread.key != after.thread.key || !row.readableAloud ||
        after.questions.isNotEmpty() || after.voiceBlocked() || row.decisionDemo != null || row.suggestionDemo ||
        after.rows.lastOrNull { it.role == "user" }?.protectedTurn == true ||
        before.rows.any { it.role == "assistant" && !it.partial && !it.commentary && it.key == row.key } ||
        after.rows.lastOrNull { it.role == "assistant" && !it.commentary } != row) return null
    return AudibleReply(owner, after.thread.key, after.runtime, after.generation, row.key, digest(row.text))
}

@Composable
internal fun AutomaticReplyReader(m: HqModel, thread: ThreadRef, reader: SpeechReader, busy: Boolean) {
    val window = LocalWindowInfo.current
    val enabled = m.prefs.optBoolean(READ_REPLIES)
    val account = m.account?.key
    val origin = m.api
    val ready by rememberUpdatedState(!busy)
    LaunchedEffect(reader, enabled, origin, account, thread.key) {
        if (!enabled || origin == null || account == null) {
            reader.stopAutomatic()
            return@LaunchedEffect
        }
        fun available() = ready && m.focused && window.isWindowFocused && !m.switching && m.online &&
            m.selected?.key == thread.key && m.nav.page == "conversation" && m.api === origin &&
            m.account?.key == account && m.prefs.optBoolean(READ_REPLIES) && m.activeMemo == null &&
            m.activeQuestion == null && m.pendingPicker == null && m.share == null && m.pendingExit == null
        // A later reply replaces anything waiting behind a reading. A pause,
        // navigation or loss of focus discards it, with no playback on resume.
        m.audibleReplies.collectLatest { cue ->
            if (!available() || cue.resolve(account, m.chat) == null) return@collectLatest
            val uninterrupted = reader.stopCount
            if (reader.speaking) snapshotFlow {
                !reader.speaking || reader.paused || !available() || reader.stopCount != uninterrupted
            }.first { it }
            if (!available() || reader.speaking || reader.stopCount != uninterrupted) return@collectLatest
            val row = cue.resolve(account, m.chat) ?: return@collectLatest
            reader.readNewReply(row.text, row.key)
        }
    }
}

@Composable
internal fun ReadRepliesChoice(m: HqModel) {
    val value = m.prefs.optBoolean(READ_REPLIES)
    DropdownMenuItem(modifier = Modifier.testTag("chat.readReplies").semantics {
        role = Role.Checkbox
        toggleableState = ToggleableState(value)
    }, leadingIcon = { HqIcon("audio", 21.dp) }, text = {
        Column {
            Text(READ_REPLIES_TITLE)
            Text("On this device", style = MaterialTheme.typography.bodySmall, color = muted)
        }
    }, trailingIcon = { Checkbox(value, onCheckedChange = null) }, onClick = { m.set(READ_REPLIES, !value) })
}
