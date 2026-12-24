package com.hqbot.android

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.colorspace.ColorSpaces
import androidx.compose.ui.graphics.toArgb
import kotlin.math.*

/** The smaller mask has separately authored 15×15 eyes so a tiny mark stays legible. */
internal class MatrixMask(data: org.json.JSONObject, glance: org.json.JSONArray?, val small: Boolean) {
    private val rows = data.getJSONArray(if (small) "small" else "large")
    val size = rows.length()
    private val eyes = data.getJSONArray("eyes")
    private val x = glance?.getInt(0) ?: 1
    private val y = glance?.getInt(1) ?: 0
    private val height = glance?.getInt(2) ?: 4
    private val top = if (small) eyes.getInt(2) - 1 + min(y, 0)
        else ((eyes.getInt(2) + .5) * 4 / 3).roundToInt() + 2 - height + y
    private val range = top until top + if (small) max(1, height - 1) else height
    private fun eye(side: Int): IntRange {
        val anchor = eyes.getInt(side)
        val start = if (small) anchor + min(x, 1) - (1 - side) else floor((anchor + .5) * 4 / 3).toInt() + x
        return start until start + if (small) 2 else 1
    }
    private val left = eye(0)
    private val right = eye(1)
    fun lit(x: Int, y: Int) = rows.getInt(y) and (1 shl (size - x - 1)) != 0
    fun slit(x: Int, y: Int) = y in range && (x in left || x in right)
}

private fun smooth(lo: Float, hi: Float, value: Float): Float {
    val t = ((value - lo) / (hi - lo)).coerceIn(0f, 1f)
    return t * t * (3f - 2f * t)
}

// Interpolate the LEDs in the same perceptual space as MatrixHeadRenderer on iOS.
private data class Lab(val l: Float, val a: Float = 0f, val b: Float = 0f) {
    fun mix(to: Lab, by: Float) = Lab(l + (to.l - l) * by, a + (to.a - a) * by, b + (to.b - b) * by)
    fun argb() = Color(l, a, b, 1f, ColorSpaces.Oklab).convert(ColorSpaces.Srgb).toArgb()
}

private class LedPalette(raw: Int, ink: Boolean, dark: Boolean) {
    val lit: Lab
    val hot: Lab
    private val unlit: Lab
    private val shade: Lab
    val hole: Int?
    init {
        if (ink) {
            lit = Lab(if (dark) .94f else .25f)
            hot = Lab(if (dark) 1f else .36f)
            unlit = Lab(if (dark) .5f else .8f)
            shade = Lab(if (dark) .38f else .88f)
            hole = null
        } else {
            val base = Color(raw).convert(ColorSpaces.Oklab)
            val chroma = hypot(base.green, base.blue)
            val scale = if (chroma > .02f) max(.11f, chroma) / chroma else 1f
            val l = if (dark) base.red.coerceIn(.68f, .8f) else base.red.coerceIn(.55f, .64f)
            lit = Lab(l, base.green * scale, base.blue * scale)
            hot = Lab(min(.97f, lit.l + if (dark) .15f else .1f), lit.a * .62f, lit.b * .62f)
            unlit = Lab(if (dark) .56f else .72f, lit.a * .14f, lit.b * .14f)
            shade = Lab(if (dark) .44f else .78f, lit.a * .06f, lit.b * .06f)
            hole = if (dark) null else Lab(.24f, lit.a * .18f, lit.b * .18f).argb()
        }
    }
    fun lamp(amount: Float, highlight: Float): Int {
        val gray = shade.mix(unlit, smooth(0f, .5f, amount))
        return gray.mix(lit.mix(hot, highlight * .8f), smooth(.1f, 1f, amount)).argb()
    }
}

internal class MatrixPainter(data: ShapeFaces, head: Portrait, dark: Boolean, size: Float, activity: String) : FacePainter {
    private data class Lamp(val x: Float, val y: Float, val radius: Float, val color: Int)
    private val brush = Paint(Paint.ANTI_ALIAS_FLAG)
    private val mask = MatrixMask(data.masks.getJSONObject(head.form), data.glances.optJSONArray(activity), size < 30f)
    private val grid = mask.size
    private val lamps: List<Lamp>
    private val halo: Paint?

    init {
        val ink = head.tone == "ink"
        val tones = LedPalette(data.tone(head.tone, "accent"), ink, dark)
        val fill = if (mask.small) .86f else .74f + .16f * smooth(0f, 22f, 44f - size / grid * 15f)
        val cells = buildList {
            for (y in 0 until grid) for (x in 0 until grid) if (mask.lit(x, y)) add(x to y)
        }
        val left = cells.minOf { it.first }
        val top = cells.minOf { it.second }
        val w = (cells.maxOf { it.first } + 1 - left) / 2f
        val h = (cells.maxOf { it.second } + 1 - top) / 2f
        lamps = cells.mapNotNull { (col, row) ->
            val x = col + .5f
            val y = row + .5f
            val u = (x - left - w) / w
            val v = (y - top - h) / h
            val shadow = .6f * v - .38f * u + .38f * (u * u + v * v)
            val brightness = 1f - smooth(.25f, 1.25f, shadow)
            val hot = 1f - smooth(0f, .62f, hypot(u - .32f, v + .5f))
            val eye = mask.slit(col, row)
            val color = if (eye) tones.hole ?: return@mapNotNull null
                else tones.lamp(if (mask.small) .8f + .2f * brightness else brightness, hot)
            val fraction = if (eye || mask.small) fill else fill * (.8f + .2f * smooth(0f, .6f, brightness))
            Lamp(x, y, fraction / 2, color)
        }
        halo = if (dark) light(RadialGradient(grid * .55f, grid * .45f, grid * .45f, tones.lit.argb(),
            transparent(tones.lit.argb()), Shader.TileMode.CLAMP)).apply { alpha = if (ink) 31 else 51 } else null
    }

    override fun render(canvas: Canvas, width: Float, height: Float, pose: FacePose?) = with(canvas) {
        val before = save()
        scale(width / 1024f, height / 1024f)
        faceMotion(pose)
        scale(1024f / grid, 1024f / grid)
        if (halo != null) drawCircle(grid * .55f, grid * .45f, grid * .45f, halo)
        for (lamp in lamps) {
            brush.color = lamp.color
            drawCircle(lamp.x, lamp.y, lamp.radius, brush)
        }
        restoreToCount(before)
    }
}
