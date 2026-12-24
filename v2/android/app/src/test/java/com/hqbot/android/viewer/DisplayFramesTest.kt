package com.hqbot.android.viewer

import java.nio.ByteBuffer
import java.util.zip.Deflater
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// Tiny binary fixtures only. No host, socket, device, screen capture, or Android bitmap decoding.
class DisplayFramesTest {
    private fun int(value: Int) = ByteBuffer.allocate(4).putInt(value).array()
    private fun short(value: Int) = ByteBuffer.allocate(2).putShort(value.toShort()).array()
    private fun version(minor: Int) = "RFB 003.00$minor\n".toByteArray(Charsets.US_ASCII)
    private fun init(w: Int, h: Int) = short(w) + short(h) + ByteArray(16) + int(3) + "Art".toByteArray()
    private fun hello(w: Int = 4, h: Int = 3) = version(8) + byteArrayOf(1, 1) + int(0) + init(w, h)
    private fun rect(x: Int, y: Int, w: Int, h: Int, encoding: Int) =
        short(x) + short(y) + short(w) + short(h) + int(encoding)
    private fun update(vararg rectangles: ByteArray): ByteArray {
        var payload = byteArrayOf(0, 0) + short(rectangles.size)
        for (r in rectangles) payload += r
        return payload
    }
    private fun fill(x: Int, y: Int, w: Int, h: Int, r: Int, g: Int, b: Int) =
        rect(x, y, w, h, 7) + byteArrayOf(-128, r.toByte(), g.toByte(), b.toByte())
    private fun decoder() = DisplayFrames { _, _, _, _, _, _ -> error("Unexpected image tile") }
    private fun rejected(payload: ByteArray) {
        val failure = runCatching { decoder().use { it.accept(payload) } }.exceptionOrNull()
        assertTrue("Expected a controlled display error", failure is ViewerProblem)
    }

    @Test fun fragmentedHandshakeMatchesTheHqPullProtocol() {
        decoder().use { display ->
            val replies = hello().flatMap { display.accept(byteArrayOf(it)).replies }
            assertEquals(6, replies.size)
            assertArrayEquals(version(8), replies[0])
            assertArrayEquals(byteArrayOf(1), replies[1])
            assertArrayEquals(byteArrayOf(1), replies[2])
            assertArrayEquals(byteArrayOf(0, 0, 0, 0, 32, 24, 0, 1, 0, -1, 0, -1, 0, -1, 16, 8, 0, 0, 0, 0), replies[3])
            val formats = ByteBuffer.wrap(replies[4])
            assertEquals(2, formats.get().toInt())
            assertEquals(0, formats.get().toInt())
            assertEquals(8, formats.short.toInt())
            assertEquals(listOf(7, 1, 0, -25, -254, -224, -223, -308), List(8) { formats.int })
            assertArrayEquals(byteArrayOf(3, 0, 0, 0, 0, 0, 0, 4, 0, 3), replies[5])
            assertFalse(display.awaitingBytes)
        }
    }

    @Test fun olderBridgeVersionsAreSharedAndChallengesAreRefused() {
        decoder().use {
            val answers = it.accept(version(7) + byteArrayOf(2, 2, 1) + init(1, 1)).replies
            assertArrayEquals(version(7), answers[0])
            assertEquals(6, answers.size)
        }
        decoder().use {
            val answers = it.accept(version(3) + int(1) + init(1, 1)).replies
            assertArrayEquals(version(3), answers[0])
            assertEquals(5, answers.size)
        }
        rejected(version(8) + byteArrayOf(1, 2))
        rejected(version(8) + byteArrayOf(0))
        rejected(version(8) + byteArrayOf(1, 1) + int(1))
        rejected(version(3) + int(2))
        rejected(version(2))
    }

    @Test fun rawRowsSkipNonPictureDataAndOnlyRequestAnotherFrameAfterCompletion() {
        val skipped = byteArrayOf(2, 1, 0, 0, 0, 0, 1) + ByteArray(6) +
            byteArrayOf(3, 0, 0, 0) + int(5) + ByteArray(5)
        val raw = rect(1, 1, 2, 1, 0) + byteArrayOf(20, -73, -96, 0, 3, 2, 1, 0)
        val data = hello() + skipped + update(raw, fill(0, 0, 1, 1, 11, 22, 33))
        for (chunk in listOf(1, 2, 3, 7, 16, 1000)) {
            decoder().use { display ->
                var acknowledgments = 0
                var paints = 0
                for (part in data.toList().chunked(chunk)) {
                    val batch = display.accept(part.toByteArray())
                    if (batch.painted) paints++
                    batch.nextRequest?.let {
                        assertArrayEquals(byteArrayOf(3, 1, 0, 0, 0, 0, 0, 4, 0, 3), it)
                        acknowledgments++
                    }
                }
                assertEquals(1, paints)
                assertEquals(1, acknowledgments)
                val pixels = display.pixels!!.argb
                assertEquals(0xff0b1621.toInt(), pixels[0])
                assertEquals(0xffa0b714.toInt(), pixels[5])
                assertEquals(0xff010203.toInt(), pixels[6])
                assertEquals(DisplayPixels.BLACK, pixels[7])
                assertFalse(display.awaitingBytes)
            }
        }
    }

    @Test fun copyRectHandlesOverlappingRegionsAndLastRectStopsTheUpdate() {
        val source = rect(0, 0, 4, 1, 0) + byteArrayOf(1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0)
        val shift = rect(1, 0, 3, 1, 1) + short(0) + short(0)
        val copyDown = rect(0, 1, 4, 2, 1) + short(0) + short(0)
        val last = rect(0, 0, 0, 0, -224)
        val stream = byteArrayOf(0, 0, -1, -1) + source + shift + copyDown + last
        decoder().use { display ->
            val batch = display.accept(hello() + stream)
            assertTrue(batch.painted)
            assertEquals(
                listOf(1, 1, 2, 3, 1, 1, 2, 3, 0, 0, 0, 0),
                display.pixels!!.argb.map { it and 255 },
            )
            assertFalse(display.awaitingBytes)
        }
    }

    @Test fun resizingRequestsTheWholePictureAndDropsOldPixels() {
        decoder().use { display ->
            display.accept(hello() + update(fill(0, 0, 4, 3, 7, 8, 9)))
            val size = display.accept(update(rect(0, 0, 6, 2, -223)))
            assertTrue(size.resized)
            assertFalse(size.painted)
            assertArrayEquals(byteArrayOf(3, 0, 0, 0, 0, 0, 0, 6, 0, 2), size.nextRequest)
            assertTrue(display.pixels!!.argb.all { it == DisplayPixels.BLACK })
            val extended = rect(0, 0, 3, 2, -308) + byteArrayOf(1, 0, 0, 0) + ByteArray(16)
            assertTrue(display.accept(update(extended)).resized)
            assertEquals(3, display.pixels!!.width)
        }
    }

    @Test fun tightPaletteGradientAndSmallRgbUseTheRequestedPixelFormat() {
        val binary = rect(0, 0, 3, 2, 7) + byteArrayOf(64, 1, 1, 1, 2, 3, 10, 20, 30, -96, 64)
        val gradient = rect(0, 2, 2, 1, 7) + byteArrayOf(64, 2, 1, 2, 3, 4, 5, 6)
        val rgb = rect(2, 2, 1, 1, 7) + byteArrayOf(0, 9, 8, 7)
        decoder().use { display ->
            val bytes = hello(3, 3) + update(binary, gradient, rgb)
            for (byte in bytes) display.accept(byteArrayOf(byte))
            assertEquals(
                listOf(0x0a141e, 0x010203, 0x0a141e, 0x010203, 0x0a141e, 0x010203, 0x010203, 0x050709, 0x090807),
                display.pixels!!.argb.map { it and 0xffffff },
            )
        }
    }

    @Test fun tightKeepsItsCompressionStreamBetweenTilesAndResetsOnDemand() {
        val zip = Deflater()
        fun compressed(y: Int, r: Int, reset: Boolean): ByteArray {
            if (reset) zip.reset()
            zip.setInput(ByteArray(12) { if (it % 3 == 0) r.toByte() else 0 })
            val bytes = ByteArray(80)
            val size = zip.deflate(bytes, 0, bytes.size, Deflater.SYNC_FLUSH)
            val control: Byte = if (reset) 1 else 0
            return rect(0, y, 4, 1, 7) + byteArrayOf(control, size.toByte()) + bytes.copyOf(size)
        }
        try {
            val bytes = hello() + update(compressed(0, 41, true), compressed(1, 52, false), compressed(2, 63, true))
            decoder().use { display ->
                for (byte in bytes) display.accept(byteArrayOf(byte))
                assertEquals(listOf(41, 52, 63), listOf(0, 4, 8).map { (display.pixels!!.argb[it] ushr 16) and 255 })
            }
        } finally {
            zip.end()
        }
    }

    @Test fun aFragmentedJpegIsHandedOffOnlyOnceWithItsExactRectangle() {
        val payload = ByteArray(158) { it.toByte() }
        val tile = rect(1, 1, 2, 1, 7) + byteArrayOf(-112, -98, 1) + payload
        var calls = 0
        DisplayFrames { bytes, _, x, y, w, h ->
            calls++
            assertArrayEquals(payload, bytes)
            assertEquals(listOf(1, 1, 2, 1), listOf(x, y, w, h))
        }.use { display ->
            for (byte in hello() + update(tile)) display.accept(byteArrayOf(byte))
            assertEquals(1, calls)
        }
    }

    @Test fun malformedGeometryAndUnsupportedDataEndTheStream() {
        rejected(hello(0, 1))
        rejected(hello(8193, 1))
        rejected(hello(8192, 8192))
        rejected(hello() + byteArrayOf(42))
        rejected(hello() + byteArrayOf(3, 0, 0, 0) + int(-1))
        rejected(hello() + update(rect(4, 0, 1, 1, 0)))
        rejected(hello() + update(rect(0, 0, 1, 1, 1) + short(4) + short(0)))
        rejected(hello() + update(rect(0, 0, 2, 2, 50)))
        rejected(hello() + update(rect(0, 0, 2, 2, 7) + byteArrayOf(64, 7)))
        rejected(hello() + update(rect(0, 0, 2, 2, 7) + byteArrayOf(0, 2, 1, 1)))
    }
}
