package com.hqbot.android.gallery

import android.graphics.Bitmap
import android.media.MediaDataSource
import android.media.MediaMetadataRetriever
import android.os.Build

// Deliberately provide only readAt/getSize. Neither a sender's location nor a URI is
// ever passed to a platform media parser. The backing bytes belong to the caller.
internal class AttachmentSource(data: ByteArray) : MediaDataSource() {
    @Volatile private var content: ByteArray? = data

    override fun getSize(): Long = content?.size?.toLong() ?: -1L
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int =
        content?.let { readAttachment(it, position, buffer, offset, size) } ?: -1

    override fun close() {
        content = null
    }
}

internal data class MediaDetails(
    val duration: Int,
    val video: PixelSize?,
    val poster: Bitmap?,
)

internal fun readMediaDetails(data: ByteArray, thumbnail: Boolean = false, audioOnly: Boolean = false): MediaDetails {
    require(data.size in 1..FileKind.Video.previewLimit)
    val source = AttachmentSource(data)
    val reader = MediaMetadataRetriever()
    try {
        reader.setDataSource(source)
        fun number(key: Int) = reader.extractMetadata(key)?.toIntOrNull() ?: 0
        val duration = number(MediaMetadataRetriever.METADATA_KEY_DURATION)
        require(duration in 1..MAX_MEDIA_MILLIS)
        val width = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
        val height = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
        if (reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) != "yes" &&
            width == 0 && height == 0
        ) {
            require(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == "yes")
            return MediaDetails(duration, null, null)
        }
        require(!audioOnly && mediaSizeAllowed(width, height))
        val rotation = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)
        val video = if (rotation == 90 || rotation == 270) PixelSize(height, width) else PixelSize(width, height)
        val side = if (thumbnail) TILE_SIDE else 960
        val target = requireNotNull(boundedSize(video.width, video.height, side, side * side))
        // 26 only offers unscaled frame extraction. Prefer the video glyph on those devices.
        val poster = if (Build.VERSION.SDK_INT >= 27 && (!thumbnail || width.toLong() * height <= MAX_PHOTO_PIXELS)) {
            try {
                reader.getScaledFrameAtTime(
                    0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, target.width, target.height,
                )?.takeIf { it.width in 1..side && it.height in 1..side }
            } catch (_: RuntimeException) {
                null
            }
        } else null
        return MediaDetails(duration, video, poster)
    } finally {
        try {
            reader.release()
        } finally {
            source.close()
        }
    }
}
