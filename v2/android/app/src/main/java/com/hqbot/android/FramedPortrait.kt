package com.hqbot.android

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import java.io.ByteArrayOutputStream
import java.util.Base64

/** The preview and the saved PNG use the same oriented image, geometry and soft backdrop. */
internal class FramedPortrait(private val bitmap: Bitmap) {
    val photo = FramePhoto(bitmap.width, bitmap.height)
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val backdrop = makeBackdrop()

    private fun drawPhoto(canvas: Canvas, placement: FramePlacement, side: Float) {
        val width = placement.zoom * side * photo.width
        val height = placement.zoom * side * photo.height
        val left = (placement.x + .5f) * side - width / 2
        val top = (placement.y + .5f) * side - height / 2
        canvas.drawBitmap(bitmap, null, RectF(left, top, left + width, top + height), paint)
    }

    fun draw(canvas: Canvas, position: FramePlacement, side: Float) {
        val placement = position.bounded(photo)
        if (placement.gaps()) canvas.drawBitmap(backdrop, null, RectF(0f, 0f, side, side), paint)
        drawPhoto(canvas, placement, side)
    }

    fun encode(position: FramePlacement): String {
        val result = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888)
        return try {
            result.eraseColor(Color.BLACK)
            result.setHasAlpha(false)
            draw(Canvas(result), position, 256f)
            val sink = ByteArrayOutputStream()
            if (!result.compress(Bitmap.CompressFormat.PNG, 100, sink)) throw GatewayError("Choose another photo.")
            "data:image/png;base64," + Base64.getEncoder().encodeToString(sink.toByteArray())
        } finally {
            result.recycle()
        }
    }

    // Three separable box filters approximate the iPhone's 5% blur. Compute once, off the UI
    // thread, with clamped edges so the outer pixels stay opaque even on older Android versions.
    private fun makeBackdrop(): Bitmap {
        val side = 64
        val result = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
        result.eraseColor(Color.BLACK)
        drawPhoto(Canvas(result), FramePlacement(1.15f), side.toFloat())
        val colors = IntArray(side * side)
        result.getPixels(colors, 0, side, 0, 0, side, side)
        val temp = IntArray(colors.size)
        fun pass(input: IntArray, output: IntArray, horizontal: Boolean, radius: Int) {
            val count = 2 * radius + 1
            for (y in 0 until side) for (x in 0 until side) {
                var r = 0
                var g = 0
                var b = 0
                for (i in -radius..radius) {
                    val col = if (horizontal) (x + i).coerceIn(0, side - 1) else x
                    val row = if (horizontal) y else (y + i).coerceIn(0, side - 1)
                    val pixel = input[row * side + col]
                    r += Color.red(pixel)
                    g += Color.green(pixel)
                    b += Color.blue(pixel)
                }
                output[y * side + x] = Color.rgb(r / count, g / count, b / count)
            }
        }
        for (radius in intArrayOf(2, 3, 3)) {
            pass(colors, temp, true, radius)
            pass(temp, colors, false, radius)
        }
        result.setPixels(colors, 0, side, 0, 0, side, side)
        return result
    }
}
