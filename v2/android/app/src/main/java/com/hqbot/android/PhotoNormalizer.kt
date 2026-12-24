package com.hqbot.android

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import java.io.BufferedInputStream
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

private const val PHOTO_EDGE = 3072
private val rasterFormats = setOf("image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp", "image/bmp",
    "image/heic", "image/heif", "image/avif", "image/x-adobe-dng", "image/tiff")

/** Animated GIFs are the one case where the original container is sent. Inspect GIF blocks instead of
 * counting marker bytes inside compressed pixels. No image data or extension text is retained here. */
internal fun animatedGif(input: InputStream): Boolean {
    fun byte() = input.read().takeIf { it >= 0 } ?: throw EOFException()
    fun skipExact(count: Int) {
        var remaining = count.toLong()
        while (remaining > 0) {
            val n = input.skip(remaining)
            if (n <= 0L) { byte(); remaining-- } else remaining -= n
        }
    }
    fun palette(flags: Int) {
        if ((flags and 128) != 0) skipExact(3 shl ((flags and 7) + 1))
    }
    fun blocks() {
        while (true) {
            val length = byte()
            if (length == 0) return
            skipExact(length)
        }
    }
    val header = ByteArray(6) { byte().toByte() }.toString(Charsets.US_ASCII)
    if (header != "GIF87a" && header != "GIF89a") return false
    skipExact(4)
    val flags = byte()
    skipExact(2)
    palette(flags)
    var frames = 0
    while (true) when (byte()) {
        0x21 -> { byte(); blocks() }
        0x2c -> {
            skipExact(8)
            palette(byte())
            byte()
            blocks()
            if (++frames >= 2) return true
        }
        0x3b -> return false
        else -> throw GatewayError("Choose a readable GIF.")
    }
}

private class PhotoBytes(private val limit: Int) : ByteArrayOutputStream() {
    private fun available(size: Int) {
        if (size > limit - count) throw GatewayError("This photo exceeds the attachment limit.")
    }
    override fun write(b: Int) { available(1); super.write(b) }
    override fun write(buffer: ByteArray, offset: Int, length: Int) {
        available(length)
        super.write(buffer, offset, length)
    }
    fun stream() = ByteArrayInputStream(buf, 0, count)
}

private suspend fun Bitmap.transparent(): Boolean {
    if (!hasAlpha()) return false
    val row = IntArray(width)
    for (y in 0 until height) {
        if (y % 32 == 0) currentCoroutineContext().ensureActive()
        getPixels(row, 0, width, 0, y, width, 1)
        if (row.any { (it ushr 24) != 255 }) return true
    }
    return false
}

/** Called on the attachment IO dispatcher for Android picker, camera and share imports. Re-encode
 * source pixels with no metadata and no change to the user's original. In-app exports retain bytes. */
internal suspend fun normalizePhoto(name: String, mime: String, limit: Int, edge: Int = PHOTO_EDGE, open: () -> InputStream): AttachmentSource? {
    require(edge in 128..PHOTO_EDGE)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    open().use { BitmapFactory.decodeStream(it, null, bounds) }
    val type = bounds.outMimeType.orEmpty()
    if (type.isEmpty() || bounds.outWidth <= 0 || bounds.outHeight <= 0) {
        if (mime.lowercase() in rasterFormats) throw GatewayError("This device couldn’t read the photo. Choose a JPEG or PNG.")
        return null
    }
    if (type == "image/gif" && open().use { animatedGif(BufferedInputStream(it)) }) return null
    val longest = maxOf(bounds.outWidth, bounds.outHeight)
    if (longest > 131072) throw GatewayError("Choose a smaller photo.")
    val orientation = try {
        open().use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1) }
    } catch (_: java.io.IOException) { 1 }
    currentCoroutineContext().ensureActive()
    val options = BitmapFactory.Options().apply {
        inSampleSize = 1
        while (longest / inSampleSize >= edge * 2 ||
            (bounds.outWidth.toLong() * bounds.outHeight) / (inSampleSize * inSampleSize) > 16_777_216L) {
            inSampleSize *= 2
        }
        inPreferredConfig = Bitmap.Config.ARGB_8888
        if (longest / inSampleSize > edge) {
            inScaled = true
            inDensity = longest / inSampleSize
            inTargetDensity = edge
        }
    }
    val bitmap = open().use { BitmapFactory.decodeStream(it, null, options) }
        ?: throw GatewayError("This photo couldn’t be prepared.")
    var output: Bitmap? = null
    try {
        currentCoroutineContext().ensureActive()
        val scale = minOf(1f, edge.toFloat() / maxOf(bitmap.width, bitmap.height))
        val transform = Matrix().apply {
            if (orientation in setOf(2, 4, 5, 7)) postScale(-1f, 1f)
            postRotate(when (orientation) { 3, 4 -> 180f; 6, 7 -> 90f; 5, 8 -> -90f; else -> 0f })
            postScale(scale, scale)
        }
        val image = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, transform, true)
        output = image
        if (bitmap !== image) bitmap.recycle()
        val png = image.transparent()
        val bytes = PhotoBytes(limit)
        if (!image.compress(if (png) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, 85, bytes) || bytes.size() == 0)
            throw GatewayError("The prepared photo is too large. Try another image.")
        val stem = sanitizePickName(name).substringBeforeLast('.').take(145).ifBlank { "Photo" }
        currentCoroutineContext().ensureActive()
        return AttachmentSource(stem + if (png) ".png" else ".jpg", if (png) "image/png" else "image/jpeg") { bytes.stream() }
    } finally {
        if (bitmap !== output && !bitmap.isRecycled) bitmap.recycle()
        output?.recycle()
    }
}
