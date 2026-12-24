package com.hqbot.android

import android.app.Activity
import android.content.ContentProvider
import android.content.ContentResolver
import android.content.ContentValues
import android.content.ContextWrapper
import android.content.Intent
import android.database.MatrixCursor
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.core.app.ActivityOptionsCompat
import java.io.ByteArrayOutputStream

/** The evidence case substitutes only the document picker and its two in-memory content URIs.
 * The real work page still reads, confirms, uploads and downloads each file. */
internal class BoardDocuments(private val portrait: Sample? = null) : ActivityResultRegistryOwner {
    class Sample(val id: String, val name: String, val type: String, val bytes: ByteArray) {
        val uri: Uri = Uri.parse("content://board.example.invalid/$id")
    }

    val swatch = Sample("swatch", "swatch.png", "image/png", ByteArrayOutputStream().use { output ->
        val pixel = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        try {
            pixel.eraseColor(Color.BLUE)
            check(pixel.compress(Bitmap.CompressFormat.PNG, 100, output))
            output.toByteArray()
        } finally {
            pixel.recycle()
        }
    })
    val guide = Sample("guide", "guide.txt", "text/plain", "Fold along the blue line.".toByteArray())
    private val samples = listOfNotNull(swatch, guide, portrait).associateBy { it.uri }
    private var selected: Sample? = null

    fun choose(file: Sample) {
        check(selected == null && samples[file.uri] === file)
        selected = file
    }

    override val activityResultRegistry = object : ActivityResultRegistry() {
        override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I,
                                     options: ActivityOptionsCompat?) {
            val file = checkNotNull(selected)
            if (file === portrait) check(contract is ActivityResultContracts.PickVisualMedia)
            else check(contract is ActivityResultContracts.OpenDocument)
            selected = null
            check(dispatchResult(requestCode, Activity.RESULT_OK, Intent().setData(file.uri)))
        }
    }

    private val provider = object : ContentProvider() {
        override fun onCreate() = true
        override fun getType(uri: Uri) = samples.getValue(uri).type
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?,
                           selectionArgs: Array<out String>?, sortOrder: String?): MatrixCursor {
            check(projection?.toList() == listOf(OpenableColumns.DISPLAY_NAME))
            return MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME)).apply {
                addRow(arrayOf(samples.getValue(uri).name))
            }
        }

        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
            val bytes = samples.getValue(uri).bytes
            check(mode == "r" && bytes.size < 1024)
            val (reader, writer) = ParcelFileDescriptor.createPipe()
            ParcelFileDescriptor.AutoCloseOutputStream(writer).use { it.write(bytes) }
            return reader
        }

        override fun insert(uri: Uri, values: ContentValues?): Uri? = error("Read-only fixture")
        override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = error("Read-only fixture")
        override fun update(uri: Uri, values: ContentValues?, selection: String?,
                            selectionArgs: Array<out String>?): Int = error("Read-only fixture")
    }

    @Composable
    fun Provide(content: @Composable () -> Unit) {
        val base = LocalContext.current
        val context = remember(base) {
            check(Build.VERSION.SDK_INT >= 29)
            val documents = ContentResolver.wrap(provider)
            object : ContextWrapper(base) {
                override fun getContentResolver(): ContentResolver = documents
            }
        }
        CompositionLocalProvider(
            LocalContext provides context,
            LocalActivityResultRegistryOwner provides this,
            content = content
        )
    }
}
