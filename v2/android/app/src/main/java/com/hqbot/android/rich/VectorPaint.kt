package com.hqbot.android.rich

import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb

private val typefaces by lazy {
    Face.entries.associateWith { face ->
        when (face) {
            Face.Body -> Typeface.DEFAULT
            Face.Emphasis -> Typeface.create("sans-serif-medium", Typeface.NORMAL)
            Face.Variable, Face.Script -> Typeface.create(Typeface.SERIF, Typeface.ITALIC)
            Face.BoldVariable -> Typeface.create(Typeface.SERIF, Typeface.BOLD_ITALIC)
            Face.BoldSerif -> Typeface.create(Typeface.SERIF, Typeface.BOLD)
            Face.Mono -> Typeface.MONOSPACE
            else -> Typeface.SERIF
        }
    }
}
private fun letterPaint() = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
    isLinearText = true
}

internal class AndroidWidths : LetterWidths {
    private val paint = letterPaint()
    override fun width(text: String, size: Float, face: Face): Float {
        paint.textSize = size
        paint.typeface = typefaces.getValue(face)
        return paint.measureText(text)
    }
}

private fun contrast(candidate: Color, fill: Color): Float {
    val bg = fill.luminance() + .05f
    val fg = candidate.compositeOver(fill).luminance() + .05f
    return maxOf(bg, fg) / minOf(bg, fg)
}
internal fun readable(preferred: Color, background: Color): Color {
    if (preferred != Color.Unspecified && contrast(preferred, background) >= 4.5f) return preferred
    return if (contrast(Color.Black, background) >= contrast(Color.White, background)) Color.Black else Color.White
}

internal class ScenePalette(
    val paper: Color, val text: Color, val muted: Color, val border: Color,
    val accent: Color, val panel: Color, val tint: Color,
) {
    private val dark = paper.luminance() < .38f
    fun argb(ink: Ink, index: Int = 0): Int = when (ink) {
        Ink.Paper -> paper
        Ink.Text -> text
        Ink.Muted -> muted
        Ink.Accent -> accent
        Ink.Border -> border
        Ink.Panel -> panel
        Ink.Tint -> tint
        Ink.Plot -> Color.hsl((211f + 137.51f * index) % 360f, .59f, if (dark) .67f else .41f)
    }.toArgb()
}

@Composable
internal fun scenePalette(formulaColor: Color? = null): ScenePalette {
    val colors = MaterialTheme.colorScheme
    return remember(colors, formulaColor) {
        val paper = colors.surface
        val ink = readable(colors.onSurface, paper)
        val accent = readable(colors.primary, paper)
        val muted = if (contrast(colors.onSurfaceVariant, paper) >= 4.5f) colors.onSurfaceVariant else ink
        val border = if (contrast(colors.outline, paper) >= 3f) colors.outline else muted
        fun shade(color: Color, alpha: Float): Color {
            val proposed = color.copy(alpha = alpha).compositeOver(paper)
            return if (contrast(ink, proposed) >= 4.5f) proposed else paper
        }
        ScenePalette(paper, formulaColor?.takeIf { it != Color.Unspecified } ?: ink, muted, border, accent,
            shade(ink, .045f), shade(accent, .12f))
    }
}

/** One painter per composition or export. Paths are reused without sharing Android graphics state across threads. */
internal class VectorPainter(private val palette: ScenePalette) {
    private val paint = letterPaint()
    private val path = Path()
    private val rect = RectF()
    private val dash = DashPathEffect(floatArrayOf(5f, 4f), 0f)
    private fun fill(ink: Ink, index: Int = 0) {
        paint.color = palette.argb(ink, index)
        paint.style = Paint.Style.FILL
        paint.pathEffect = null
    }
    private fun stroke(ink: Ink, width: Float, dashed: Boolean = false) {
        paint.color = palette.argb(ink)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = width
        paint.strokeJoin = Paint.Join.ROUND
        paint.strokeCap = Paint.Cap.ROUND
        paint.pathEffect = if (dashed) dash else null
    }
    private fun rect(box: Frame) { rect.set(box.left, box.top, box.right, box.bottom) }

    fun draw(canvas: Canvas, scene: VectorScene, x: Float, y: Float, scale: Float) {
        if (scale <= 0f || !scale.isFinite()) return
        val save = canvas.save()
        try {
            canvas.translate(x, y)
            canvas.scale(scale, scale)
            drawOps(canvas, scene.ops)
        } finally {
            canvas.restoreToCount(save)
        }
    }
    private fun drawOps(canvas: Canvas, ops: List<VectorOp>) {
        for (op in ops) when (op) {
            is VectorOp.Group -> {
                val save = canvas.save()
                canvas.translate(op.dx, op.dy)
                drawOps(canvas, op.children)
                canvas.restoreToCount(save)
            }
            is VectorOp.Letters -> {
                fill(op.ink)
                paint.typeface = typefaces.getValue(op.face)
                paint.textSize = op.size
                canvas.drawText(op.text, op.x, op.baseline, paint)
            }
            is VectorOp.Rect -> {
                rect(op.box)
                if (op.fill != null) {
                    fill(op.fill, op.paletteIndex)
                    canvas.drawRoundRect(rect, op.radius, op.radius, paint)
                }
                if (op.line != null) {
                    stroke(op.line, op.width, op.dashed)
                    canvas.drawRoundRect(rect, op.radius, op.radius, paint)
                }
            }
            is VectorOp.Oval -> {
                rect(op.box)
                if (op.fill != null) {
                    fill(op.fill)
                    canvas.drawOval(rect, paint)
                }
                if (op.line != null) {
                    stroke(op.line, op.width)
                    canvas.drawOval(rect, paint)
                }
            }
            is VectorOp.Path -> {
                val first = op.points.firstOrNull() ?: continue
                path.reset()
                path.moveTo(first.x, first.y)
                if (op.cubic && op.points.size == 4) {
                    val a = op.points[1]
                    val b = op.points[2]
                    val c = op.points[3]
                    path.cubicTo(a.x, a.y, b.x, b.y, c.x, c.y)
                } else for (i in 1 until op.points.size) path.lineTo(op.points[i].x, op.points[i].y)
                if (op.fill != null) {
                    path.close()
                    fill(op.fill)
                    canvas.drawPath(path, paint)
                }
                stroke(op.line, op.width, op.dashed)
                canvas.drawPath(path, paint)
            }
            is VectorOp.Slice -> {
                rect(op.box)
                fill(Ink.Plot, op.index)
                canvas.drawArc(rect, op.start, op.sweep, true, paint)
                stroke(Ink.Paper, 1.35f)
                canvas.drawArc(rect, op.start, op.sweep, true, paint)
            }
        }
    }
}
