package com.hqbot.android.personal

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HandoffFlowTest {
    private var current = true
    private var foreground = true
    private val events = mutableListOf<String>()
    private var showing = Handoff.READY

    private fun review(demo: Boolean = false): HandoffFlow {
        val visit = PersonalVisit(
            demo, current = { current }, foreground = { foreground },
            onEvent = { events.add(it) }, onDraft = { error("No Insert tap") }, onClose = {},
        )
        return HandoffFlow(visit) { showing = it }
    }

    @Test fun onlyOneRequestCanLeaveAReviewAndReturnDoesNotMeanSuccess() {
        val flow = review()
        flow.returned()
        assertEquals(Handoff.READY, showing)
        assertTrue(events.isEmpty())
        flow.request {
            flow.request { error("Reentrant request") }
            Dispatch.REQUESTED
        }
        assertEquals(Handoff.WAITING, showing)
        flow.request { error("Second tap") }
        flow.returned()
        flow.returned()
        flow.request { error("A new review is required") }
        assertEquals(Handoff.RETURNED, showing)
        assertEquals(listOf("Handoff requested"), events)
    }

    @Test fun pausedOrWrongConversationCannotLaunch() {
        val flow = review()
        foreground = false
        flow.request { error("Paused") }
        foreground = true
        current = false
        flow.request { error("Stale chat") }
        assertEquals(Handoff.READY, showing)
        assertTrue(events.isEmpty())
    }

    @Test fun errorsAllowAnExplicitRetryWithoutAnAutomaticFallback() {
        val flow = review()
        flow.request { Dispatch.DENIED }
        assertEquals(Handoff.DENIED, showing)
        flow.returned()
        assertEquals(Handoff.DENIED, showing)
        flow.request { Dispatch.UNAVAILABLE }
        assertEquals(Handoff.UNAVAILABLE, showing)
        flow.request { Dispatch.REQUESTED }
        assertEquals(listOf("Denied", "Unavailable", "Handoff requested"), events)
    }

    @Test fun demoCannotInvokeEvenAnAccidentallySuppliedLauncher() {
        val flow = review(demo = true)
        for ((outcome, expected) in listOf(
            null to Handoff.CANCELED,
            Dispatch.DENIED to Handoff.DENIED,
            Dispatch.UNAVAILABLE to Handoff.UNAVAILABLE,
            Dispatch.REQUESTED to Handoff.RETURNED,
        )) {
            flow.request { error("Demo must never launch") }
            assertEquals(Handoff.DEMO_CHOICE, showing)
            flow.simulate(outcome)
            assertEquals(expected, showing)
        }
        assertEquals(listOf("Canceled", "Denied", "Unavailable", "Handoff requested"), events)
    }
}
