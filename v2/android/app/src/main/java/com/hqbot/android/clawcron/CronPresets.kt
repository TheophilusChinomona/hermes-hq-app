package com.hqbot.android.clawcron

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.format.TextStyle
import java.util.Locale

internal enum class Frequency(val label: String) {
    Daily("Daily"), Weekdays("Weekdays"), Weekly("Weekly"), Monthly("Monthly"),
    Hourly("Hourly"), Quarter("Every 15 minutes"), Interval("Interval"), Once("Once"), Custom("Custom");

    val cron get() = this != Interval && this != Once
    val timed get() = this in listOf(Daily, Weekdays, Weekly, Monthly, Hourly)
}

internal fun weekdayWord(day: Int, short: Boolean = false): String =
    DayOfWeek.of(if (day == 0) 7 else day).getDisplayName(if (short) TextStyle.SHORT else TextStyle.FULL, Locale.getDefault())

internal data class Preset(
    val frequency: Frequency = Frequency.Daily,
    val hour: Int = 9,
    val minute: Int = 0,
    val weekdays: Set<Int> = setOf(1),
    val day: Int = 1,
) {
    val expression: String get() = when (frequency) {
        Frequency.Daily -> "$minute $hour * * *"
        Frequency.Weekdays -> "$minute $hour * * 1-5"
        Frequency.Weekly -> "$minute $hour * * ${weekdays.sorted().joinToString(",")}"
        Frequency.Monthly -> "$minute $hour $day * *"
        Frequency.Hourly -> "$minute * * * *"
        Frequency.Quarter -> "*/15 * * * *"
        else -> error("Not a preset")
    }

    val clock: String get() = LocalTime.of(hour, minute)
        .format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(Locale.getDefault()))

    val summary: String get() = when (frequency) {
        Frequency.Daily -> "Every day at $clock"
        Frequency.Weekdays -> "Weekdays at $clock"
        Frequency.Weekly -> "${weekdays.sorted().joinToString { weekdayWord(it, short = weekdays.size > 1) }} at $clock"
        Frequency.Monthly -> "Monthly on day $day at $clock"
        Frequency.Hourly -> if (minute == 0) "On the hour" else "Every hour at :${minute.toString().padStart(2, '0')}"
        Frequency.Quarter -> frequency.label
        else -> error("Not a preset")
    }

    private fun includes(date: LocalDate) = when (frequency) {
        Frequency.Weekly -> date.dayOfWeek.value % 7 in weekdays
        Frequency.Weekdays -> date.dayOfWeek.value <= 5
        Frequency.Monthly -> date.dayOfMonth == day
        else -> true
    }

    /** Walk wall-clock candidates. A gap has no offsets and an overlap has two distinct instants. */
    fun next(after: Instant, zone: ZoneId): Long? {
        val start = after.atZone(zone).toLocalDate()
        val hours = if (frequency == Frequency.Hourly || frequency == Frequency.Quarter) 0..23 else hour..hour
        val minutes = if (frequency == Frequency.Quarter) listOf(0, 15, 30, 45) else listOf(minute)
        for (n in 0L..65L) {
            val date = start.plusDays(n)
            if (!includes(date)) continue
            var earliest: Instant? = null
            for (h in hours) for (m in minutes) {
                val time = date.atTime(h, m)
                for (offset in zone.rules.getValidOffsets(time)) {
                    val candidate = time.toInstant(offset)
                    if (candidate > after && (earliest == null || candidate < earliest)) earliest = candidate
                }
            }
            if (earliest != null) return earliest.toEpochMilli()
        }
        return null
    }

    companion object {
        fun read(expr: String): Preset? {
            val parts = expr.trim().split(Regex("""\s+"""))
            if (parts.size != 5 || parts[3] != "*") return null
            if (parts == listOf("*/15", "*", "*", "*", "*")) return Preset(Frequency.Quarter)
            val minute = parts[0].toIntOrNull()?.takeIf { it in 0..59 } ?: return null
            if (parts[1] == "*" && parts[2] == "*" && parts[4] == "*") return Preset(Frequency.Hourly, minute = minute)
            val hour = parts[1].toIntOrNull()?.takeIf { it in 0..23 } ?: return null
            if (parts[2] != "*") {
                val day = parts[2].toIntOrNull()?.takeIf { it in 1..31 } ?: return null
                return if (parts[4] == "*") Preset(Frequency.Monthly, hour, minute, day = day) else null
            }
            return when (val days = parts[4]) {
                "*" -> Preset(Frequency.Daily, hour, minute)
                "1-5" -> Preset(Frequency.Weekdays, hour, minute)
                else -> {
                    val set = days.split(',').map {
                        val n = it.toIntOrNull()?.takeIf { d -> d in 0..7 } ?: return null
                        n % 7
                    }.toSet()
                    Preset(Frequency.Weekly, hour, minute, set)
                }
            }
        }
    }
}

/** A prediction is never substituted for the gateway's own nextRunAtMs. */
internal fun Rule.estimate(now: Long): Long? = when (this) {
    is Rule.Once -> ms.takeIf { it > now }
    is Rule.Cron -> if (zone.isEmpty()) null else Preset.read(expr)?.next(Instant.ofEpochMilli(now), ZoneId.of(zone))
    is Rule.Interval -> {
        val first = anchorMs
        when {
            first == null -> null
            first > now -> first
            else -> (now + (everyMs - (now - first) % everyMs)).takeIf { it <= MAX_INSTANT_MS }
        }
    }
}
