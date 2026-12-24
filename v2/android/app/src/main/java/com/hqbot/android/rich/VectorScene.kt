package com.hqbot.android.rich

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** Device-independent coordinates. A scene is shared by the transcript, zoom viewer and PNG export. */
internal enum class Ink { Text, Muted, Paper, Panel, Border, Accent, Tint, Plot }
internal enum class Face { Body, Emphasis, Serif, Variable, BoldSerif, BoldVariable, Mono, Script, DoubleStruck, Fraktur }
internal fun interface LetterWidths {
    fun width(text: String, size: Float, face: Face): Float
}
internal data class Point(val x: Float, val y: Float)
internal data class Frame(val left: Float, val top: Float, val right: Float, val bottom: Float) {
    val width get() = right - left
    val height get() = bottom - top
    val cx get() = (left + right) / 2
    val cy get() = (top + bottom) / 2
    fun inset(dx: Float, dy: Float = dx) = Frame(left + dx, top + dy, right - dx, bottom - dy)
}

internal sealed interface VectorOp {
    data class Group(val dx: Float, val dy: Float, val children: List<VectorOp>) : VectorOp
    data class Letters(
        val text: String, val x: Float, val baseline: Float, val size: Float,
        val face: Face = Face.Body, val ink: Ink = Ink.Text,
    ) : VectorOp
    data class Path(
        val points: List<Point>, val line: Ink = Ink.Text, val width: Float = 1.5f,
        val fill: Ink? = null, val dashed: Boolean = false, val cubic: Boolean = false,
    ) : VectorOp
    data class Rect(
        val box: Frame, val radius: Float = 0f, val fill: Ink? = null, val line: Ink? = null,
        val width: Float = 1.5f, val paletteIndex: Int = 0, val dashed: Boolean = false,
    ) : VectorOp
    data class Oval(
        val box: Frame, val fill: Ink? = null, val line: Ink? = null, val width: Float = 1.5f,
    ) : VectorOp
    data class Slice(val box: Frame, val start: Float, val sweep: Float, val index: Int) : VectorOp
}

internal data class VectorScene(
    val width: Float, val height: Float, val ops: List<VectorOp>, val baseline: Float = height / 2,
) {
    init {
        require(width > 0 && height > 0 && width.isFinite() && height.isFinite())
        require(baseline.isFinite())
    }
}

internal fun line(x: Float, y: Float, x2: Float, y2: Float, ink: Ink = Ink.Text,
                  stroke: Float = 1.5f, dashed: Boolean = false) =
    VectorOp.Path(listOf(Point(x, y), Point(x2, y2)), ink, stroke, dashed = dashed)

internal fun curve(x: Float, y: Float, a: Float, b: Float, c: Float, d: Float, endX: Float, endY: Float,
                   ink: Ink = Ink.Text, stroke: Float = 1.5f, dashed: Boolean = false) =
    VectorOp.Path(listOf(Point(x, y), Point(a, b), Point(c, d), Point(endX, endY)), ink, stroke, dashed = dashed, cubic = true)

/** Zoom is relative to the fitted scene. Pan is in viewport pixels, never content coordinates. */
internal data class Lens(val zoom: Float = 1f, val dx: Float = 0f, val dy: Float = 0f)

internal class SceneViewport(
    val width: Float, val height: Float, private val scene: VectorScene, natural: Float,
) {
    val fit = minOf(width.coerceAtLeast(1f) / scene.width, height.coerceAtLeast(1f) / scene.height, natural)
        .coerceAtLeast(.00001f)
    val maxZoom = max(5f, 2.5f * natural / fit)
    fun clamp(lens: Lens): Lens {
        if (!lens.zoom.isFinite() || !lens.dx.isFinite() || !lens.dy.isFinite()) return Lens()
        val zoom = lens.zoom.coerceIn(.5f, maxZoom)
        val x = max(0f, (scene.width * fit * zoom - width) / 2)
        val y = max(0f, (scene.height * fit * zoom - height) / 2)
        return Lens(zoom, lens.dx.coerceIn(-x, x), lens.dy.coerceIn(-y, y))
    }

    fun change(
        lens: Lens, factor: Float = 1f, x: Float = width / 2, y: Float = height / 2,
        panX: Float = 0f, panY: Float = 0f,
    ): Lens {
        val old = clamp(lens)
        if (!factor.isFinite() || factor <= 0f) return old
        val zoom = (old.zoom * factor).coerceIn(.5f, maxZoom)
        val ratio = zoom / old.zoom
        return clamp(Lens(zoom, old.dx * ratio + (x - width / 2) * (1 - ratio) + panX,
            old.dy * ratio + (y - height / 2) * (1 - ratio) + panY))
    }

    fun step(lens: Lens, inwards: Boolean): Lens {
        val z = clamp(lens).zoom
        val step = if (z < 2f || (!inwards && z <= 2f)) .25f else z * if (inwards) .5f else 1f / 3f
        return change(lens, (z + if (inwards) step else -step) / z)
    }

    fun toggle(lens: Lens, x: Float, y: Float): Lens {
        if (abs(lens.zoom - 1f) > .01f) return Lens()
        return change(lens, max(2f, maxZoom / 2.5f), x, y)
    }

    fun bounds(lens: Lens): Frame {
        val limited = clamp(lens)
        val w = scene.width * fit * limited.zoom
        val h = scene.height * fit * limited.zoom
        val x = (width - w) / 2 + limited.dx
        val y = (height - h) / 2 + limited.dy
        return Frame(x, y, x + w, y + h)
    }
}

/** A pixel budget is independent of zoom and bounds both a wide chain and a near-square chart. */
internal fun pngScale(scene: VectorScene): Float =
    min(3f, min(4096f / max(scene.width, scene.height), kotlin.math.sqrt(4_000_000f / (scene.width * scene.height))))
