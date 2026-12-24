package com.hqbot.android.support

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PersistableBundle
import android.provider.DocumentsContract
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private object CreateReport : ActivityResultContracts.CreateDocument("application/json") {
    override fun createIntent(context: Context, input: String): Intent =
        super.createIntent(context, input).addCategory(Intent.CATEGORY_OPENABLE)
            .putExtra(Intent.EXTRA_LOCAL_ONLY, true)
}

private fun copyReport(context: Context, reviewed: String) {
    val clip = ClipData.newPlainText("HQ diagnostics", reviewed)
    clip.description.extras = PersistableBundle().apply {
        // ClipDescription.EXTRA_IS_SENSITIVE, also for Android versions before API 33.
        putBoolean("android.content.extra.IS_SENSITIVE", true)
    }
    checkNotNull(context.getSystemService(ClipboardManager::class.java)).setPrimaryClip(clip)
}

private suspend fun saveReport(context: Context, uri: Uri, reviewed: String) = withContext(Dispatchers.IO) {
    require(uri.scheme == ContentResolver.SCHEME_CONTENT && DocumentsContract.isDocumentUri(context, uri))
    ensureActive()
    checkNotNull(context.contentResolver.openOutputStream(uri, "wt")).use { stream ->
        ensureActive()
        stream.write(reviewed.toByteArray(Charsets.UTF_8))
        stream.flush()
    }
}

private enum class ExportNotice(val message: String, val error: Boolean = false) {
    Copied("Report copied to the clipboard."),
    Saved("Report saved."),
    Canceled("Save canceled."),
    Interrupted("Review interrupted. Choose the details again before saving.", true),
    CopyFailed("Couldn’t copy the report. Try saving a file instead.", true),
    PickerFailed("Couldn’t open the file picker. Try copying the report instead.", true),
    WriteFailed("Couldn’t finish saving. Check the file and try another location.", true),
}

/** Live review only. The picker receives a fixed filename, never the report or a destination. */
@Composable
internal fun ReportExport(preview: String?, busy: Boolean, setBusy: (Boolean) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pending by remember { mutableStateOf<String?>(null) }
    var notice by remember(preview) { mutableStateOf<ExportNotice?>(null) }
    val picker = rememberLauncherForActivityResult(CreateReport) { uri ->
        // One result may consume exactly one in-memory review. Never recreate it after process loss.
        val approved = pending
        pending = null
        when {
            approved == null || approved != preview -> {
                notice = ExportNotice.Interrupted
                setBusy(false)
            }
            uri == null -> {
                notice = ExportNotice.Canceled
                setBusy(false)
            }
            else -> scope.launch {
                try {
                    saveReport(context, uri, approved)
                    notice = ExportNotice.Saved
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    notice = ExportNotice.WriteFailed
                } finally {
                    setBusy(false)
                }
            }
        }
    }
    val enabled = preview != null && !busy
    val copy: () -> Unit = {
        if (preview != null && !busy && pending == null) {
            notice = try {
                copyReport(context, preview)
                ExportNotice.Copied
            } catch (_: RuntimeException) {
                ExportNotice.CopyFailed
            }
        }
    }
    val save: () -> Unit = {
        if (preview != null && !busy && pending == null) {
            notice = null
            pending = preview
            setBusy(true)
            try {
                picker.launch("hq-android-diagnostics.json")
            } catch (_: RuntimeException) {
                pending = null
                setBusy(false)
                notice = ExportNotice.PickerFailed
            }
        }
    }
    val status = when {
        busy -> if (pending != null) "Choosing a file…" else "Saving report…"
        else -> notice?.message ?: "Copy uses the Android clipboard. To save a JSON file, choose a folder on this device."
    }
    SupportNotice(status, error = notice?.error == true)
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val stack = maxWidth < 340.dp * LocalDensity.current.fontScale
        val actions: @Composable (Modifier) -> Unit = { size ->
            OutlinedButton(copy, size.heightIn(min = 48.dp).testTag("support.copy"), enabled = enabled) {
                Text("Copy report")
            }
            Button(save, size.heightIn(min = 48.dp).testTag("support.save"), enabled = enabled) {
                Text("Save report…")
            }
        }
        if (stack) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { actions(Modifier.fillMaxWidth()) }
        } else {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                actions(Modifier.weight(1f))
            }
        }
    }
}
