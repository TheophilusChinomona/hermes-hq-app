package com.hqbot.android.groups

import androidx.compose.runtime.staticCompositionLocalOf
import com.hqbot.android.AttachmentSource
import com.hqbot.android.AttachmentStore
import com.hqbot.android.HermesGateway
import com.hqbot.android.HqApi
import com.hqbot.android.MAX_MEMO_BYTES
import com.hqbot.android.Picked
import com.hqbot.android.encode
import com.hqbot.android.recordingName
import com.hqbot.android.storeDispatcher
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

internal val LocalRoomAudio = staticCompositionLocalOf<RoomAudio?> { null }

/** Sample clips never cross into the encrypted account store or the network. */
internal class SampleAudio {
    private val clips = linkedMapOf<String, ByteArray>()
    @Synchronized fun write(key: String, data: ByteArray) {
        erase(key)
        while (clips.isNotEmpty() && clips.values.sumOf { it.size } + data.size > MAX_MEMO_BYTES * 3) {
            erase(clips.keys.first())
        }
        clips[key] = data.copyOf()
    }
    @Synchronized fun read(key: String) = clips[key]?.copyOf() ?: refuse("This sample recording is no longer available.")
    @Synchronized fun erase(key: String) { clips.remove(key)?.fill(0) }
}

internal class RoomAudio(
    val api: HqApi, private val files: AttachmentStore? = null, private val samples: SampleAudio? = null,
    private val valid: () -> Boolean,
) {
    init { check(api.demo == (samples != null) && api.demo == (files == null)) }
    fun current() = valid() && (api.demo || "default" in api.profiles)
    private suspend fun guard(write: Boolean = false) {
        currentCoroutineContext().ensureActive()
        requireGroup(current(), SCOPE_CHANGED)
        if (write) requireGroup(!api.readOnly, READ_ONLY)
    }

    suspend fun save(room: GroupRoom, data: ByteArray, mime: String): RoomMemo {
        guard(true)
        requireGroup(!room.hosted && room.members.none { it.remote } && !room.readOnly &&
            data.size in 1..MAX_MEMO_BYTES, CHANGED)
        val name = recordingName(mime)
        var made: Picked? = null
        var kept = false
        try {
            withContext(storeDispatcher) {
                made = if (samples != null) Picked(uid(), name, mime, data.size).also { samples.write(it.id, data) }
                else files!!.stage(AttachmentSource(name, mime) { data.inputStream() }, MAX_MEMO_BYTES)
            }
            guard(true)
            return RoomMemo(checkNotNull(made), room.identity).also { kept = true }
        } finally {
            if (!kept) made?.let { erase(it) }
        }
    }

    suspend fun erase(file: Picked) = withContext(NonCancellable + storeDispatcher) {
        if (samples != null) samples.erase(file.id) else files!!.forget(file)
    }

    suspend fun local(memo: RoomMemo): ByteArray {
        guard()
        val data = withContext(storeDispatcher) { samples?.read(memo.file.id) ?: files!!.read(memo.file) }
        try {
            guard()
            requireGroup(data.size == memo.file.bytes, STORAGE_ERROR)
            return data
        } catch (e: Throwable) { data.fill(0); throw e }
    }

    private suspend fun root(): String {
        guard()
        val value = if (samples == null) api.request("/api/files", profile = "default").str("path") else "/studio"
        guard()
        requireGroup(value.isNotBlank(), CHANGED)
        return value
    }

    suspend fun reserve(memo: RoomMemo): RoomMemo {
        guard(true)
        return memo.reserve(root())
    }

    suspend fun upload(memo: RoomMemo) {
        guard(true)
        requireGroup(memo.phase == MemoPhase.Uploading && memo.inRoot(root()), CHANGED)
        guard(true)
        if (samples != null) {
            val bytes = local(memo)
            try { samples.write(memo.path, bytes) } finally { bytes.fill(0) }
        } else {
            val gateway = api as? HermesGateway ?: refuse(SCOPE_CHANGED)
            gateway.uploadRoomRecording(memo, files!!)
        }
        guard(true)
    }

    suspend fun remote(raw: String): ByteArray {
        guard()
        val path = raw.replace('\\', '/')
        requireGroup(roomAudioName(raw) != null, INVALID)
        requireGroup(path.substringBeforeLast("/.dispatch-attachments/") ==
            root().replace('\\', '/').trimEnd('/'), SCOPE_CHANGED)
        guard()
        val data = samples?.read(path) ?: api.downloadBounded("/api/fs/download?path=" + encode(path), "default", MAX_MEMO_BYTES)
        try {
            guard()
            requireGroup(data.size in 1..MAX_MEMO_BYTES, INVALID)
            return data
        } catch (e: Throwable) { data.fill(0); throw e }
    }

    suspend fun verify(memo: RoomMemo): RoomMemo {
        requireGroup(memo.phase == MemoPhase.Uploading, CHANGED)
        guard(true)
        val copy = remote(memo.path)
        try {
            val original = local(memo)
            try { requireGroup(original.contentEquals(copy), CHECK_MEMO) } finally { original.fill(0) }
        } finally { copy.fill(0) }
        return memo.copy(phase = MemoPhase.Ready)
    }
}
