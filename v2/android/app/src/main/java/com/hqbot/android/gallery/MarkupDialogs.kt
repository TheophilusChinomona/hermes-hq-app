package com.hqbot.android.gallery

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun NoteEditor(target: Int, initial: String, cancel: () -> Unit, save: (String?) -> Unit) {
    val general = target < 0
    val limit = if (general) MAX_NOTE else MAX_PIN_NOTE
    val title = when {
        general -> "Edit note"
        target == 0 -> "Add pin note"
        else -> "Edit pin $target"
    }
    var text by rememberSaveable(target) { mutableStateOf(initial) }
    val focus = remember { FocusRequester() }
    AlertDialog(
        onDismissRequest = cancel,
        title = { Text(title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Notes appear below the picture in the PNG copy.")
                OutlinedTextField(
                    value = text,
                    onValueChange = { value ->
                        text = value.take(limit).trimEnd { it.isHighSurrogate() }
                            .map { if (it.isISOControl() || it in "\u2028\u2029") ' ' else it }
                            .joinToString("")
                    },
                    modifier = Modifier.fillMaxWidth().focusRequester(focus)
                        .testTag(if (general) "markup.note.field" else "markup.pin.field"),
                    label = { Text(if (general) "Note" else "Pin note") },
                    supportingText = { Text("${text.length} / $limit") },
                    maxLines = 3,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { save(text.trim()) }),
                )
                LaunchedEffect(Unit) { focus.requestFocus() }
                if (target > 0) {
                    TextButton(onClick = { save(null) }, modifier = Modifier.testTag("markup.pin.remove")) {
                        Text("Remove pin", color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { save(text.trim()) }, modifier = Modifier.testTag("markup.note.save")) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = cancel) { Text("Cancel") } },
    )
}

@Composable
internal fun ReviewMarkup(
    bitmap: Bitmap,
    sheet: MarkSheet,
    name: String,
    identity: String,
    cancel: () -> Unit,
    onDraft: suspend (String, String, ByteArray) -> Boolean,
    onClose: () -> Unit,
) {
    val preview = rememberPreview(sheet) { composeMarkedPhoto(bitmap, sheet) }
    val image = preview.value
    val scope = rememberCoroutineScope()
    val owner = LocalLifecycleOwner.current
    val attach by rememberUpdatedState(onDraft)
    val close by rememberUpdatedState(onClose)
    var encoding by remember { mutableStateOf(false) }
    var submission by remember { mutableStateOf<Job?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val interrupted = "Adding the copy was interrupted. Review it again when you’re ready."
    fun dismiss() {
        submission?.cancel()
        cancel()
    }
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE && encoding) {
                submission?.cancel()
                encoding = false
                error = interrupted
            }
        }
        owner.lifecycle.addObserver(observer)
        onDispose {
            submission?.cancel()
            owner.lifecycle.removeObserver(observer)
        }
    }
    val export = if (image != null) {
        rememberDocumentExport("$identity-marked", name, "image/png") { writeMarkedPng(image, it) }
    } else null
    val ready = image != null && !encoding && export?.busy != true
    fun addCopy() {
        if (image == null || encoding || export?.busy == true) return
        encoding = true
        error = null
        submission = scope.launch {
            val bytes = previewOrNull {
                withContext(Dispatchers.Default) {
                    ByteArrayOutputStream().use {
                        writeMarkedPng(image, it)
                        it.toByteArray()
                    }
                }
            }
            currentCoroutineContext().ensureActive()
            when {
                bytes == null || bytes.isEmpty() -> {
                    error = "Couldn’t create a PNG within the 25 MB limit. Try a smaller picture."
                    encoding = false
                }
                !owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) -> {
                    error = interrupted
                    encoding = false
                }
                else -> {
                    // This is the only transfer to the host. The original array is never edited.
                    try {
                        if (!attach(name, "image/png", bytes)) {
                            error = "The draft couldn’t take this copy. Your markup is still here. Check the file limit and try again."
                            encoding = false
                            return@launch
                        }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        error = "Couldn’t confirm the copy was added. Check the draft before trying again."
                        encoding = false
                        return@launch
                    }
                    close()
                }
            }
        }
    }

    AlertDialog(
        onDismissRequest = ::dismiss,
        modifier = Modifier.testTag("markup.review"),
        title = { Text("Add a copy to your draft?") },
        text = {
            Column(
                Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                when {
                    !preview.finished -> Box(Modifier.fillMaxWidth().height(160.dp)) {
                        PreviewLoading("Preparing marked picture")
                    }
                    image == null -> Text(
                        "Couldn’t prepare this copy. Your markup is still here.",
                        color = MaterialTheme.colorScheme.error,
                    )
                    else -> {
                        Image(
                            image.asImageBitmap(), "Marked picture preview",
                            Modifier.fillMaxWidth().heightIn(min = 100.dp, max = 260.dp)
                                .background(MaterialTheme.colorScheme.surfaceContainerHigh, MaterialTheme.shapes.medium)
                                .padding(4.dp),
                            contentScale = ContentScale.Fit,
                        )
                        Text(name, style = MaterialTheme.typography.titleSmall)
                        Text(
                            "PNG · ${image.width} × ${image.height}",
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            style = MaterialTheme.typography.bodySmall,
                        )
                        Text("The original stays unchanged. Nothing is sent until you send the draft.")
                        if (export != null) {
                            TextButton(
                                onClick = export.launch,
                                enabled = ready,
                                modifier = Modifier.testTag("markup.save"),
                            ) {
                                Icon(Icons.Outlined.Download, null, Modifier.size(18.dp))
                                Text("Save a copy", Modifier.padding(start = 6.dp))
                            }
                            ExportStatus(export)
                        }
                    }
                }
                error?.let {
                    Text(
                        it, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }
        },
        confirmButton = {
            Button(onClick = ::addCopy, enabled = ready, modifier = Modifier.testTag("markup.confirm")) {
                Text(if (encoding) "Preparing…" else "Add to draft")
            }
        },
        dismissButton = { TextButton(onClick = ::dismiss) { Text("Keep editing") } },
    )
}
