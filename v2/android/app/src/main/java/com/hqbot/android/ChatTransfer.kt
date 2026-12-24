package com.hqbot.android

import kotlinx.coroutines.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.Base64

internal const val IMAGE_QUESTION = "What do you see in this image?"

/** Authenticated chunks are decrypted on the HTTP writer thread, bounded independently of file size. */
internal class ChatUploadBody(private val store: AttachmentStore, private val pick: Picked,
                              private val job: Job, private val progress: (Int) -> Unit) : RequestBody() {
    override fun contentType() = "application/octet-stream".toMediaType()
    override fun contentLength() = pick.bytes.toLong()
    override fun writeTo(sink: BufferedSink) {
        var bytes = 0
        try {
            store.copyTo(pick) { block ->
                if (!job.isActive) throw IOException("Transfer cancelled")
                sink.write(block)
                bytes += block.size
                progress(bytes)
            }
        } catch (e: IOException) { throw e }
        catch (_: Exception) { throw GatewayError("Couldn’t read this attachment. Choose it again.") }
    }
}

internal class StagedPath private constructor(val folder: String, val file: String) {
    fun verify(value: JSONObject): String {
        val result = value.text("path").replace('\\', '/')
        if (result != file || value.opt("ok") == false) throw GatewayError("The gateway couldn’t confirm the file destination.")
        return result
    }
    fun released(result: JSONObject): Boolean {
        val copy = result.text("path", "ref_path").replace('\\', '/')
        return result.opt("uploaded") == true && absolute(clean(copy)) && copy != folder && !copy.startsWith("$folder/")
    }
    companion object {
        private fun clean(value: String) = value.replace('\\', '/')
        private fun absolute(path: String) = (path.startsWith("/") || path.matches(Regex("[A-Za-z]:/.*"))) &&
            !path.startsWith("//") && !path.any(Char::isISOControl) && path.split('/').none { it in setOf(".", "..") }
        fun make(directory: String, name: String): StagedPath {
            val root = clean(directory)
            if (!absolute(root) || name.isBlank() || name != sanitizePickName(name) || name in setOf(".", ".."))
                throw GatewayError("Choose another file or check the gateway’s upload folder.")
            val folder = root.trimEnd('/') + "/.dispatch-attachments/" + id()
            return StagedPath(folder, "$folder/$name")
        }
    }
}

internal data class AttachedFile(val pick: Picked, val path: String, val reference: String = "", val imageMime: String = "")
internal class PreparedFiles(val session: String, val files: List<AttachedFile>) {
    val images get() = JSONArray(files.filter { it.imageMime.isNotEmpty() }.map { obj("path" to it.path, "mime" to it.imageMime) })
    val references get() = files.mapNotNull { it.reference.ifEmpty { null } }
}

internal enum class UploadRecovery { RETRY, READY }

/** One per live Bot connection. Retry reuses completed file grants only on the same runtime and draft. */
internal class ChatTransfers(private val api: HqApi, private val http: GatewayHttp) {
    private data class Ticket(val runtime: String, val draft: String, val file: Picked)
    private val known = linkedMapOf<Ticket, AttachedFile>()
    private val staged = linkedMapOf<Ticket, StagedPath>()

    private val recovery = androidx.compose.runtime.mutableStateMapOf<Ticket, UploadRecovery>()

    fun recovery(session: String, draft: Draft, pick: Picked): UploadRecovery? {
        if (draft.uncertain || pick !in draft.files) return null
        return recovery[Ticket(session, draft.input, pick)]
    }

    private fun mark(ticket: Ticket, state: UploadRecovery) {
        if (ticket !in recovery && recovery.size >= 48) recovery.remove(recovery.keys.first())
        recovery[ticket] = state
    }

    fun forget(session: String, draft: String) {
        recovery.keys.filter { it.runtime == session && it.draft == draft }.forEach(recovery::remove)
        known.keys.removeAll { it.runtime == session && it.draft == draft }
        staged.keys.removeAll { it.runtime == session && it.draft == draft }
    }

    suspend fun prepare(chat: ChatSnapshot, draft: Draft, files: List<Picked>, store: AttachmentStore?,
                        progress: (AttachmentProgress) -> Unit = {}, read: suspend (Picked) -> ByteArray): PreparedFiles {
        val session = chat.runtime
        if (chat.thread.profile != api.profile || session.isEmpty() || chat.thread.fresh)
            throw GatewayError("Reopen this conversation before adding files.")
        if (files.size > CHAT_FILE_COUNT || files.distinctBy { it.id }.size != files.size)
            throw GatewayError("Choose up to 16 files.")
        val job = currentCoroutineContext().job
        val prepared = mutableListOf<AttachedFile>()
        for ((index, file) in files.withIndex()) {
            job.ensureActive()
            if (file.bytes !in 1..(MAX_FILE_MB * FILE_MB) || file.name != sanitizePickName(file.name) ||
                !file.mime.matches(Regex("[a-zA-Z0-9+_.-]+/[a-zA-Z0-9+_.-]+"))) throw GatewayError("Reattach this file.")
            val key = Ticket(session, draft.input, file)
            fun report(bytes: Int) = progress(AttachmentProgress(file.name, index + 1, files.size, bytes, file.bytes))
            val existing = known[key]
            if (existing != null) { prepared.add(existing); report(file.bytes); continue }
            try {
                report(0)
                val grant = upload(key, draft, store, job, ::report, read)
                prepared.add(grant)
                report(file.bytes)
            } catch (failure: Exception) {
                if (job.isActive && !draft.uncertain) mark(key, UploadRecovery.RETRY)
                throw failure
            }
        }
        // The reviewed transcript can change without uploading a second copy of the file.
        val recording = draft.recording
        if (recording != null) {
            val index = prepared.indexOfFirst { recording.matches(it.pick) }
            if (index >= 0) {
                val item = prepared[index]
                val reference = ChatMemo.reference(item.path, recording.words)
                if (reference != null) {
                    prepared.removeAt(index)
                    prepared.add(0, item.copy(reference = reference))
                }
            }
        }
        return PreparedFiles(session, prepared)
    }

    private suspend fun upload(
        key: Ticket, draft: Draft, store: AttachmentStore?, job: Job,
        report: (Int) -> Unit, read: suspend (Picked) -> ByteArray,
    ): AttachedFile {
        val file = key.file
        val session = key.runtime
        val image = file.mime in setOf("image/jpeg", "image/png", "image/webp", "image/gif") && file.bytes <= 8 * FILE_MB
        val memo = draft.recording?.matches(file) == true
        val upload = if ((file.bytes > 1024 * 1024 || memo && store != null) && !image) {
            val source = store ?: throw GatewayError("Reattach this file.")
            staged[key] ?: run {
                val root = api.request("/api/files").text("path")
                val target = StagedPath.make(root, file.name)
                val body = ChatUploadBody(source, file, job, report)
                target.verify(http.uploadStream(api.profile, target.file, file.name, body))
                if (staged.size >= 48) staged.remove(staged.keys.first())
                staged[key] = target
                target
            }
        } else null
        val bytes = if (upload == null) {
            val body = read(file)
            if (body.size != file.bytes) throw GatewayError("The file changed. Choose it again.")
            withContext(Dispatchers.Default) { Base64.getEncoder().encodeToString(body) }
        } else null
        job.ensureActive()
        val grant = if (image) {
            val result = api.rpc("image.attach_bytes", obj("session_id" to session,
                "filename" to file.name, "content_base64" to bytes))
            val mime = result.text("mime").ifEmpty { file.mime }
            if (result.opt("attached") != true || result.text("path").isEmpty() ||
                mime !in setOf("image/jpeg", "image/png", "image/webp", "image/gif"))
                throw GatewayError("The image couldn’t be attached. Check the format and try again.")
            AttachedFile(file, result.text("path"), imageMime = mime)
        } else {
            val result = api.rpc("file.attach", obj("session_id" to session, "name" to file.name,
                "path" to upload?.file, "data_url" to bytes?.let { "data:" + file.mime + ";base64," + it }))
            val ref = result.text("ref_text")
            val stored = result.text("path", "ref_path").ifEmpty { upload?.file.orEmpty() }
            if (result.opt("attached") == false || result.opt("ok") == false ||
                ((ref.isBlank() || ref.any(Char::isISOControl)) && !(memo && ChatMemo.reference(stored, "") != null)))
                throw GatewayError("The file couldn’t be attached. Review your draft and try again.")
            if (upload?.released(result) == true) {
                // Only this app's just-created random subfolder can ever be released.
                try { api.request("/api/files", "DELETE", obj("path" to upload.folder, "recursive" to true)) }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { /* An uncollected staging copy does not invalidate the stored file. */ }
            }
            AttachedFile(file, stored, ref)
        }
        staged.remove(key)
        if (known.size >= 48) {
            val oldest = known.keys.first()
            known.remove(oldest)
            recovery.remove(oldest)
        }
        known[key] = grant
        if (key in recovery) mark(key, UploadRecovery.READY)
        return grant
    }
}
