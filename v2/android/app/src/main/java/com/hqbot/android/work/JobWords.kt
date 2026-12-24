package com.hqbot.android.work

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale
import org.json.JSONObject

/** Presentation only. Keep the exact gateway expression for edits and comparisons. */
private val durationPattern = Regex("""(?i)^(?:(every|once in) )?(\d{1,8})\s*([mhd])$""")
private val localOnce = DateTimeFormatter.ofPattern("uuuu-MM-dd H:mm").withResolverStyle(java.time.format.ResolverStyle.STRICT)
private val steps = Regex("""\*/(\d{1,2})""")
private val numbers = Regex("""\d{1,2}""")
private val whitespace = Regex("""\s+""")

private fun number(value: String, range: IntRange) =
    value.takeIf(numbers::matches)?.toIntOrNull()?.takeIf { it in range }

private fun cronDay(n: Int, full: Boolean = false) = DayOfWeek.of(if (n % 7 == 0) 7 else n)
    .getDisplayName(if (full) TextStyle.FULL else TextStyle.SHORT, Locale.getDefault())

private fun words(parts: List<String>) = if (parts.size == 1) parts.first()
    else parts.dropLast(1).joinToString(", ") + " and " + parts.last()

private fun cronDays(field: String): String? {
    if (field == "*") return "every day"
    if (field == "1-5") return "weekdays"
    if (field in listOf("0,6", "6,0", "6,7", "7,6", "6-7")) return "weekends"
    if ('-' in field) {
        val first = number(field.substringBefore('-'), 0..6) ?: return null
        val last = number(field.substringAfter('-'), first + 1..7) ?: return null
        return cronDay(first) + "–" + cronDay(last)
    }
    val days = field.split(',').map { number(it, 0..7) ?: return null }
    return if (days.size == 1) "every " + cronDay(days.first(), full = true)
        else words(days.map { cronDay(it) })
}

private fun cronDescription(text: String): String? {
    val fields = text.split(whitespace)
    if (fields.size != 5 || fields[3] != "*") return null
    val (minute, hour, day, _, weekday) = fields
    val period = when {
        day == "*" -> cronDays(weekday) ?: return null
        weekday != "*" -> return null
        else -> "monthly on day " + (number(day, 1..31) ?: return null)
    }
    val m = number(minute, 0..59)
    if (m != null && hour.firstOrNull()?.isDigit() == true && '-' !in hour) {
        val times = hour.split(',').map { clockLabel(LocalTime.of(number(it, 0..23) ?: return null, m)) }
        return period.replaceFirstChar { it.uppercase() } + " at " + words(times)
    }
    var window = ""
    val stepHours = steps.matchEntire(hour)?.groupValues?.get(1)?.let { number(it, 1..23) }
    if ('-' in hour) {
        val start = number(hour.substringBefore('-'), 0..23) ?: return null
        val end = number(hour.substringAfter('-'), start..23) ?: return null
        window = ", " + clockLabel(LocalTime.of(start, 0)) + "–" + clockLabel(LocalTime.of(end, 59))
    } else if (hour != "*" && stepHours == null) return null
    val stepMinutes = steps.matchEntire(minute)?.groupValues?.get(1)?.let { number(it, 1..59) }
    val suffix = if (period == "every day") "" else " ($period)"
    val label = when {
        stepHours != null && m == null -> return null
        minute == "*" || stepMinutes == 1 -> "Every minute"
        stepMinutes != null -> "Every $stepMinutes minutes"
        m == null -> return null
        stepHours != null && stepHours > 1 -> "Every $stepHours hours at :" + m.toString().padStart(2, '0')
        m == 0 -> "Every hour, on the hour"
        else -> "Every hour at :" + m.toString().padStart(2, '0')
    }
    return label + window + suffix
}

internal fun scheduleWords(raw: String, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String? {
    val text = raw.trim().takeIf { it.length in 1..256 } ?: return null
    durationPattern.matchEntire(text)?.let {
        val (prefix, count, units) = it.destructured
        val n = count.toLong().takeIf { value -> value > 0L } ?: return null
        val unit = units.lowercase()
        if (!prefix.equals("every", true)) return "Once, $n$unit after it was set"
        val minutes = n * when (unit) { "d" -> 1440L; "h" -> 60L; else -> 1L }
        val (quantity, word) = when {
            minutes % 1440L == 0L -> minutes / 1440 to "day"
            minutes % 60L == 0L -> minutes / 60 to "hour"
            else -> minutes to "minute"
        }
        return if (quantity == 1L) "Every $word" else "Every $quantity " + word + "s"
    }
    val date = when {
        text.startsWith("once at ", true) -> runCatching {
            LocalDateTime.parse(text.drop(8).replace('T', ' '), localOnce)
        }.getOrNull()
        text.getOrNull(10) == 'T' -> parseMoment(text, zone)?.atZone(zone)?.toLocalDateTime()
        else -> null
    }
    if (date == null) return cronDescription(text)
    val pattern = if (date.year == now.atZone(zone).year) "EEE, MMM d" else "EEE, MMM d, uuuu"
    return "Once on " + date.format(DateTimeFormatter.ofPattern(pattern)) + " at " + clockLabel(date.toLocalTime())
}

// A timestamp serialized in UTC may describe a schedule written in a different zone.
// Convert only when the wall clock in the receipt agrees with the schedule expression.
private fun localSchedule(expression: String, next: String, zone: ZoneId): String? {
    if (next.isBlank() || expression.length > 256) return null
    val parts = expression.trim().split(whitespace)
    if (parts.size != 5 || parts[2] != "*" || parts[3] != "*") return null
    val minute = number(parts[0], 0..59) ?: return null
    val hour = number(parts[1], 0..23) ?: return null
    val written = runCatching { OffsetDateTime.parse(next) }.getOrNull() ?: return null
    if (written.hour != hour || written.minute != minute) return null
    val local = written.atZoneSameInstant(zone)
    if (local.offset == written.offset) return null
    val time = clockLabel(local.toLocalTime())
    if (parts[4] == "*") return "Every day at $time"
    val day = number(parts[4], 0..7)
    if (day != null && day % 7 == written.dayOfWeek.value % 7)
        return "Every " + cronDay(local.dayOfWeek.value, full = true) + " at $time"
    val offset = written.offset.id.takeUnless { it == "Z" }.orEmpty()
    return cronDescription(expression)?.let { "$it UTC$offset" }
}

internal fun JSONObject.jobWords(now: Instant, zone: ZoneId = ZoneId.systemDefault()): String {
    val saved = optJSONObject("schedule")
    val expression = jobSchedule
    val display = str("schedule_display").ifBlank { saved?.str("display").orEmpty().ifBlank { expression } }
    return localSchedule(expression, str("next_run_at"), zone)
        ?: saved?.str("run_at")?.let { scheduleWords(it, now, zone) }
        ?: scheduleWords(expression, now, zone)
        ?: scheduleWords(display, now, zone)
        ?: display
}
