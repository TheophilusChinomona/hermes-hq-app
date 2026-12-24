package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.launch

/** Edits only the local recording metadata. Audio transfer requires a separate button,
 * and its returned words never replace the typed message. */
@Composable
internal fun MemoCaption(
    api: HqApi?, profile: String, file: Picked, initial: String, current: () -> Boolean,
    read: suspend () -> ByteArray, apply: (String) -> Boolean, close: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val valid by rememberUpdatedState(current)
    var words by remember(file) { mutableStateOf(initial) }
    var busy by remember { mutableStateOf(false) }
    var issue by remember { mutableStateOf("") }
    var requested by remember { mutableStateOf(false) }
    val available = api != null && !api.readOnly && (api.demo || profile in api.profiles)
    val clean = remember(words) { runCatching { normalizedCaption(words) }.getOrNull() }
    fun transcribe() {
        if (busy || !available || api == null || requested || !valid()) return
        busy = true
        requested = true
        issue = ""
        scope.launch(Dispatchers.Main.immediate) {
            try {
                val candidate = transcribeMemo(api, profile, file, { valid() }, read)
                if (valid()) words = candidate
            } catch (_: TimeoutCancellationException) {
                issue = "No transcript arrived. The gateway may still finish the request."
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                issue = if (error is GatewayError && error.message?.startsWith("No speech detected.") == true)
                    "No speech detected. You can add a transcript yourself."
                else "Transcription is unavailable. Type the words or keep the recording without a transcript."
            } finally {
                busy = false
            }
        }
    }
    AlertDialog(
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        onDismissRequest = close,
        title = { Text("Voice memo transcript") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Review the words that will accompany the recording when you send this draft.")
                OutlinedTextField(
                    value = words, onValueChange = { if (it.length <= MAX_MEMO_WORDS) words = it },
                    label = { Text("Transcript") }, minLines = 3, maxLines = 7,
                    modifier = Modifier.fillMaxWidth().testTag("memo.transcript.words"),
                    enabled = !busy, isError = clean == null,
                )
                if (available && !requested && words.isEmpty()) {
                    Text(if (api?.demo == true) "Use a sample transcript on this device."
                        else "Transcribing uploads the recording to @$profile for speech recognition. The service may charge for it.",
                        style = MaterialTheme.typography.bodySmall, color = muted)
                    OutlinedButton(onClick = ::transcribe, modifier = Modifier.testTag("memo.transcript.request")) {
                        Text(if (api?.demo == true) "Use sample" else "Transcribe with Hermes")
                    }
                }
                if (busy) {
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                    Text("Waiting for transcription…")
                }
                if (issue.isNotBlank() || clean == null) Text(issue.ifBlank { "Remove control characters." },
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            }
        },
        confirmButton = {
            TextButton({
                if (!busy && clean != null && valid() && apply(clean)) close()
                else issue = "The draft changed. Reopen the original voice memo."
            }, enabled = !busy && clean != null && clean != initial, modifier = Modifier.testTag("memo.transcript.apply")) {
                Text(if (clean.isNullOrBlank()) "Remove transcript" else "Use transcript")
            }
        },
        dismissButton = { TextButton(close) { Text(if (busy) "Stop waiting" else "Cancel") } },
    )
}

@Composable
internal fun RecordedCaption(m: HqModel, pick: Picked, caption: DraftMemo, locked: Boolean) {
    val origin = m.account?.key ?: return
    val thread = m.selected ?: return
    val id = m.draft().input
    val api = m.api
    var open by remember(origin, thread.key, id, pick, api) { mutableStateOf(false) }
    fun valid() = m.nav.page == "conversation" && m.account?.key == origin && m.selected?.key == thread.key &&
        m.api === api && !m.switching && m.inForeground && !m.credentialsForm && !m.readOnly &&
        m.sending[thread.key] != true && thread.key !in m.transfers &&
        m.draft().let { it.recording == caption && it.input == id && !it.uncertain && pick in it.files }
    TextButton({ if (valid()) open = true }, enabled = !locked && !m.readOnly && !m.draft().uncertain,
        modifier = Modifier.testTag("memo.transcript")) {
        Text(if (caption.words.isEmpty()) "Add transcript" else "Edit transcript")
    }
    if (open) {
        if (!valid()) LaunchedEffect(Unit) { open = false }
        else MemoCaption(api?.takeIf { m.online && m.currentGateway(it) }, thread.profile, pick, caption.words,
            ::valid, { m.file(pick) }, { words ->
                if (!valid()) false else {
                    m.edit(m.draft().copy(recording = caption.copy(words = words)))
                    true
                }
            }, { open = false })
    }
}
