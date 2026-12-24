package com.hqbot.android.camera

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal const val MAX_JPEG_BYTES = 8 * 1024 * 1024
internal const val REVIEW_EDGE = 1536

internal enum class Flash(val wire: String, val title: String) {
    Auto("auto", "Auto"), On("on", "On"), Off("off", "Off");

    fun next(available: List<Flash>): Flash {
        val index = available.indexOf(this)
        return if (available.isEmpty()) Off else available[(index + 1) % available.size]
    }

    companion object {
        fun parse(value: String) = entries.firstOrNull { it.wire == value } ?: Auto
    }
}

internal class Zoom private constructor(val min: Float, val max: Float) {
    val adjustable get() = max > min

    fun clamp(value: Float): Float = if (value.isFinite()) value.coerceIn(min, max) else 1f

    companion object {
        fun range(lower: Float, upper: Float): Zoom {
            val min = lower.takeIf { it.isFinite() && it > 0f && it <= 1f } ?: 1f
            val max = upper.takeIf { it.isFinite() && it >= 1f } ?: 1f
            return Zoom(min, max.coerceAtMost(8f))
        }
    }
}

internal data class Lens(
    val front: Boolean,
    val canSwitch: Boolean,
    val flashes: List<Flash>,
    val zoom: Zoom,
    val focus: Boolean,
    val exposure: Boolean
) {
    // An unsupported preference never enables the flash or overwrites the user's choice.
    fun effectiveFlash(requested: Flash) = if (requested in flashes) requested else Flash.Off

    companion object {
        fun demo(front: Boolean) = Lens(
            front, true, if (front) listOf(Flash.Off) else Flash.entries,
            if (front) Zoom.range(1f, 2f) else Zoom.range(0.5f, 8f), true, true
        )
    }
}

internal data class FrameSize(val width: Int, val height: Int) {
    val area get() = width.toLong() * height
    val aspect get() = width.toDouble() / height
    val longEdge get() = max(width, height)
    val valid get() = width > 0 && height > 0
    val boundedPhoto get() = valid && longEdge <= 3072 && area <= 6_500_000L
    val boundedPreview get() = valid && longEdge <= 1920 && min(width, height) <= 1080

    fun reviewSample(): Int {
        require(boundedPhoto)
        var sample = 1
        while (longEdge > REVIEW_EDGE * sample) sample *= 2
        return sample
    }
}

internal data class Streams(val photo: FrameSize, val preview: FrameSize)

/** Prefer a matched pair so the photograph doesn't change field of view at the shutter. */
internal fun chooseStreams(photos: List<FrameSize>, previews: List<FrameSize>): Streams? {
    val bounded = previews.filter { it.boundedPreview }
    if (bounded.isEmpty()) return null
    val stills = photos.filter { it.boundedPhoto }.sortedByDescending { it.area }
    for (photo in stills) {
        val match = bounded.filter { abs(it.aspect - photo.aspect) < 0.015 }.maxByOrNull { it.area }
        if (match != null) return Streams(photo, match)
    }
    val photo = stills.firstOrNull() ?: return null
    val closest = bounded.minWithOrNull(
        compareBy<FrameSize> { abs(it.aspect - photo.aspect) }.thenByDescending { it.area }
    ) ?: return null
    return Streams(photo, closest)
}

internal fun looksLikeJpeg(data: ByteArray) =
    data.size in 5..MAX_JPEG_BYTES && data[0] == 0xff.toByte() &&
        data[1] == 0xd8.toByte() && data[2] == 0xff.toByte() &&
        data[data.lastIndex - 1] == 0xff.toByte() && data.last() == 0xd9.toByte()

internal fun relativeRotation(sensor: Int, display: Int, front: Boolean): Int =
    (sensor + (if (front) display else -display) + 360) % 360

/** OrientationEventListener measures device turns in the opposite direction to Display.rotation. */
internal fun jpegRotation(sensor: Int, display: Int, device: Int, front: Boolean): Int {
    if (device !in 0..359) return relativeRotation(sensor, display, front)
    val quarterTurn = ((device + 45) / 90 * 90) % 360
    return (sensor + (if (front) -quarterTurn else quarterTurn) + 360) % 360
}

internal data class Point(val x: Float, val y: Float) {
    fun bounded() = Point(x.coerceIn(0f, 1f), y.coerceIn(0f, 1f))
    companion object { val Center = Point(.5f, .5f) }
}

internal data class SensorBox(val left: Int, val top: Int, val width: Int, val height: Int) {
    val right get() = left + width
    val bottom get() = top + height

    fun crop(factor: Float): SensorBox {
        val w = (width / factor.coerceAtLeast(1f)).roundToInt().coerceIn(1, width)
        val h = (height / factor.coerceAtLeast(1f)).roundToInt().coerceIn(1, height)
        return SensorBox(left + (width - w) / 2, top + (height - h) / 2, w, h)
    }

    /** The camera center-crops the zoom region again for the selected stream aspect. */
    fun meter(point: Point, buffer: FrameSize): SensorBox {
        val streamScale = min(width.toFloat() / buffer.width, height.toFloat() / buffer.height)
        val cx = left + width * .5f + (point.x - .5f) * buffer.width * streamScale
        val cy = top + height * .5f + (point.y - .5f) * buffer.height * streamScale
        val side = max(1, min(width, height) / 8)
        return SensorBox(
            (cx - side * .5f).roundToInt().coerceIn(left, right - side),
            (cy - side * .5f).roundToInt().coerceIn(top, bottom - side),
            side, side
        )
    }
}

/**
 * TextureView receives the sensor's natural transform (including selfie mirroring)
 * from Camera2. Undo the view's stretch, fill the viewport and rotate for the display.
 * Map taps back through the same centered crop before undoing the sensor rotation.
 */
internal class Viewfinder(
    private val buffer: FrameSize,
    private val view: FrameSize,
    sensor: Int,
    val display: Int,
    private val front: Boolean
) {
    private val turn = relativeRotation(sensor, display, front)
    private val naturalW = if (sensor % 180 == 0) buffer.width else buffer.height
    private val naturalH = if (sensor % 180 == 0) buffer.height else buffer.width
    private val displayedW = if (turn % 180 == 0) buffer.width else buffer.height
    private val displayedH = if (turn % 180 == 0) buffer.height else buffer.width
    private val fill = max(view.width.toFloat() / displayedW, view.height.toFloat() / displayedH)
    val scaleX = naturalW * fill / view.width
    val scaleY = naturalH * fill / view.height

    fun toBuffer(point: Point): Point {
        val x = (point.x - .5f) * view.width / (displayedW * fill)
        val u = .5f + if (front) -x else x
        val v = .5f + (point.y - .5f) * view.height / (displayedH * fill)
        return when (turn) {
            90 -> Point(v, 1f - u)
            180 -> Point(1f - u, 1f - v)
            270 -> Point(1f - v, u)
            else -> Point(u, v)
        }.bounded()
    }
}
