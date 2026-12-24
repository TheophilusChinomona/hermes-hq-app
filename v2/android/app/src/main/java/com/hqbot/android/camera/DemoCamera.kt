package com.hqbot.android.camera

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import java.io.ByteArrayOutputStream
import kotlin.math.max

/** The viewfinder and shutter use the same offline illustration. No UI or grid is baked into the still. */
internal class DemoCamera(private val settings: CameraUi, landscape: Boolean) {
    private val width = if (landscape) 1600 else 1200
    private val height = if (landscape) 1200 else 1600

    fun jpeg(): ByteArray {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        return try {
            draw(Canvas(bitmap), width.toFloat(), height.toFloat())
            val bytes = ByteArrayOutputStream()
            check(bitmap.compress(Bitmap.CompressFormat.JPEG, 92, bytes))
            bytes.toByteArray()
        } finally {
            bitmap.recycle()
        }
    }

    fun draw(canvas: Canvas, w: Float, h: Float) {
        val save = canvas.save()
        canvas.clipRect(0f, 0f, w, h)
        val scale = max(w / width, h / height) * settings.zoom
        canvas.translate(w / 2, h / 2)
        canvas.scale(if (settings.front) -scale else scale, scale)
        canvas.translate(-600f, -800f)
        Coast(canvas).paint(settings.front, settings.activeFlash == Flash.On)
        canvas.restoreToCount(save)
    }
}

private class Coast(private val canvas: Canvas) {
    private val brush = Paint(Paint.ANTI_ALIAS_FLAG)
    private val ivory = 0xffffefcf.toInt()
    private val coral = 0xffde5344.toInt()
    private val ink = 0xff123449.toInt()

    private fun rect(color: Int, l: Int, t: Int, r: Int, b: Int, radius: Int = 0) {
        brush.color = color
        canvas.drawRoundRect(l.toFloat(), t.toFloat(), r.toFloat(), b.toFloat(), radius.toFloat(), radius.toFloat(), brush)
    }

    private fun disc(color: Int, x: Int, y: Int, radius: Int) {
        brush.color = color
        canvas.drawCircle(x.toFloat(), y.toFloat(), radius.toFloat(), brush)
    }

    private fun shape(color: Int, vararg points: Int) {
        brush.color = color
        val path = Path()
        path.moveTo(points[0].toFloat(), points[1].toFloat())
        for (i in 2 until points.size step 2) path.lineTo(points[i].toFloat(), points[i + 1].toFloat())
        path.close()
        canvas.drawPath(path, brush)
    }

    private fun gradient(top: Int, bottom: Int, vararg colors: Int) {
        brush.shader = LinearGradient(0f, top.toFloat(), 0f, bottom.toFloat(), colors, null, Shader.TileMode.CLAMP)
        canvas.drawRect(-1200f, top.toFloat(), 2400f, bottom.toFloat(), brush)
        brush.shader = null
    }

    fun paint(front: Boolean, flash: Boolean) {
        canvas.drawColor(0xff215782.toInt())
        gradient(-200, 840, 0xff215782.toInt(), 0xff79c6d2.toInt(), 0xffffba84.toInt())
        disc(0x35fff9c8, 375, 638, 180)
        disc(0xffffe495.toInt(), 375, 638, 142)
        rect(0x99fff1d6.toInt(), 8, 505, 260, 527, 12)
        rect(0x99fff1d6.toInt(), 128, 477, 304, 510, 20)
        rect(0x88fff1d6.toInt(), 500, 405, 704, 422, 10)
        for (i in 0..2) {
            val x = 486 + i * 68
            val y = 570 - i * 22 + (i % 2) * 46
            shape(ink, x - 27, y - 8, x, y, x + 24, y - 15, x, y + 9)
        }
        shape(0xff798b9d.toInt(), -1200, 560, 70, 635, 250, 720, 340, 699, 540, 763,
            680, 660, 780, 710, 1110, 552, 2400, 345, 2400, 840, -1200, 840)
        shape(0xff3a7483.toInt(), -1200, 600, -90, 575, 125, 672, 230, 690, 498, 835, -1200, 845)
        gradient(830, 2420, 0xff5ac7c1.toInt(), 0xff1a7895.toInt(), 0xff15304a.toInt())
        for (i in 0..17) {
            val x = 374 + (i * 71 % 109) - 55
            val y = 840 + i * 23
            val half = 117 - i * 5
            rect(0x9affedab.toInt(), x - half, y, x + half, y + 8, 4)
        }
        for (i in 0..48) {
            val x = (i * 379) % 2420 - 620
            val y = 857 + (i * 93) % 760
            rect(0x54c5fff5, x, y, x + 40 + (i * 21 % 105), y + 6, 3)
        }

        // Rocky headland and striped lantern tower.
        shape(0xff235567.toInt(), 610, 895, 760, 792, 948, 746, 1080, 694, 1500, 640, 2400, 918, 930, 918)
        for (i in 0..9) {
            val x = 1010 + i * 54
            val y = 744 - i * 8
            shape(ink, x - 45, y, x, y - 140 - i % 3 * 44, x + 46, y)
        }
        shape(ivory, 788, 787, 815, 548, 882, 548, 914, 787)
        shape(coral, 805, 643, 811, 586, 888, 586, 895, 643)
        shape(coral, 792, 755, 799, 700, 902, 700, 909, 755)
        shape(0x33123449, 858, 548, 882, 548, 914, 787, 874, 787)
        rect(ink, 836, 731, 863, 788, 12)
        rect(ink, 836, 656, 857, 683, 10)
        rect(ink, 795, 532, 902, 552, 6)
        rect(ink, 810, 479, 887, 533, 3)
        rect(0xffffdb77.toInt(), 821, 486, 875, 526, 3)
        shape(coral, 790, 480, 848, 432, 906, 480)
        disc(ink, 848, 431, 8)
        shape(ink, 730, 913, 790, 848, 920, 805, 1030, 820, 1190, 748, 2400, 704, 2400, 971, 1060, 933)

        // A paper sailboat and its reflection keep the middle of the frame useful at 2×.
        shape(0x55256670, 470, 944, 705, 944, 572, 1080)
        shape(ivory, 474, 883, 597, 705, 597, 882)
        shape(0xffffa963.toInt(), 610, 752, 701, 883, 610, 883)
        shape(coral, 452, 896, 724, 896, 669, 937, 493, 937)
        shape(ink, 476, 920, 691, 920, 668, 941, 495, 941)
        rect(0xccdefff4.toInt(), 445, 942, 740, 950, 4)
        shape(ink, -1200, 1060, -192, 1040, 193, 1260, 487, 1350, 795, 1654, 2400, 1820, 2400, 2600, -1200, 2600)

        if (front) {
            // A friendly fictional camera on the near shore.
            rect(ink, 394, 1018, 806, 2050, 172)
            rect(ink, 589, 524, 611, 670, 10)
            disc(0xffffcf69.toInt(), 600, 524, 41)
            rect(coral, 254, 760, 946, 949, 74)
            rect(ivory, 305, 627, 895, 1069, 155)
            rect(ink, 367, 708, 833, 960, 116)
            rect(0xff82f1df.toInt(), 491, 768, 533, 865, 21)
            rect(0xff82f1df.toInt(), 667, 768, 709, 865, 21)
            rect(0xff82f1df.toInt(), 565, 883, 635, 895, 6)
            disc(coral, 600, 1187, 56)
            disc(ivory, 600, 1187, 28)
        }
        if (flash) canvas.drawColor(0x22ffefc4)
    }
}
