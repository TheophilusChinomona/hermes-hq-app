package com.hqbot.android.gallery

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.util.IdentityHashMap
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal const val MAX_ZOOM = 6f
internal const val MAX_MARKS = 128
internal const val MAX_POINTS = 12_000
internal const val MAX_STROKE = 4_000
internal const val MAX_PINS = 8
internal const val MAX_PIN_NOTE = 96
internal const val MAX_NOTE = 180
internal const val MAX_HISTORY = 50
internal const val MAX_SAVED_MARKUP = 96 * 1024

private fun Float.unit() = if (isFinite()) coerceIn(0f, 1f) else 0f
internal data class InkPoint(val x: Float, val y: Float) {
    fun moved(dx: Float, dy: Float) = InkPoint((x + dx).unit(), (y + dy).unit())

    // Keep badges wholly visible near a corner. Hit testing must follow the same inset.
    fun pinCenter(width: Float, height: Float): InkPoint {
        val margin = min(width, height) * InkTool.Pin.ratio * .56f
        return InkPoint(
            x.coerceIn(margin / width, 1f - margin / width),
            y.coerceIn(margin / height, 1f - margin / height),
        )
    }
}

internal data class PhotoPose(val zoom: Float = 1f, val x: Float = .5f, val y: Float = .5f)

// Store the center in image coordinates. Rotation and a toolbar resizing the stage keep
// the same region in view. Never pan a fitted axis away from the center.
internal class PhotoFrame(
    private val viewWidth: Float,
    private val viewHeight: Float,
    private val imageWidth: Int,
    private val imageHeight: Int,
    pose: PhotoPose,
) {
    private val fit = min(viewWidth / imageWidth, viewHeight / imageHeight)
    val zoom = if (pose.zoom.isFinite()) pose.zoom.coerceIn(1f, MAX_ZOOM) else 1f
    val width = imageWidth * fit * zoom
    val height = imageHeight * fit * zoom
    private fun center(value: Float, view: Float, image: Float): Float {
        val margin = min(.5f, view / (2f * image))
        return value.unit().coerceIn(margin, 1f - margin)
    }
    val focus = PhotoPose(zoom, center(pose.x, viewWidth, width), center(pose.y, viewHeight, height))
    val left = viewWidth / 2f - width * focus.x
    val top = viewHeight / 2f - height * focus.y
    fun contains(x: Float, y: Float) = x in left..(left + width) && y in top..(top + height)
    fun point(x: Float, y: Float) = InkPoint(((x - left) / width).unit(), ((y - top) / height).unit())

    fun transform(
        factor: Float,
        anchorX: Float = viewWidth / 2f,
        anchorY: Float = viewHeight / 2f,
        panX: Float = 0f,
        panY: Float = 0f,
    ): PhotoPose {
        if (!factor.isFinite() || !anchorX.isFinite() || !anchorY.isFinite() ||
            !panX.isFinite() || !panY.isFinite()
        ) return focus
        val next = (zoom * factor).coerceIn(1f, MAX_ZOOM)
        if (next == 1f) return PhotoPose()
        val x = (anchorX - left) / width - (anchorX + panX - viewWidth / 2f) * zoom / (width * next)
        val y = (anchorY - top) / height - (anchorY + panY - viewHeight / 2f) * zoom / (height * next)
        return PhotoFrame(viewWidth, viewHeight, imageWidth, imageHeight, PhotoPose(next, x, y)).focus
    }
}

internal enum class InkTool(val label: String, val ratio: Float) {
    Pen("Pen", .010f),
    Highlighter("Highlighter", .036f),
    Arrow("Arrow", .011f),
    Box("Box", .011f),
    Pin("Pin note", .078f),
    Eraser("Erase a mark", .0f),
}

internal enum class InkColor(val rgb: Int) {
    Red(0xFFF53D38.toInt()),
    Yellow(0xFFFCCC14.toInt()),
    Blue(0xFF2485FA.toInt()),
    Green(0xFF2EC759.toInt()),
    White(0xFFFFFFFF.toInt()),
    Black(0xFF14141A.toInt()),
}

internal data class InkMark(
    val tool: InkTool,
    val color: InkColor,
    val points: List<InkPoint>,
    val note: String = "",
) {
    // Distance in display pixels, so erasing a line on a panorama works at any zoom.
    fun touches(at: InkPoint, frame: PhotoFrame, radius: Float): Boolean {
        val reach = radius + min(frame.width, frame.height) * tool.ratio / 2f
        val px = at.x * frame.width
        val py = at.y * frame.height
        fun near(a: InkPoint, b: InkPoint): Boolean {
            val x = a.x * frame.width
            val y = a.y * frame.height
            val dx = (b.x - a.x) * frame.width
            val dy = (b.y - a.y) * frame.height
            val length2 = dx * dx + dy * dy
            val t = if (length2 == 0f) 0f else (((px - x) * dx + (py - y) * dy) / length2).unit()
            val rx = x + dx * t - px
            val ry = y + dy * t - py
            return rx * rx + ry * ry <= reach * reach
        }
        val first = points.first()
        val last = points.last()
        if (tool == InkTool.Pin) {
            val badge = first.pinCenter(frame.width, frame.height)
            return near(badge, badge)
        }
        if (points.size == 1) return near(first, first)
        if (tool == InkTool.Box) {
            val corner = InkPoint(first.x, last.y)
            val opposite = InkPoint(last.x, first.y)
            return near(first, corner) || near(corner, last) || near(first, opposite) || near(opposite, last)
        }
        return (1..points.lastIndex).any { near(points[it - 1], points[it]) }
    }
}

internal data class MarkSheet(val marks: List<InkMark> = emptyList(), val note: String = "") {
    val empty get() = marks.isEmpty() && note.isBlank()
    val pointCount = marks.sumOf { it.points.size }
    val pins = marks.filter { it.tool == InkTool.Pin }

    fun withMark(mark: InkMark): MarkSheet? {
        if (marks.size >= MAX_MARKS || mark.points.isEmpty() || mark.points.size > MAX_STROKE ||
            pointCount + mark.points.size > MAX_POINTS || mark.tool == InkTool.Eraser
        ) return null
        if (mark.tool == InkTool.Pin && pins.size >= MAX_PINS) return null
        return copy(marks = marks + mark)
    }

    fun replacePin(number: Int, text: String?): MarkSheet {
        val pin = pins.getOrNull(number - 1) ?: return this
        return copy(marks = marks.mapNotNull {
            if (it !== pin) it else text?.let { words -> pin.copy(note = words.trim().take(MAX_PIN_NOTE)) }
        })
    }

    fun erased(at: InkPoint, frame: PhotoFrame, radius: Float): MarkSheet {
        val hit = marks.indexOfLast { it.touches(at, frame, radius) }
        return if (hit < 0) this else copy(marks = marks.filterIndexed { i, _ -> i != hit })
    }

    fun legend(): List<String> = buildList {
        if (note.isNotBlank()) add(note)
        pins.forEachIndexed { index, pin ->
            if (pin.note.isNotBlank()) add("${index + 1}. ${pin.note}")
        }
    }
}

internal class NewStroke(
    private val tool: InkTool,
    private val color: InkColor,
    first: InkPoint,
    available: Int,
) {
    private val limit = min(MAX_STROKE, max(1, available))
    private val points = arrayListOf(first)
    private val shape = tool == InkTool.Arrow || tool == InkTool.Box

    fun extend(next: InkPoint) {
        if (tool == InkTool.Pin || points.last() == next) return
        if (shape && points.size == 2) points[1] = next
        else if (points.size < limit) points.add(next)
    }

    fun preview() = InkMark(tool, color, points.toList())

    fun finish(frame: PhotoFrame, minLength: Float): InkMark? {
        if (shape) {
            val dx = abs(points.first().x - points.last().x) * frame.width
            val dy = abs(points.first().y - points.last().y) * frame.height
            if (dx * dx + dy * dy < minLength * minLength) return null
        }
        return preview()
    }
}

internal data class MarkHistory(
    val sheet: MarkSheet = MarkSheet(),
    val before: List<MarkSheet> = emptyList(),
    val after: List<MarkSheet> = emptyList(),
) {
    fun edit(next: MarkSheet) = if (next == sheet) this else
        MarkHistory(next, (before + sheet).takeLast(MAX_HISTORY))

    fun undo() = if (before.isEmpty()) this else
        MarkHistory(before.last(), before.dropLast(1), after + sheet)

    fun redo() = if (after.isEmpty()) this else
        MarkHistory(after.last(), before + sheet, after.dropLast(1))

    // Share unchanged marks across snapshots. Save the current document first and as
    // much undo/redo as fits. Neither an attachment nor a composited bitmap enters the Bundle.
    fun save(): ByteArray {
        val buffer = ByteArrayOutputStream()
        val out = DataOutputStream(buffer)
        val ids = IdentityHashMap<InkMark, Int>()
        var committed = 0
        fun snapshot(tag: Int, document: MarkSheet): Boolean {
            out.writeByte(tag)
            out.writeUTF(document.note)
            out.writeShort(document.marks.size)
            for (mark in document.marks) {
                val existing = ids[mark]
                out.writeShort(existing ?: ids.size)
                if (existing != null) continue
                ids[mark] = ids.size
                out.writeByte(mark.tool.ordinal)
                out.writeByte(mark.color.ordinal)
                out.writeUTF(mark.note)
                out.writeShort(mark.points.size)
                for (point in mark.points) {
                    out.writeShort((point.x.unit() * 65535f).roundToInt())
                    out.writeShort((point.y.unit() * 65535f).roundToInt())
                }
            }
            if (buffer.size() > MAX_SAVED_MARKUP) return false
            committed = buffer.size()
            return true
        }
        snapshot(0, sheet)
        for (index in 0 until max(before.size, after.size)) {
            if (index < before.size && !snapshot(1, before[before.lastIndex - index])) break
            if (index < after.size && !snapshot(2, after[after.lastIndex - index])) break
        }
        return buffer.toByteArray().copyOf(committed)
    }

    companion object {
        fun restore(bytes: ByteArray): MarkHistory? = try {
            require(bytes.size in 1..MAX_SAVED_MARKUP)
            val input = DataInputStream(ByteArrayInputStream(bytes))
            val marks = mutableListOf<InkMark>()
            val undo = mutableListOf<MarkSheet>()
            val redo = mutableListOf<MarkSheet>()
            var current: MarkSheet? = null
            while (input.available() > 0) {
                val tag = input.readUnsignedByte()
                require(tag in 0..2 && (tag == 0) == (current == null))
                val note = input.readUTF().also { require(it.length <= MAX_NOTE) }
                val count = input.readUnsignedShort().also { require(it <= MAX_MARKS) }
                val list = List(count) {
                    val id = input.readUnsignedShort()
                    if (id == marks.size) {
                        val tool = InkTool.entries[input.readUnsignedByte()]
                        require(tool != InkTool.Eraser)
                        val color = InkColor.entries[input.readUnsignedByte()]
                        val words = input.readUTF().also { require(it.length <= MAX_PIN_NOTE) }
                        val size = input.readUnsignedShort().also { require(it in 1..MAX_STROKE) }
                        val points = List(size) {
                            InkPoint(input.readUnsignedShort() / 65535f, input.readUnsignedShort() / 65535f)
                        }
                        marks.add(InkMark(tool, color, points, words))
                    }
                    marks[id]
                }
                val sheet = MarkSheet(list, note)
                require(sheet.pointCount <= MAX_POINTS && sheet.pins.size <= MAX_PINS)
                when (tag) {
                    0 -> current = sheet
                    1 -> undo.add(sheet)
                    2 -> redo.add(sheet)
                }
                require(undo.size + redo.size <= MAX_HISTORY)
            }
            MarkHistory(requireNotNull(current), undo.reversed(), redo.reversed())
        } catch (_: Exception) {
            null
        }
    }
}
