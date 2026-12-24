package com.hqbot.android.library

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import java.io.File
import java.util.UUID

internal class TransferActions {
    var pick: () -> Unit = {}
    var save: (String, ByteArray) -> Unit = { _, _ -> }
    var share: (String, ByteArray, Boolean) -> Unit = { _, _, _ -> }
    var copy: (String) -> Unit = {}
    var link: (String) -> Unit = {}
    var shareText: (String) -> Unit = {}
}

internal data class LocalSelection(val name: String, val bytes: ByteArray, val source: String = "On this device")
private data class PendingExport(val name: String, val bytes: ByteArray)

private fun mimeType(name: String) = when (val ext = name.extension()) {
    "md", "markdown" -> "text/markdown"
    "json" -> "application/json"
    "csv" -> "text/csv"
    "tsv" -> "text/tab-separated-values"
    "html", "htm" -> "text/html"
    else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: if (textCandidate(name)) "text/plain"
        else "application/octet-stream"
}

private suspend fun selectedFile(context: Context, uri: Uri): LocalSelection {
    require(uri.scheme == "content") { "Choose a file using the Android document picker." }
    val resolver = context.contentResolver
    val columns = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
    val name = resolver.query(uri, columns, null, null, null)?.use { cursor ->
        if (!cursor.moveToFirst()) return@use null
        val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
        if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
            require(cursor.getLong(sizeIndex) <= FILE_LIMIT) { "Choose a file up to 32 MB." }
        }
        val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (index >= 0 && !cursor.isNull(index)) cursor.getString(index) else null
    } ?: "Document"
    require(safeComponent(name)) { "Choose a regular document without private account information." }
    val bytes = resolver.openInputStream(uri)?.use { readLimited(it, FILE_LIMIT) } ?: error("Couldn’t open the selected document.")
    return LocalSelection(exportName(name), bytes)
}

/** Share one fresh, read-only URI. The user-supplied name is never a destination path. */
private fun shareUri(context: Context, client: LibraryClient, raw: String, bytes: ByteArray): Uri {
    val parent = File(context.cacheDir, "exports")
    val scope = File(parent, "library-" + fingerprint(client.account, client.profile, client.demo.toString()).take(32))
    check(scope.mkdirs() || scope.isDirectory) { "Couldn’t prepare this copy." }
    val dir = File(scope, UUID.randomUUID().toString())
    check(dir.mkdir()) { "Couldn’t prepare this copy." }
    val file = File(dir, exportName(raw))
    check(file.canonicalFile.parentFile == dir.canonicalFile && file.createNewFile()) { "Couldn’t prepare this copy." }
    file.outputStream().use { it.write(bytes) }
    return FileProvider.getUriForFile(context, context.packageName + ".files", file)
}

@Composable
internal fun LibraryTransfers(host: LibraryHost) {
    val context = LocalContext.current
    var pending by remember { mutableStateOf<PendingExport?>(null) }
    fun launch(intent: Intent, failure: String) {
        try {
            host.client.checkScope()
            context.startActivity(intent)
        } catch (_: Exception) { host.problem(failure) }
    }
    val create = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { answer ->
        val copy = pending
        pending = null
        val uri = answer.data?.data
        if (answer.resultCode == Activity.RESULT_OK && (copy == null || uri == null)) {
            host.problem("This save request expired. Choose Save a copy again.")
        }
        if (answer.resultCode == Activity.RESULT_OK && uri != null && copy != null) {
            host.submit(request = {
                require(uri.scheme == "content") { "Choose a destination in the Android document picker." }
                val stream = context.contentResolver.openOutputStream(uri, "w") ?: error("Couldn’t save this copy.")
                stream.use { it.write(copy.bytes) }
            }, failed = { host.problem("Couldn’t save this copy. Choose another destination and try again.") }) {
                host.message("Saved ${copy.name}")
            }
        }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) host.submit(
            request = { selectedFile(context, uri) },
            failed = { error -> host.problem(if (error is IllegalArgumentException) error.reason() else
                "Couldn’t open that document. Choose another file and try again.") }
        ) { file -> host.showLocal(file) }
    }
    SideEffect {
        host.transfers.pick = {
            try { pick.launch(arrayOf("*/*")) }
            catch (_: Exception) { host.problem("The Android document picker is unavailable.") }
        }
        host.transfers.save = { raw, bytes ->
            if (pending == null) {
                val name = exportName(raw)
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mimeType(name)).putExtra(Intent.EXTRA_TITLE, name)
                pending = PendingExport(name, bytes)
                try { create.launch(intent) } catch (_: Exception) {
                    pending = null
                    host.problem("The Android document picker is unavailable.")
                }
            }
        }
        host.transfers.share = { raw, bytes, view ->
            val name = exportName(raw)
            if (!view || canViewExternally(name)) {
                host.submit(request = { shareUri(context, host.client, name, bytes) },
                    failed = { host.problem("Couldn’t prepare a copy for another app.") }) { uri ->
                    val type = mimeType(name)
                    val intent = if (view) Intent(Intent.ACTION_VIEW).setDataAndType(uri, type)
                        else Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri)
                    intent.clipData = ClipData.newUri(context.contentResolver, name, uri)
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    launch(Intent.createChooser(intent, if (view) "Open with" else "Share copy"), "No app can open this file.")
                }
            }
        }
        host.transfers.copy = { text ->
            try {
                val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText("HQ", text))
                host.message("Copied")
            } catch (_: Exception) { host.problem("Couldn’t copy this text.") }
        }
        host.transfers.link = { address ->
            val link = webLink(address)
            when {
                link == null -> host.problem("Use an http or https link without credentials.")
                host.client.demo -> host.message("This fictional link stays in the demo.")
                else -> host.confirm("Open in browser?", link.toASCIIString(), "Open") {
                    val target = Intent(Intent.ACTION_VIEW, Uri.parse(link.toASCIIString())).addCategory(Intent.CATEGORY_BROWSABLE)
                    launch(Intent.createChooser(target, "Open link"), "No browser could open this link.")
                }
            }
        }
        host.transfers.shareText = { text ->
            launch(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text),
                "Share"), "No app could share this text.")
        }
    }
}
