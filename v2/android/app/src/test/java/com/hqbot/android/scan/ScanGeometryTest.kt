package com.hqbot.android.scan

import java.io.ByteArrayInputStream
import java.io.InputStream
import java.nio.ByteBuffer
import org.junit.Assert.*
import org.junit.Test

class ScanGeometryTest {
    private val stream = ScanSize(1280, 720)

    @Test fun scannerUsesOnlyBoundedSizesSharedByPreviewAndYuv() {
        val small = ScanSize(640, 480)
        val huge = ScanSize(3840, 2160)
        val squareCrop = ScanSize(1280, 960)
        val all = listOf(small, stream, huge, squareCrop, ScanSize(1920, 1080))
        assertEquals(squareCrop, scanStream(all, all.reversed()))
        assertEquals(stream, scanStream(listOf(huge, stream), all))
        assertNull(scanStream(listOf(huge, small), listOf(huge, stream)))
        assertNull(scanStream(emptyList(), all))
    }

    @Test fun squarePreviewAndMeteringFollowAllFourDisplayRotations() {
        val tap = ScanPoint(.25f, .75f)
        val expected = listOf(
            ScanPoint(.75f, .75f), ScanPoint(.25f, .75f),
            ScanPoint(.25f, .25f), ScanPoint(.75f, .25f)
        )
        for (quarter in 0..3) {
            val transform = ScanTransform(stream, 90, quarter * 90)
            assertEquals(1f, transform.scaleX, .0001f)
            assertEquals(16f / 9f, transform.scaleY, .0001f)
            assertEquals(expected[quarter], transform.sensorPoint(tap))
            assertEquals(ScanPoint.Center, transform.sensorPoint(ScanPoint.Center))
            val box = transform.meter(ScanPoint.Center, 10, 20, 4000, 3000)
            assertEquals(375, box.side)
            assertEquals(2010f, box.x + box.side / 2f, .5f)
            assertEquals(1520f, box.y + box.side / 2f, .5f)
        }
        val natural = ScanTransform(stream, 0, 0)
        assertEquals(16f / 9f, natural.scaleX, .0001f)
        assertEquals(1f, natural.scaleY, .0001f)
        val corner = natural.meter(ScanPoint(-4f, 2f), 100, 50, 1280, 720)
        assertEquals(FocusBox(320, 650, 120), corner)
        invalid { ScanTransform(stream, 45, 0) }
    }

    @Test fun paddedLumaKeepsOnlyTheVisibleCenterAndLeavesCameraPositionAlone() {
        val bytes = ByteBuffer.wrap(ByteArray(64) { it.toByte() })
        bytes.position(2)
        assertArrayEquals(
            byteArrayOf(3, 4, 5, 6, 11, 12, 13, 14, 19, 20, 21, 22, 27, 28, 29, 30),
            finderLuma(bytes, 8, 1, ScanSize(6, 4))
        )
        assertEquals(2, bytes.position())
        bytes.rewind()
        assertArrayEquals(
            byteArrayOf(26, 28, 30, 38, 40, 42, 50, 52, 54),
            finderLuma(bytes, 12, 2, ScanSize(3, 5), left = 1, top = 1)
        )
        invalid { finderLuma(bytes, 2, 1, ScanSize(4, 4)) }
        invalid { finderLuma(bytes, 20, 1, ScanSize(6, 4)) }
        invalid { finderLuma(bytes, 8, 1, ScanSize(0, 4)) }
        invalid { finderLuma(bytes, Int.MAX_VALUE, 2, ScanSize(4, 4), top = Int.MAX_VALUE) }
    }

    @Test fun framesAreThrottledAndNeverQueuedBehindAnInFlightDecode() {
        val pacer = FramePacer()
        assertTrue(pacer.acquire(0))
        assertFalse(pacer.acquire(120))
        pacer.complete()
        assertFalse(pacer.acquire(239))
        assertTrue(pacer.acquire(240))
        assertFalse(pacer.acquire(900))
        pacer.complete()
        assertTrue(pacer.acquire(901))
    }

    @Test fun sampleLimitsProtectBothDimensionsAndTotalPixels() {
        assertEquals(1, photoSample(2048, 1536))
        assertEquals(2, photoSample(2048, 1537))
        assertEquals(2, photoSample(4000, 3000))
        assertEquals(8, photoSample(8000, 8000))
        assertEquals(8, photoSample(16_384, 1))
        assertNull(photoSample(0, 16))
        assertNull(photoSample(16, -1))
        assertNull(photoSample(Int.MAX_VALUE, Int.MAX_VALUE))
        assertNull(photoSample(8000, 8001))
        assertNull(photoSample(16_385, 1))
    }

    @Test fun boundedReadRejectsShortLongAndUnknownOversizeStreamsAndErasesScratchSpace() {
        val source = byteArrayOf(1, 2, 3)
        val scratch = withPhotoBytes(ByteArrayInputStream(source), 3, {}) { data, count ->
            assertEquals(3, count)
            assertArrayEquals(source, data)
            data
        }
        assertArrayEquals(ByteArray(3), scratch)
        for (reported in listOf(0L, 2L, 4L, PHOTO_BYTE_LIMIT + 1L)) {
            invalid { withPhotoBytes(ByteArrayInputStream(source), reported, {}) { _, _ -> fail() } }
        }
        val endless = object : InputStream() {
            override fun read() = 0
            override fun read(buffer: ByteArray, off: Int, len: Int) = len
        }
        invalid { withPhotoBytes(endless, -1L, {}) { _, _ -> fail() } }
    }

    private fun invalid(block: () -> Unit) {
        try {
            block()
            fail("Expected a rejected input")
        } catch (_: IllegalArgumentException) {
            // Expected.
        }
    }
}
