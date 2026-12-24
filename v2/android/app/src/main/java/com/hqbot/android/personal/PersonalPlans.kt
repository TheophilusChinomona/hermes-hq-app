package com.hqbot.android.personal

import java.time.DayOfWeek
import java.time.LocalTime
import java.time.format.TextStyle
import java.util.Locale

/** Only these labels may reach the host's activity list. No previews, app names or errors. */
internal enum class PersonalOutcome(val label: String) {
    HANDOFF("Handoff requested"),
    STOPPED("Session stopped"),
    INSERTED("Draft accepted"),
    DENIED("Denied"),
    UNAVAILABLE("Unavailable"),
    CANCELED("Canceled"),
}

internal sealed interface Review {
    data class Ready(val request: AppRequest) : Review
    data class Invalid(val reason: String) : Review
}

/** The app request is frozen for review. The editor and its other, hidden fields stay behind. */
internal sealed interface AppRequest {
    val text: String
}

internal data class AlarmRequest(
    val time: LocalTime,
    val days: List<DayOfWeek>,
    val label: String,
) : AppRequest {
    // AlarmClock uses Calendar's Sunday = 1, while java.time starts with Monday.
    val calendarDays = days.map { it.value % 7 + 1 }
    override val text = buildString {
        append("Alarm request · $time local time")
        append("\nRepeat · ")
        append(when {
            days.isEmpty() -> "Once"
            days.size == 7 -> "Every day"
            else -> days.joinToString { it.getDisplayName(TextStyle.SHORT, Locale.ENGLISH) }
        })
        if (label.isNotEmpty()) append("\nLabel · $label")
    }
}

internal data class TimerRequest(val seconds: Int, val label: String) : AppRequest {
    override val text = buildString {
        append("Timer request · ")
        append(durationWords(seconds.toLong()))
        if (label.isNotEmpty()) append("\nLabel · $label")
    }
}

internal data class MusicRequest(val query: String?) : AppRequest {
    override val text = if (query == null) "Open a music app without a search." else "Music search · $query"
}

internal fun durationWords(seconds: Long): String = buildList<String> {
    fun unit(value: Long, word: String) {
        if (value > 0) add(if (value == 1L) "1 $word" else "$value " + word + "s")
    }
    unit(seconds / 3600, "hour")
    unit(seconds / 60 % 60, "minute")
    unit(seconds % 60, "second")
}.joinToString(" ").ifEmpty { "Less than a second" }

// Reject hidden breaks and direction overrides before trimming. Never truncate a reviewed value.
private fun String.plainLine(limit: Int): Boolean = length <= limit && none {
    it.isISOControl() || it == '\u061c' || it in '\u200b'..'\u200f' ||
        it in '\u2028'..'\u202e' || it in '\u2060'..'\u206f' || it == '\ufeff'
}

private fun String.number(digits: Int): Int? =
    takeIf { length in 1..digits && all { it in '0'..'9' } }?.toIntOrNull()

internal fun alarmTime(input: String): LocalTime? {
    if (input.length !in 3..5) return null
    val parts = input.split(':')
    if (parts.size != 2) return null
    val hour = parts[0].number(2) ?: return null
    val minute = parts[1].number(2) ?: return null
    return if (hour < 24 && minute < 60) LocalTime.of(hour, minute) else null
}

/** Accept seconds, m:ss or h:mm:ss. The two trailing fields never silently roll over. */
internal fun timerSeconds(input: String): Int? {
    if (input.length !in 1..8) return null
    val parts = input.split(':')
    if (parts.size == 1) return input.number(5)?.takeIf { it in 1..86_400 }
    if (parts.size !in 2..3 || parts.drop(1).any { it.length != 2 || (it.number(2) ?: 60) > 59 }) {
        return null
    }
    val first = parts.first().number(if (parts.size == 2) 4 else 2) ?: return null
    val seconds = parts.drop(1).fold(first) { total, part -> total * 60 + part.toInt() }
    return seconds.takeIf { it in 1..86_400 }
}

internal enum class ClockKind(val title: String) { ALARM("Alarm"), TIMER("Timer") }

internal data class ClockForm(
    val kind: ClockKind,
    val value: String = if (kind == ClockKind.ALARM) "07:30" else "10:00",
    val label: String = "",
    val days: Set<DayOfWeek> = emptySet(),
) {
    fun review(): Review {
        if (!label.plainLine(60)) return Review.Invalid("Keep the label on one line, up to 60 characters.")
        return when (kind) {
            ClockKind.ALARM -> {
                val time = alarmTime(value) ?: return Review.Invalid("Use a 24-hour time such as 07:30.")
                Review.Ready(AlarmRequest(time, days.sorted(), label.trim()))
            }
            ClockKind.TIMER -> {
                val seconds = timerSeconds(value)
                    ?: return Review.Invalid("Enter 1 second to 24 hours. Try 90, 1:30 or 1:00:00.")
                Review.Ready(TimerRequest(seconds, label.trim()))
            }
        }
    }
}

internal data class MusicForm(val includeSearch: Boolean = false, val query: String = "") {
    fun review(): Review {
        // Opting out excludes even a previously typed query from both handoff and Insert.
        if (!includeSearch) return Review.Ready(MusicRequest(null))
        if (query.isBlank() || !query.plainLine(120)) {
            return Review.Invalid("Enter a song or artist on one line, up to 120 characters, or turn off search.")
        }
        return Review.Ready(MusicRequest(query.trim()))
    }
}
