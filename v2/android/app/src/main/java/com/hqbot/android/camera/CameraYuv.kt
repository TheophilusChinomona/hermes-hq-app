package com.hqbot.android.camera

import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.YuvImage
import android.media.Image
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

/** Copy the active span only. Some devices omit row padding after the last pixel. */
internal class StillPlane private constructor(
    private val bytes: ByteArray,
    private val rowStride: Int,
    private val pixelStride: Int,
    val width: Int,
    val height: Int,
) {
    companion object {
        fun read(source: ByteBuffer, rowStride: Int, pixelStride: Int, width: Int, height: Int): StillPlane {
            require(FrameSize(width, height).boundedPreview && pixelStride in 1..2)
            val used = (width - 1) * pixelStride + 1
            require(rowStride in used..8192)
            val count = rowStride * (height - 1) + used
            require(count <= source.remaining())
            return StillPlane(ByteArray(count).also { source.duplicate().get(it) }, rowStride, pixelStride, width, height)
        }
    }

    fun clear() = bytes.fill(0)

    fun writeTo(result: ByteArray, offset: Int, step: Int, degrees: Int) {
        val start = when (degrees) {
            0 -> 0
            90 -> height - 1
            180 -> width * height - 1
            270 -> (width - 1) * height
            else -> error("Expected a quarter turn")
        }
        val across = when (degrees) { 0 -> 1; 90 -> height; 180 -> -1; else -> -height }
        val down = when (degrees) { 0 -> width; 90 -> -1; 180 -> -width; else -> 1 }
        for (y in 0 until height) {
            var read = y * rowStride
            var write = offset + (start + down * y) * step
            repeat(width) {
                result[write] = bytes[read]
                read += pixelStride
                write += step * across
            }
        }
    }
}

/** Android exposes Y, U, V planes. Its JPEG encoder takes NV21 (Y followed by VU).
 * Rotate the samples consistently so no EXIF marker or second JPEG encoding is needed. */
internal class YuvStill(private val y: StillPlane, private val u: StillPlane, private val v: StillPlane,
                        private val degrees: Int) {
    init {
        require(degrees in setOf(0, 90, 180, 270))
        require(listOf(u, v).all { it.width * 2 == y.width && it.height * 2 == y.height })
    }

    val width = if (degrees % 180 == 0) y.width else y.height
    val height = if (degrees % 180 == 0) y.height else y.width

    fun pixels(): ByteArray {
        val area = width * height
        return ByteArray(area + area / 2).also {
            y.writeTo(it, 0, 1, degrees)
            v.writeTo(it, area, 2, degrees)
            u.writeTo(it, area + 1, 2, degrees)
        }
    }

    fun jpeg(): ByteArray {
        val stream = object : ByteArrayOutputStream() { fun erase() = buf.fill(0) }
        val input = pixels()
        try {
            val photo = YuvImage(input, ImageFormat.NV21, width, height, null)
            check(photo.compressToJpeg(Rect(0, 0, width, height), 90, stream))
            check(stream.size() in 5..MAX_JPEG_BYTES)
            return stream.toByteArray()
        } finally {
            input.fill(0)
            stream.erase()
        }
    }

    fun clear() {
        y.clear()
        u.clear()
        v.clear()
    }

    companion object {
        fun read(image: Image, degrees: Int): YuvStill {
            require(image.format == ImageFormat.YUV_420_888 && image.planes.size == 3)
            require(image.cropRect == Rect(0, 0, image.width, image.height))
            val planes = mutableListOf<StillPlane>()
            try {
                image.planes.forEachIndexed { index, plane ->
                    val scale = if (index == 0) 1 else 2
                    planes += StillPlane.read(plane.buffer, plane.rowStride, plane.pixelStride,
                        image.width / scale, image.height / scale)
                }
                return YuvStill(planes[0], planes[1], planes[2], degrees).also { planes.clear() }
            } finally {
                planes.forEach { it.clear() }
            }
        }
    }
}
