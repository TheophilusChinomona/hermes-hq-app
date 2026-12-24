package com.hqbot.android.personal

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MovementSessionTest {
    @Test fun aCounterUsesTheFirstNewReadingAsAnUnsharedBaseline() {
        val run = MovementSession(StepSource.COUNTER, 1_000_000_000)
        run.sample(10, 1200f, 1_000_000_100)
        assertTrue(run.waitingForBaseline)
        run.sample(1_000_000_100, 4020f, 1_000_000_100)
        assertFalse(run.waitingForBaseline)
        run.sample(5_000_000_000, 4025f, 5_000_000_000)
        run.sample(9_000_000_000, 4032f, 9_500_000_000)
        val summary = requireNotNull(run.finish(11_000_000_000))
        assertEquals(MovementSummary(12, 10), summary)
        assertEquals("Movement session\n12 steps detected\nDuration · 10 seconds", summary.text)
        assertFalse(summary.text.contains("4020"))
        assertFalse(run.active)
    }

    @Test fun detectorsCountOnlyValidSingleStepEventsWithinTheSession() {
        val run = MovementSession(StepSource.DETECTOR, 100)
        run.sample(99, 1f, 150)
        run.sample(110, 1f, 150)
        run.sample(110, 1f, 150)
        run.sample(109, 1f, 150)
        run.sample(151, 1f, 150)
        for (bad in listOf(-1f, 0f, 0.5f, 2f, Float.NaN, Float.POSITIVE_INFINITY)) {
            run.sample(120, bad, 150)
        }
        assertEquals(MovementSummary(1, 0), run.reading(150))
        run.sample(125, 1f, 150)
        assertEquals(MovementSummary(2, 1), run.finish(1_000_000_100))
    }

    @Test fun missingEventsOrOnlyABaselineNeverBecomeAZeroStepDraft() {
        assertNull(MovementSession(StepSource.DETECTOR, 0).finish(100))
        val counter = MovementSession(StepSource.COUNTER, 0)
        counter.sample(1, 540f, 1)
        counter.sample(2, 540f, 2)
        assertNull(counter.finish(3))
        assertFalse(counter.active)
    }

    @Test fun staleDuplicateAndMalformedTotalsCannotPoisonTheCounter() {
        val run = MovementSession(StepSource.COUNTER, 100)
        run.sample(105, 200f, 120)
        run.sample(105, 350f, 120)
        run.sample(104, 0f, 120)
        run.sample(110, Float.NaN, 120)
        run.sample(111, -1f, 120)
        run.sample(112, 3.5f, 120)
        run.sample(113, Float.MAX_VALUE, 120)
        run.sample(114, 201f, 120)
        assertEquals("1 step detected", run.finish(120)?.count)
    }

    @Test fun resetAndInvalidStopTimesFailClosed() {
        val run = MovementSession(StepSource.COUNTER, 0)
        run.sample(1, 5200f, 2)
        run.sample(2, 5202f, 2)
        run.sample(3, 1f, 3)
        assertFalse(run.active)
        assertNull(run.finish(4))
        val detector = MovementSession(StepSource.DETECTOR, 50)
        detector.sample(60, 1f, 60)
        assertNull(detector.finish(55))
    }

    @Test fun discardedAndFinishedSessionsIgnoreAllLateEvents() {
        val run = MovementSession(StepSource.DETECTOR, 0)
        run.sample(1, 1f, 2)
        run.discard()
        run.discard()
        run.sample(2, 1f, 3)
        assertNull(run.reading(3))
        assertNull(run.finish(4))
        val next = MovementSession(StepSource.DETECTOR, 10)
        next.sample(11, 1f, 12)
        assertEquals(MovementSummary(1, 0), next.finish(12))
        next.sample(13, 1f, 14)
        assertNull(next.finish(14))
    }

    @Test fun fictionalStepsAdvanceOnlyOnDemandAndResetOnExit() {
        val run = DemoSteps()
        assertEquals(MovementSummary(12, 10), run.reading())
        run.advance()
        assertEquals(MovementSummary(24, 20), run.finish())
        run.advance()
        assertNull(run.reading())
        val fresh = DemoSteps()
        assertEquals(MovementSummary(12, 10), fresh.reading())
        fresh.discard()
        assertNull(fresh.finish())
    }
}
