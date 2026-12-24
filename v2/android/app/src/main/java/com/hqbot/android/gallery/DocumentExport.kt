package com.hqbot.android.gallery

import android.app.Activity
import android.content.ContentResolver
import android.content.Intent
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import java.io.OutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal class DocumentExport(
    val busy: Boolean,
    val message: String?,
    val launch: () -> Unit,
)

internal suspend fun writeAttachment(output: OutputStream, bytes: ByteArray) {
    require(bytes.size <= MAX_ATTACHMENT_BYTES)
    var offset = 0
    while (offset < bytes.size) {
        currentCoroutineContext().ensureActive()
        val length = minOf(64 * 1024, bytes.size - offset)
        output.write(bytes, offset, length)
        offset += length
    }
}

@Composable
internal fun rememberDocumentExport(
    identity: String,
    filename: String,
    type: String,
    write: suspend (OutputStream) -> Unit,
): DocumentExport {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // Only restore a pending picker for this exact attachment. Never persist the destination,
    // the grant, the attachment or a request to write again after an interrupted transfer.
    var picking by rememberSaveable { mutableStateOf<String?>(null) }
    var interrupted by rememberSaveable { mutableStateOf(false) }
    var writing by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    val failure = "Couldn’t save the copy. Choose another location."
    val contract = remember { ActivityResultContracts.StartActivityForResult() }
    val launcher = rememberLauncherForActivityResult(contract) { result ->
        val owner = picking
        picking = null
        if (owner == identity && result.resultCode == Activity.RESULT_OK && !writing) {
            val uri = result.data?.data
            if (uri == null || uri.scheme != ContentResolver.SCHEME_CONTENT || uri.authority.isNullOrBlank()) {
                notice = failure
            } else {
                writing = true
                interrupted = true
                scope.launch {
                    val saved = previewOrNull {
                        withContext(Dispatchers.IO) {
                            require(DocumentsContract.isDocumentUri(context, uri))
                            currentCoroutineContext().ensureActive()
                            val descriptor = checkNotNull(context.contentResolver.openFileDescriptor(uri, "wt"))
                            ParcelFileDescriptor.AutoCloseOutputStream(descriptor).use { stream ->
                                try {
                                    write(stream)
                                    currentCoroutineContext().ensureActive()
                                    stream.flush()
                                } catch (error: Throwable) {
                                    runCatching { descriptor.closeWithError("Save interrupted") }
                                    throw error
                                }
                            }
                            true
                        }
                    }
                    writing = false
                    interrupted = false
                    notice = if (saved == true) "Saved a copy." else failure
                }
            }
        }
    }
    LaunchedEffect(Unit) {
        if (picking != identity) picking = null
        if (interrupted && !writing) {
            interrupted = false
            notice = "Saving was interrupted. Check the file before trying again."
        }
    }
    LaunchedEffect(notice) {
        if (notice != null) {
            delay(5_000)
            notice = null
        }
    }
    return DocumentExport(picking != null || writing, if (writing) "Saving a copy…" else notice) {
        if (picking == null && !writing) {
            notice = null
            picking = identity
            try {
                launcher.launch(
                    Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(type)
                        .putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                        .putExtra(Intent.EXTRA_TITLE, filename),
                )
            } catch (_: Exception) {
                picking = null
                notice = "The Android file picker is unavailable."
            }
        }
    }
}

@Composable
internal fun ExportStatus(export: DocumentExport, modifier: Modifier = Modifier) {
    export.message?.let { message ->
        Text(
            message,
            modifier.testTag("viewer.save.status").semantics { liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
