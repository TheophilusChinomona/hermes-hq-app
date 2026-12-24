package com.hqbot.android.agenda

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

internal const val AGENDA_LIMIT = 10
private val dayFormat = DateTimeFormatter.ofPattern("EEE, d MMM uuuu", Locale.US)
private val minuteFormat = DateTimeFormatter.ofPattern("HH:mm", Locale.US)

/**
 * Instances stores all-day boundaries at UTC midnight. Timed occurrences follow the
 * chosen local date, whose next midnight can be 23 or 25 hours away.
 */
internal data class AgendaDay(val date: LocalDate, val zone: ZoneId) {
    val label: String = dayFormat.format(date)
    val start: Long = date.atStartOfDay(zone).toInstant().toEpochMilli()
    val end: Long = date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
    val utcStart: Long = date.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
    val utcEnd: Long = date.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()

    fun shift(days: Long): AgendaDay = copy(date = date.plusDays(days))

    fun overlaps(begin: Long, finish: Long, allDay: Boolean): Boolean {
        if (finish < begin) return false
        if (allDay) {
            return begin < utcEnd && finish > utcStart && finish > begin &&
                begin % 86_400_000L == 0L && finish % 86_400_000L == 0L
        }
        if (start >= end) return false
        return begin < end && (finish > start || (begin == finish && begin == start))
    }

    fun event(begin: Long, finish: Long, allDay: Boolean, rawTitle: String?): AgendaEvent? {
        if (!overlaps(begin, finish, allDay)) return null
        val displayZone = if (allDay) ZoneOffset.UTC else zone
        val from = Instant.ofEpochMilli(begin).atZone(displayZone)
        val to = Instant.ofEpochMilli(finish).atZone(displayZone)
        if (from.year !in 1..9999 || to.year !in 1..9999) return null
        val title = rawTitle?.safeTitle()
        if (allDay) {
            // The stored end is exclusive. A one-day item never names tomorrow.
            val last = to.toLocalDate().minusDays(1)
            return AgendaEvent(
                title, "All day · " + dayFormat.format(from),
                if (last > from.toLocalDate()) "Through · " + dayFormat.format(last) else null,
                allDay = true,
            )
        }
        return AgendaEvent(
            title, "Starts · " + from.stamp(),
            if (finish > begin) "Ends · " + to.stamp() else null,
            allDay = false,
        )
    }
}

private fun ZonedDateTime.stamp(): String {
    val time = if (second == 0 && nano == 0) minuteFormat.format(this) else toLocalTime().toString()
    val offsetText = if (offset == ZoneOffset.UTC) "UTC" else "UTC" + offset.id
    return dayFormat.format(this) + " · " + time + " " + offsetText
}

// Treat provider text as untrusted. Never turn a hidden line, directional override
// or truncated prefix into part of the reviewed message.
private fun String.safeTitle(): String? {
    if (length > 160) return null
    var index = 0
    while (index < length) {
        val code = codePointAt(index)
        when (Character.getType(code)) {
            Character.CONTROL.toInt(), Character.FORMAT.toInt(), Character.SURROGATE.toInt(),
            Character.LINE_SEPARATOR.toInt(), Character.PARAGRAPH_SEPARATOR.toInt() -> return null
        }
        index += Character.charCount(code)
    }
    return trim().takeIf { it.isNotEmpty() }
}

/** Deliberately no provider identity, notes, calendar name, place or guest list. */
internal class AgendaEvent(
    val title: String?,
    val startLine: String,
    val endLine: String?,
    val allDay: Boolean,
) {
    fun draft(includeTitle: Boolean, includeEnd: Boolean): String = buildString {
        append("Calendar event")
        if (includeTitle && title != null) append(" · ").append(title)
        append('\n').append(startLine)
        if (includeEnd && endLine != null) append('\n').append(endLine)
    }
}

/** One fixed studio week. No system clock, calendar or permission check in the sample. */
internal object AgendaStudio {
    val today = AgendaDay(LocalDate.of(2032, 6, 14), ZoneOffset.UTC)

    fun events(day: AgendaDay): List<AgendaEvent> {
        fun at(hour: Int, minute: Int = 0): Long =
            today.start + (hour * 60L + minute) * 60_000L

        return listOfNotNull(
            day.event(today.start, today.end, true, "Scout · Open studio"),
            day.event(at(9, 30), at(10), false, "Jasper · Compare brass finishes"),
            day.event(at(11), at(11, 45), false, "Atlas · Review floor plans"),
            day.event(at(14), at(15), false, "Tulip · Choose the cover illustration"),
            day.event(at(22), at(30), false, "Orbit · Overnight lighting render"),
            day.event(at(34), at(35), false, "Jasper · Walk through the new studio"),
        )
    }
}
