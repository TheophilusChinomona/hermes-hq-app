package com.hqbot.android.camera

import org.junit.Assert.*
import org.junit.Test

class CameraPolicyTest {
    @Test fun flashWireNamesMatchTheParentAndCycleOnlyThroughAvailableModes() {
        assertEquals(listOf("auto", "on", "off"), Flash.entries.map { it.wire })
        Flash.entries.forEach { assertEquals(it, Flash.parse(it.wire)) }
        assertEquals(Flash.Auto, Flash.parse(""))
        assertEquals(Flash.Auto, Flash.parse("unknown"))
        assertEquals(Flash.On, Flash.Auto.next(Flash.entries))
        assertEquals(Flash.Off, Flash.On.next(Flash.entries))
        assertEquals(Flash.Auto, Flash.Off.next(Flash.entries))
        val limited = Lens.demo(false).copy(flashes = listOf(Flash.On, Flash.Off))
        assertEquals(Flash.Off, limited.effectiveFlash(Flash.Auto))
        assertEquals(Flash.On, Flash.Off.next(limited.flashes))
        assertEquals(Flash.Off, Flash.On.next(limited.flashes))
        assertEquals(Flash.Off, Lens.demo(true).effectiveFlash(Flash.On))
    }

    @Test fun zoomRespectsHardwareAndEightTimesCap() {
        val wide = Zoom.range(.5f, 40f)
        assertEquals(.5f, wide.clamp(-1f), 0f)
        assertEquals(2.25f, wide.clamp(2.25f), 0f)
        assertEquals(8f, wide.clamp(20f), 0f)
        assertEquals(1f, wide.clamp(Float.NaN), 0f)
        assertEquals(1f, wide.clamp(Float.POSITIVE_INFINITY), 0f)
        assertEquals(3f, Zoom.range(1f, 3f).clamp(7f), 0f)
        assertFalse(Zoom.range(0f, 0f).adjustable)
        assertFalse(Zoom.range(1f, Float.NaN).adjustable)
        assertFalse(Zoom.range(1f, 1f).adjustable)
        assertTrue(Zoom.range(.6f, 1f).adjustable)
    }

    @Test fun chooseLargestAspectMatchedPairWithinSeparateBounds() {
        val streams = chooseStreams(
            listOf(
                FrameSize(8000, 6000), FrameSize(3072, 2304),
                FrameSize(2560, 1920), FrameSize(1920, 1080), FrameSize(400, 300)
            ),
            listOf(FrameSize(1920, 1080), FrameSize(1440, 1080), FrameSize(640, 480), FrameSize(2048, 1536))
        )
        assertEquals(Streams(FrameSize(2560, 1920), FrameSize(1440, 1080)), streams)
        val matched = chooseStreams(
            listOf(FrameSize(2560, 1920), FrameSize(1920, 1080)),
            listOf(FrameSize(1280, 720))
        )
        assertEquals(FrameSize(1920, 1080), matched?.photo)
    }

    @Test fun noMatchingRatioUsesClosestBoundedPreviewAndBadStreamsFailClosed() {
        val still = listOf(FrameSize(2048, 1536))
        val preview = listOf(FrameSize(1280, 720), FrameSize(1000, 700))
        assertEquals(FrameSize(1000, 700), chooseStreams(still, preview)?.preview)
        assertNull(chooseStreams(emptyList(), preview))
        assertNull(chooseStreams(still, emptyList()))
        assertNull(chooseStreams(still, listOf(FrameSize(1920, 1440))))
        assertNull(chooseStreams(listOf(FrameSize(0, 200), FrameSize(4096, 350)), preview))
        assertFalse(FrameSize(Int.MAX_VALUE, Int.MAX_VALUE).boundedPhoto)
        assertFalse(FrameSize(-1, -1).boundedPreview)
        assertTrue(FrameSize(1080, 1920).boundedPreview)
        assertEquals(1, FrameSize(1536, 1000).reviewSample())
        assertEquals(2, FrameSize(2048, 1536).reviewSample())
        assertEquals(2, FrameSize(1728, 3072).reviewSample())
    }

    @Test fun jpegGateBoundsTheOriginalAndRejectsIncompleteFrames() {
        val valid = byteArrayOf(-1, -40, -1, -32, 0, 1, -1, -39)
        assertTrue(looksLikeJpeg(valid))
        assertFalse(looksLikeJpeg(byteArrayOf()))
        assertFalse(looksLikeJpeg(valid.copyOf(7)))
        assertFalse(looksLikeJpeg(valid.copyOf().apply { this[2] = 0 }))
        assertFalse(looksLikeJpeg(valid.copyOf().apply { this[0] = 0 }))
        val tooLarge = valid.copyOf(MAX_JPEG_BYTES + 1)
        tooLarge[tooLarge.lastIndex - 1] = -1
        tooLarge[tooLarge.lastIndex] = -39
        assertFalse(looksLikeJpeg(tooLarge))
    }

    @Test fun jpegUsesPhysicalOrientationWhileUnknownFallsBackToDisplay() {
        for (sensor in listOf(0, 90, 180, 270)) {
            for (display in listOf(0, 90, 180, 270)) {
                for (front in listOf(false, true)) {
                    val sign = if (front) 1 else -1
                    val expected = (sensor + display * sign + 360) % 360
                    assertEquals(expected, relativeRotation(sensor, display, front))
                    assertEquals(expected, jpegRotation(sensor, display, -1, front))
                    assertEquals(expected, jpegRotation(sensor, display, (360 - display) % 360, front))
                }
            }
        }
        // Locked portrait display. The user physically turned the phone.
        assertEquals(180, jpegRotation(90, 0, 88, false))
        assertEquals(0, jpegRotation(90, 0, 269, false))
        assertEquals(180, jpegRotation(270, 0, 90, true))
        assertEquals(0, jpegRotation(270, 0, 270, true))
        assertEquals(90, jpegRotation(90, 0, 359, false))
        assertEquals(90, jpegRotation(90, 0, 44, false))
        assertEquals(180, jpegRotation(90, 0, 45, false))
    }

    @Test fun viewfinderMapsAllQuarterTurnsAndFrontMirroring() {
        val native = FrameSize(1200, 900)
        val portrait = FrameSize(900, 1200)
        val topLeft = Point(0f, 0f)
        assertPoint(0f, 0f, Viewfinder(native, native, 0, 0, false).toBuffer(topLeft))
        assertPoint(0f, 1f, Viewfinder(native, portrait, 90, 0, false).toBuffer(topLeft))
        assertPoint(1f, 1f, Viewfinder(native, native, 180, 0, false).toBuffer(topLeft))
        assertPoint(1f, 0f, Viewfinder(native, portrait, 270, 0, false).toBuffer(topLeft))
        assertPoint(1f, 0f, Viewfinder(native, native, 0, 0, true).toBuffer(topLeft))
        assertPoint(0f, 0f, Viewfinder(native, portrait, 90, 0, true).toBuffer(topLeft))
        assertPoint(1f, 1f, Viewfinder(native, portrait, 270, 0, true).toBuffer(topLeft))
        assertPoint(1f, 0f, Viewfinder(native, native, 270, 90, true).toBuffer(topLeft))
        assertPoint(0f, 0f, Viewfinder(native, native, 90, 90, false).toBuffer(topLeft))
    }

    @Test fun aspectFillPreservesCenterAndRemovesCroppedEdgesBeforeMetering() {
        val square = FrameSize(600, 600)
        val buffer = FrameSize(1200, 900)
        val finder = Viewfinder(buffer, square, 90, 0, false)
        assertPoint(.5f, .5f, finder.toBuffer(Point.Center))
        assertPoint(.125f, 1f, finder.toBuffer(Point(0f, 0f)))
        assertPoint(.875f, 0f, finder.toBuffer(Point(1f, 1f)))
        assertEquals(1f, finder.scaleX, .0001f)
        assertEquals(4f / 3f, finder.scaleY, .0001f)
        val rotated = Viewfinder(buffer, FrameSize(1200, 900), 90, 90, false)
        assertEquals(.75f, rotated.scaleX, .0001f)
        assertEquals(4f / 3f, rotated.scaleY, .0001f)
        assertPoint(0f, 1f, rotated.toBuffer(Point(-1f, 2f)))
    }

    @Test fun sensorCoordinatesHonorNonzeroOriginZoomAndStreamCrop() {
        val sensor = SensorBox(100, 200, 4000, 3000)
        val zoomed = sensor.crop(2f)
        assertEquals(SensorBox(1100, 950, 2000, 1500), zoomed)
        assertEquals(sensor, sensor.crop(.5f))
        val stream = FrameSize(1920, 1080)
        val center = zoomed.meter(Point.Center, stream)
        assertEquals(2100f, center.left + center.width / 2f, 1f)
        assertEquals(1700f, center.top + center.height / 2f, 1f)
        val corner = zoomed.meter(Point(0f, 0f), stream)
        assertEquals(zoomed.left, corner.left)
        assertEquals(1137.5f, corner.top + corner.height / 2f, 1f)
        for (zoom in listOf(1f, 1.25f, 2f, 4f, 8f)) {
            val crop = sensor.crop(zoom)
            for (x in 0..10) for (y in 0..10) {
                val region = crop.meter(Point(x / 10f, y / 10f), stream)
                assertTrue(region.left >= crop.left && region.top >= crop.top)
                assertTrue(region.right <= crop.right && region.bottom <= crop.bottom)
                assertTrue(region.width > 0 && region.height > 0)
            }
        }
    }

    private fun assertPoint(x: Float, y: Float, actual: Point) {
        assertEquals(x, actual.x, .0001f)
        assertEquals(y, actual.y, .0001f)
    }
}
