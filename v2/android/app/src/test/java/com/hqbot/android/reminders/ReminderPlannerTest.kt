package com.hqbot.android.reminders

import java.io.IOException
import java.time.ZoneOffset
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

internal class ReminderPlannerTest {
    private val list = ReminderList("paper", "Paper crafts")
    private val index = ReminderIndex(list, emptySet())
    private val a = CalendarReminder(1, "Fold a crane", ReminderDeadline("2031-04-05"), false,
        reminderUidKey("crane-fold"), emptyList())
    private val b = CalendarReminder(2, "Paint the wings", null, true, reminderUidKey("paint-wings"), emptyList())
    private val c = CalendarReminder(3, "Hang the mobile", null, false, null, emptyList())
    private val calendar = ReminderCalendar(listOf(a, b, c), emptyList(), emptyList())

    private class Store(var record: String? = null) {
        var writes = 0
        var failAt = 0
        val journal = ReminderJournal({ record }, {
            writes++
            if (writes == failAt) throw IOException("Fictional storage failure")
            record = it
        })
    }

    private inner class Tasks(
        val action: suspend (CalendarReminder) -> ReminderCreation = { ReminderCreation.Open { true } }
    ) : ReminderTasks {
        var latest = index
        var reads = 0
        val sent = mutableListOf<CalendarReminder>()
        override suspend fun refresh(): ReminderIndex {
            reads++
            return latest
        }
        override suspend fun create(item: CalendarReminder): ReminderCreation {
            sent.add(item)
            return action(item)
        }
    }

    private suspend fun preview(store: Store, source: ReminderCalendar = calendar, tasks: ReminderIndex = index) =
        ReminderPreview(source, tasks, ReminderHistory.load(store.journal))

    private suspend fun all(store: Store) = preview(store).review(setOf(1, 2, 3))

    @Test fun previewAndReviewCannotSendAndInvalidSelectionsAreRejected() = runBlocking {
        val store = Store()
        val tasks = Tasks()
        val choices = preview(store, tasks = index.copy(known = b.keys))
        assertEquals(listOf(1, 3), choices.available)
        for (selection in listOf(emptySet(), setOf(2), setOf(1, 4))) {
            try {
                choices.review(selection)
                fail("Only nonempty selections of available reminders may be reviewed")
            } catch (_: IllegalArgumentException) { }
        }
        val many = (1..(MAX_IMPORT + 1)).map { c.copy(number = it, title = "Craft $it") }
        val longList = preview(store, calendar.copy(reminders = many))
        assertTrue(runCatching { longList.review(longList.available.toSet()) }.isFailure)
        val selected = mutableSetOf(3, 1)
        val review = choices.review(selected)
        selected.clear()
        assertEquals(listOf(a, c), review.items)
        assertEquals(0, tasks.reads)
        assertEquals(0, store.writes)
        assertNull(store.record)
    }

    @Test fun rejectsConflictingIdentitiesAndDetectsSameTaskAcrossOffsetsAndStatus() = runBlocking {
        val one = c.copy(number = 4, title = "  Hang   THE mobile ", completed = true)
        val two = a.copy(number = 5, title = "Revised crane")
        val three = c.copy(number = 6, title = "Mount signs", deadline = ReminderDeadline("2032-07-01T14:30:00-05:00"))
        val existing = reminderKeys("Mount signs", ReminderDeadline("2032-07-01T19:30:00Z"), null)
        val choices = preview(Store(), calendar.copy(reminders = listOf(a, b, c, one, two, three)),
            index.copy(known = existing + reminderUidKey("paint-wings")))
        assertEquals(listOf(3), choices.available)
        assertTrue(choices.choices[0].blocked!!.contains("conflicting"))
        assertTrue(choices.choices[3].blocked!!.contains("Duplicate"))
        assertTrue(choices.choices[4].blocked!!.contains("conflicting"))
        assertTrue(choices.choices.last().blocked!!.contains("HQ"))
    }

    @Test fun confirmsExactlySelectedRowsOnceAndPersistsOnlyFingerprints() = runBlocking {
        val store = Store()
        val review = preview(store).review(setOf(2, 1))
        val completed = mutableListOf<Int>()
        val tasks = Tasks { item ->
            assertTrue(store.record!!.lines().any { it.startsWith("P ") })
            ReminderCreation.Open {
                completed.add(item.number)
                true
            }
        }
        val progress = mutableListOf<Int>()
        val result = importReviewed(review, store.journal, tasks, { true }, progress = { progress.add(it) })
        assertEquals(2, result.imported)
        assertEquals(listOf(a, b), tasks.sent)
        assertEquals(listOf(2), completed)
        assertEquals(listOf(1, 2), progress)
        assertEquals(0, importReviewed(review, store.journal, tasks, { true }).imported)
        assertEquals(1, tasks.reads)
        val saved = store.record!!
        assertFalse(saved.contains("crane"))
        assertFalse(saved.contains("2031-04-05"))
        assertFalse(saved.contains("paint-wings"))
        assertTrue(saved.lines().drop(1).all { it.startsWith("D ") })
        val edited = a.copy(title = "Renamed", deadline = null, completed = true)
        val importedAgain = b.copy(uidKey = null, completed = false)
        assertEquals(listOf(3), preview(Store(saved), calendar.copy(reminders = listOf(edited, importedAgain, c))).available)
        assertEquals(listOf(1, 2, 3), preview(Store()).available)
    }

    @Test fun floatingReminderWithoutIdCannotBeReplayedAfterTravel() = runBlocking {
        val text = "BEGIN:VCALENDAR\nBEGIN:VTODO\nSUMMARY:Fold stars\nDUE:20320203T140000\nEND:VTODO\nEND:VCALENDAR"
        val first = parseReminderCalendar(text.byteInputStream(), ZoneOffset.ofHours(-4))
        val later = parseReminderCalendar(text.byteInputStream(), ZoneOffset.ofHours(2))
        val store = Store()
        val result = importReviewed(preview(store, first).review(setOf(1)), store.journal, Tasks(), { true })
        assertEquals(1, result.imported)
        assertTrue(preview(Store(store.record), later).available.isEmpty())
    }

    @Test fun lostCreateReplyStopsTheBatchAndBlocksNewOrStalePreviewsAfterRestart() = runBlocking {
        val store = Store()
        val review = all(store)
        val stale = preview(store).review(setOf(2))
        val tasks = Tasks { item ->
            if (item == b) throw IOException("Fictional dropped reply")
            ReminderCreation.Open { true }
        }
        val result = importReviewed(review, store.journal, tasks, { true })
        assertEquals(listOf(ImportOutcome.IMPORTED, ImportOutcome.UNCONFIRMED, ImportOutcome.NOT_SENT), result.outcomes)
        assertEquals(1, result.needsCheck)
        assertTrue(result.refresh)
        assertFalse(result.notice.orEmpty().contains("Fictional"))
        val reboot = Store(store.record)
        val again = preview(reboot)
        assertEquals(listOf(3), again.available)
        assertTrue(again.choices[1].blocked!!.contains("wasn’t fully confirmed"))
        val newFile = calendar.copy(reminders = listOf(b.copy(title = "Updated paint list", completed = false)))
        assertTrue(preview(reboot, newFile).available.isEmpty())
        assertEquals(ImportOutcome.UNCONFIRMED, importReviewed(stale, reboot.journal, tasks, { true }).outcomes.single())
        assertEquals(listOf(a, b), tasks.sent)
    }

    @Test fun completionFailureDoesNotCreateAnotherTaskOrRepeatThePatch() = runBlocking {
        val store = Store()
        var attempts = 0
        val tasks = Tasks {
            ReminderCreation.Open {
                attempts++
                throw CancellationException("Fictional timeout")
            }
        }
        val report = importReviewed(preview(store).review(setOf(2, 3)), store.journal, tasks, { true })
        assertEquals(listOf(ImportOutcome.CHECK_COMPLETION, ImportOutcome.NOT_SENT), report.outcomes)
        assertEquals(1, attempts)
        assertEquals(listOf(b), tasks.sent)
        assertEquals(listOf(1, 3), preview(Store(store.record)).available)
    }

    @Test fun onlyTheRequestedCompletionStateIsAccepted() = runBlocking {
        val store = Store()
        val tasks = Tasks { ReminderCreation.Completed }
        val report = importReviewed(preview(store).review(setOf(2, 3)), store.journal, tasks, { true })
        assertEquals(listOf(ImportOutcome.IMPORTED, ImportOutcome.CHECK_TASK), report.outcomes)
        val other = Store()
        val mismatch = importReviewed(all(other), other.journal, Tasks { ReminderCreation.Unexpected }, { true })
        assertEquals(ImportOutcome.CHECK_TASK, mismatch.outcomes.first())
        assertEquals(listOf(2, 3), preview(Store(other.record)).available)
    }

    @Test fun readsFreshPermissionsDestinationAndDuplicatesBeforeAnyWrite() = runBlocking {
        val store = Store()
        val tasks = Tasks()
        for (destination in listOf(null, list.copy(name = "Renamed"), list.copy(section = "other"))) {
            tasks.latest = index.copy(destination = destination)
            assertEquals(0, importReviewed(all(store), store.journal, tasks, { true }).imported)
        }
        assertEquals(0, importReviewed(all(store), store.journal, tasks, { false }).imported)
        assertEquals(3, tasks.reads)
        assertTrue(tasks.sent.isEmpty())
        assertNull(store.record)
        tasks.latest = index.copy(known = a.keys + c.keys)
        val result = importReviewed(all(store), store.journal, tasks, { true })
        assertEquals(listOf(ImportOutcome.DUPLICATE, ImportOutcome.IMPORTED, ImportOutcome.DUPLICATE), result.outcomes)
        assertEquals(listOf(b), tasks.sent)
    }

    @Test fun accountChangeBetweenCreateAndCompletePreventsFurtherWrites() = runBlocking {
        val store = Store()
        var current = true
        var completions = 0
        val tasks = Tasks {
            current = false
            ReminderCreation.Open {
                completions++
                true
            }
        }
        val report = importReviewed(preview(store).review(setOf(2, 3)), store.journal, tasks, { current })
        assertEquals(ImportOutcome.CHECK_COMPLETION, report.outcomes.first())
        assertEquals(listOf(b), tasks.sent)
        assertEquals(0, completions)
        assertEquals(listOf(1, 3), preview(Store(store.record)).available)
    }

    @Test fun stopBetweenTasksKeepsConfirmedResultsAndDoesNotReserveTheRest() = runBlocking {
        val store = Store()
        val tasks = Tasks()
        val result = importReviewed(all(store), store.journal, tasks, { true }, stopped = { tasks.sent.isNotEmpty() })
        assertEquals(listOf(ImportOutcome.IMPORTED, ImportOutcome.NOT_SENT, ImportOutcome.NOT_SENT), result.outcomes)
        assertEquals(listOf(2, 3), preview(Store(store.record)).available)
        assertEquals(listOf(a), tasks.sent)
    }

    @Test fun accountChangeWhileReservingPreventsEvenTheFirstCreate() = runBlocking {
        val store = Store()
        val tasks = Tasks()
        var active = true
        val journal = ReminderJournal({ store.record }, {
            store.record = it
            active = false
        })
        val report = importReviewed(all(store), journal, tasks, { active })
        assertEquals(1, tasks.reads)
        assertTrue(tasks.sent.isEmpty())
        assertTrue(report.outcomes.all { it == ImportOutcome.NOT_SENT })
    }

    @Test fun failedPreflightLeavesNoReservationsOrTaskChanges() = runBlocking {
        val store = Store()
        val tasks = object : ReminderTasks {
            override suspend fun refresh(): ReminderIndex = throw IOException("Fictional read failure")
            override suspend fun create(item: CalendarReminder): ReminderCreation =
                throw AssertionError("No task may be created without a fresh snapshot")
        }
        val report = importReviewed(all(store), store.journal, tasks, { true })
        assertTrue(report.outcomes.all { it == ImportOutcome.NOT_SENT })
        assertNull(store.record)
        assertFalse(report.refresh)
        assertFalse(report.notice.orEmpty().contains("Fictional"))
    }

    @Test fun unavailableCorruptedOrUncommittedJournalBlocksDelivery() = runBlocking {
        val store = Store()
        val tasks = Tasks()
        for (broken in listOf(
            ReminderJournal({ throw IOException() }, { }),
            ReminderJournal({ "hq-reminders/1" }, { }),
            ReminderJournal({ "hq-reminders/1\nP bad" }, { }),
            ReminderJournal({ "" }, { }),
            ReminderJournal({ null }, { throw IOException() }),
            ReminderJournal({ null }, { })
        )) {
            val result = importReviewed(all(store), broken, tasks, { true })
            assertTrue(result.outcomes.all { it == ImportOutcome.NOT_SENT })
        }
        assertTrue(tasks.sent.isEmpty())
        store.failAt = 2
        val report = importReviewed(all(store), store.journal, tasks, { true })
        assertEquals(1, report.imported)
        assertEquals(listOf(a), tasks.sent)
        assertEquals(listOf(2, 3), preview(Store(store.record)).available)
    }

    @Test fun cancelledInFlightWriteLeavesPendingAndAnotherWindowCannotSubmitIt() = runBlocking {
        withTimeout(5000) {
            val store = Store()
            val first = all(store)
            val second = all(store)
            val entered = CompletableDeferred<Unit>()
            val tasks = Tasks {
                entered.complete(Unit)
                awaitCancellation()
            }
            val sending = launch { importReviewed(first, store.journal, tasks, { true }) }
            entered.await()
            val other = async { importReviewed(second, store.journal, tasks, { true }) }.await()
            assertEquals(0, other.imported)
            sending.cancelAndJoin()
            assertEquals(listOf(a), tasks.sent)
            assertEquals(listOf(2, 3), preview(Store(store.record)).available)
        }
    }
}
