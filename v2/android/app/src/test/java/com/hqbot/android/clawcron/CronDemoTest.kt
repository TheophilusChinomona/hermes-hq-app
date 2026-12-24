package com.hqbot.android.clawcron

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class CronDemoTest {
    private suspend fun demo(): ReviewedCron.Session {
        val demo = CronDemo(clock = { FIXED_NOW })
        val session = ReviewedCron.Session(demo.link, { 50L }, { FIXED_NOW })
        session.resume()
        session.refresh()
        assertTrue(session.owner.demo)
        assertFalse(session.display.error)
        return session
    }

    @Test fun offlineBrowseTranscriptAndScratchpadUseTheSameSession() = runBlocking<Unit> {
        val session = demo()
        val initial = checkNotNull(session.display.directory)
        assertEquals(4, initial.jobs.size)
        assertEquals(4L, session.display.scheduler?.jobs)
        assertTrue(initial.jobs.all { it.owner == "ivy" })
        assertEquals(JobSection.Attention, initial.find("garden")?.section(FIXED_NOW))
        assertEquals(JobSection.Running, initial.find("proof")?.section(FIXED_NOW))
        session.open(checkNotNull(initial.find("brief")))
        session.runs()
        assertEquals(3, session.display.runs?.size)
        session.inspect(checkNotNull(session.display.runs).first())
        assertEquals(1, session.display.transcript?.lines?.size)
        session.moreMessages()
        assertEquals(2, session.display.transcript?.lines?.size)
        assertTrue(session.back())
        assertTrue(session.back())
        session.openNotes()
        session.updateNotes(checkNotNull(session.display.notes), "Keep the fictional brief short.")
        session.approve(CronAction.SaveNotes)
        assertEquals("Scratchpad saved.", session.display.notice)
        session.approve(CronAction.ClearNotes)
        assertEquals("Scratchpad cleared.", session.display.notice)
        assertEquals("", session.display.notes?.text)
        assertTrue(session.back())
        assertTrue(session.back())
        assertFalse(session.back())
    }

    @Test fun offlineCloneIsPausedAndRunRequiresSeparateApproval() = runBlocking<Unit> {
        val session = demo()
        session.open(checkNotNull(session.display.directory?.find("brief")))
        session.edit(CronAction.Copy, session.display.selected)
        val form = checkNotNull(session.display.form)
        assertTrue(form.draft.name.endsWith("(copy)"))
        assertFalse(form.draft.enabled)
        assertEquals("UTC", form.draft.timing.zone)
        assertEquals("0", form.draft.timing.stagger)
        session.approve(CronAction.Copy)
        assertEquals("Copy created.", session.display.notice)
        val clone = checkNotNull(session.display.directory).jobs.single { it.title.endsWith("(copy)") }
        assertNotEquals("brief", clone.id)
        session.open(clone)
        session.runs()
        assertTrue(session.display.runs.orEmpty().isEmpty())
        session.back()
        session.approve(CronAction.Run)
        assertFalse(checkNotNull(session.display.selected).enabled)
        session.runs()
        assertEquals(1, session.display.runs?.size)
        session.back()
        session.approve(CronAction.Resume)
        assertTrue(checkNotNull(session.display.selected).enabled)
        session.approve(CronAction.Pause)
        assertFalse(checkNotNull(session.display.selected).enabled)
        session.approve(CronAction.Delete)
        assertEquals(4, session.display.directory?.jobs?.size)
        assertEquals(4, demo().display.directory?.jobs?.size)
    }

    @Test fun offlineCreateEditAndSwitchSessionPreserveLocalDraftUntilConfirmation() = runBlocking<Unit> {
        val session = demo()
        session.edit(CronAction.Create, null)
        session.loadModels()
        assertEquals(listOf("sample/fern", "sample/iris", "sample/leaf"), session.display.models)
        session.changeDraft {
            copy(name = "Sample colors", prompt = "Name three colors", target = "main",
                timing = Timing("0 8 * * 1,3,5", "UTC"), enabled = true)
        }
        val first = session.prepare(CronAction.Create)
        session.dismiss(first)
        assertTrue(session.display.dirty)
        assertEquals(4, session.display.directory?.jobs?.size)
        session.approve(CronAction.Create)
        val created = checkNotNull(session.display.directory).jobs.single { it.title == "Sample colors" }
        assertEquals("systemEvent", created.kind)
        session.open(created)
        session.edit(CronAction.Edit, session.display.selected)
        session.changeDraft { copy(target = "isolated", model = "sample/fern", thinking = "medium", timeout = "55") }
        session.approve(CronAction.Edit)
        val edited = checkNotNull(session.display.selected)
        assertEquals("agentTurn", edited.kind)
        assertEquals("sample/fern", edited.model)
        assertEquals("Name three colors", edited.prompt)
        assertEquals(55L, edited.timeout)
        assertTrue(edited.enabled)
        assertFalse(session.display.error)
        assertFalse(session.display.uncertain)
    }
}
