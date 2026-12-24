package com.hqbot.android

import com.hqbot.android.gallery.FileKind
import com.hqbot.android.gallery.inspectAttachment

internal fun MediaPointer.available(rows: List<Bubble>, files: List<Picked>): Boolean =
    if (local != null) local in files
    else message != null && rows.firstOrNull { it.key == message }?.media?.getOrNull(slot) == item

internal fun messageAttachment(
    chatKey: String, rows: List<Bubble>, item: ChatMedia, message: String? = null, slot: Int = -1,
): MediaPointer? {
    // The inspector and the memo player pass the original item. Prefer its identity
    // before falling back to an unambiguous match in a refreshed snapshot.
    val row = if (message != null) rows.firstOrNull { it.key == message }
    else rows.firstOrNull { bubble -> bubble.media.any { it === item } }
        ?: rows.singleOrNull { item in it.media }
    if (row == null) return null
    val position = if (slot >= 0) slot else row.media.indexOfFirst { it === item }.takeIf { it >= 0 }
        ?: row.media.indexOf(item)
    if (row.media.getOrNull(position) != item) return null
    return MediaPointer(chatKey, item, message = row.key, slot = position)
}

internal data class PhotoSequence(val photos: List<MediaPointer>, val index: Int) {
    fun neighbor(delta: Int) = if (delta == 1 || delta == -1) photos.getOrNull(index + delta) else null
}

private fun ChatMedia.photo() = !folder && website.isEmpty() &&
    inspectAttachment(name, mime, null).kind == FileKind.Photo

/** Only materialize descriptors. Each selected page loads one file through the original chat. */
internal fun MediaPointer.sequence(rows: List<Bubble>, files: List<Picked>): PhotoSequence? {
    if (!item.photo() || !available(rows, files)) return null
    val photos = if (local != null) files.mapNotNull { file ->
        val candidate = ChatMedia(file.name, file.mime)
        if (candidate.photo()) MediaPointer(chatKey, candidate, file) else null
    } else rows.first { it.key == message }.media.mapIndexedNotNull { i, candidate ->
        if (candidate.photo()) MediaPointer(chatKey, candidate, message = message, slot = i) else null
    }
    if (photos.size < 2) return null
    val index = photos.indexOf(this)
    return if (index < 0) null else PhotoSequence(photos, index)
}
