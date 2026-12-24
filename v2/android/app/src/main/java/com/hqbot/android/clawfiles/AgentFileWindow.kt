package com.hqbot.android.clawfiles

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import com.hqbot.android.*
import com.hqbot.android.gallery.AttachmentViewer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

@Composable internal fun AgentFileWindow(
    directory: AgentDirectory,
    row: FoundFile,
    submit: suspend (ReviewedFile) -> JSONObject,
    onClose: (Boolean) -> Unit,
) {
    var dismiss by remember { mutableIntStateOf(0) }
    Dialog({ dismiss++ }, properties = DialogProperties(usePlatformDefaultWidth = false, securePolicy = SecureFlagPolicy.SecureOn)) {
        Surface(Modifier.fillMaxSize()) {
            var loaded by remember { mutableStateOf(false) }
            Box(Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
                Remote(directory, row, read = { directory.open(row) }) { initial, _ ->
                    LaunchedEffect(Unit) { loaded = true }
                    when {
                        initial.image != null -> {
                            LaunchedEffect(dismiss) { if (dismiss > 0) onClose(false) }
                            AttachmentViewer(row.name, initial.mime.orEmpty(), initial.image, onDraft = null) { onClose(false) }
                        }
                        else -> FileEditor(directory, initial, dismiss, submit, onClose)
                    }
                }
                if (!loaded) {
                    LaunchedEffect(dismiss) { if (dismiss > 0) onClose(false) }
                    IconButton({ onClose(false) }, Modifier.align(Alignment.TopEnd)) {
                        Icon(Icons.Outlined.Close, "Close file")
                    }
                }
            }
        }
    }
}

@Composable private fun FileEditor(
    directory: AgentDirectory,
    initial: FileSnapshot,
    dismiss: Int,
    submit: suspend (ReviewedFile) -> JSONObject,
    onClose: (Boolean) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var original by remember { mutableStateOf(initial) }
    var editing by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf(false) }
    var draft by remember { mutableStateOf(initial.content) }
    var saved by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    var conflict by remember { mutableStateOf<FileSnapshot?>(null) }
    var review by remember { mutableStateOf<FileReview?>(null) }
    var showComparison by remember { mutableStateOf(false) }
    var uncertain by remember { mutableStateOf(false) }
    var discard by remember { mutableStateOf(false) }
    val active = directory.permitted(CORE_READ) && directory.permitted(SAVE_AGENT_FILE)
    val file = original.row
    val dirty = editing && draft != original.content
    fun close() {
        if (busy) return
        if (dirty) discard = true else onClose(saved || uncertain || conflict != null)
    }
    LaunchedEffect(dismiss) { if (dismiss > 0) close() }
    LaunchedEffect(active) { if (!active) review = null }

    fun stage(base: FileSnapshot) {
        if (busy || !active) return
        busy = true
        scope.launch {
            try {
                val proposed = withContext(Dispatchers.Default) { FileReview(base, draft) }
                review = proposed
                message = ""
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { message = "Check for hidden values and keep the file under 2 MB." }
            finally { busy = false }
        }
    }

    fun save(request: FileReview) {
        if (!active || review !== request || busy || draft != request.content) return
        review = null
        busy = true
        scope.launch {
            try {
                when (val outcome = ReviewedFile.save(directory, request, submit)) {
                    is FileOutcome.Verified -> {
                        original = outcome.file
                        saved = true
                        editing = false
                        conflict = null
                        message = "Saved " + file.name + "."
                    }
                    is FileOutcome.Changed -> {
                        conflict = outcome.file
                        message = "The gateway copy changed. Your draft is still here."
                    }
                    FileOutcome.Unconfirmed -> {
                        uncertain = true
                        message = "Couldn’t confirm the save. Check the gateway copy before trying again."
                    }
                }
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { message = "Couldn’t check the current copy. Your draft is still here." }
            finally { busy = false }
        }
    }

    Column(Modifier.fillMaxSize()) {
        Header(file.name, "@" + original.agent, back = ::close)
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (message.isNotEmpty()) Text(message, modifier = Modifier.padding(horizontal = 18.dp, vertical = 8.dp)
            .semantics { liveRegion = LiveRegionMode.Polite }, color = ink)
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            if (file.name.endsWith(".md", true) && !original.binary && draft.length in 1..80_000) {
                FilterChip(preview, { preview = !preview }, { Text(if (preview) "Source" else "Preview") })
            }
            Spacer(Modifier.weight(1f))
            when {
                uncertain -> TextButton({
                    if (!busy) {
                        busy = true
                        scope.launch {
                            try {
                                val fresh = directory.open(file)
                                if (fresh.content == draft && !fresh.truncated && !fresh.redacted && !fresh.binary && !fresh.missing) {
                                    original = fresh
                                    conflict = null
                                    saved = true
                                    editing = false
                                    uncertain = false
                                    message = "Verified " + file.name + " on the gateway."
                                } else if (fresh != original) {
                                    conflict = fresh
                                    uncertain = false
                                    message = "The gateway has a different copy."
                                } else message = "The change hasn’t appeared yet. No second save was sent."
                            } catch (cancel: CancellationException) { throw cancel }
                            catch (_: Exception) { message = "Couldn’t load the gateway copy." }
                            finally { busy = false }
                        }
                    }
                }, enabled = !busy) { Text("Check save") }
                conflict != null -> TextButton({ showComparison = true }, enabled = !busy) { Text("Compare copies") }
                editing -> Button({ stage(original) }, enabled = active && !busy && (dirty || original.missing)) {
                    Text("Review changes")
                }
                original.editable && active -> OutlinedButton({ editing = true; preview = false; message = "" }) {
                    Text(if (original.missing) "Create file" else "Edit file")
                }
            }
        }
        if (original.redacted || original.truncated) Text(
            if (original.redacted) "Protected content. This preview is read-only." else "Partial preview. Editing is unavailable.",
            Modifier.padding(horizontal = 18.dp), color = muted)
        when {
            original.binary -> EmptyState("No text preview", "Open this format on the gateway.")
            preview && draft.length in 1..80_000 -> Column(Modifier.weight(1f).fillMaxWidth()
                .verticalScroll(rememberScrollState()).padding(18.dp)) { Markdown(draft, ink, false, {}, {}) }
            editing -> OutlinedTextField(draft, { if (it.length <= MAX_TEXT) draft = it },
                modifier = Modifier.fillMaxWidth().weight(1f).padding(14.dp).testTag("agent.file.editor"),
                readOnly = busy || uncertain, label = { Text("File contents") },
                textStyle = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace))
            draft.isEmpty() -> EmptyState(if (original.missing) "No file yet" else "Empty file",
                if (original.missing && active) "Choose Create file to add it to this agent." else "There’s no text to display.")
            else -> FileText(draft, Modifier.weight(1f).fillMaxWidth())
        }
    }
    if (discard) AlertDialog(onDismissRequest = { discard = false }, title = { Text("Discard unsaved changes?") },
        text = { Text("Your local edits to " + file.name + " will be lost.") },
        confirmButton = { TextButton({ onClose(saved || uncertain || conflict != null) }) { Text("Discard") } },
        dismissButton = { TextButton({ discard = false }) { Text("Keep editing") } })
    if (showComparison) conflict?.let { fresh ->
        AlertDialog(onDismissRequest = { showComparison = false }, title = { Text("Latest gateway copy") },
            text = { Column {
                Text(if (fresh.editable) "Reload this version or review replacing it with your draft."
                    else "The current file can only be viewed.")
                FileText(fresh.content, Modifier.fillMaxWidth().heightIn(max = 280.dp))
            } },
            confirmButton = {
                if (fresh.editable && draft != fresh.content) TextButton({ showComparison = false; stage(fresh) }) {
                    Text("Review replacement")
                }
            }, dismissButton = {
                TextButton({
                    original = fresh
                    draft = fresh.content
                    conflict = null
                    editing = false
                    showComparison = false
                    message = "Reloaded " + file.name + "."
                }) { Text("Discard draft and reload") }
            })
    }
    review?.let { request ->
        val overwrite = conflict != null
        val verb = if (overwrite) "Replace" else if (request.base.missing) "Create" else "Save"
        AlertDialog(onDismissRequest = { review = null }, title = { Text(verb + " " + file.name + "?") },
            text = {
                Column {
                    Text("This can change how @" + request.base.agent + " behaves.")
                    if (request.content.isEmpty()) Text("This will empty the file.", color = MaterialTheme.colorScheme.error)
                    else FileText(request.content, Modifier.fillMaxWidth().heightIn(max = 280.dp))
                }
            },
            confirmButton = { Button({ save(request) }, enabled = active) { Text(verb + " file") } },
            dismissButton = { TextButton({ review = null }) { Text("Back") } })
    }
}

@Composable private fun FileText(value: String, modifier: Modifier) {
    val blocks = remember(value) { value.chunked(4096) }
    SelectionContainer {
        LazyColumn(modifier, contentPadding = PaddingValues(16.dp)) {
            items(blocks) { Text(it, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyMedium) }
        }
    }
}
