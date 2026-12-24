package com.hqbot.android.gallery

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.text.StaticLayout
import android.text.TextPaint
import java.io.OutputStream
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

// Build paths only when a mark changes. Preview, confirmation and output all render
// the same geometry, expressed in the oriented bitmap's coordinates.
internal class InkLayer(marks: List<InkMark>, width: Int, height: Int) {
    private val strokes = marks.filter { it.tool != InkTool.Pin }.map { InkStroke(it, width, height) }
    private val pins = marks.filter { it.tool == InkTool.Pin }.mapIndexed { index, mark ->
        Badge(index + 1, mark, width, height)
    }

    fun draw(canvas: Canvas) {
        strokes.forEach { it.draw(canvas) }
        pins.forEach { it.draw(canvas) }
    }
}

private class InkStroke(mark: InkMark, width: Int, height: Int) {
    private val line = Path()
    private val fill = Path()
    private val short = min(width, height).toFloat()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = mark.color.rgb
        alpha = if (mark.tool == InkTool.Highlighter) 97 else 255
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        strokeWidth = short * mark.tool.ratio
    }

    init {
        val points = mark.points
        val x = points.first().x * width
        val y = points.first().y * height
        val endX = points.last().x * width
        val endY = points.last().y * height
        when (mark.tool) {
            InkTool.Box -> {
                val radius = min(short * .016f, min(abs(endX - x), abs(endY - y)) * .15f)
                if (radius == 0f) {
                    line.moveTo(x, y)
                    line.lineTo(endX, endY)
                } else {
                    line.addRoundRect(
                        min(x, endX), min(y, endY), max(x, endX), max(y, endY),
                        radius, radius, Path.Direction.CW,
                    )
                }
            }
            InkTool.Arrow -> {
                val dx = endX - x
                val dy = endY - y
                val length = hypot(dx, dy)
                if (length > 0f) {
                    val head = min(length * .5f, short * .055f)
                    val u = dx / length * head
                    val v = dy / length * head
                    line.moveTo(x, y)
                    line.lineTo(endX - u * .6f, endY - v * .6f)
                    fill.moveTo(endX, endY)
                    fill.lineTo(endX - u + v * .5f, endY - v - u * .5f)
                    fill.lineTo(endX - u - v * .5f, endY - v + u * .5f)
                    fill.close()
                }
            }
            InkTool.Pen, InkTool.Highlighter -> {
                if (points.size == 1) {
                    fill.addCircle(x, y, paint.strokeWidth / 2f, Path.Direction.CW)
                } else {
                    line.moveTo(x, y)
                    for (index in 1 until points.lastIndex) {
                        val previous = points[index]
                        val next = points[index + 1]
                        line.quadTo(
                            previous.x * width, previous.y * height,
                            (previous.x + next.x) * width / 2f, (previous.y + next.y) * height / 2f,
                        )
                    }
                    line.lineTo(endX, endY)
                }
            }
            else -> Unit
        }
    }

    fun draw(canvas: Canvas) {
        if (!line.isEmpty) {
            paint.style = Paint.Style.STROKE
            canvas.drawPath(line, paint)
        }
        if (!fill.isEmpty) {
            paint.style = Paint.Style.FILL
            canvas.drawPath(fill, paint)
        }
    }
}

private class Badge(number: Int, mark: InkMark, width: Int, height: Int) {
    private val label = number.toString()
    private val radius = min(width, height) * InkTool.Pin.ratio / 2f
    private val margin = radius * 1.12f
    private val center = mark.points.first().pinCenter(width.toFloat(), height.toFloat())
    private val x = center.x * width
    private val y = center.y * height
    private val background = mark.color.rgb
    private val foreground = if (mark.color == InkColor.Black) Color.WHITE else Color.BLACK
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        textSize = radius * 1.18f
        typeface = Typeface.DEFAULT_BOLD
    }

    fun draw(canvas: Canvas) {
        paint.color = Color.WHITE
        canvas.drawCircle(x, y, margin, paint)
        paint.color = background
        canvas.drawCircle(x, y, radius, paint)
        paint.color = foreground
        canvas.drawText(label, x, y - (paint.ascent() + paint.descent()) / 2f, paint)
    }
}

internal fun Canvas.drawPhoto(
    bitmap: Bitmap,
    frame: PhotoFrame,
    layer: InkLayer,
    overlay: InkLayer? = null,
) {
    val checkpoint = save()
    translate(frame.left, frame.top)
    scale(frame.width / bitmap.width, frame.height / bitmap.height)
    val bounds = RectF(0f, 0f, bitmap.width.toFloat(), bitmap.height.toFloat())
    clipRect(bounds)
    drawBitmap(bitmap, null, bounds, Paint(Paint.FILTER_BITMAP_FLAG))
    layer.draw(this)
    overlay?.draw(this)
    restoreToCount(checkpoint)
}

// The host accepts a single file. Include any user-written notes visibly below the
// picture and show this exact result for approval. Never hide a note in image metadata.
private class Legend(lines: List<String>) {
    private val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        color = InkColor.Black.rgb
        textSize = 31f
    }
    private val layouts = lines.map {
        StaticLayout.Builder.obtain(it, 0, it.length, paint, 880)
            .setIncludePad(true)
            .build()
    }
    val height = 64 + layouts.sumOf { it.height + 12 }

    fun draw(canvas: Canvas, y: Float, scale: Float) {
        val checkpoint = canvas.save()
        canvas.translate(0f, y)
        canvas.scale(scale, scale)
        canvas.drawRect(0f, 0f, 960f, height.toFloat(), Paint().apply { color = Color.WHITE })
        canvas.drawRect(0f, 0f, 960f, 2f, Paint().apply { color = 0xFFDDDEE2.toInt() })
        canvas.translate(40f, 32f)
        for (layout in layouts) {
            layout.draw(canvas)
            canvas.translate(0f, layout.height + 12f)
        }
        canvas.restoreToCount(checkpoint)
    }
}

internal suspend fun composeMarkedPhoto(source: Bitmap, sheet: MarkSheet): Bitmap {
    currentCoroutineContext().ensureActive()
    require(!sheet.empty)
    val legend = sheet.legend().takeIf { it.isNotEmpty() }?.let(::Legend)
    val width = if (legend == null) source.width else max(640, source.width)
    val height = source.height + ceil((legend?.height ?: 0) * width / 960.0).toInt()
    val size = requireNotNull(boundedSize(width, height, 4096, MAX_PHOTO_PIXELS))
    val result = Bitmap.createBitmap(size.width, size.height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(result)
    canvas.scale(size.width.toFloat() / width, size.height.toFloat() / height)
    if (legend != null) {
        legend.draw(canvas, source.height.toFloat(), width / 960f)
    }
    canvas.translate((width - source.width) / 2f, 0f)
    val frame = PhotoFrame(source.width.toFloat(), source.height.toFloat(), source.width, source.height, PhotoPose())
    canvas.drawPhoto(source, frame, InkLayer(sheet.marks, source.width, source.height))
    currentCoroutineContext().ensureActive()
    return result
}

internal suspend fun writeMarkedPng(image: Bitmap, output: OutputStream) {
    val context = currentCoroutineContext()
    val bounded = object : OutputStream() {
        private var remaining = MAX_COPY_BYTES

        override fun write(value: Int) {
            context.ensureActive()
            check(remaining > 0)
            output.write(value)
            remaining--
        }

        override fun write(bytes: ByteArray, offset: Int, length: Int) {
            context.ensureActive()
            check(length in 0..remaining)
            output.write(bytes, offset, length)
            remaining -= length
        }
    }
    context.ensureActive()
    check(image.compress(Bitmap.CompressFormat.PNG, 100, bounded))
    context.ensureActive()
}
