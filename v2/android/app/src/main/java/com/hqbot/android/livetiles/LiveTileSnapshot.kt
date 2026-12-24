package com.hqbot.android.livetiles

import android.graphics.Bitmap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val EXPIRED = "The preview changed. Open the tile and choose Save as PNG again."
private const val CAPTURE_FAILED = "HQ couldn’t capture this tile. Refresh the preview and try again."
private const val SAVE_UNKNOWN = "HQ couldn’t confirm the save. Check the selected folder before saving another copy."

internal fun snapshotName(title: String): String {
    val name = displayWords(title, 72).replace(Regex("""[\\/:*?"<>|]"""), " ")
        .replace(Regex("""\s+"""), " ").trim(' ', '.')
    val stem = (if (name.endsWith(".png", true)) name.dropLast(4) else name).trimEnd(' ', '.')
    return stem.take(52).dropLastWhile { it.isHighSurrogate() }.ifBlank { "Tile" } + ".png"
}

/** An activity result may arrive after a gateway change, recreation or cancellation. */
internal class SnapshotTicket(private val owner: LiveTilePin, private val revision: Long, png: ByteArray) {
    private val data = AtomicReference<ByteArray?>(png)

    fun take(access: LiveTileAccess?, currentRevision: Long): ByteArray? {
        val bytes = data.getAndSet(null) ?: return null
        if (access is LiveTileAccess.Approved && access.pin == owner && currentRevision == revision) return bytes
        bytes.fill(0)
        return null
    }

    fun discard() { data.getAndSet(null)?.fill(0) }
}

private suspend fun ImageBitmap.png(): ByteArray = withContext(Dispatchers.Default) {
    verify(width > 0 && height > 0 && width.toLong() * height <= 4_194_304L, CAPTURE_FAILED)
    val out = ByteArrayOutputStream()
    verify(asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, out) && out.size() > 8, CAPTURE_FAILED)
    out.toByteArray()
}

/**
 * Open from Save tile as PNG. Supply a noninteractive tile face only, e.g. the
 * first dashboard section or a formatted static excerpt. Pass reading.checked
 * as revision, pause polling during review and dismiss on an approval change.
 * No screenshot of the window, cache file, share intent or persisted URI grant.
 */
@Composable
internal fun LiveTileSnapshot(
    session: LiveTileSession?,
    revision: Long,
    onDismiss: () -> Unit,
    onSaved: (LiveTilePin) -> Unit = {},
    face: @Composable () -> Unit
) {
    val original = remember { session }
    val expected = remember { revision }
    val access = session.approvedOrNull()
    val latestRevision by rememberUpdatedState(revision)
    val latestSession by rememberUpdatedState(session)
    val dismiss by rememberUpdatedState(onDismiss)
    val saved by rememberUpdatedState(onSaved)
    if (session == null || session !== original || access == null || expected != revision) {
        LaunchedEffect(Unit) { dismiss() }
        return
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val layer = rememberGraphicsLayer()
    var size by remember { mutableStateOf(IntSize.Zero) }
    var pending by remember { mutableStateOf<SnapshotTicket?>(null) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var demoImage by remember { mutableStateOf<ImageBitmap?>(null) }

    fun validate() {
        verify(latestSession === session && latestRevision == expected &&
            session.approvedOrNull()?.pin == access.pin, EXPIRED)
    }

    DisposableEffect(session) {
        onDispose { pending?.discard() }
    }

    val create = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("image/png")) { uri ->
        val ticket = pending
        pending = null
        if (uri == null || ticket == null || session.demo) {
            ticket?.discard()
            busy = false
            if (uri != null) problem = EXPIRED
        } else {
            val bytes = ticket.take(latestSession.approvedOrNull(), latestRevision)
            if (bytes == null || uri.scheme != "content" || uri.authority.isNullOrBlank()) {
                bytes?.fill(0)
                busy = false
                problem = if (bytes == null) EXPIRED else "Choose a destination in the Android document picker."
            } else scope.launch {
                try {
                    withContext(Dispatchers.IO) {
                        currentCoroutineContext().ensureActive()
                        validate()
                        val output = context.contentResolver.openOutputStream(uri, "w") ?: throw TileProblem(SAVE_UNKNOWN)
                        output.use {
                            currentCoroutineContext().ensureActive()
                            validate()
                            it.write(bytes)
                            it.flush()
                        }
                    }
                    validate()
                    saved(access.pin)
                    dismiss()
                } catch (cancel: CancellationException) {
                    throw cancel
                } catch (failure: Exception) {
                    problem = (failure as? TileProblem)?.words ?: SAVE_UNKNOWN
                } finally {
                    bytes.fill(0)
                    busy = false
                }
            }
        }
    }

    fun export() {
        if (busy || pending != null || demoImage != null) return
        busy = true
        problem = null
        scope.launch {
            try {
                validate()
                verify(size.width > 0 && size.height > 0 && size.width.toLong() * size.height <= 4_194_304L, CAPTURE_FAILED)
                val image = layer.toImageBitmap()
                val png = image.png()
                validate()
                if (session.demo) {
                    demoImage = image
                    png.fill(0)
                } else {
                    pending = SnapshotTicket(access.pin, expected, png)
                    try { create.launch(snapshotName(access.title)) }
                    catch (_: Exception) {
                        pending?.discard()
                        pending = null
                        problem = "The Android document picker is unavailable."
                    }
                }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (failure: Exception) {
                problem = (failure as? TileProblem)?.words ?: CAPTURE_FAILED
            } finally {
                if (pending == null) busy = false
            }
        }
    }

    Dialog(onDismissRequest = { if (!busy) dismiss() }) {
        Surface(shape = MaterialTheme.shapes.extraLarge, color = MaterialTheme.colorScheme.surfaceContainer) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(18.dp).testTag("tile.snapshot"),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(if (session.demo) "Demo snapshot" else "Save tile as PNG", style = MaterialTheme.typography.titleLarge)
                TileOwnerLabel(access)
                val frame = Modifier.widthIn(max = 380.dp).fillMaxWidth().aspectRatio(1f).clipToBounds()
                val demo = demoImage
                if (demo == null) {
                    Box(frame.onSizeChanged { size = it }.drawWithContent {
                        layer.record { this@drawWithContent.drawContent() }
                        drawLayer(layer)
                    }.background(MaterialTheme.colorScheme.surface).padding(16.dp)) {
                        face()
                    }
                    TileNotice(if (session.demo) "The demo keeps this image in memory until you close it."
                        else "Only the tile shown here is included. Anyone with the PNG can read it.")
                } else {
                    Image(demo, "Captured tile", frame)
                    TileNotice("Snapshot captured in memory. No file was created.")
                }
                problem?.let { TileNotice(it, error = true) }
                if (demo == null) {
                    Button(onClick = { export() }, enabled = !busy && size != IntSize.Zero,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("tile.snapshot.save")) {
                        Text(when {
                            busy -> "Preparing image…"
                            session.demo -> "Capture snapshot"
                            else -> "Choose where to save"
                        })
                    }
                }
                TextButton(onClick = { dismiss() }, enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text(if (demo == null) "Cancel" else "Done")
                }
            }
        }
    }
}
