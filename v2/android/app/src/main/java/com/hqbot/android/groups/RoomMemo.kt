package com.hqbot.android.groups

import com.hqbot.android.ChatMemo
import com.hqbot.android.DraftMemo
import com.hqbot.android.Picked
import com.hqbot.android.StagedPath
import org.json.JSONObject

private val fileId = Regex("[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}")
internal const val CHECK_MEMO = "The upload wasn’t confirmed. Check the recording before sending."
internal const val ROOM_CHANGED = "This group changed. Check its members and record a new voice memo."

/** Local points at an encrypted attachment. Reserved is just a proposed destination.
 * Persist Uploading before the first byte leaves. Only readback can resolve a lost receipt. */
internal enum class MemoPhase { Local, Reserved, Uploading, Ready }

internal data class RoomMemo(
    val file: Picked, val roomIdentity: String, val words: String = "",
    val path: String = "", val phase: MemoPhase = MemoPhase.Local,
) {
    init {
        requireGroup(fileId.matches(file.id) && roomIdentity.matches(Regex("[0-9a-f]{64}")) &&
            DraftMemo(file.id).matches(file) && com.hqbot.android.normalizedCaption(words) == words, STORAGE_ERROR)
        requireGroup(if (phase == MemoPhase.Local) path.isEmpty() else
            roomAudioName(path) == file.name && path == path.replace('\\', '/'), STORAGE_ERROR)
    }
    override fun toString() = "RoomMemo($phase)"
    fun stored() = json("pick" to file.json(), "owner" to roomIdentity, "words" to words,
        "path" to path, "phase" to phase.name)
    fun reserve(root: String): RoomMemo {
        requireGroup(phase == MemoPhase.Local, CHANGED)
        val slot = StagedPath.make(root, file.name)
        return copy(path = slot.file, phase = MemoPhase.Reserved)
    }
    fun inRoot(root: String) = path.substringBeforeLast("/.dispatch-attachments/", "missing") ==
        root.replace('\\', '/').trimEnd('/')
    fun message(typed: String): String {
        requireGroup(phase != MemoPhase.Local, CHANGED)
        val ref = ChatMemo.reference(path, words) ?: refuse(CHANGED)
        return listOf(ref, typed.trim()).filter(String::isNotEmpty).joinToString("\n\n")
    }

    companion object {
        fun read(obj: JSONObject) = RoomMemo(Picked.parse(obj.getJSONObject("pick")), obj.str("owner"),
            obj.str("words"), obj.str("path"), MemoPhase.valueOf(obj.str("phase")))
    }
}

/** Room playback accepts only the exact staging layout shared with iPhone, iPad and desktop.
 * A chat message containing a path must never be able to open other gateway files here. */
internal fun roomAudioName(raw: String): String? {
    val path = raw.replace('\\', '/')
    if (ChatMemo.reference(raw, "") == null) return null
    val name = path.substringAfterLast('/')
    if (name !in setOf("voice-memo.m4a", "voice-memo.wav")) return null
    val folder = path.substringBeforeLast('/')
    if (!fileId.matches(folder.substringAfterLast('/'))) return null
    return name.takeIf { folder.substringBeforeLast('/').endsWith("/.dispatch-attachments") }
}

internal val Draft.message get() = memo?.message(text) ?: text.trim()
internal fun Draft.matches(value: Delivery) = memo?.phase != MemoPhase.Local && message == value.text &&
    reply == value.reply && (reply.isEmpty() || thread == value.thread)
internal val Delivery.routing get() = ChatMemo.read(text)?.typed ?: text
internal val Delivery.preview get() = ChatMemo.read(text)?.summary ?: text
internal val GroupEntry.voice get() = if (user) ChatMemo.read(text) else null
internal val GroupEntry.displayText get() = voice?.summary ?: text
internal val GroupEntry.draftText get() = voice?.copyText ?: text

internal fun GroupEntry.forPrompt(): String {
    if (!user) return text
    val parsed = voice
    if (parsed != null) return parsed.summary
    // Also drop the header of a truncated or unrecognized media directive.
    val value = text.trimStart()
    return if (value.startsWith("MEDIA:")) value.substringAfter('\n', "Voice memo").trim() else text
}
