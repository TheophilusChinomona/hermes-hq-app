package com.hqbot.android

import kotlin.math.abs

/** All coordinates are measured from the middle of the square, in multiples of its size.
 * At 1× the shorter edge fills it. At the lowest zoom the whole picture fits. */
internal data class FramePlacement(val zoom: Float = 1f, val x: Float = 0f, val y: Float = 0f) {
    fun bounded(photo: FramePhoto): FramePlacement {
        val next = copy(zoom = photo.zoom(zoom))
        val horizontal = abs(photo.width * next.zoom - 1) / 2
        val vertical = abs(photo.height * next.zoom - 1) / 2
        return next.copy(x = x.clean().coerceIn(-horizontal, horizontal), y = y.clean().coerceIn(-vertical, vertical))
    }

    fun move(photo: FramePhoto, dx: Float, dy: Float) = copy(x = x + dx, y = y + dy).bounded(photo)

    fun resize(photo: FramePhoto, scale: Float, fx: Float = 0f, fy: Float = 0f): FramePlacement {
        val next = photo.zoom(scale)
        val ratio = if (zoom > 0) next / zoom else 1f
        return FramePlacement(next, fx + (x - fx) * ratio, fy + (y - fy) * ratio).bounded(photo)
    }

    fun gaps() = zoom < 1f - 1e-6f

    private fun Float.clean() = if (isFinite()) this else 0f
}

internal class FramePhoto(w: Int, h: Int) {
    private val short = minOf(w, h).coerceAtLeast(1).toFloat()
    val width = w.coerceAtLeast(0) / short
    val height = h.coerceAtLeast(0) / short
    val fit = if (w <= 0 || h <= 0) 1f else short / maxOf(w, h)
    val maxZoom = 5f

    fun zoom(value: Float) = if (value.isFinite()) value.coerceIn(fit, maxZoom) else 1f
}
