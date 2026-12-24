package com.hqbot.android.viewer

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface

// Fixed colours belong to the fictional proof artwork. All viewer chrome uses MaterialTheme roles.
private val palettes = listOf(
    intArrayOf(0xffffd7a4.toInt(), 0xfffff3d1.toInt(), 0xfff78b55.toInt(), 0xffa54b46.toInt(), 0xff452e43.toInt()),
    intArrayOf(0xffbce3de.toInt(), 0xffffedab.toInt(), 0xff65b8b2.toInt(), 0xff2c777c.toInt(), 0xff153f51.toInt()),
    intArrayOf(0xff42376c.toInt(), 0xfff4bdb9.toInt(), 0xff967bb4.toInt(), 0xff5d4789.toInt(), 0xff252448.toInt()),
)

internal fun Canvas.drawStudio(desk: Studio) {
    val ink = 0xff252731.toInt()
    val muted = 0xff646572.toInt()
    val paper = 0xfffaf9f6.toInt()
    val colors = palettes[desk.selected]
    val accent = colors[4]
    val pen = Paint(Paint.ANTI_ALIAS_FLAG)
    fun fill(color: Int): Paint = pen.apply { this.color = color }
    fun box(l: Int, t: Int, r: Int, b: Int, radius: Int, color: Int) {
        drawRoundRect(l.toFloat(), t.toFloat(), r.toFloat(), b.toFloat(), radius.toFloat(), radius.toFloat(), fill(color))
    }
    fun text(value: String, x: Int, baseline: Int, size: Int, color: Int, strong: Boolean = false) {
        pen.textSize = size.toFloat()
        pen.typeface = if (strong) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        drawText(value, x.toFloat(), baseline.toFloat(), fill(color))
    }

    box(0, 0, STUDIO_WIDTH, STUDIO_HEIGHT, 0, if (desk.browser) paper else accent)
    if (desk.browser) {
        box(0, 0, 1000, 65, 0, ink)
        drawCircle(45f, 32f, 14f, fill(colors[2]))
        text("STUDIO   /   Print room", 74, 41, 25, Color.WHITE, true)
        text(if (desk.following) "Following ${desk.bot}" else "Art desk", 719, 41, 23, Color.WHITE)
    } else {
        drawCircle(92f, 518f, 352f, fill(colors[3]))
        drawCircle(875f, 85f, 310f, fill(colors[2]))
        box(0, 0, 1000, 43, 0, ink)
        text("Studio     File     Edit     View", 26, 30, 21, Color.WHITE, true)
        text("${desk.bot}’s desktop", 777, 30, 21, Color.WHITE)
        box(42, 65, 958, 582, 24, paper)
        box(364, 595, 636, 632, 18, ink)
        repeat(6) { i -> box(383 + i * 41, 602, 408 + i * 41, 626, 7, palettes[i % 3][if (i < 3) 1 else 2]) }
    }

    text(if (desk.brief) "Art brief" else "Print proofs", 79, 138, 42, ink, true)
    text("${desk.reviewed.size} of 3 reviewed", 705, 136, 28, muted)
    box(78, 164, 922, 166, 0, 0xffdedddd.toInt())
    for ((index, name) in Studio.names.withIndex()) {
        val y = 199 + index * 90
        val active = index == desk.selected
        if (active) box(76, y, 365, y + 79, 16, 0xffe8e6e2.toInt())
        box(90, y + 18, 135, y + 62, 12, palettes[index][2])
        text(name, 151, y + 50, 26, ink, active)
        if (index in desk.reviewed) text("✓", 328, y + 49, 24, ink, true)
    }
    text("${desk.bot}   /   Collection 01", 78, 515, 22, muted)
    box(406, 186, 923, 468, 16, colors[0])
    if (desk.brief) {
        val shade = if (desk.selected == 2) Color.WHITE else ink
        text(desk.proof, 436, 254, 38, shade, true)
        text(listOf("Warm morning light", "Cool coastal tones", "Violet evening sky")[desk.selected], 436, 304, 27, shade)
        text("A3 poster     •     Matte finish", 436, 347, 24, shade)
        repeat(4) { i -> box(436 + i * 112, 382, 536 + i * 112, 432, 8, colors[i + 1]) }
    } else {
        drawCircle(766f, 277f, 56f, fill(colors[1]))
        val save = save()
        clipRect(406, 186, 923, 468)
        repeat(3) { layer ->
            val h = 310f + 49f * layer
            val wave = Path().apply {
                moveTo(406f, h + 41)
                cubicTo(590f, h - 122 + layer * 48, 647f, h + 152 - layer * 64, 923f, h - 16)
                lineTo(923f, 469f)
                lineTo(406f, 469f)
                close()
            }
            drawPath(wave, fill(colors[layer + 2]))
        }
        restoreToCount(save)
        text(desk.proof, 435, 441, 32, Color.WHITE, true)
    }
    box(406, 482, 923, 551, 15, accent)
    text(if (desk.done) "Reopen proof" else "Mark reviewed", 567, 526, 28, Color.WHITE, true)
}
