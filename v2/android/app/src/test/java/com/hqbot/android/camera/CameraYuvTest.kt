package com.hqbot.android.camera

import java.nio.ByteBuffer
import org.junit.Assert.*
import org.junit.Test

class CameraYuvTest {
    private fun frame(degrees: Int): YuvStill {
        // A padded Y plane and two views of the same interleaved chroma data.
        val source = ByteBuffer.wrap(byteArrayOf(99, 1, 2, 3, 4, 88, 88, 5, 6, 7, 8))
        source.position(1)
        val y = StillPlane.read(source, 6, 1, 4, 2)
        assertEquals(1, source.position())
        val chroma = ByteBuffer.wrap(byteArrayOf(11, 21, 12, 22))
        val u = StillPlane.read(chroma, 4, 2, 2, 1)
        chroma.position(1)
        val v = StillPlane.read(chroma, 4, 2, 2, 1)
        source.array().fill(0)
        chroma.array().fill(0)
        return YuvStill(y, u, v, degrees)
    }

    @Test fun unrotatedFrameSkipsRowPaddingAndPreservesChroma() {
        val result = frame(0)
        assertEquals(4, result.width)
        assertEquals(2, result.height)
        assertArrayEquals(byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8, 21, 11, 22, 12), result.pixels())
    }

    @Test fun clockwiseQuarterTurnRotatesTheColorPairsWithThePixels() {
        val result = frame(90)
        assertEquals(2, result.width)
        assertEquals(4, result.height)
        assertArrayEquals(byteArrayOf(5, 1, 6, 2, 7, 3, 8, 4, 21, 11, 22, 12), result.pixels())
    }

    @Test fun halfTurnKeepsVUOrder() {
        assertArrayEquals(byteArrayOf(8, 7, 6, 5, 4, 3, 2, 1, 22, 12, 21, 11), frame(180).pixels())
    }

    @Test fun counterClockwiseQuarterTurnStartsAtTheRightEdge() {
        assertArrayEquals(byteArrayOf(4, 8, 3, 7, 2, 6, 1, 5, 22, 12, 21, 11), frame(270).pixels())
    }

    @Test fun planarChromaRotatesBothAxes() {
        val y = StillPlane.read(ByteBuffer.allocate(16), 4, 1, 4, 4)
        val u = StillPlane.read(ByteBuffer.wrap(byteArrayOf(1, 2, 9, 3, 4)), 3, 1, 2, 2)
        val v = StillPlane.read(ByteBuffer.wrap(byteArrayOf(5, 6, 9, 7, 8)), 3, 1, 2, 2)
        val result = YuvStill(y, u, v, 90)
        assertArrayEquals(byteArrayOf(7, 3, 5, 1, 8, 4, 6, 2), result.pixels().copyOfRange(16, 24))
        result.clear()
        assertArrayEquals(ByteArray(24), result.pixels())
    }

    @Test fun rejectOutOfBoundsAndUnexpectedFormats() {
        for ((row, stride, size) in listOf(Triple(1, 1, 4), Triple(4, 2, 6), Triple(2, 0, 8),
            Triple(6, 3, 12), Triple(Int.MAX_VALUE, 2, 1))) {
            assertThrows(IllegalArgumentException::class.java) {
                StillPlane.read(ByteBuffer.allocate(size), row, stride, 2, 2)
            }
        }
        assertThrows(IllegalArgumentException::class.java) { frame(45) }
        val plane = StillPlane.read(ByteBuffer.allocate(4), 2, 1, 2, 2)
        assertThrows(IllegalArgumentException::class.java) { YuvStill(plane, plane, plane, 0) }
    }
}
