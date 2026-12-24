package com.hqbot.android.rich

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.PersistableBundle
import android.provider.DocumentsContract
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import java.io.File
import java.io.OutputStream
import kotlin.math.ceil
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val CLIP_LIMIT = 180_000

internal fun copyReviewedText(context: Context, label: String, text: String): String {
    if (text.isEmpty()) return "There’s nothing to copy."
    if (text.length > CLIP_LIMIT) return "This selection is too large for the clipboard. Save a file instead."
    return try {
        copyClip(context, ClipData.newPlainText(label, text))
        "Copied"
    } catch (_: Exception) {
        "Couldn’t copy. Try again."
    }
}

private fun copyClip(context: Context, clip: ClipData) {
    clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
    checkNotNull(context.getSystemService(ClipboardManager::class.java)).setPrimaryClip(clip)
}

private fun writePng(scene: VectorScene, colors: ScenePalette, output: OutputStream) {
    val scale = pngScale(scene)
    val w = ceil(scene.width * scale).toInt().coerceIn(1, 4096)
    val h = ceil(scene.height * scale).toInt().coerceIn(1, 4096)
    val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    try {
        val canvas = Canvas(bitmap)
        canvas.drawColor(colors.argb(Ink.Paper))
        VectorPainter(colors).draw(canvas, scene, 0f, 0f, scale)
        check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, output))
    } finally {
        bitmap.recycle()
    }
}

private suspend fun copyPng(context: Context, scene: VectorScene, colors: ScenePalette) {
    val uri = withContext(Dispatchers.IO) {
        val folder = File(context.cacheDir, "exports/rich")
        check(folder.mkdirs() || folder.isDirectory)
        val cutoff = System.currentTimeMillis() - 86_400_000L
        folder.listFiles()?.forEach { file ->
            if (file.name.startsWith("figure-") && file.extension == "png" && file.lastModified() < cutoff) file.delete()
        }
        val file = File.createTempFile("figure-", ".png", folder)
        try {
            file.outputStream().buffered().use { writePng(scene, colors, it) }
            ensureActive()
            FileProvider.getUriForFile(context, context.packageName + ".files", file)
        } catch (e: Exception) {
            file.delete()
            throw e
        }
    }
    copyClip(context, ClipData.newUri(context.contentResolver, "Diagram", uri))
}

internal data class ReviewedFile(val name: String, val mime: String, val write: (OutputStream) -> Unit)

/** Nothing is exported while a picker is open. Only its matching, still-mounted review can consume the result. */
internal class RichTransfers(private val context: Context, private val scope: CoroutineScope) {
    var notice by mutableStateOf("")
        private set
    var busy by mutableStateOf(false)
        private set
    private var pending: ReviewedFile? = null
    lateinit var launch: (Intent) -> Unit

    fun clear() { notice = "" }
    fun copy(text: String, label: String) {
        if (!busy) notice = copyReviewedText(context, label, text)
    }
    fun copyImage(scene: VectorScene, colors: ScenePalette) {
        if (busy) return
        busy = true
        notice = "Preparing image…"
        scope.launch {
            try {
                copyPng(context, scene, colors)
                notice = "Image copied"
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                notice = "Couldn’t copy the image. Choose Save PNG instead."
            } finally {
                busy = false
            }
        }
    }
    fun saveText(value: String, fileName: String, mime: String) {
        create(ReviewedFile(fileName, mime) { it.write(value.toByteArray(Charsets.UTF_8)) })
    }
    fun savePng(scene: VectorScene, colors: ScenePalette) {
        create(ReviewedFile("diagram.png", "image/png") { writePng(scene, colors, it) })
    }
    private fun create(file: ReviewedFile) {
        if (busy) return
        busy = true
        pending = file
        notice = ""
        try {
            launch(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(file.mime).putExtra(Intent.EXTRA_LOCAL_ONLY, true).putExtra(Intent.EXTRA_TITLE, file.name))
        } catch (_: Exception) {
            pending = null
            busy = false
            notice = "Couldn’t open the file picker."
        }
    }

    fun result(ok: Boolean, destination: android.net.Uri?) {
        val file = pending
        pending = null
        if (!ok || destination == null || file == null) {
            busy = false
            notice = if (!ok) "Save canceled." else "Review this selection again to save it."
            return
        }
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    require(destination.scheme == ContentResolver.SCHEME_CONTENT && DocumentsContract.isDocumentUri(context, destination))
                    ensureActive()
                    checkNotNull(context.contentResolver.openOutputStream(destination, "wt")).buffered().use {
                        ensureActive()
                        file.write(it)
                    }
                }
                notice = "Saved ${file.name}"
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                notice = "Couldn’t save this copy. Choose another location."
            } finally {
                busy = false
            }
        }
    }
}

@Composable
internal fun rememberRichTransfers(): RichTransfers {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val actions = remember(context, scope) { RichTransfers(context, scope) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        actions.result(result.resultCode == Activity.RESULT_OK, result.data?.data)
    }
    SideEffect { actions.launch = { picker.launch(it) } }
    return actions
}
