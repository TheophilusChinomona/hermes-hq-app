package com.hqbot.android

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.Base64

internal const val CHAT_FILE_COUNT = 16
internal const val FILE_MB = 1024 * 1024
internal const val MAX_FILE_MB = 100
internal const val PART_BYTES = 512 * 1024

internal fun JSONObject.fileLimit() = optInt("attachmentMB", MAX_FILE_MB).coerceIn(1, MAX_FILE_MB)
internal class AttachmentSource(val name: String, val mime: String, val imported: Boolean = false, val open: () -> InputStream)

internal suspend fun pickSources(context: Context, uris: List<Uri>) = withContext(Dispatchers.IO) {
    if (uris.size > CHAT_FILE_COUNT) throw GatewayError("Choose up to 16 files.")
    val resolver = context.contentResolver
    uris.distinct().map { uri ->
        if (uri.scheme != "content" || uri.authority.isNullOrEmpty() || uri.authority == context.packageName + ".files")
            throw GatewayError("Choose a file from the Android file picker.")
        val mime = resolver.getType(uri)?.takeIf { it.matches(Regex("[a-zA-Z0-9+_.-]+/[a-zA-Z0-9+_.-]+")) }
            ?: "application/octet-stream"
        val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        }.orEmpty()
        AttachmentSource(sanitizePickName(name), mime, imported = true) {
            resolver.openInputStream(uri) ?: throw GatewayError("Couldn’t read the file. Choose it again.")
        }
    }
}

/** Chunk records are authenticated individually by Vault. The account and the part position are
 * included in each record's authenticated name. A manifest becomes visible only after the last part. */
internal class AttachmentStore(private val vault: LocalStore, private val account: String) {
    private fun key(id: String) = "$account/attachment/$id"

    suspend fun stage(source: AttachmentSource, limit: Int, progress: (Int) -> Unit = {}): Picked {
        val max = limit.coerceIn(0, MAX_FILE_MB * FILE_MB)
        if (source.imported) {
            // The provider may grant a single read. Capture it once inside the account's storage so the
            // bounds check, EXIF reader and decoder see the same bytes even if the original changes.
            val sourceLimit = if (source.mime.startsWith("image/") && !Account.sample(account)) MAX_FILE_MB * FILE_MB else max
            val raw = stage(AttachmentSource(source.name, source.mime, open = source.open), sourceLimit, progress)
            var keep = false
            try {
                val context = currentCoroutineContext()
                val prepared = normalizePhoto(raw.name, raw.mime, max) { parts(raw) { context.ensureActive() } }
                if (prepared != null) return stage(prepared, max, progress)
                if (raw.bytes > max) throw GatewayError("This file exceeds the attachment limit.")
                keep = true
                return raw
            } finally {
                if (!keep) forget(raw)
            }
        }
        val file = id()
        val path = key(file)
        var bytes = 0
        var count = 0
        try {
            source.open().use { input ->
                val buffer = ByteArray(PART_BYTES)
                while (true) {
                    currentCoroutineContext().ensureActive()
                    var size = 0
                    while (size < PART_BYTES) {
                        val n = input.read(buffer, size, minOf(PART_BYTES - size, max - bytes - size + 1))
                        if (n == -1) break
                        if (n == 0) throw GatewayError("Reading the file stopped. Choose the file again.")
                        size += n
                        if (bytes + size > max) throw GatewayError("This file exceeds the available attachment limit. Choose a smaller file.")
                    }
                    if (size == 0) break
                    vault.writeBinary("$path/$count", if (size == PART_BYTES) buffer else buffer.copyOf(size))
                    count++
                    bytes += size
                    progress(bytes)
                    if (size < PART_BYTES) break
                }
            }
            if (bytes == 0) throw GatewayError("This file is empty.")
            val pick = Picked(file, sanitizePickName(source.name), source.mime, bytes)
            vault.write(path, pick.json().put("parts", count))
            return pick
        } catch (error: Throwable) {
            repeat(count) { vault.remove("$path/$it") }
            vault.remove(path)
            throw error
        }
    }

    private fun parts(file: Picked, check: () -> Unit): InputStream = object : InputStream() {
        private var part: java.io.ByteArrayInputStream? = null
        private var index = 0
        private fun next(): java.io.ByteArrayInputStream? {
            if ((part?.available() ?: 0) > 0) return part
            if (index >= partCount(file.bytes)) return null
            check()
            val data = vault.readBinary(key(file.id) + "/" + index) ?: missing()
            if (data.size != minOf(file.bytes - index * PART_BYTES, PART_BYTES)) missing()
            index++
            return data.inputStream().also { part = it }
        }
        override fun read() = next()?.read() ?: -1
        override fun read(bytes: ByteArray, offset: Int, length: Int) = if (length == 0) 0
            else next()?.read(bytes, offset, length) ?: -1
        override fun close() { part = null; index = partCount(file.bytes) }
    }

    fun forget(file: Picked) {
        val path = key(file.id)
        repeat(partCount(file.bytes)) { vault.remove("$path/$it") }
        vault.remove(path)
    }

    /** A presence check for drafts. The full read still authenticates and validates every part. */
    fun present(file: Picked): Boolean {
        val path = key(file.id)
        if (file.bytes !in 1..(MAX_FILE_MB * FILE_MB)) return false
        return try {
            val manifest = vault.read(path) ?: return false
            if (!manifest.has("parts") && manifest.opt("bytes") is String)
                return !manifest.optString("bytes").isNullOrEmpty()
            val parts = partCount(file.bytes)
            manifest.opt("bytes") is Number && manifest.optInt("parts") == parts &&
                Picked.parse(manifest) == file && (0 until parts).all { vault.hasAttachmentPart(path + "/" + it) }
        } catch (_: Exception) { false }
    }

    fun read(file: Picked): ByteArray {
        if (file.bytes !in 1..(25 * FILE_MB)) throw GatewayError("This file is too large for an inline preview.")
        val result = ByteArrayOutputStream(file.bytes)
        copyTo(file) { result.write(it) }
        return result.toByteArray()
    }

    fun copyTo(file: Picked, accept: (ByteArray) -> Unit) {
        val path = key(file.id)
        val record = vault.read(path) ?: missing()
        if (file.bytes !in 1..(MAX_FILE_MB * FILE_MB)) missing()
        if (!record.has("parts") && record.opt("bytes") is String) {
            // The old single-record format contained base64. Chunk manifests have a numeric byte count.
            val bytes = try { Base64.getDecoder().decode(record.getString("bytes")) }
            catch (_: IllegalArgumentException) { missing() }
            if (bytes.size != file.bytes) missing()
            accept(bytes)
            return
        }
        if (record.opt("bytes") !is Number || record.optInt("parts") != partCount(file.bytes) ||
            try { Picked.parse(record) != file } catch (_: org.json.JSONException) { true }) missing()
        var remaining = file.bytes
        repeat(partCount(file.bytes)) { i ->
            val bytes = vault.readBinary("$path/$i") ?: missing()
            if (bytes.size != minOf(remaining, PART_BYTES)) missing()
            accept(bytes)
            remaining -= bytes.size
        }
    }

    private fun missing(): Nothing = throw GatewayError("The saved file is incomplete. Remove it and attach it again.")
    private fun partCount(bytes: Int) = (bytes.coerceIn(0, MAX_FILE_MB * FILE_MB) + PART_BYTES - 1) / PART_BYTES
}

internal data class AttachmentProgress(val name: String, val index: Int, val count: Int, val bytes: Int = 0, val total: Int = 0)
