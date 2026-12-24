package com.hqbot.android.tileschedule

import com.hqbot.android.library.TilePin
import com.hqbot.android.library.fingerprint
import java.util.UUID

/**
 * Write-ahead receipts only. There is no payload, queue or replay path. A process that dies during a
 * POST leaves the same guard as a timeout. Only a matching, fresh read can retire an uncertain write.
 */
internal class ScheduleWrites(
    private val read: (String) -> String?,
    private val save: (String, String?) -> Boolean
) {
    internal data class Receipt(
        val action: ScheduleAction, val last: Long, val frequency: Frequency?, val job: String, val nonce: String
    ) {
        fun encode() = listOf(action.name, last, frequency?.name ?: "-", job, nonce).joinToString("|")
    }

    private fun find(key: String): Receipt? {
        val fields = read(key)?.split('|') ?: return null
        verify(fields.size == 5, PENDING)
        return Receipt(ScheduleAction.valueOf(fields[0]), fields[1].toLong(),
            fields[2].takeUnless { it == "-" }?.let { Frequency.valueOf(it) }, fields[3], fields[4])
    }

    fun reserve(key: String, action: ScheduleAction, job: ScheduledJob?, frequency: Frequency?): Receipt = synchronized(lock) {
        val previous = find(key)
        verify(previous == null || (previous.action == ScheduleAction.Create && action == ScheduleAction.Link &&
            job != null && previous.frequency == job.frequency), PENDING)
        val next = Receipt(action, job?.lastRun ?: 0L, frequency, fingerprint(job?.key?.id.orEmpty()), UUID.randomUUID().toString())
        verify(save(key, next.encode()), "HQ couldn’t save the request status on this device. No change was sent.")
        next
    }

    fun clear(key: String, receipt: Receipt) {
        synchronized(lock) {
            if (find(key) == receipt) save(key, null)
        }
    }

    fun reconcile(key: String, row: ScheduleRow): ScheduleRow = synchronized(lock) {
        val before = find(key) ?: return@synchronized row
        val job = row.job
        if (job != null && !row.linked && before.action == ScheduleAction.Create &&
            job.frequency == before.frequency) return@synchronized row // Only an explicitly reviewed Link is possible.
        val resolved = job != null && row.linked && when (before.action) {
            ScheduleAction.Create -> true
            ScheduleAction.Link -> before.job == fingerprint(job.key.id)
            ScheduleAction.Pause -> job.paused
            ScheduleAction.Resume -> !job.paused
            ScheduleAction.Change -> job.frequency == before.frequency
            ScheduleAction.Run, ScheduleAction.Retry -> job.settledAfter(before.last)
        }
        if (resolved) {
            clear(key, before)
            row
        } else row.copy(issue = if (before.action.editsBoard) NOT_LINKED else PENDING, waiting = true)
    }

    companion object {
        private val lock = Any()
        fun memory(): ScheduleWrites {
            val values = mutableMapOf<String, String>()
            return ScheduleWrites({ values[it] }) { key, value ->
                if (value == null) values.remove(key) else values[key] = value
                true
            }
        }
    }
}

internal fun TilePin.writeKey(account: String, forLink: Boolean) =
    if (forLink) fingerprint(account, profile, "tile", value)
    else fingerprint(account, profile, "job", jobId)
