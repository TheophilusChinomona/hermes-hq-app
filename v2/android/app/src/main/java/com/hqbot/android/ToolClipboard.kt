package com.hqbot.android

import android.content.*
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.PersistableBundle
import android.os.SystemClock
import android.provider.OpenableColumns
import java.io.FileNotFoundException

/** A large text copy is a temporary, read-only clipboard URI. Keep one in memory for at
 * most two minutes. No plaintext file or long-lived provider link is created. */
internal object ToolClipboard {
    private data class Entry(val uri: Uri, val bytes: ByteArray, val expires: Long)
    @Volatile private var entry: Entry? = null
    // Sharing a transcript must not revoke an unrelated clipboard item.
    @Volatile private var share: Entry? = null
    private const val WINDOW = 120000L

    @Synchronized fun clear() { entry = null; share = null }
    @Synchronized private fun clearCopy() { entry = null }

    @Synchronized fun share(context: Context, bytes: ByteArray): Uri {
        if (bytes.size > CHAT_SHARE_MAX) throw statusError(413)
        val uri = Uri.Builder().scheme(ContentResolver.SCHEME_CONTENT).authority(context.packageName + ".tool-copy")
            .appendPath(id()).appendPath("conversation.txt").build()
        share = Entry(uri, bytes, SystemClock.elapsedRealtime() + WINDOW)
        Handler(Looper.getMainLooper()).postDelayed({
            synchronized(this) { if (share?.uri == uri) share = null }
        }, WINDOW)
        return uri
    }

    @Synchronized internal fun stage(context: Context, text: String): Uri {
        val bytes = text.toByteArray()
        if (bytes.size > TOOL_COPY_MAX) throw statusError(413)
        val uri = Uri.Builder().scheme(ContentResolver.SCHEME_CONTENT).authority(context.packageName + ".tool-copy")
            .appendPath(id()).appendPath("step.txt").build()
        entry = Entry(uri, bytes, SystemClock.elapsedRealtime() + WINDOW)
        Handler(Looper.getMainLooper()).postDelayed({
            synchronized(this) { if (entry?.uri == uri) clearCopy() }
        }, WINDOW)
        return uri
    }

    fun read(uri: Uri): ByteArray = (if (uri.lastPathSegment == "conversation.txt") share else entry)
        ?.takeIf { it.uri == uri && it.expires > SystemClock.elapsedRealtime() }
        ?.bytes ?: throw FileNotFoundException("This copy has expired.")

    fun copy(context: Context, text: String, label: String): String {
        if (text.isBlank()) return "There’s no text to copy."
        val large = text.length > 96_000
        if (text.length > TOOL_COPY_MAX) return "This result is too large. Copy one page at a time."
        return try {
            val clip = if (large) ClipData.newUri(context.contentResolver, label, stage(context, text)) else {
                clearCopy()
                ClipData.newPlainText(label, text)
            }
            clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
            context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
            if (large) "Copied as a text file. Paste within two minutes in an app that accepts files." else "Copied."
        } catch (_: Exception) {
            clear()
            "Couldn’t copy this result. Try saving it as a file."
        }
    }
}

class ToolCopyProvider : ContentProvider() {
    override fun onCreate() = true
    override fun getType(uri: Uri) = "text/plain"
    override fun query(uri: Uri, projection: Array<out String>?, selection: String?,
                       selectionArgs: Array<out String>?, sortOrder: String?): Cursor {
        val content = ToolClipboard.read(uri)
        val supported = listOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        val columns = (projection?.toList() ?: supported).filter { it in supported }
        return MatrixCursor(columns.toTypedArray()).apply {
            addRow(columns.map { if (it == OpenableColumns.SIZE) content.size else uri.lastPathSegment })
        }
    }
    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r") throw FileNotFoundException("Only reading is supported.")
        val bytes = ToolClipboard.read(uri)
        return openPipeHelper(uri, "text/plain", null, bytes) { pipe, _, _, _, content ->
            try {
                ParcelFileDescriptor.AutoCloseOutputStream(pipe).use { it.write(content) }
            } catch (_: java.io.IOException) { /* The receiving app stopped reading. */ }
        }
    }
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?) = 0
}
