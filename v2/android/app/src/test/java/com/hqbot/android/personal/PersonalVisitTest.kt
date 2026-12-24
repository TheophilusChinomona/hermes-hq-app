package com.hqbot.android.personal

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PersonalVisitTest {
    private class Host(demo: Boolean = false) {
        var current = true
        var foreground = true
        var accepted = true
        var closes = 0
        val events = mutableListOf<String>()
        val drafts = mutableListOf<String>()
        var duringInsert: () -> Unit = {}
        val visit = PersonalVisit(
            demo, current = { current }, foreground = { foreground },
            onEvent = { events.add(it) },
            onDraft = {
                drafts.add(it)
                duringInsert()
                accepted
            },
            onClose = { closes++ },
        )
    }

    @Test fun historyReceivesOnlyTheFixedOutcomeVocabulary() {
        val host = Host()
        PersonalOutcome.entries.forEach(host.visit::event)
        assertEquals(
            listOf("Handoff requested", "Session stopped", "Draft accepted", "Denied", "Unavailable", "Canceled"),
            host.events,
        )
        assertTrue(host.drafts.isEmpty())
    }

    @Test fun aReviewAloneSendsNothingAndInsertUsesTheExactDisplayedTextOnce() {
        val host = Host()
        val reviewed = host.visit.preview(MovementSummary(12, 10).text)
        assertTrue(host.drafts.isEmpty())
        assertTrue(host.events.isEmpty())
        host.duringInsert = { assertFalse(host.visit.insert(reviewed)) }
        assertTrue(host.visit.insert(reviewed))
        assertFalse(host.visit.insert(reviewed))
        host.visit.close()
        assertEquals(listOf(reviewed), host.drafts)
        assertEquals(listOf("Draft accepted"), host.events)
        assertEquals(1, host.closes)
    }

    @Test fun aDeclinedInsertKeepsThePreviewAndCanRetryWithoutClaimingSuccess() {
        val host = Host()
        val reviewed = host.visit.preview(TimerRequest(600, "Tea").text)
        host.accepted = false
        assertFalse(host.visit.insert(reviewed))
        assertTrue(host.visit.ready())
        assertEquals(listOf("Unavailable"), host.events)
        assertEquals(0, host.closes)
        host.accepted = true
        assertTrue(host.visit.insert(reviewed))
        assertEquals(listOf(reviewed, reviewed), host.drafts)
        assertEquals(listOf("Unavailable", "Draft accepted"), host.events)
    }

    @Test fun backgroundStaleAndDisposedVisitsCannotInsertOrReportToANewChat() {
        val host = Host()
        host.foreground = false
        assertFalse(host.visit.ready())
        assertFalse(host.visit.insert("Fictional preview"))
        host.foreground = true
        host.current = false
        assertFalse(host.visit.insert("Fictional preview"))
        host.visit.event(PersonalOutcome.HANDOFF)
        host.visit.close()
        host.visit.dispose()
        host.current = true
        assertFalse(host.visit.ready())
        assertFalse(host.visit.insert("Fictional preview"))
        host.visit.event(PersonalOutcome.STOPPED)
        assertTrue(host.drafts.isEmpty())
        assertTrue(host.events.isEmpty())
        assertEquals(0, host.closes)
    }

    @Test fun aHostThatDismissesDuringInsertDoesNotReceiveASecondDismissal() {
        val host = Host()
        host.duringInsert = { host.current = false }
        assertTrue(host.visit.insert("Example"))
        assertTrue(host.events.isEmpty())
        assertEquals(0, host.closes)
    }

    @Test fun demoTextRemainsClearlyFictionalInTheDraft() {
        val host = Host(demo = true)
        val reviewed = host.visit.preview(MusicRequest("Indigo Kites").text)
        assertEquals("Demo · Music search · Indigo Kites", reviewed)
        assertTrue(host.visit.insert(reviewed))
        assertEquals(listOf(reviewed), host.drafts)
        assertEquals(listOf("Draft accepted"), host.events)
    }
}
