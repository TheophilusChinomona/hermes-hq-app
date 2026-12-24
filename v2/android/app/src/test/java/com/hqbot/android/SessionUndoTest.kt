package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

class SessionUndoTest {
    @Test fun batchesGrowWithoutMutatingAnOlderClockOrMixingOperations() = runTest {
        val fixture = SampleWorkspace()
        val ivy = DemoGateway("ivy", fixture, this) {}
        val wren = DemoGateway("wren", fixture, this) {}
        val reviewed = SessionUndo(ivy, ThreadRef("ivy", "floor", "Floor plan"), true)
        val next = SessionUndo(wren, ThreadRef("wren", "floor", "Floor plan"), true)
        val archived = SessionUndo(ivy, ThreadRef("ivy", "paper", "Paper samples"))
        val first = SessionBatch(reviewed)
        val both = requireNotNull(first.append(next))
        assertEquals(setOf(reviewed.thread.key), first.keys)
        assertEquals(setOf(reviewed.thread.key, next.thread.key), both.keys)
        assertEquals("Deleting 2 chats…", both.label)
        assertNull(both.append(reviewed))
        assertNull(both.append(archived))
        assertNull(SessionBatch(archived).append(next))
    }

    @Test fun delayedDeleteRequiresTheSameOwnerStateAndVisibleAccount() = runTest {
        val bot = DemoGateway("ivy", SampleWorkspace(), this) {}
        val row = ThreadRef("ivy", "side", "Review table", updated = 40)
        val review = SessionUndo(bot, row, true)
        assertTrue(review.stillMatches(row, true, true, true))
        assertFalse(review.stillMatches(row, false, true, true))
        assertFalse(review.stillMatches(row, true, false, true))
        assertFalse(review.stillMatches(row, true, true, false))
        for (changed in listOf(null, row.copy(profile = "other"), row.copy(sid = "other"), row.copy(title = "New title"),
                row.copy(updated = 41), row.copy(archived = true), row.copy(hidden = true), row.copy(protected = true))) {
            assertFalse(review.stillMatches(changed, true, true, true))
        }
        assertFalse(SessionUndo(bot, row.copy(profile = "other"), true).stillMatches(row, true, true, true))
    }
}
