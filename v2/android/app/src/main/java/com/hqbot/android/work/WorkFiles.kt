package com.hqbot.android.work

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.hqbot.android.gallery.AttachmentViewer
import com.hqbot.android.gallery.FileKind
import com.hqbot.android.gallery.decodePhoto
import com.hqbot.android.gallery.inspectAttachment
import com.hqbot.android.gallery.rememberPreview
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import java.io.ByteArrayOutputStream
import java.util.Locale
import org.json.JSONObject

private fun safeName(raw: String) = raw.substringAfterLast('/').substringAfterLast('\\').filterNot {
    it.isISOControl() || it == '"'
}.trim().take(180).takeIf { it.isNotEmpty() && it != "." && it != ".." } ?: "attachment"

private fun loadFile(resolver: ContentResolver, uri: Uri, limitMB: Int): WorkFile {
    require(uri.scheme == ContentResolver.SCHEME_CONTENT) { "Choose a file with the system picker." }
    val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    }
    val bytes = ByteArrayOutputStream()
    val stream = resolver.openInputStream(uri) ?: error("Couldn’t read this file. Choose it again.")
    stream.use { input ->
        val buffer = ByteArray(32768)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            require(bytes.size() + count <= limitMB * 1024 * 1024) { "Choose a file up to $limitMB MB." }
            bytes.write(buffer, 0, count)
        }
    }
    require(bytes.size() > 0) { "The selected file is empty." }
    return WorkFile(safeName(name.orEmpty()), bytes.toByteArray())
}

@Composable
internal fun ChooseWorkFile(target: String, limitMB: Int, upload: suspend (WorkFile) -> Unit, done: () -> Unit) {
    val host = LocalWork.current
    val resolver = LocalContext.current.contentResolver
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) host.submit({ loadFile(resolver, uri, limitMB) }) { file ->
            val where = if (host.client.demo) "the local demo" else "the shared gateway"
            host.ask("Attach “${file.name}”?", "This adds ${file.bytes.size} bytes to “$target” on $where.", "Attach file") {
                host.submit({ upload(file) }) {
                    done()
                    host.info("File attached.")
                }
            }
        }
    }
    Action("Attach file") { picker.launch(arrayOf("*/*")) }
}

@Composable
internal fun FileResult(file: WorkFile) {
    val host = LocalWork.current
    val resolver = LocalContext.current.contentResolver
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        if (uri != null) host.submit({
            val output = resolver.openOutputStream(uri, "w") ?: error("Couldn’t open this location.")
            output.use { it.write(file.bytes) }
        }) { host.info("Copy saved.") }
    }
    Column {
        DetailTop("Attachment")
        FormContent {
            Text(file.name, style = MaterialTheme.typography.titleMedium)
            Hint("${file.bytes.size} bytes")
            Action("Save a copy") { save.launch(safeName(file.name)) }
            val info = remember(file) { inspectAttachment(file.name, "", file.bytes) }
            if (info.canPreview && info.kind in setOf(FileKind.Photo, FileKind.Pdf, FileKind.Video, FileKind.Audio)) {
                fun preview() = host.push {
                    AttachmentViewer(file.name, info.mime, file.bytes, onDraft = null) { host.pop() }
                }
                if (info.kind == FileKind.Photo) {
                    val photo = rememberPreview(file.bytes) { decodePhoto(file.bytes, thumbnail = true).bitmap }
                    photo.value?.let { bitmap ->
                        Image(bitmap.asImageBitmap(), "Preview " + file.name,
                            Modifier.fillMaxWidth().heightIn(72.dp, 264.dp).testTag("work.image")
                                .clickable(onClickLabel = "Open full image", onClick = ::preview),
                            contentScale = ContentScale.Fit)
                    }
                    if (photo.finished && photo.value == null) Hint("This image couldn’t be displayed.")
                }
                Action("Open preview", onClick = ::preview)
            }
            val text = remember(file) {
                if (file.name.substringAfterLast('.').lowercase(Locale.ROOT) in setOf("txt", "md", "log", "csv", "json", "tsv", "yaml", "yml")) {
                    masked(String(file.bytes, 0, minOf(256000, file.bytes.size), Charsets.UTF_8))
                } else null
            }
            if (text != null) SelectionContainer { Text(text) }
            if (text != null && file.bytes.size > 256000) Hint("Preview shortened.")
        }
    }
}

@Composable
internal fun TaskAttachments(state: Planner, task: JSONObject, editable: Boolean) {
    val host = state.host
    val handler = LocalUriHandler.current
    val items = shownResults(task)
    if (items.isEmpty() && !editable) return
    WorkGroup {
        Text("Files, links and notes", style = MaterialTheme.typography.titleSmall)
        items.forEach { item ->
            val kind = item.str("kind")
            val ref = item.str("ref")
            val title = item.title.orNull() ?: kind.human()
            HorizontalDivider()
            Text(masked(title), style = MaterialTheme.typography.titleSmall)
            if (kind == "note") SelectionContainer { Text(masked(ref)) }
            if (kind == "link") SelectionContainer { Hint(masked(ref)) }
            if (kind == "file") Hint(safeName(ref))
            Actions {
                if (kind == "link" && !host.client.demo) {
                    val url = checkedLink(ref)
                    if (url != null && url == masked(url)) Action("Open link") {
                        host.ask("Open in another app?", url, "Open") {
                            try { handler.openUri(url) } catch (_: Exception) { host.problem("No app could open this link.") }
                        }
                    }
                }
                ResultActions(state, task, item)
                if (editable && item.id.isNotBlank()) Action("Detach", danger = true) {
                    host.ask("Detach “${masked(title)}”?", "This removes the item from the shared task.", "Detach", true) {
                        host.submit({ state.repository.detach(task, item) }, state::failed) {
                            state.refresh()
                            host.info("Attachment removed.")
                        }
                    }
                }
            }
        }
        if (editable) Actions {
            ChooseWorkFile(task.title, 10, { state.repository.file(task, it) }, state::refresh)
            Action("Attach link") { host.push { AttachLink(state, task) } }
        }
    }
}

@Composable
private fun AttachLink(state: Planner, task: JSONObject) {
    var title by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    val valid = checkedLink(url) != null && title.length <= 200 && masked(url) == url
    WorkEditor("Add link", "Attach", title.isNotEmpty() || url.isNotEmpty(), valid, {
        state.host.submit({ state.repository.link(task, url, title) }, state::failed) {
            state.host.pop()
            state.refresh()
            state.host.info("Link attached.")
        }
    }) {
        Field("Title (optional)", title, { title = it })
        Field("Web address", url, { url = it })
        Hint("Use an HTTP or HTTPS address without sign-in details. This link is shared with the task.")
    }
}
