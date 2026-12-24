package com.hqbot.android.stepshots

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorSpace
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface

/** Decode just the selected still. No image loader, disk cache or animated drawable. */
internal fun decodeScreenshot(bytes: ByteArray, mime: String): Bitmap? {
    val options = BitmapFactory.Options().apply {
        inJustDecodeBounds = true
        inScaled = false
    }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    if (options.outMimeType != mime) return null
    options.inSampleSize = sampleSize(options.outWidth, options.outHeight) ?: return null
    options.inPreferredConfig = Bitmap.Config.ARGB_8888
    options.inPreferredColorSpace = ColorSpace.get(ColorSpace.Named.SRGB)
    options.inJustDecodeBounds = false
    val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
    if (bitmap.width !in 1..4096 || bitmap.height !in 1..4096 ||
        bitmap.width.toLong() * bitmap.height > MAX_PIXELS || bitmap.allocationByteCount > MAX_PIXELS * 4) {
        bitmap.recycle()
        return null
    }
    return bitmap
}

// Two fixed illustrations for the offline Studio. They use the same viewport as a gateway image.
internal fun examplePicture(example: StepSource.Example): Bitmap {
    val bitmap = Bitmap.createBitmap(1440, 900, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val paper = 0xfff8f6eb.toInt()
    val ink = 0xff142f34.toInt()
    val green = 0xff21645a.toInt()
    val fog = 0xffdbe6d9.toInt()
    val sun = 0xffffb84f.toInt()
    fun block(left: Float, top: Float, right: Float, bottom: Float, color: Int, radius: Float = 0f) {
        paint.color = color
        canvas.drawRoundRect(left, top, right, bottom, radius, radius, paint)
    }
    fun label(text: String, x: Float, y: Float, size: Float, color: Int, bold: Boolean = false) {
        paint.color = color
        paint.textSize = size
        paint.typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        canvas.drawText(text, x, y, paint)
    }
    fun shape(color: Int, draw: Path.() -> Unit) {
        paint.color = color
        canvas.drawPath(Path().apply(draw).apply { close() }, paint)
    }
    canvas.drawColor(paper)
    block(0f, 0f, 1440f, 100f, ink)
    paint.color = sun
    canvas.drawCircle(75f, 50f, 18f, paint)
    label("FIELD NOTES", 114f, 61f, 31f, paper, true)
    label("OFFLINE STUDIO", 1175f, 60f, 23f, fog, true)

    if (example == StepSource.Example.Guide) {
        block(0f, 100f, 1440f, 680f, 0xffb9dfd9.toInt())
        paint.color = sun
        canvas.drawCircle(1122f, 320f, 128f, paint)
        shape(0xff709e99.toInt()) {
            moveTo(0f, 570f)
            lineTo(370f, 385f)
            lineTo(588f, 460f)
            lineTo(968f, 236f)
            lineTo(1250f, 434f)
            lineTo(1440f, 310f)
            lineTo(1440f, 680f)
            lineTo(0f, 680f)
        }
        shape(green) {
            moveTo(0f, 454f)
            cubicTo(445f, 448f, 530f, 683f, 1040f, 470f)
            lineTo(1440f, 365f)
            lineTo(1440f, 680f)
            lineTo(0f, 680f)
        }
        shape(ink) {
            moveTo(0f, 590f)
            cubicTo(360f, 418f, 865f, 781f, 1440f, 520f)
            lineTo(1440f, 680f)
            lineTo(0f, 680f)
        }
        for (i in 0..16) {
            val x = 948f + i * 31f
            val bottom = 637f - i * 4f
            val height = 60f + (i * 37 % 88)
            shape(ink) {
                moveTo(x, bottom - height)
                lineTo(x - 32f, bottom)
                lineTo(x + 32f, bottom)
            }
        }
        label("WEEKEND WALKS     /     03", 75f, 208f, 25f, green, true)
        label("Juniper Ridge", 70f, 319f, 91f, ink, true)
        label("An afternoon above the tree line", 76f, 372f, 35f, ink)
        listOf("DISTANCE" to "6.2 km", "ELEVATION GAIN" to "320 m", "WALKING TIME" to "2 h 15 min").forEachIndexed { i, pair ->
            val x = 78f + 463f * i
            label(pair.first, x, 760f, 23f, green, true)
            label(pair.second, x, 828f, 49f, ink, true)
        }
    } else {
        label("Day pack", 76f, 242f, 74f, ink, true)
        label("Juniper Ridge   /   Saturday", 79f, 304f, 31f, green)
        block(76f, 387f, 528f, 811f, green, 32f)
        label("READY TO GO", 121f, 460f, 25f, fog, true)
        label("3 of 5", 116f, 593f, 96f, paper, true)
        block(121f, 654f, 481f, 671f, ink, 9f)
        block(121f, 654f, 337f, 671f, sun, 9f)
        label("Two items left", 121f, 754f, 34f, paper)
        listOf("Trail map", "Water bottle", "Lunch", "Rain jacket", "Binoculars").forEachIndexed { i, word ->
            val y = 210f + i * 139f
            block(630f, y, 684f, y + 54f, if (i < 3) green else fog, 14f)
            if (i < 3) label("✓", 640f, y + 40f, 38f, paper, true)
            label(word, 726f, y + 41f, 40f, ink, i >= 3)
            if (i < 4) block(628f, y + 96f, 1364f, y + 98f, fog)
        }
    }
    return bitmap
}
