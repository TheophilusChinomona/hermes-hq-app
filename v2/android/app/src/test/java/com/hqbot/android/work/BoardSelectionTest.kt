package com.hqbot.android.work

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import org.junit.Assert.*
import org.junit.Test

class BoardSelectionTest {
    @Test fun createSwitchRenameAndArchiveStartReadsEvenWithoutAnotherFrame() = runTest {
        val read = mutableListOf<String?>()
        val boards = BoardSelection(backgroundScope, StandardTestDispatcher(testScheduler)) { slug ->
            read += slug
            slug ?: "Paper bench"
        }
        assertTrue(boards.select(null))
        testScheduler.runCurrent()
        assertEquals("Paper bench", boards.load.data)
        assertTrue(boards.select("ink-room"))
        assertNull(boards.load.data)
        testScheduler.runCurrent()
        assertEquals("ink-room", boards.load.data)
        assertFalse(boards.select("ink-room"))
        boards.load.refresh()
        testScheduler.runCurrent()
        assertTrue(boards.select(null, force = true))
        testScheduler.runCurrent()
        assertEquals("Paper bench", boards.load.data)
        assertEquals(listOf(null, "ink-room", "ink-room", null), read)
        boards.close()
    }

    @Test fun oldBoardReturningLastCannotReplaceNewCardsOrTriggerAFetch() = runTest {
        val stale = CompletableDeferred<String>()
        val calls = mutableListOf<String?>()
        val boards = BoardSelection(backgroundScope, StandardTestDispatcher(testScheduler)) { slug ->
            calls += slug
            if (slug == "old") withContext(NonCancellable) { stale.await() } else "New cards"
        }
        boards.select("old")
        testScheduler.runCurrent()
        val retired = boards.load
        assertTrue(retired.loading)
        boards.select("new")
        testScheduler.runCurrent()
        assertEquals("New cards", boards.load.data)
        assertFalse(boards.load.loading)
        stale.complete("Old cards")
        retired.refresh()
        testScheduler.runCurrent()
        assertEquals(listOf("old", "new"), calls)
        assertEquals("new", boards.slug)
        assertEquals("New cards", boards.load.data)
        assertNotSame(retired, boards.load)
        boards.close()
    }

    @Test fun changingTheDefaultBoardInvalidatesAnEarlierImplicitSelection() = runTest {
        var current = "First"
        val boards = BoardSelection(backgroundScope, StandardTestDispatcher(testScheduler)) { current }
        boards.select(null)
        testScheduler.runCurrent()
        val retired = boards.load
        current = "Second"
        boards.select(null, force = true)
        assertNotSame(retired, boards.load)
        testScheduler.runCurrent()
        assertEquals("Second", boards.load.data)
        boards.close()
    }

    @Test fun interruptedNetworkReadShowsRetryWithoutAutomaticallyReplayingIt() = runTest {
        var calls = 0
        val boards = BoardSelection(backgroundScope, StandardTestDispatcher(testScheduler)) {
            if (++calls == 1) throw CancellationException("transport stopped")
            "Cards"
        }
        boards.select("sample")
        testScheduler.runCurrent()
        assertFalse(boards.load.loading)
        assertTrue(boards.load.error.orEmpty().contains("interrupted"))
        assertEquals(1, calls)
        boards.load.refresh()
        testScheduler.runCurrent()
        assertNull(boards.load.error)
        assertEquals("Cards", boards.load.data)
        assertEquals(2, calls)
        boards.close()
    }

    @Test fun repeatedChangesBeforeTheNextFrameOnlyReadTheLastBoard() = runTest {
        val calls = mutableListOf<String>()
        val boards = BoardSelection(backgroundScope, StandardTestDispatcher(testScheduler)) { slug ->
            checkNotNull(slug).also { calls += it }
        }
        repeat(50) { boards.select("board-" + it) }
        testScheduler.runCurrent()
        assertEquals(listOf("board-49"), calls)
        assertEquals("board-49", boards.load.data)
        boards.close()
        boards.load.refresh()
        testScheduler.runCurrent()
        assertEquals(1, calls.size)
    }
}
