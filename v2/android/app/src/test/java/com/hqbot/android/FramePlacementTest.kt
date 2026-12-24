package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class FramePlacementTest {
    private val wide = FramePhoto(1200, 400)
    private val tall = FramePhoto(400, 1200)

    @Test fun fitAndFillPreserveTheAspectRatio() {
        assertEquals(1f / 3f, wide.fit)
        assertEquals(1f / 3f, tall.fit)
        assertEquals(1f, FramePhoto(0, 12).fit)
        assertEquals(1f, FramePhoto(12, -7).fit)
        assertFalse(FramePlacement().gaps())
        assertTrue(FramePlacement().resize(wide, 0f).gaps())
    }

    @Test fun largeImageCoversTheSquareEvenAfterMovingToTheEdge() {
        assertEquals(FramePlacement(1f, 1f, 0f), FramePlacement().move(wide, 7f, 7f))
        assertEquals(-1f, FramePlacement().move(tall, 7f, -7f).y)
        assertEquals(5f, FramePlacement(99f).bounded(tall).zoom)
    }

    @Test fun fittedImageStaysWithinTheSquare() {
        val fit = FramePlacement().resize(tall, 0f).move(tall, 2f, -1f)
        assertEquals(1f / 3f, fit.x, 1e-6f)
        assertEquals(0f, fit.y, 1e-6f)
        assertEquals(fit, fit.bounded(FramePhoto(40, 120)))
    }

    @Test fun pinchKeepsAnOffCenterSubjectUnderTheFingers() {
        val placed = FramePlacement(2f, .2f, .1f)
        val closer = placed.resize(wide, 10f, .3f, -.1f)
        assertEquals(.05f, closer.x, 1e-6f)
        assertEquals(.4f, closer.y, 1e-6f)
        assertEquals(placed.x, closer.resize(wide, 2f, .3f, -.1f).x, 1e-6f)
    }

    @Test fun invalidMotionRecoversToCenter() {
        assertEquals(FramePlacement(), FramePlacement(Float.NaN, Float.NEGATIVE_INFINITY, Float.NaN).bounded(wide))
        assertEquals(FramePlacement(), FramePlacement().resize(wide, Float.POSITIVE_INFINITY))
        assertEquals(FramePlacement(), FramePlacement(-1f).resize(wide, 1f))
    }
}
