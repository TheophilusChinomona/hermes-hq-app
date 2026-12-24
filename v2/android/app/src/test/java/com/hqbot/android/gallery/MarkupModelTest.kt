package com.hqbot.android.gallery

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkupModelTest {
    private val frame = PhotoFrame(1000f, 500f, 2000, 1000, PhotoPose())
    private val center = InkPoint(.5f, .5f)

    private fun pen(vararg points: InkPoint) = InkMark(InkTool.Pen, InkColor.Blue, points.toList())
    private fun pin(x: Float, note: String) = InkMark(InkTool.Pin, InkColor.Red, listOf(InkPoint(x, .4f)), note)

    @Test
    fun fittedPhotoCentersLetterboxesAndClampsOutsideTouches() {
        val fit = PhotoFrame(400f, 400f, 800, 400, PhotoPose())
        assertEquals(0f, fit.left, 0f)
        assertEquals(100f, fit.top, 0f)
        assertFalse(fit.contains(150f, 20f))
        assertTrue(fit.contains(120f, 140f))
        assertEquals(center, fit.point(200f, 200f))
        assertEquals(InkPoint(0f, 1f), fit.point(-40f, 600f))
        assertEquals(PhotoPose(), fit.transform(1f, panX = 80f, panY = -200f))
        assertEquals(PhotoPose(), fit.transform(Float.NaN))
    }

    @Test
    fun pinchKeepsFocusAndBoundsPanAfterRotation() {
        val anchor = frame.point(310f, 240f)
        val next = frame.transform(2.5f, 310f, 240f, 20f, -15f)
        val enlarged = PhotoFrame(1000f, 500f, 2000, 1000, next)
        assertEquals(anchor.x, enlarged.point(330f, 225f).x, .00001f)
        assertEquals(anchor.y, enlarged.point(330f, 225f).y, .00001f)
        val clamped = enlarged.transform(100f, panX = 50_000f, panY = -50_000f)
        assertEquals(MAX_ZOOM, clamped.zoom, 0f)
        val portrait = PhotoFrame(400f, 1000f, 2000, 1000, clamped)
        assertTrue(portrait.left <= 0f)
        assertTrue(portrait.left + portrait.width >= 400f)
        assertTrue(portrait.top <= 0f)
        assertTrue(portrait.top + portrait.height >= 999.99f)
        assertEquals(PhotoPose(), enlarged.transform(.01f))
    }

    @Test
    fun tapCreatesADotButNeverAnInvisibleBoxOrArrow() {
        val dot = NewStroke(InkTool.Pen, InkColor.Black, center, MAX_POINTS)
        assertEquals(listOf(center), dot.finish(frame, 5f)?.points)
        for (tool in listOf(InkTool.Box, InkTool.Arrow)) {
            val shape = NewStroke(tool, InkColor.Green, center, MAX_POINTS)
            shape.extend(InkPoint(.501f, .501f))
            assertNull(shape.finish(frame, 5f))
            shape.extend(InkPoint(.8f, .55f))
            shape.extend(InkPoint(.9f, .7f))
            assertEquals(listOf(center, InkPoint(.9f, .7f)), shape.finish(frame, 5f)?.points)
        }
    }

    @Test
    fun longStrokesAndDenseDocumentsHaveIndependentBudgets() {
        val stroke = NewStroke(InkTool.Highlighter, InkColor.Yellow, center, MAX_POINTS)
        repeat(MAX_STROKE + 80) { stroke.extend(InkPoint(it / 10_000f, .25f)) }
        val mark = requireNotNull(stroke.finish(frame, 5f))
        assertEquals(MAX_STROKE, mark.points.size)
        val full = MarkSheet(List(MAX_POINTS / MAX_STROKE) { mark })
        assertNull(full.withMark(pen(center)))
        assertNull(MarkSheet(List(MAX_MARKS) { pen(center) }).withMark(pen(center)))
        assertNull(MarkSheet().withMark(pen()))
        assertNull(MarkSheet().withMark(InkMark(InkTool.Eraser, InkColor.Black, listOf(center))))
    }

    @Test
    fun eraseUsesSegmentsAndBoxEdgesAndCanUndoTheWholeChange() {
        val line = pen(InkPoint(.05f, .5f), InkPoint(.95f, .5f))
        val box = InkMark(InkTool.Box, InkColor.Green, listOf(InkPoint(.1f, .1f), InkPoint(.9f, .9f)))
        val sheet = MarkSheet(listOf(line, box))
        val erased = sheet.erased(center, frame, 6f)
        assertEquals(listOf(box), erased.marks)
        assertSame(erased, erased.erased(center, frame, 6f))
        assertTrue(erased.erased(InkPoint(.1f, .4f), frame, 6f).empty)
        val history = MarkHistory(sheet).edit(erased)
        assertEquals(sheet, history.undo().sheet)
        assertEquals(erased, history.undo().redo().sheet)
    }

    @Test
    fun pinNumbersAndLegendStayInSyncAcrossEditsAndRemoval() {
        val first = pin(.3f, "Cloud")
        val second = pin(.7f, "Boat")
        val sheet = MarkSheet(listOf(first, pen(center), second), "Blue lake")
        assertEquals(listOf("Blue lake", "1. Cloud", "2. Boat"), sheet.legend())
        val edited = sheet.replacePin(1, "  Dawn  ")
        assertEquals("Dawn", edited.pins.first().note)
        val removed = edited.replacePin(1, null)
        assertEquals(listOf("Blue lake", "1. Boat"), removed.legend())
        assertEquals("Cloud", sheet.pins.first().note)
        assertSame(sheet, sheet.replacePin(9, "No change"))
        assertNull(MarkSheet(List(MAX_PINS) { pin(.1f, "") }).withMark(first))
        assertFalse(MarkSheet(note = "Blue lake").empty)
        val corner = InkPoint(0f, 0f)
        val badge = corner.pinCenter(frame.width, frame.height)
        val cornerPin = first.copy(points = listOf(corner))
        assertTrue(badge.x > 0f && badge.y > 0f)
        assertTrue(cornerPin.touches(badge, frame, 1f))
    }

    @Test
    fun editingAfterUndoDropsRedoAndNeverExceedsTheHistoryLimit() {
        var history = MarkHistory()
        repeat(75) { history = history.edit(MarkSheet(note = "View ${it + 1}")) }
        assertEquals(MAX_HISTORY, history.before.size)
        assertSame(history, history.edit(history.sheet))
        val back = history.undo()
        assertEquals("View 74", back.sheet.note)
        assertEquals("View 75", back.redo().sheet.note)
        val revised = back.edit(back.sheet.copy(note = "River"))
        assertTrue(revised.after.isEmpty())
        assertSame(revised, revised.redo())
    }

    @Test
    fun rotationRestoresBoundedCoordinatesNotesUndoAndRedo() {
        val start = MarkSheet(listOf(pen(InkPoint(0f, 1f), center)), "Harbor")
        val second = requireNotNull(start.withMark(pin(.61f, "Beacon")))
        val history = MarkHistory().edit(start).edit(second).edit(second.copy(note = "Sunrise")).undo()
        val bytes = history.save()
        assertTrue(bytes.size <= MAX_SAVED_MARKUP)
        val restored = requireNotNull(MarkHistory.restore(bytes))
        assertEquals("Harbor", restored.sheet.note)
        assertEquals("Beacon", restored.sheet.pins.single().note)
        assertEquals(.61f, restored.sheet.pins.single().points.first().x, 1f / 65535f)
        assertTrue(restored.undo().sheet.pins.isEmpty())
        assertEquals("Sunrise", restored.redo().sheet.note)
        assertNull(MarkHistory.restore(bytes.copyOf(bytes.size - 1)))
        assertNull(MarkHistory.restore(ByteArray(MAX_SAVED_MARKUP + 1)))
        assertNull(MarkHistory.restore(byteArrayOf(99, 0, 0, 0, 0)))
    }

    @Test
    fun largeHistoryKeepsCurrentDocumentBeforeOlderSnapshots() {
        var history = MarkHistory()
        repeat(MAX_HISTORY) { step ->
            val stroke = InkMark(
                InkTool.Pen, InkColor.Blue,
                List(MAX_STROKE) { InkPoint(it / MAX_STROKE.toFloat(), step / MAX_HISTORY.toFloat()) },
            )
            history = history.edit(MarkSheet(listOf(stroke), "Route $step"))
        }
        val bytes = history.save()
        assertTrue(bytes.size <= MAX_SAVED_MARKUP)
        val restored = requireNotNull(MarkHistory.restore(bytes))
        assertEquals(history.sheet.note, restored.sheet.note)
        assertEquals(MAX_STROKE, restored.sheet.pointCount)
        assertTrue(restored.before.size in 1 until MAX_HISTORY)
        assertEquals(history.undo().sheet.note, restored.undo().sheet.note)
    }
}
