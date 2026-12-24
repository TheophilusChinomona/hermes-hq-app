package com.hqbot.android

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** The shared orb uses broad blurred light sources. Draw the falloff with native
 * radial stops to work on old Android hardware without a bitmap per frame. */
internal class GlassOrb(data: ShapeFaces, head: Portrait, private val dark: Boolean) : TilePicture {
    private val hues = data.hues(head.tone)
    private val eyes = head.style.eyes
    private val surface = pen(hues[0])
    private val edge = Path().apply { addCircle(512f, 512f, 340f, Path.Direction.CW) }
    private val haze = gradient(512f, 512f, 480f, intArrayOf(hues[0], hues[0], transparent(hues[0])),
        0f, .52f, 1f).apply { alpha = 153 }
    private val shade = gradient(444f, 403f, 490f, intArrayOf(Color.TRANSPARENT, 0x80000000.toInt()), .62f, 1f)
    private val rim = gradient(417f, 376f, 530f, intArrayOf(clearWhite, 0x80ffffff.toInt(), 0x1affffff), .8f, .95f, 1f)
    private val white = pen(Color.WHITE)
    private val ink = pen(faceInk).apply { alpha = 56 }
    private val gleam = gradient(0f, 0f, 1f, intArrayOf(Color.WHITE, Color.WHITE, clearWhite), 0f, .44f, 1f)
        .apply { alpha = 217 }
    private val shadow = gradient(0f, 0f, 1f, intArrayOf(faceInk, faceInk, Color.TRANSPARENT), 0f, .39f, 1f)
        .apply { alpha = 56 }
    private data class Spot(val x: Float, val y: Float, val w: Float, val h: Float, val angle: Float, val brush: Paint)
    private val spots: List<Spot>

    init {
        val random = RandomSequence(head.seed)
        val turn = random.next() * 2 * PI
        spots = List(4) { i ->
            val color = hues[1 + i % 2]
            val angle = turn + i * PI / 2 + (random.next() - .5) * .8
            val reach = 150 + random.next() * 130
            Spot((512 + cos(angle) * reach).toFloat(), (512 + sin(angle) * reach).toFloat(),
                (190 + random.next() * 90 + 156).toFloat(), (140 + random.next() * 70 + 156).toFloat(),
                (random.next() * 180).toFloat(),
                gradient(0f, 0f, 1f, intArrayOf(color, color, transparent(color)), 0f, .28f, 1f).apply { alpha = 230 })
        }
    }

    private fun gradient(x: Float, y: Float, r: Float, colors: IntArray, vararg stops: Float) =
        light(RadialGradient(x, y, r, colors, stops, Shader.TileMode.CLAMP))

    override fun draw(c: Canvas, pose: FacePose?) = with(c) {
        if (dark) drawCircle(512f, 512f, 480f, haze)
        else {
            save()
            translate(512f, 892f)
            scale(280f, 52f)
            drawCircle(0f, 0f, 1f, shadow)
            restore()
        }
        save()
        clipPath(edge)
        drawPath(edge, surface)
        for (spot in spots) {
            save()
            rotate(spot.angle, 512f, 512f)
            translate(spot.x, spot.y)
            scale(spot.w, spot.h)
            drawCircle(0f, 0f, 1f, spot.brush)
            restore()
        }
        drawPath(edge, shade)
        drawPath(edge, rim)
        save()
        rotate(-30f, 408f, 330f)
        translate(408f, 330f)
        scale(186f, 107f)
        drawCircle(0f, 0f, 1f, gleam)
        restore()
        restore()
        save()
        rotate(-30f, 372f, 322f)
        drawOval(326f, 296f, 418f, 348f, white)
        restore()
        if (eyes) for (side in 0..1) {
            val eye = if (side == 0) pose?.left else pose?.right
            save()
            translate((if (side == 0) 439f else 585f) + if (eye == null) 34f else 0f, 532f)
            if (eye != null) scale(eye.width, eye.height)
            drawRoundRect(-27f, -60f, 27f, 80f, 27f, 27f, ink)
            drawRoundRect(-27f, -70f, 27f, 70f, 27f, 27f, white)
            restore()
        }
        Unit
    }
}
