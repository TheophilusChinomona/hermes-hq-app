package com.hqbot.android.stepshots

import kotlin.math.max
import kotlin.math.min

internal const val MAX_ZOOM = 5f

/** Pixel translations about the center of an aspect-fit image. */
internal data class StepZoom(val scale: Float = 1f, val x: Float = 0f, val y: Float = 0f)

internal class StepFrame(val width: Int, val height: Int, pixelsWide: Int, pixelsHigh: Int) {
    private val fit = min(width.toFloat() / pixelsWide, height.toFloat() / pixelsHigh)
    private val pictureWidth = pixelsWide * fit
    private val pictureHeight = pixelsHigh * fit

    fun move(
        at: StepZoom,
        scale: Float = at.scale,
        focusX: Float = width / 2f,
        focusY: Float = height / 2f,
        dx: Float = 0f,
        dy: Float = 0f,
    ): StepZoom {
        if (width <= 0 || height <= 0 || !scale.isFinite() || !focusX.isFinite() ||
            !focusY.isFinite() || !dx.isFinite() || !dy.isFinite()) return at
        val next = scale.coerceIn(1f, MAX_ZOOM)
        if (next == 1f) return StepZoom()
        val ratio = next / at.scale
        fun axis(center: Float, shift: Float, focal: Float, drag: Float, size: Float): Float {
            val limit = max(0f, next * size / 2 - center)
            if (limit == 0f) return 0f
            return (shift * ratio + (focal - center) * (1 - ratio) + drag).coerceIn(-limit, limit)
        }
        return StepZoom(next, axis(width / 2f, at.x, focusX, dx, pictureWidth),
            axis(height / 2f, at.y, focusY, dy, pictureHeight))
    }
}
