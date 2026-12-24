package com.hqbot.android.profilebackup

import android.content.ContentResolver
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

/** SAF grants live only for this action. Never resolve a URI to a path, request a
 * persistent grant, query provider metadata or put document names in status text. */
internal class BackupDocuments(private val resolver: ContentResolver) {
    private fun valid(uri: Uri) = uri.scheme == ContentResolver.SCHEME_CONTENT &&
        !uri.authority.isNullOrBlank() && uri.userInfo == null

    suspend fun read(uri: Uri): ByteArray = withContext(Dispatchers.IO) {
        if (!valid(uri)) fail(Problem.DocumentRead)
        val job = currentCoroutineContext()
        job.ensureActive()
        resolver.openInputStream(uri)?.use { input -> readBounded(input) { job.ensureActive() } }
            ?: fail(Problem.DocumentRead)
    }

    suspend fun save(uri: Uri, bytes: ByteArray, checkCurrent: suspend () -> Unit) {
        if (!valid(uri)) fail(Problem.DocumentWrite)
        withContext(Dispatchers.IO) {
            // The parent owns the active Bot check on the UI thread. Check again
            // after a slow provider opens the stream, before handing it any bytes.
            withContext(Dispatchers.Main.immediate) { checkCurrent() }
            val stream = resolver.openOutputStream(uri, "wt") ?: fail(Problem.DocumentWrite)
            stream.use { output ->
                withContext(Dispatchers.Main.immediate) { checkCurrent() }
                currentCoroutineContext().ensureActive()
                output.write(bytes)
                output.flush()
            }
        }
        checkCurrent()
        if (!read(uri).contentEquals(bytes)) fail(Problem.DocumentWrite)
    }
}
