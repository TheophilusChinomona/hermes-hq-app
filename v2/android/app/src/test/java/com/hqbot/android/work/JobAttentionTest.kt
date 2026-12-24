package com.hqbot.android.work

import com.hqbot.android.obj
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class JobAttentionTest {
    private val now = Instant.parse("2026-12-02T18:00:00Z")
    private fun failed() = obj("profile" to "ivy", "id" to "calendar", "state" to "scheduled",
        "last_status" to "FAIL", "last_run_at" to now.minusSeconds(30).toString(),
        "prompt" to "PRIVATE LINE", "last_error" to "The fictional calendar is off.")

    @Test fun newRunAndDifferentBotProduceIndependentSeenMarks() {
        val row = failed()
        val current = row.jobSignal()
        val marks = listOf(current).attention(now, emptySet(), emptySet())
        assertEquals(1, marks.size)
        assertTrue(listOf(current).attention(now, emptySet(), marks).isEmpty())
        val next = row.put("last_run_at", now.toString()).jobSignal()
        val other = failed().put("profile", "otto").jobSignal()
        assertEquals(2, listOf(current, next, other).attention(now, emptySet(), marks).size)
        assertEquals("Needs attention", next.section(now, setOf(current.failure!!)))
    }

    @Test fun failureDismissalAffectsOnlyThisRunAndLeavesHistoryIntact() {
        val row = failed()
        val before = row.toString()
        val signal = row.jobSignal()
        val dismissed = setOf(checkNotNull(signal.failure))
        assertEquals("Scheduled", row.jobSection(now, dismissed))
        assertEquals(before, row.toString())
        assertEquals("Needs attention", row.jobSection(now))
        assertNull(signal.mark(now, dismissed))
        assertFalse(signal.toString().contains("PRIVATE LINE"))
        assertFalse(signal.toString().contains("calendar"))
    }

    @Test fun lateAlertSurvivesFailureDismissalAndDoesNotBecomeUnseen() {
        val issue = failed().put("next_run_at", now.minusSeconds(900).toString()).jobSignal()
        val previous = checkNotNull(issue.mark(now, emptySet()))
        assertEquals(now.plusSeconds(1), issue.changesAt())
        val dismissed = setOf(checkNotNull(issue.failure))
        assertNull(issue.mark(now, dismissed))
        val next = checkNotNull(issue.mark(now.plusSeconds(1), dismissed))
        assertNotEquals(previous, next)
        assertEquals(next, issue.mark(now.plusSeconds(1), emptySet()))
    }

    @Test fun explicitStatesOverrideStaleEvidence() {
        for (state in listOf("paused", "completed", "disabled", "running")) {
            val item = failed().put("state", state).put("next_run_at", now.minusSeconds(10000).toString()).jobSignal()
            assertNull(item.mark(now, emptySet()))
            assertNull(item.failure)
        }
        val error = failed().put("state", "error").jobSignal()
        assertNull(error.failure)
        assertNotNull(error.mark(now, emptySet()))
    }

    @Test fun unstampedEvidenceIsOpaqueAndSurvivesUnrelatedChanges() {
        val item = obj("id" to "j", "profile" to "ivy", "last_error" to "Fictional problem")
        val mark = checkNotNull(item.jobSignal().failure)
        assertTrue(Regex("[a-f0-9]{64}").matches(mark))
        assertEquals(mark, item.put("name", "Garden").jobSignal().failure)
        assertNotEquals(mark, item.put("last_error", "Another issue").jobSignal().failure)
    }

    @Test fun boundedMarksKeepNewestAndDoNotReorderExistingOnes() {
        val seen = (1..500).map(Int::toString)
        assertEquals(seen, seen.addJobMarks(setOf("123", "333")))
        assertEquals(seen.drop(1) + "501", seen.addJobMarks(setOf("123", "501")))
    }
}
