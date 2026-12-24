package com.hqbot.android.agenda

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class AgendaSessionTest {
    private class Visit(initial: AgendaAccess = AgendaAccess.Granted) {
        var access = initial
        var owner = true
        var closed = 0
        var stoppedReads = 0
        var launched = 0
        var accept: () -> Boolean = { true }
        val drafts = mutableListOf<String>()
        val history = mutableListOf<String>()
        val flow = AgendaSession(
            AgendaStudio.today, initial == AgendaAccess.Granted,
            current = { owner },
            access = { access },
            cancelRead = { stoppedReads++ },
            onDraft = { text ->
                drafts.add(text)
                accept()
            },
            onEvent = { history.add(it) },
            onClose = { closed++ },
        )
        val page get() = flow.state.value
        val chooser get() = page as AgendaPage.Choose

        fun prompt(): AgendaPage.Permission {
            flow.request(chooser) { launched++ }
            return page as AgendaPage.Permission
        }

        fun read(): AgendaPage.Reading {
            flow.preview(chooser)
            return page as AgendaPage.Reading
        }

        fun list(): AgendaPage.Events {
            val ticket = read()
            flow.receive(ticket, AgendaStudio.events(ticket.day))
            return page as AgendaPage.Events
        }

        fun review(): AgendaPage.Review {
            flow.select(list(), 1)
            return page as AgendaPage.Review
        }
    }

    @Test fun aPermissionGrantAndDateChangesNeverStartARead() {
        val v = Visit(AgendaAccess.Denied)
        val initial = v.chooser
        v.flow.preview(initial)
        assertSame(initial, v.page)
        assertEquals(0, v.launched)
        val prompt = v.prompt()
        v.flow.request(initial) { error("A second prompt opened") }
        v.flow.interrupt() // Android can pause HQ to ask.
        assertSame(prompt, v.page)
        v.flow.permissionResult(prompt, false)
        assertEquals(AgendaAccess.Denied, v.chooser.notice)
        assertFalse(v.chooser.granted)
        val retry = v.prompt()
        v.access = AgendaAccess.Granted
        v.flow.permissionResult(prompt, true)
        assertSame(retry, v.page)
        v.flow.permissionResult(retry, true)
        assertTrue(v.chooser.granted)
        val tomorrow = AgendaStudio.today.shift(1)
        v.flow.choose(v.chooser, tomorrow.date)
        assertEquals(tomorrow, v.chooser.day)
        v.flow.choose(v.chooser, LocalDate.of(1969, 12, 31))
        assertEquals(tomorrow, v.chooser.day)
        assertEquals(2, v.launched)
        assertEquals(listOf("Denied"), v.history)
        assertTrue(v.drafts.isEmpty())
        assertEquals(tomorrow, v.read().day)
    }

    @Test fun permissionResultMustStillMatchTheLiveGrantAndOwner() {
        val v = Visit(AgendaAccess.Denied)
        v.flow.permissionResult(v.prompt(), true)
        assertFalse(v.chooser.granted)
        val pending = v.prompt()
        v.owner = false
        v.access = AgendaAccess.Granted
        v.flow.permissionResult(pending, true)
        assertTrue(v.page is AgendaPage.Closed)
        assertEquals(listOf("Denied"), v.history)
        assertTrue(v.drafts.isEmpty())
    }

    @Test fun cancellationAndLauncherFailureHaveSeparateRecoverableOutcomes() {
        val v = Visit(AgendaAccess.Denied)
        v.flow.request(v.chooser) { throw IllegalStateException("Fictional provider detail") }
        assertEquals(AgendaAccess.Unavailable, v.chooser.notice)
        assertFalse(v.chooser.granted)
        val pending = v.prompt()
        v.flow.back(pending)
        val next = v.chooser
        v.flow.permissionResult(pending, true)
        assertSame(next, v.page)
        v.flow.cancel(next)
        v.flow.cancel(next)
        assertEquals(1, v.closed)
        assertEquals(listOf("Unavailable", "Canceled", "Canceled"), v.history)
        assertTrue(v.drafts.isEmpty())
    }

    @Test fun onlyTheNewestBoundedPreviewCanBeSelected() {
        val v = Visit()
        val first = v.read()
        v.flow.back(first)
        val second = v.read()
        v.flow.receive(first, AgendaStudio.events(first.day))
        assertSame(second, v.page)
        val sample = AgendaStudio.events(first.day)
        v.flow.receive(second, List(40) { sample[it % sample.size] })
        val list = v.page as AgendaPage.Events
        assertEquals(AGENDA_LIMIT, list.items.size)
        v.flow.select(list, -1)
        v.flow.select(list, AGENDA_LIMIT)
        assertSame(list, v.page)
        v.flow.select(list, 1)
        val review = v.page as AgendaPage.Review
        assertFalse(review.title)
        assertFalse(review.end)
        assertTrue(v.drafts.isEmpty())
        assertEquals(listOf("Canceled"), v.history)
    }

    @Test fun theExactVisibleRevisionCanBeAcceptedOnlyOnce() {
        val v = Visit()
        val bare = v.review()
        v.flow.fields(bare, title = true)
        val titled = v.page as AgendaPage.Review
        v.flow.fields(titled, end = true)
        val visible = v.page as AgendaPage.Review
        v.flow.insert(bare)
        v.flow.insert(titled)
        assertTrue(v.drafts.isEmpty())
        v.accept = {
            v.flow.insert(visible)
            true
        }
        v.flow.insert(visible)
        v.flow.insert(visible)
        assertEquals(listOf(visible.text), v.drafts)
        assertEquals(listOf("Draft accepted"), v.history)
        assertEquals(1, v.closed)
        assertTrue(v.page is AgendaPage.Closed)
    }

    @Test fun returningToAnotherEventClearsEveryOptionalField() {
        val v = Visit()
        val first = v.review()
        v.flow.fields(first, title = true, end = true)
        val complete = v.page as AgendaPage.Review
        v.flow.back(complete)
        val list = v.page as AgendaPage.Events
        v.flow.select(first.list, 2)
        assertSame(list, v.page)
        v.flow.select(list, 0)
        val other = v.page as AgendaPage.Review
        assertFalse(other.title)
        assertFalse(other.end)
        assertFalse(other.text.contains("Jasper"))
        assertFalse(other.text.contains("Scout"))
        v.flow.insert(complete)
        assertTrue(v.drafts.isEmpty())
        v.flow.cancel(other)
        assertEquals(listOf("Canceled"), v.history)
    }

    @Test fun aRejectedHandoffNeedsAnotherExplicitTap() {
        val v = Visit()
        v.accept = { false }
        val original = v.review()
        v.flow.insert(original)
        val retry = v.page as AgendaPage.Review
        assertNotSame(original, retry)
        assertTrue(retry.rejected)
        assertEquals(original.text, retry.text)
        assertEquals(0, v.closed)
        v.flow.insert(original)
        assertEquals(1, v.drafts.size)
        v.accept = { true }
        v.flow.insert(retry)
        assertEquals(listOf("Unavailable", "Draft accepted"), v.history)
        assertEquals(1, v.closed)
    }

    @Test fun losingForegroundCancelsTheReadAndForgetsTheReview() {
        val v = Visit()
        val pending = v.read()
        v.flow.interrupt()
        v.flow.interrupt()
        assertEquals(1, v.stoppedReads)
        v.flow.receive(pending, AgendaStudio.events(pending.day))
        assertEquals(AgendaAccess.Stopped, v.chooser.notice)
        val review = v.review()
        v.flow.interrupt()
        v.flow.insert(review)
        assertEquals(AgendaAccess.Stopped, v.chooser.notice)
        assertTrue(v.drafts.isEmpty())
        assertEquals(listOf("Session stopped", "Session stopped"), v.history)
    }

    @Test fun aTimedOutReadCannotOverwriteAnEmptyRetryOrResurfaceAfterDismissal() {
        val v = Visit()
        val expired = v.read()
        v.flow.fail(expired, AgendaAccess.Unavailable)
        assertEquals(1, v.stoppedReads)
        assertTrue(v.chooser.granted)
        v.flow.choose(v.chooser, AgendaStudio.today.shift(2).date)
        val empty = v.list()
        assertTrue(empty.items.isEmpty())
        v.flow.receive(expired, AgendaStudio.events(expired.day))
        v.flow.fail(expired, AgendaAccess.Denied)
        v.flow.select(empty, 0)
        assertSame(empty, v.page)
        v.flow.cancel(empty)
        v.flow.receive(expired, AgendaStudio.events(expired.day))
        assertTrue(v.page is AgendaPage.Closed)
        assertEquals(listOf("Unavailable", "Canceled"), v.history)
        assertTrue(v.drafts.isEmpty())
    }

    @Test fun aLiveGrantCannotLaunchASecondPromptOrStartAnAutomaticPreview() {
        val v = Visit(AgendaAccess.Denied)
        v.access = AgendaAccess.Granted
        v.flow.request(v.chooser) { v.launched++ }
        assertTrue(v.chooser.granted)
        v.flow.request(v.chooser) { v.launched++ }
        assertEquals(0, v.launched)
        assertTrue(v.history.isEmpty())
        assertTrue(v.drafts.isEmpty())
    }

    @Test fun lockRevocationAndProviderFailureBlockEverySensitiveBoundary() {
        mapOf(
            AgendaAccess.Stopped to "Session stopped",
            AgendaAccess.Denied to "Denied",
            AgendaAccess.Unavailable to "Unavailable",
        ).forEach { (status, outcome) ->
            val v = Visit()
            v.access = status
            v.flow.preview(v.chooser)
            assertEquals(status, v.chooser.notice)
            assertEquals(listOf(outcome), v.history)
            val reading = Visit()
            val ticket = reading.read()
            reading.access = status
            reading.flow.receive(ticket, AgendaStudio.events(ticket.day))
            assertEquals(status, reading.chooser.notice)
            assertEquals(1, reading.stoppedReads)
            val listing = Visit()
            val list = listing.list()
            listing.access = status
            listing.flow.select(list, 1)
            assertEquals(status, listing.chooser.notice)
            val inserting = Visit()
            val review = inserting.review()
            inserting.access = status
            inserting.flow.insert(review)
            assertEquals(status, inserting.chooser.notice)
            assertTrue(inserting.drafts.isEmpty())
            assertEquals(listOf(outcome), inserting.history)
        }
    }

    @Test fun aChangedOwnerOrDisposalCannotReceiveAnOldPreviewOrAnAuditEntry() {
        val reading = Visit()
        val ticket = reading.read()
        reading.owner = false
        reading.flow.receive(ticket, AgendaStudio.events(ticket.day))
        assertTrue(reading.page is AgendaPage.Closed)
        assertEquals(1, reading.stoppedReads)
        assertTrue(reading.history.isEmpty())
        for (dispose in listOf(true, false)) {
            val v = Visit()
            val old = v.review()
            if (dispose) v.flow.dispose() else v.owner = false
            v.flow.insert(old)
            v.flow.cancel(old)
            assertTrue(v.page is AgendaPage.Closed)
            assertTrue(v.history.isEmpty())
            assertTrue(v.drafts.isEmpty())
            assertEquals(0, v.closed)
        }
    }
}
