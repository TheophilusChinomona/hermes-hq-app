package com.hqbot.android

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import java.util.Base64
import java.nio.ByteBuffer

// Match BotPicture's upper bound and skip PNG copies of generated faces.
internal fun String.portraitData(allowGif: Boolean = false): Boolean {
    if (length !in 24..2_666_690) return false
    val type = take(32).substringBefore(',')
    return (type in setOf("data:image/jpeg;base64", "data:image/png;base64", "data:image/webp;base64") ||
        allowGif && type == "data:image/gif;base64") && getOrNull(type.length) == ','
}

internal fun mirrorPortrait(data: String): Boolean {
    val start = data.indexOf(',') + 1
    if (!data.startsWith("iVBORw0KGgo", start) || data.length < start + 32) return false
    return try {
        val header = ByteBuffer.wrap(Base64.getDecoder().decode(data.substring(start, start + 32)))
        val width = header.getInt(16)
        (width == 160 || width == 288) && width == header.getInt(20)
    } catch (_: IllegalArgumentException) { false }
}

private fun readPortrait(bytes: ByteArray, limit: Int): Bitmap? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    if (options.outWidth !in 1..32768 || options.outHeight !in 1..32768) return null
    options.inJustDecodeBounds = false
    while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize.coerceAtLeast(1) > limit)
        options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
}

internal fun decodePortrait(data: String): Bitmap? = try {
    if (!data.portraitData(true)) null else readPortrait(Base64.getDecoder().decode(data.substringAfter(',')), 512)
} catch (_: Exception) { null }

internal fun portraitForEditing(bytes: ByteArray): FramedPortrait {
    val source = readPortrait(bytes, 1536) ?: throw GatewayError("Choose a smaller, readable photo.")
    val orientation = try {
        ExifInterface(bytes.inputStream()).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)
    } catch (_: Exception) { 1 }
    val transform = Matrix().apply {
        if (orientation in setOf(2, 4, 5, 7)) postScale(-1f, 1f)
        postRotate(when (orientation) { 3, 4 -> 180f; 6, 7 -> 90f; 5, 8 -> -90f; else -> 0f })
    }
    val upright = Bitmap.createBitmap(source, 0, 0, source.width, source.height, transform, true)
    if (upright !== source) source.recycle()
    return FramedPortrait(upright)
}
