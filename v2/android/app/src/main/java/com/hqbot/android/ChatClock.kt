package com.hqbot.android

import android.text.format.DateFormat
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Date
import java.util.Locale

/** A change of calendar day is a break even with only seconds between messages. */
internal fun transcriptDay(previous: Long?, current: Long, zone: ZoneId = ZoneId.systemDefault()): Boolean {
    if (current <= 0L) return false
    if (previous == null || previous <= 0L) return true
    return Instant.ofEpochMilli(previous).atZone(zone).toLocalDate() != Instant.ofEpochMilli(current).atZone(zone).toLocalDate()
}

internal fun transcriptStamp(previous: Long?, current: Long, today: LocalDate, zone: ZoneId, locale: Locale,
                             time: (Long) -> String): String? {
    if (current <= 0L) return null
    if (!transcriptDay(previous, current, zone)) {
        return if (current - (previous ?: current) >= 30 * 60_000L) time(current) else null
    }
    val day = Instant.ofEpochMilli(current).atZone(zone).toLocalDate()
    val label = when (day) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        else -> day.format(DateTimeFormatter.ofPattern(if (day.year == today.year) "MMM d" else "MMM d, uuuu", locale))
    }
    return label + " " + time(current)
}

@Composable
internal fun transcriptStamp(previous: Long?, current: Long): String? {
    val context = LocalContext.current
    val zone = ZoneId.systemDefault()
    return transcriptStamp(previous, current, LocalDate.now(zone), zone, Locale.getDefault()) {
        DateFormat.getTimeFormat(context).format(Date(it))
    }
}

internal fun joinReplies(before: Bubble, after: Bubble, zone: ZoneId = ZoneId.systemDefault()): Boolean {
    if (before.role != after.role || before.role !in setOf("assistant", "user") ||
        before.decisionOnly || after.decisionOnly || before.comparisons.isNotEmpty() || before.workOffers.isNotEmpty() ||
        before.reactions.isNotEmpty() || before.reaction.isNotEmpty()) return false
    if (before.time <= 0 || after.time <= 0) return true
    return after.time - before.time in 0L..300_000L && !transcriptDay(before.time, after.time, zone)
}
