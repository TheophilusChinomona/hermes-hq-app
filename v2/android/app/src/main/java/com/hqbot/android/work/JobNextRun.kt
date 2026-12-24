package com.hqbot.android.work

import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import org.json.JSONObject

/** Cron fields are wall time on the gateway. The device zone is used only when
 * formatting the next occurrence or making a clearly labeled local estimate. */
internal fun jobClock(owner: String, original: JSONObject?, rows: List<JSONObject>): ZoneId? {
    val candidates = listOfNotNull(original) + rows.filter { it.owner == owner }.take(40)
    for (job in candidates) {
        val name = job.str("timezone")
        if (name.isNotBlank()) runCatching { ZoneId.of(name) }.getOrNull()?.let { return it }
    }
    for (job in candidates) {
        val time = runCatching { OffsetDateTime.parse(job.str("next_run_at")) }.getOrNull() ?: continue
        val schedule = readSchedule(job.jobSchedule)
        // A UTC-serialized instant can describe a gateway anywhere. Infer a fixed
        // offset only if the written clock and weekday match this schedule.
        if (schedule.includes(time.toLocalDate(), time.toLocalTime())) return time.offset
    }
    return null
}

private fun Schedule.includes(dayOfRun: LocalDate, at: LocalTime): Boolean {
    if (at.minute != time.minute && frequency != Frequency.QUARTER) return false
    return when (frequency) {
        Frequency.CUSTOM -> false
        Frequency.QUARTER -> at.minute % 15 == 0
        Frequency.HOURLY -> true
        else -> at.hour == time.hour && when (frequency) {
            Frequency.DAILY -> true
            Frequency.WEEKDAYS -> dayOfRun.dayOfWeek.value <= 5
            Frequency.WEEKLY -> dayOfRun.dayOfWeek.value % 7 in weekdays
            Frequency.MONTHLY -> dayOfRun.dayOfMonth == day
            else -> false
        }
    }
}

internal fun Schedule.nextOccurrence(after: Instant, gateway: ZoneId): Instant? {
    if (frequency == Frequency.CUSTOM) return null
    val times = when (frequency) {
        Frequency.HOURLY -> List(24) { LocalTime.of(it, time.minute) }
        Frequency.QUARTER -> List(96) { LocalTime.of(it / 4, it % 4 * 15) }
        else -> listOf(time.withSecond(0).withNano(0))
    }
    val start = after.atZone(gateway).toLocalDate()
    val rules = gateway.rules
    // A monthly run on the 31st can skip a month. A weekly run may lose
    // its first occurrence when a daylight saving transition skips that hour.
    for (delta in 0L..93L) {
        val date = start.plusDays(delta)
        var first: Instant? = null
        for (at in times) {
            if (!includes(date, at)) continue
            val stamp = date.atTime(at)
            for (offset in rules.getValidOffsets(stamp)) {
                val value = stamp.toInstant(offset)
                if (value > after && (first == null || value < first)) first = value
            }
        }
        if (first != null) return first
    }
    return null
}

internal fun Schedule.nextRunLabel(
    editing: Boolean, gateway: ZoneId?, now: Instant, device: ZoneId = ZoneId.systemDefault(),
): String? {
    val next = nextOccurrence(now, gateway ?: device)?.atZone(device) ?: return null
    val today = now.atZone(device).toLocalDate()
    val date = when (next.toLocalDate()) {
        today -> "Today"
        today.plusDays(1) -> "Tomorrow"
        else -> next.format(DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault()))
    }
    val label = if (editing) "Next run" else "First run"
    val note = if (gateway == null) " if the gateway uses this time zone" else if (gateway != device) " on this device" else ""
    return label + " · " + date + " at " + clockLabel(next.toLocalTime()) + note
}
