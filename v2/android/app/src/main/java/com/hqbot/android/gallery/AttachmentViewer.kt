package com.hqbot.android.gallery

import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import com.hqbot.android.notebooks.NotebookIntegration
import com.hqbot.android.notebooks.WorkbookViewer
import com.hqbot.android.notebooks.LocalNote
import com.hqbot.android.library.masked
import com.hqbot.android.library.readUtf8
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Audiotrack
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Image as ImageIcon
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key as withKey
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

@Composable
internal fun AttachmentViewer(
    name: String,
    mime: String,
    data: ByteArray,
    onDraft: (suspend (name: String, mime: String, data: ByteArray) -> Boolean)?,
    onExcerpt: ((String) -> Unit)? = null,
    pages: PhotoPages? = null,
    onClose: () -> Unit,
) {
    val info = remember(name, mime, data) { inspectAttachment(name, mime, data) }
    // A re-created Activity may supply a fresh byte array. Bind saved edits, page, playback
    // time and outstanding picker results to the contents, even for same-name attachments.
    var identity by remember(data) { mutableStateOf<String?>(if (info.canSave) null else "oversize") }
    LaunchedEffect(data) {
        if (info.canSave) identity = withContext(Dispatchers.Default) {
            val digest = MessageDigest.getInstance("SHA-256")
            var offset = 0
            while (offset < data.size) {
                currentCoroutineContext().ensureActive()
                val length = minOf(MIB, data.size - offset)
                digest.update(data, offset, length)
                offset += length
            }
            digest.digest().joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }
        }
    }
    BackHandler(onBack = onClose)
    Surface(
        Modifier.fillMaxSize().testTag("viewer").semantics { paneTitle = "Attachment preview" }
            .onKeyEvent {
                if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) {
                    onClose()
                    true
                } else false
            },
        color = MaterialTheme.colorScheme.surface,
    ) {
        val id = identity
        Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
            if (id == null) {
                AttachmentHeader(info, null, onClose)
                PreviewLoading()
            } else withKey(id, info.name, info.mime) {
                val export = rememberDocumentExport(id, info.exportName, info.mime) { writeAttachment(it, data) }
                val header: @Composable (String?) -> Unit = { detail ->
                    AttachmentHeader(info, export, onClose, detail)
                    if (pages != null) PhotoNavigation(pages, !export.busy)
                    ExportStatus(export, Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
                }
                if (info.canPreview && info.kind == FileKind.Photo) {
                    PhotoPreview(info, id, data, header, onDraft, onClose, pages?.turn?.takeUnless { export.busy })
                } else {
                    header(null)
                    Box(Modifier.fillMaxWidth().weight(1f)) {
                        val kind = remember(name, data) { NotebookIntegration.kind(name)?.takeIf { data.size <= it.byteLimit } }
                        when {
                            kind == NotebookIntegration.NOTE && onExcerpt != null -> {
                                val note by produceState<Result<String>?>(null, data) {
                                    value = withContext(Dispatchers.Default) {
                                        runCatching { masked(data.readUtf8().also { require('\u0000' !in it) }) }
                                    }
                                }
                                val text = note?.getOrNull()
                                if (note == null) PreviewLoading()
                                else if (text == null) UnavailableAttachment(info, export)
                                else LocalNote(text, name, onExcerpt)
                            }
                            kind != null && onExcerpt != null -> WorkbookViewer(name, data, onExcerpt)
                            !info.canPreview -> UnavailableAttachment(info, export)
                            info.kind == FileKind.Pdf -> PdfPreview(data)
                            info.kind == FileKind.Audio || info.kind == FileKind.Video -> MediaPreview(info, data)
                            info.kind == FileKind.Text -> TextPreview(info, data)
                            else -> UnavailableAttachment(info, export)
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun AttachmentThumbnail(
    name: String,
    mime: String,
    data: ByteArray?,
    modifier: Modifier = Modifier,
) {
    val info = remember(name, mime, data) { inspectAttachment(name, mime, data) }
    val context = LocalContext.current
    val image = if (data != null && info.canThumbnail) {
        withKey(info.kind) {
            rememberPreview<Bitmap>(data) {
                when (info.kind) {
                    FileKind.Photo -> decodePhoto(data, thumbnail = true).bitmap
                    FileKind.Video -> readMediaDetails(data, thumbnail = true).poster
                    FileKind.Pdf -> withPdf(context.cacheDir, data) { renderPage(it, 0, thumbnail = true) }
                    else -> null
                }
            }.value
        }
    } else null

    Box(
        modifier.size(64.dp).clip(MaterialTheme.shapes.medium)
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .semantics { contentDescription = "${info.kind.label}, ${info.name}" }
            .testTag("viewer.thumbnail"),
        contentAlignment = Alignment.Center,
    ) {
        if (image != null) {
            Image(
                image.asImageBitmap(), null, Modifier.fillMaxSize(),
                alignment = Alignment.TopCenter,
                contentScale = ContentScale.Crop,
            )
        } else {
            Icon(fileIcon(info.kind), null, Modifier.size(26.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (info.kind == FileKind.Video && image != null) {
            Icon(
                Icons.Rounded.PlayArrow, null,
                Modifier.size(28.dp).background(Color.Black.copy(alpha = .62f), CircleShape).padding(4.dp),
                tint = Color.White,
            )
        }
        if (info.kind == FileKind.Pdf && image != null) {
            Icon(
                Icons.Outlined.PictureAsPdf, null,
                Modifier.align(Alignment.BottomEnd).padding(3.dp).size(22.dp)
                    .background(MaterialTheme.colorScheme.surface, MaterialTheme.shapes.extraSmall).padding(2.dp),
                tint = MaterialTheme.colorScheme.primary,
            )
        }
    }
}

private fun fileIcon(kind: FileKind): ImageVector = when (kind) {
    FileKind.Photo -> Icons.Outlined.ImageIcon
    FileKind.Pdf -> Icons.Outlined.PictureAsPdf
    FileKind.Audio -> Icons.Outlined.Audiotrack
    FileKind.Video -> Icons.Outlined.Movie
    FileKind.Text -> Icons.Outlined.Description
    FileKind.File -> Icons.Outlined.InsertDriveFile
}

@Composable
private fun AttachmentHeader(
    info: AttachmentInfo,
    export: DocumentExport?,
    onClose: () -> Unit,
    detail: String? = null,
) {
    var details by rememberSaveable { mutableStateOf(false) }
    val closeFocus = remember { FocusRequester() }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(
            onClick = onClose,
            modifier = Modifier.size(48.dp).focusRequester(closeFocus).testTag("viewer.close"),
        ) { Icon(Icons.Outlined.Close, "Close preview") }
        Column(Modifier.weight(1f).padding(horizontal = 6.dp)) {
            Text(
                info.name, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Text(
                listOfNotNull(info.summary, detail).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        ViewerAction(Icons.Outlined.Info, "File details", "viewer.info") { details = true }
        if (info.canSave && export != null) {
            ViewerAction(Icons.Outlined.Download, "Save a copy", "viewer.save", !export.busy, export.launch)
        }
    }
    LaunchedEffect(Unit) {
        if (!details) closeFocus.requestFocus()
    }
    if (details) AlertDialog(
        onDismissRequest = { details = false },
        icon = { Icon(fileIcon(info.kind), null) },
        title = { Text("File details") },
        text = {
            SelectionContainer {
                Column(
                    Modifier.verticalScroll(rememberScrollState()).testTag("viewer.details"),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(info.name, style = MaterialTheme.typography.titleSmall)
                    Text("${info.mime} · ${byteLabel(info.bytes)}")
                    info.reportedType?.let { Text("Reported type\n$it") }
                    if (detail != null) Text(detail)
                    if (info.canSave && info.name != info.exportName) Text("Suggested save name\n${info.exportName}")
                }
            }
        },
        confirmButton = { TextButton(onClick = { details = false }) { Text("Done") } },
    )
}

@Composable
internal fun ToolStrip(content: @Composable RowScope.() -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 4.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

@Composable
internal fun ViewerAction(
    icon: ImageVector,
    label: String,
    tag: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    IconButton(onClick, Modifier.size(48.dp).testTag(tag), enabled = enabled) {
        Icon(icon, label)
    }
}

internal data class PreviewResult<T>(val finished: Boolean = false, val value: T? = null)

@Composable
internal fun <T : Any> rememberPreview(input: Any, retry: Int = 0, load: suspend () -> T?): PreviewResult<T> {
    var result by remember(input, retry) { mutableStateOf(PreviewResult<T>()) }
    LaunchedEffect(input, retry) {
        val value = previewOrNull {
            withContext(Dispatchers.IO) {
                previewSlots.withPermit {
                    currentCoroutineContext().ensureActive()
                    load()
                }
            }
        }
        result = PreviewResult(true, value)
    }
    return result
}

@Composable
internal fun PreviewLoading(label: String = "Loading preview") {
    Box(Modifier.fillMaxSize().testTag("viewer.loading"), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.size(30.dp).semantics { contentDescription = label }, strokeWidth = 3.dp)
    }
}

@Composable
internal fun PreviewMessage(
    message: String,
    kind: FileKind,
    button: String? = null,
    action: (() -> Unit)? = null,
) {
    Box(Modifier.fillMaxSize().testTag("viewer.unavailable"), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 400.dp).verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Icon(fileIcon(kind), null, Modifier.size(44.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(
                message, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center,
            )
            if (button != null && action != null) {
                FilledTonalButton(onClick = action) { Text(button) }
            }
        }
    }
}

@Composable
private fun UnavailableAttachment(info: AttachmentInfo, export: DocumentExport) {
    val message = when {
        !info.canSave -> "This attachment exceeds the 100 MB limit. Ask for a smaller copy."
        info.bytes == 0 -> "This file is empty."
        info.kind == FileKind.File -> "A preview isn’t available for this file."
        else -> "This file is too large to preview. You can still save a copy."
    }
    PreviewMessage(message, info.kind, if (info.canSave && !export.busy) "Save a copy" else null, export.launch)
}

@Composable
private fun TextPreview(info: AttachmentInfo, data: ByteArray) {
    val preview = rememberPreview(data) { textSnippet(data) }
    val text = preview.value
    when {
        !preview.finished -> PreviewLoading()
        text == null -> PreviewMessage("This file couldn’t be read as text. You can still save a copy.", FileKind.Text)
        text.chunks.isEmpty() -> PreviewMessage("There’s no text to preview.", FileKind.Text)
        else -> {
            val plain = info.name.substringAfterLast('.').lowercase() in listOf("md", "markdown", "txt")
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
                Column(Modifier.widthIn(max = 840.dp).fillMaxSize()) {
                    if (text.truncated) {
                        Text(
                            "Preview shortened. Save a copy for the complete file.",
                            Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer)
                                .padding(horizontal = 16.dp, vertical = 10.dp).testTag("viewer.text.truncated"),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                    SelectionContainer {
                        LazyColumn(
                            Modifier.fillMaxSize().testTag("viewer.text"),
                            contentPadding = PaddingValues(16.dp),
                        ) {
                            items(text.chunks) { line ->
                                Text(
                                    line,
                                    style = if (plain) MaterialTheme.typography.bodyLarge else MaterialTheme.typography.bodyMedium,
                                    fontFamily = if (plain) null else FontFamily.Monospace,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
