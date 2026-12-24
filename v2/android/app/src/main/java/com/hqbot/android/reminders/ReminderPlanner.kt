package com.hqbot.android.reminders

import java.security.MessageDigest
import java.text.Normalizer
import java.time.DateTimeException
import java.time.OffsetDateTime
import java.util.Base64
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext

internal const val MAX_IMPORT = 50

private fun fingerprint(value: String): String = Base64.getUrlEncoder().withoutPadding()
    .encodeToString(MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)))

internal fun reminderUidKey(uid: String) = fingerprint("uid\u0000" + uid.trim())

internal fun deadlineIdentity(wire: String?): String {
    if (wire.isNullOrBlank()) return ""
    if (wire.length == 10) return wire
    return try {
        OffsetDateTime.parse(wire.replace(' ', 'T')).toInstant().toString()
    } catch (_: DateTimeException) {
        wire
    }
}

private val spacing = Regex("\\s+")

// Completion, owner, section and position may all change after import. None identifies a new reminder.
internal fun reminderKeys(title: String, deadline: ReminderDeadline?, uidKey: String?): Set<String> = buildSet {
    val name = Normalizer.normalize(title.trim(), Normalizer.Form.NFC).lowercase(Locale.ROOT).replace(spacing, " ")
    if (uidKey != null) add(uidKey)
    add(fingerprint("task\u0000" + name + "\u0000" + deadlineIdentity(deadline?.wire)))
    if (deadline?.floating == true) {
        // Reopening a file on a trip must not replay a UID-less floating reminder in another zone.
        add(fingerprint("floating\u0000" + name + "\u0000" + deadline.wire.take(19)))
    }
}

/**
 * The host supplies one encrypted record per gateway account's shared Tasks store, across Bot/list changes.
 * read returns null ONLY for a new record. On unreadable data or scope loss both callbacks must throw.
 * write atomically replaces the record and returns only after durable commit. Callbacks run on IO.
 *
 * Store the opaque string verbatim. The first line is hq-reminders/1. Each subsequent line holds
 * P (pending) or D (delivered), a space and a base64url SHA-256 fingerprint. No titles, UIDs or URIs.
 * This module is the sole writer. Never prune pending entries or treat corruption as an empty record.
 */
internal class ReminderJournal(
    val read: suspend () -> String?,
    val write: suspend (String) -> Unit
)

private const val HEADER = "hq-reminders/1"
private val journalLine = Regex("[PD] [a-zA-Z0-9_-]{43}")

internal class ReminderHistory private constructor(private val marks: MutableMap<String, Char>) {
    companion object {
        suspend fun load(journal: ReminderJournal): ReminderHistory = withContext(Dispatchers.IO) {
            val data = journal.read() ?: return@withContext ReminderHistory(mutableMapOf())
            val lines = data.lineSequence().iterator()
            check(lines.hasNext() && lines.next() == HEADER)
            val marks = mutableMapOf<String, Char>()
            for (line in lines) {
                check(journalLine.matches(line) && marks.put(line.substring(2), line[0]) == null)
            }
            check(marks.isNotEmpty())
            ReminderHistory(marks)
        }
    }

    fun pending(item: CalendarReminder) = item.keys.any { marks[it] == 'P' }

    fun blocked(item: CalendarReminder, known: Set<String>): String? = when {
        pending(item) -> "An earlier import wasn’t fully confirmed. Check Tasks. This reminder won’t be sent again."
        item.keys.any { marks[it] == 'D' } -> "Already imported on this device."
        item.keys.any { it in known } -> "Matches a task already in HQ."
        else -> null
    }

    suspend fun record(item: CalendarReminder, delivered: Boolean, journal: ReminderJournal) = withContext(Dispatchers.IO) {
        for (key in item.keys) marks[key] = if (delivered) 'D' else 'P'
        val data = buildString {
            append(HEADER)
            for ((key, mark) in marks) append('\n').append(mark).append(' ').append(key)
        }
        journal.write(data)
        check(journal.read() == data)
    }
}

internal data class ReminderList(val section: String, val name: String)
internal data class ReminderIndex(val destination: ReminderList?, val known: Set<String>)
internal data class ReminderChoice(val item: CalendarReminder, val blocked: String?)

internal class ReminderPreview(
    val calendar: ReminderCalendar,
    index: ReminderIndex,
    history: ReminderHistory
) {
    val destination = requireNotNull(index.destination)
    val choices: List<ReminderChoice>
    val available: List<Int>

    init {
        val seen = mutableSetOf<String>()
        val conflicts = calendar.reminders.filter { it.uidKey != null }.groupBy { it.uidKey }
            .filterValues { rows -> rows.distinctBy { Triple(it.title, deadlineIdentity(it.deadline?.wire), it.completed) }.size > 1 }.keys
        choices = calendar.reminders.map { item ->
            val blocked = when {
                item.uidKey in conflicts -> "This file has conflicting versions of the same reminder."
                item.keys.any { it in seen } -> "Duplicate in this file."
                else -> history.blocked(item, index.known)
            }
            seen.addAll(item.keys)
            ReminderChoice(item, blocked)
        }
        available = choices.filter { it.blocked == null }.map { it.item.number }
    }

    fun review(selected: Set<Int>): ReminderReview {
        require(selected.size in 1..MAX_IMPORT && available.containsAll(selected))
        val approved = choices.filter { it.blocked == null && it.item.number in selected }.map { it.item }
        require(approved.size == selected.size)
        return ReminderReview(destination, approved)
    }
}

internal class ReminderReview(val destination: ReminderList, val items: List<CalendarReminder>) {
    private val used = AtomicBoolean(false)
    fun claim() = used.compareAndSet(false, true)
}

internal sealed interface ReminderCreation {
    data object Unexpected : ReminderCreation
    data object Completed : ReminderCreation
    class Open(val complete: suspend () -> Boolean) : ReminderCreation
}

internal interface ReminderTasks {
    suspend fun refresh(): ReminderIndex
    suspend fun create(item: CalendarReminder): ReminderCreation
}

internal enum class ImportOutcome(val label: String, val needsCheck: Boolean = false) {
    IMPORTED("Imported"),
    DUPLICATE("Already in Tasks or import history"),
    UNCONFIRMED("Delivery unconfirmed. Check Tasks. This reminder won’t be sent again.", true),
    CHECK_TASK("HQ returned different task details. Check Tasks before making changes.", true),
    CHECK_COMPLETION("Created. Check the completion status in Tasks.", true),
    NOT_SENT("Not sent")
}

internal data class ImportReport(val review: ReminderReview, val outcomes: List<ImportOutcome>, val notice: String?) {
    val imported = outcomes.count { it == ImportOutcome.IMPORTED }
    val needsCheck = outcomes.count { it.needsCheck }
    val refresh = imported > 0 || needsCheck > 0 || ImportOutcome.DUPLICATE in outcomes
}

// A second window cannot consume an old preview while a journal reservation is in flight.
private val importLock = Mutex()

/** Only a press on the review screen calls this. There is no replay queue, including after cancellation. */
internal suspend fun importReviewed(
    review: ReminderReview,
    journal: ReminderJournal,
    tasks: ReminderTasks,
    current: () -> Boolean,
    stopped: () -> Boolean = { false },
    progress: (Int) -> Unit = {}
): ImportReport {
    val outcomes = MutableList(review.items.size) { ImportOutcome.NOT_SENT }
    fun report(notice: String? = null) = ImportReport(review, outcomes.toList(), notice)
    val changed = "The account or list changed. Open Tasks again."
    val historyProblem = "Couldn’t verify the local import history. Import stopped to prevent duplicates."
    if (!review.claim()) return report("This review has already been used.")
    if (!importLock.tryLock()) return report("Another import is in progress. Review your selection again when it finishes.")
    try {
        if (!current()) return report(changed)
        val history = safely { ReminderHistory.load(journal) } ?: return report(historyProblem)
        if (!current()) return report(changed)
        val index = safely { tasks.refresh() } ?: return report("Couldn’t check the latest Tasks. Nothing was sent.")
        if (index.destination == null) return report("Tasks is no longer writable or the list is unavailable. Nothing was sent.")
        if (index.destination != review.destination) return report(changed)
        for ((i, item) in review.items.withIndex()) {
            currentCoroutineContext().ensureActive()
            if (!current()) return report(changed)
            if (stopped()) return report("Import stopped. Earlier changes are still in Tasks.")
            if (history.blocked(item, index.known) != null) {
                outcomes[i] = if (history.pending(item)) ImportOutcome.UNCONFIRMED else ImportOutcome.DUPLICATE
                progress(i + 1)
                continue
            }
            // Reserve before calling HQ. On a crash, timeout or cancellation this stays pending.
            if (safely { history.record(item, false, journal) } == null) return report(historyProblem)
            currentCoroutineContext().ensureActive()
            if (!current()) return report(changed)
            val made = safely { tasks.create(item) }
            val outcome = when (made) {
                null -> ImportOutcome.UNCONFIRMED
                ReminderCreation.Unexpected -> ImportOutcome.CHECK_TASK
                ReminderCreation.Completed -> if (item.completed) ImportOutcome.IMPORTED else ImportOutcome.CHECK_TASK
                is ReminderCreation.Open -> when {
                    !item.completed -> ImportOutcome.IMPORTED
                    !current() -> ImportOutcome.CHECK_COMPLETION
                    safely { made.complete() } == true -> ImportOutcome.IMPORTED
                    else -> ImportOutcome.CHECK_COMPLETION
                }
            }
            outcomes[i] = outcome
            progress(i + 1)
            if (!current()) return report(changed)
            if (outcome != ImportOutcome.IMPORTED) return report("Import stopped. Check the flagged task in HQ.")
            if (safely { history.record(item, true, journal) } == null) return report(historyProblem)
        }
        return report()
    } finally {
        importLock.unlock()
    }
}

private suspend fun <T> safely(action: suspend () -> T): T? = try {
    action()
} catch (_: CancellationException) {
    // A cancelled parent leaves the reservation intact. A timed-out child request can still
    // return an explicit unconfirmed outcome to a live screen.
    currentCoroutineContext().ensureActive()
    null
} catch (_: Exception) {
    // Provider, storage and gateway errors may contain private document text or an account identifier.
    null
}
