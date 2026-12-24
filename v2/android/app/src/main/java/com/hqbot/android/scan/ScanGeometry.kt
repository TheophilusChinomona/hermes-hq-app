package com.hqbot.android.scan

import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal data class ScanSize(val width: Int, val height: Int) {
    val shortSide get() = min(width, height)
    val longSide get() = max(width, height)
    val usable get() = shortSide in 1..1080 && longSide <= 1920
}

// The preview and the Y plane must have the same field of view. Prefer a
// detailed square without requesting a still-photo resolution on every frame.
internal fun scanStream(previews: List<ScanSize>, images: List<ScanSize>): ScanSize? =
    images.filter { it.usable && it in previews }.maxWithOrNull(
        compareBy<ScanSize> { min(it.shortSide, 960) }.thenBy { -it.longSide }
    )

internal data class ScanPoint(val x: Float, val y: Float) {
    companion object { val Center = ScanPoint(.5f, .5f) }
}

internal data class FocusBox(val x: Int, val y: Int, val side: Int)

/**
 * Camera2 gives TextureView the sensor's natural orientation. Undo the stretch
 * to a square, then turn the view about its center by -display degrees. YUV
 * stays in sensor coordinates. QR finder patterns work in all four orientations.
 */
internal class ScanTransform(private val stream: ScanSize, sensor: Int, val display: Int) {
    private val turn = (sensor - display + 360) % 360
    private val landscape = sensor % 180 == 0
    val scaleX = (if (landscape) stream.width else stream.height) / stream.shortSide.toFloat()
    val scaleY = (if (landscape) stream.height else stream.width) / stream.shortSide.toFloat()

    init {
        require(stream.usable && sensor in 0..270 && display in 0..270 && sensor % 90 == 0 && display % 90 == 0)
    }

    fun sensorPoint(tap: ScanPoint): ScanPoint {
        val u = tap.x.coerceIn(0f, 1f)
        val v = tap.y.coerceIn(0f, 1f)
        return when (turn) {
            90 -> ScanPoint(v, 1f - u)
            180 -> ScanPoint(1f - u, 1f - v)
            270 -> ScanPoint(1f - v, u)
            else -> ScanPoint(u, v)
        }
    }

    // The sensor is center-cropped to the stream aspect, then to our square.
    fun meter(tap: ScanPoint, left: Int, top: Int, width: Int, height: Int): FocusBox {
        require(width > 0 && height > 0)
        val point = sensorPoint(tap)
        val span = min(width.toFloat() / stream.width, height.toFloat() / stream.height) * stream.shortSide
        val side = (span / 6).roundToInt().coerceIn(1, min(width, height))
        val x = ((width - side) / 2f + (point.x - .5f) * span).roundToInt()
        val y = ((height - side) / 2f + (point.y - .5f) * span).roundToInt()
        return FocusBox(left + x.coerceIn(0, width - side), top + y.coerceIn(0, height - side), side)
    }
}

/** Copy only the visible square. No Image or camera-owned buffer escapes the callback. */
internal fun finderLuma(
    plane: ByteBuffer, rowStride: Int, pixelStride: Int, size: ScanSize, left: Int = 0, top: Int = 0
): ByteArray {
    require(size.usable && rowStride > 0 && pixelStride > 0 && left >= 0 && top >= 0)
    val side = size.shortSide
    val x = left.toLong() + (size.width - side) / 2
    val y = top.toLong() + (size.height - side) / 2
    require((x + side - 1) * pixelStride < rowStride)
    val source = plane.duplicate()
    val first = source.position().toLong() + y * rowStride + x * pixelStride
    require(first + (side - 1L) * rowStride + (side - 1L) * pixelStride < source.limit())
    val luma = ByteArray(side * side)
    for (row in 0 until side) {
        val offset = first.toInt() + row * rowStride
        if (pixelStride == 1) {
            source.position(offset)
            source.get(luma, row * side, side)
        } else {
            for (column in 0 until side) luma[row * side + column] = source.get(offset + column * pixelStride)
        }
    }
    return luma
}

/** One decode in flight. The reader still drains intervening frames. */
internal class FramePacer {
    private var busy = false
    private var next = 0L

    fun acquire(nowMillis: Long): Boolean {
        if (busy || nowMillis < next) return false
        next = nowMillis + 240L
        busy = true
        return true
    }

    fun complete() { busy = false }
}
