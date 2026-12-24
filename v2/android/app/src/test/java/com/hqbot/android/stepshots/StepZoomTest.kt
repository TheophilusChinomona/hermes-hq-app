package com.hqbot.android.stepshots

import org.junit.Assert.*
import org.junit.Test
import kotlin.math.abs
import kotlin.math.min

class StepZoomTest {
    @Test fun touchZoomPreservesThePointUnderTheFingerAndFitRecenters() {
        val square = StepFrame(400, 400, 800, 800)
        val closer = square.move(StepZoom(), 2.5f, focusX = 100f, focusY = 300f)
        assertEquals(StepZoom(2.5f, 150f, -150f), closer)
        val pinch = square.move(closer, 4f, 100f, 300f, dx = 20f, dy = -5f)
        assertEquals(320f, pinch.x, .001f)
        assertEquals(-305f, pinch.y, .001f)
        assertEquals(StepZoom(), square.move(pinch, .2f))
        assertEquals(StepZoom(), square.move(StepZoom(), dx = -900f, dy = 700f))
    }

    @Test fun letterboxingNeverAllowsPanningPastAnEdge() {
        val frame = StepFrame(320, 640, 1280, 640)
        val zoom = frame.move(StepZoom(), 3f, dx = 5000f, dy = -5000f)
        assertEquals(StepZoom(3f, 320f, 0f), zoom)
        assertEquals(StepZoom(5f, -640f, 80f), frame.move(zoom, 100f, dx = -5000f, dy = 5000f))
        assertEquals(zoom, frame.move(zoom, Float.NaN))
        assertEquals(zoom, frame.move(zoom, focusY = Float.POSITIVE_INFINITY))
        assertEquals(zoom, frame.move(zoom, dx = Float.NEGATIVE_INFINITY))
    }

    @Test fun boundsHoldForLargeSmallPortraitAndWideViewports() {
        for ((width, height) in listOf(320 to 480, 580 to 220, 1440 to 900, 2048 to 1536)) {
            for ((w, h) in listOf(4096 to 300, 300 to 4096, 1600 to 1000, 500 to 500)) {
                val frame = StepFrame(width, height, w, h)
                val fit = min(width.toFloat() / w, height.toFloat() / h)
                var zoom = StepZoom()
                repeat(48) { index ->
                    zoom = frame.move(zoom, .5f + index % 7, 0f, height.toFloat(), -3000f, 5000f)
                    assertTrue(zoom.scale in 1f..5f)
                    assertTrue(abs(zoom.x) <= ((w * fit * zoom.scale - width) / 2).coerceAtLeast(0f) + .01f)
                    assertTrue(abs(zoom.y) <= ((h * fit * zoom.scale - height) / 2).coerceAtLeast(0f) + .01f)
                }
            }
        }
    }

    @Test fun decoderBoundsUseLongArithmeticAndPowerOfTwoSampling() {
        for ((width, height) in listOf(0 to 800, 42 to -1, Int.MAX_VALUE to Int.MAX_VALUE,
            1 to 16_385, 16_384 to 16_384, 8193 to 8192)) {
            assertNull(sampleSize(width, height))
        }
        assertEquals(1, sampleSize(1920, 1080))
        assertEquals(2, sampleSize(3840, 2160))
        assertEquals(4, sampleSize(8192, 8192))
        assertEquals(4, sampleSize(16_384, 256))
        for (width in listOf(1, 320, 2049, 4001, 8192, 16384)) {
            for (height in listOf(1, 1920, 4096, 8192, 9101, 16_384)) {
                val sample = sampleSize(width, height) ?: continue
                val w = (width + sample - 1) / sample
                val h = (height + sample - 1) / sample
                assertTrue(sample and (sample - 1) == 0)
                assertTrue(w <= 4096 && h <= 4096 && w * h <= MAX_PIXELS)
            }
        }
    }

    @Test fun recognizesOnlyTheThreeRasterHeaders() {
        val jpeg = byteArrayOf(-1, -40, -1).copyOf(16)
        assertEquals("image/jpeg", imageMime(jpeg))
        assertEquals("image/webp", imageMime("RIFF0000WEBP".toByteArray()))
        assertNull(imageMime("RIFF0000WAVE".toByteArray()))
        assertNull(imageMime("<svg width='1'/>".toByteArray()))
        assertNull(imageMime("GIF89a000000".toByteArray()))
    }
}
