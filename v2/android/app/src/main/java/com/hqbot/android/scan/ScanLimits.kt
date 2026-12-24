package com.hqbot.android.scan

import java.io.InputStream

internal const val PHOTO_BYTE_LIMIT = 12 * 1024 * 1024

internal fun boundedPixels(width: Int, height: Int): Boolean =
    width in 1..2048 && height in 1..2048 && width.toLong() * height <= 3_145_728L

/** Reject bad bounds before allocating pixels. Round up when estimating the decoded dimensions. */
internal fun photoSample(width: Int, height: Int): Int? {
    if (width !in 1..16_384 || height !in 1..16_384 || width.toLong() * height > 64_000_000L) return null
    var sample = 1
    while (!boundedPixels((width + sample - 1) / sample, (height + sample - 1) / sample)) sample *= 2
    return sample
}

/** Read once. The header and pixels must come from the same bounded selection. */
internal fun <T> withPhotoBytes(
    stream: InputStream,
    length: Long,
    checkActive: () -> Unit,
    decode: (ByteArray, Int) -> T
): T {
    require(length == -1L || length in 1L..PHOTO_BYTE_LIMIT.toLong())
    checkActive()
    val bytes = ByteArray(if (length == -1L) PHOTO_BYTE_LIMIT else length.toInt())
    try {
        var count = 0
        while (count < bytes.size) {
            checkActive()
            val read = stream.read(bytes, count, minOf(64 * 1024, bytes.size - count))
            if (read < 0) break
            require(read > 0)
            count += read
        }
        checkActive()
        require(count > 0 && (count < bytes.size || stream.read() == -1))
        require(length == -1L || count == bytes.size)
        return decode(bytes, count)
    } finally {
        bytes.fill(0)
    }
}
