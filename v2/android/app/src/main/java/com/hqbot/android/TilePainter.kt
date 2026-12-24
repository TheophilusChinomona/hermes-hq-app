package com.hqbot.android

import android.graphics.*
import android.graphics.Color as Ink

internal const val faceInk = -0xf5f5f6 // #0a0a0a
internal fun pen(rgb: Int) = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = rgb }
internal fun light(shader: Shader) = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.shader = shader }
internal fun transparent(rgb: Int) = rgb and 0xffffff
internal const val clearWhite = 0x00ffffff

internal fun Canvas.faceMotion(pose: FacePose?) {
    if (pose == null) return
    translate(pose.x * 1.5f, pose.y * 1.5f)
    rotate(pose.roll, 512f, 512f)
    scale(pose.sx, pose.sy, 512f, 920f)
}

internal fun interface TilePicture {
    fun draw(c: Canvas, pose: FacePose?)
}

internal class TilePainter(art: HeadArt, head: Portrait, compact: Boolean) : FacePainter {
    private val data = art.saved
    private val style = head.style
    private val robot = style.theme == "robot"
    private val dark = !robot && style.tile != "color" && style.tile != "light"
    private val frame = pen(if (dark) Ink.BLACK else faceInk)
    private val panel = when {
        robot || style.tile == "color" -> pen(data.tone(head.tone, "panel"))
        !dark -> pen(0xfff7f5f0.toInt())
        else -> light(RadialGradient(512f, 123f, 1024f,
            intArrayOf(0xff2b2b33.toInt(), 0xff121216.toInt(), 0xff08080a.toInt()),
            floatArrayOf(0f, .6f, 1f), Shader.TileMode.CLAMP))
    }
    private val picture: TilePicture = when (style.theme) {
        "glyph" -> Letters(data, head, dark)
        "pixel" -> Sprite(data, head, dark)
        "orb" -> GlassOrb(data, head, dark)
        "dots" -> Dots(art, head, dark, compact)
        else -> RobotFace(data, head)
    }

    override fun render(canvas: Canvas, width: Float, height: Float, pose: FacePose?) = with(canvas) {
        val saved = save()
        scale(width / 1024, height / 1024)
        drawPath(data.frame, frame)
        drawPath(data.panel, panel)
        clipPath(data.panel)
        if (!robot) faceMotion(pose)
        picture.draw(this, pose)
        restoreToCount(saved)
    }
}

private class Dots(art: HeadArt, head: Portrait, dark: Boolean, compact: Boolean) : TilePicture {
    private val rows = art.dotRows(head.style.pattern, compact)
    private val pitch = if (compact) 158f else 90f
    private val radius = if (compact) 63f else 36.5f
    private val midpoint = (rows.size - 1) / 2f
    private val plain = head.tone == "ink" || head.tone == "paper"
    private val mark = if (dark) Ink.WHITE else faceInk
    private val accent = if (plain) mark else art.saved.tone(head.tone, if (dark) "accent" else "deep")
    private val faint = pen(mark).apply { alpha = if (dark) 41 else 33 }
    private val lit = pen(mark)
    private val hot = pen(accent)
    private val glow = if (dark && !plain) light(RadialGradient(0f, 0f, radius + 50f,
        intArrayOf(accent, accent, transparent(accent)), floatArrayOf(0f, .25f, 1f), Shader.TileMode.CLAMP))
        .apply { alpha = 191 } else null

    override fun draw(c: Canvas, pose: FacePose?) {
        for ((y, row) in rows.withIndex()) for ((x, pixel) in row.withIndex()) {
            val left = 512f + (x - midpoint) * pitch
            val top = 512f + (y - midpoint) * pitch
            if (pixel == '.') {
                c.drawCircle(left, top, pitch * .08f, faint)
                continue
            }
            c.save()
            c.translate(left, top)
            if (glow != null && pixel == 'o') c.drawCircle(0f, 0f, radius + 50f, glow)
            c.drawCircle(0f, 0f, radius, if (pixel == 'o') hot else lit)
            c.restore()
        }
    }
}

private class Sprite(data: ShapeFaces, head: Portrait, dark: Boolean) : TilePicture {
    private val sprite = PixelFace(head.seed, data.bodies)
    private val palette = mapOf(
        PixelFace.Paint.Body to pen(data.tone(head.tone, "accent")),
        PixelFace.Paint.Light to pen(data.tone(head.tone, "light")).apply { alpha = 158 },
        PixelFace.Paint.Shade to pen(data.tone(head.tone, "deep")),
        PixelFace.Paint.Belly to pen(data.tone(head.tone, "light")).apply { alpha = 179 },
        PixelFace.Paint.Edge to pen(if (dark) Ink.TRANSPARENT else faceInk),
        PixelFace.Paint.Eye to pen(if (dark) Ink.BLACK else faceInk),
    ).onEach { it.value.isAntiAlias = false }
    private val dot = pen(Ink.WHITE)
    override fun draw(c: Canvas, pose: FacePose?) {
        c.translate(104f, 104f + sprite.lift)
        for (cell in sprite.spots) {
            val x = cell.column * 48f
            val y = cell.row * 48f
            val brush = palette.getValue(cell.paint)
            if (cell.paint == PixelFace.Paint.Eye) {
                val eye = if (cell.column < 8) pose?.left else pose?.right
                c.save()
                if (eye != null) c.scale(1f, eye.height.coerceIn(.1f, 1.25f), x + 24f, y + 48f)
                c.drawRect(x, y, x + 48f, y + 96f, brush)
                c.drawRect(x + 23f, y + 8f, x + 40f, y + 25f, dot)
                c.restore()
            } else c.drawRect(x, y, x + 48f, y + 48f, brush)
        }
    }
}

private class Letters(data: ShapeFaces, head: Portrait, dark: Boolean) : TilePicture {
    private val text = cleanFaceGlyph(head.style.glyph)
    private val emoji = faceEmoji(text.codePointAt(0))
    private val count = text.codePointCount(0, text.length)
    private val tint = head.style.tile == "color"
    private val panel = if (dark) null else light(LinearGradient(0f, 0f, 0f, 1024f,
        if (tint) data.tone(head.tone, "light") else Ink.WHITE,
        if (tint) data.tone(head.tone, "accent") else 0xffe9e4d8.toInt(), Shader.TileMode.CLAMP))
    private val shadow = light(RadialGradient(0f, 0f, 1f, Ink.BLACK, Ink.TRANSPARENT, Shader.TileMode.CLAMP))
        .apply { alpha = if (dark) 153 else 51 }
    private val brush = pen(if (!dark) faceInk else if (head.tone == "ink") Ink.WHITE else data.tone(head.tone, "accent")).apply {
        textAlign = Paint.Align.CENTER
        textSize = if (emoji) 520f else if (count > 1) 400f else 560f
        if (!emoji) typeface = Typeface.create("sans-serif-black", Typeface.BOLD)
        val measured = measureText(text)
        if (measured > 835f) textSize = textSize * 835 / measured
    }
    private val baseline = (if (emoji) 500f else 524f) - (brush.ascent() + brush.descent()) / 2

    override fun draw(c: Canvas, pose: FacePose?) {
        if (panel != null) c.drawRect(0f, 0f, 1024f, 1024f, panel)
        c.save()
        c.translate(512f, 838f)
        c.scale(260f, 52f)
        c.drawCircle(0f, 0f, 1f, shadow)
        c.restore()
        c.drawText(text, 512f, baseline, brush)
    }
}
