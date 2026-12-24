package com.hqbot.android.personal

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class MovementFlowTest {
    private var current = true
    private var foreground = true
    private val events = mutableListOf<String>()
    private val visit = PersonalVisit(
        demo = true, current = { current }, foreground = { foreground },
        onEvent = { events.add(it) },
        onDraft = { error("Only Insert may supply a draft") },
        onClose = {},
    )
    private var rendered: StepPage = StepPage.Intro()
    private val flow = MovementFlow(visit) { rendered = it }

    private fun ready() {
        flow.check { flow.checked(null) }
        assertEquals(StepPage.Ready, rendered)
    }

    @Test fun permissionAloneCannotStartARecordingAndLateGrantsAreIgnored() {
        flow.start { error("No access check") }
        flow.check {}
        flow.pause() // Android's permission sheet can pause the activity.
        assertEquals(StepPage.Checking, rendered)
        flow.discard()
        flow.checked(null)
        assertEquals(StepPage.Intro(), rendered)
        flow.start { error("Canceled permission") }
        ready()
        foreground = false
        flow.start { error("HQ is paused") }
        foreground = true
        current = false
        flow.start { error("The chat changed") }
        assertEquals(listOf("Canceled"), events)
    }

    @Test fun denialAndMissingSensorsReturnToCheckWithoutRegistering() {
        flow.check { flow.checked(StepIssue.DENIED) }
        assertEquals(StepPage.Intro(StepIssue.DENIED), rendered)
        flow.start { error("Permission denied") }
        flow.check { flow.checked(StepIssue.MISSING) }
        assertEquals(StepPage.Intro(StepIssue.MISSING), rendered)
        ready()
        flow.start { null }
        assertEquals(StepPage.Intro(StepIssue.UNAVAILABLE), rendered)
        assertEquals(listOf("Denied", "Unavailable", "Unavailable"), events)
    }

    @Test fun pausingClearsTheRunAndNeverRestartsIt() {
        ready()
        val run = DemoSteps()
        flow.start { run }
        assertSame(run, (rendered as StepPage.Counting).run)
        flow.start { error("Duplicate registration") }
        foreground = false
        flow.pause()
        assertNull(run.reading())
        assertEquals(StepPage.Intro(StepIssue.INTERRUPTED), rendered)
        foreground = true
        flow.stop(run)
        flow.start { error("Start needs a fresh review") }
        assertTrue(events.isEmpty())
    }

    @Test fun callbacksAndButtonsFromTheOldRunCannotAffectTheNextOne() {
        ready()
        lateinit var lost: (StepIssue) -> Unit
        val first = DemoSteps()
        flow.start { callback ->
            lost = callback
            first
        }
        flow.discard()
        assertNull(first.reading())
        ready()
        val second = DemoSteps()
        flow.start { second }
        lost(StepIssue.RESET)
        flow.stop(first)
        assertSame(second, (rendered as StepPage.Counting).run)
        flow.stop(second)
        flow.stop(second)
        assertEquals(MovementSummary(12, 10), (rendered as StepPage.Preview).summary)
        assertNull(second.reading())
        assertEquals(listOf("Canceled", "Session stopped"), events)
        flow.pause()
        assertEquals(StepPage.Intro(StepIssue.INTERRUPTED), rendered)
    }

    @Test fun revocationDuringStartOrStopDiscardsTheReading() {
        ready()
        val first = DemoSteps()
        flow.start { fail ->
            fail(StepIssue.DENIED)
            first
        }
        assertNull(first.reading())
        assertEquals(StepPage.Intro(StepIssue.DENIED), rendered)
        ready()
        val second = DemoSteps()
        flow.start { second }
        current = false
        flow.stop(second)
        assertNull(second.reading())
        assertEquals(StepPage.Intro(StepIssue.INTERRUPTED), rendered)
        assertEquals(listOf("Denied"), events)
    }

    @Test fun liveLossCannotBeMisreportedAsAnEmptyOrCompletedSession() {
        ready()
        lateinit var lost: (StepIssue) -> Unit
        val run = DemoSteps()
        flow.start { callback ->
            lost = callback
            run
        }
        lost(StepIssue.RESET)
        flow.stop(run)
        assertNull(run.reading())
        assertEquals(StepPage.Intro(StepIssue.RESET), rendered)
        assertEquals(listOf("Unavailable"), events)
    }
}
