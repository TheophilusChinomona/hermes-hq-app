package com.hqbot.android.work

import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.Month
import java.time.temporal.TemporalAdjusters
import java.time.format.TextStyle
import java.util.Locale

internal data class TaskInput(
    val title: String, val day: LocalDate? = null, val time: LocalTime? = null, val repeatRule: String = ""
)

private val days = DayOfWeek.values().associateBy { it.name.lowercase() }
private val shortDays = days.mapKeys { it.key.take(3) } +
    mapOf("tues" to DayOfWeek.TUESDAY, "weds" to DayOfWeek.WEDNESDAY, "thur" to DayOfWeek.THURSDAY,
        "thurs" to DayOfWeek.THURSDAY)
private val months = Month.values().associateBy { it.name.lowercase() }.let { all ->
    all + all.mapKeys { it.key.take(3) } + ("sept" to Month.SEPTEMBER)
}
private val fractions = setOf("1/2", "1/3", "1/4", "2/3", "3/4", "1/8", "3/8", "5/8", "7/8")
private val frequencies = mapOf("day" to "daily", "weekday" to "weekdays", "week" to "weekly",
    "month" to "monthly", "year" to "yearly")
internal val repeatOptions = frequencies.values.toList()
private val timePattern = Regex("""(\d{1,2})(?::(\d{2}))?([ap]m?)?""")
private val spaces = Regex("""\s+""")

private fun taskTime(word: String, at: Boolean): LocalTime? {
    if (word == "noon") return LocalTime.NOON
    val match = timePattern.matchEntire(word) ?: return null
    val (hourText, minuteText, marker) = match.destructured
    val hour = hourText.toInt()
    val minute = minuteText.toIntOrNull() ?: 0
    if (minute > 59 || hour > 23 || marker.length == 1 && minuteText.isEmpty()) return null
    val h = when {
        marker.isNotEmpty() && hour !in 1..12 -> return null
        marker.isNotEmpty() -> hour % 12 + if (marker.first() == 'p') 12 else 0
        at && hour in 1..7 -> hour + 12
        at && hour in 8..12 || minuteText.isNotEmpty() -> hour
        else -> return null
    }
    return LocalTime.of(h, minute)
}

// Quick entry deliberately leaves #numbers, p1 and fractions in the title.
internal fun parseTaskInput(
    text: String,
    now: LocalDateTime = LocalDateTime.now(),
    goal: Boolean = false
): TaskInput {
    val raw = text.trim().split(spaces)
    val words = raw.map { it.trim(',', '.', ';').lowercase() }
    val today = now.toLocalDate()
    var day: LocalDate? = null
    var time: LocalTime? = null
    var repeatRule = ""
    val keep = mutableListOf<String>()
    var i = 0
    fun whenDay(d: LocalDate, count: Int) {
        if (goal && keep.lastOrNull()?.lowercase() in setOf("by", "before", "until")) keep.removeAt(keep.lastIndex)
        day = d
        i += count
    }
    fun calendarDate(month: Int, number: Int, year: Int? = null): LocalDate? = runCatching {
        val d = LocalDate.of(year ?: today.year, month, number)
        if (year == null && d < today) LocalDate.of(today.year + 1, month, number) else d
    }.getOrNull()
    fun number(token: String): Int? = token.replace(Regex("(st|nd|rd|th)$"), "").toIntOrNull()
    while (i < words.size) {
        val token = words[i]
        val next = words.getOrNull(i + 1).orEmpty()
        val after = words.getOrNull(i + 2).orEmpty()
        val nextDay = days[next] ?: shortDays[next]
        val weekday = days[token] ?: shortDays[token]?.takeIf { token != "sun" && raw[i] != raw[i].uppercase() }
        if (!goal && token == "every" && (nextDay != null || next in frequencies)) {
            repeatRule = frequencies[next] ?: "weekly"
            if (day == null && nextDay != null) day = today.with(TemporalAdjusters.nextOrSame(nextDay))
            i += 2
            continue
        }
        if (!goal && (token in repeatOptions || token == "annually") &&
            (next in setOf("", "at", "today", "tomorrow", "tonight", "next", "in", "noon", "on", "this") ||
                nextDay != null || taskTime(next, false) != null)) {
            repeatRule = if (token == "annually") "yearly" else token
            i++
            continue
        }
        val simple = when (token) {
            "today", "tonight" -> today
            "tomorrow", "tmrw" -> today.plusDays(1)
            else -> weekday?.let { today.with(TemporalAdjusters.next(it)) }
        }
        if (simple != null) {
            if (token == "tonight" && !goal && time == null) time = LocalTime.of(20, 0)
            whenDay(simple, 1)
            continue
        }
        if (token in setOf("next", "on", "this")) {
            val date = when {
                nextDay != null -> today.with(TemporalAdjusters.next(nextDay)).plusWeeks(if (token == "next") 1L else 0L)
                token == "next" && next == "week" -> today.plusWeeks(1)
                token == "next" && next == "month" -> today.plusMonths(1)
                else -> null
            }
            if (date != null) {
                whenDay(date, 2)
                continue
            }
        }
        if (token == "in") {
            val n = next.toLongOrNull() ?: mapOf("a" to 1L, "an" to 1L, "one" to 1L, "two" to 2L, "three" to 3L,
                "four" to 4L, "five" to 5L, "six" to 6L)[next] ?: 0
            val date = if (n in 1L..366L) when (after.removeSuffix("s")) {
                "day" -> today.plusDays(n)
                "week" -> today.plusWeeks(n)
                "month" -> today.plusMonths(n)
                else -> null
            } else null
            if (date != null) {
                whenDay(date, 3)
                continue
            }
        }
        val month = months[token] ?: months[next]
        if (month != null) {
            val d = number(if (token in months) next else token)?.let { calendarDate(month.value, it) }
            if (d != null) {
                whenDay(d, 2)
                continue
            }
        }
        if (token !in fractions && token.matches(Regex("""\d{1,2}/\d{1,2}(?:/\d{2,4})?"""))) {
            val bits = token.split('/').map(String::toInt)
            val d = calendarDate(bits[0], bits[1], bits.getOrNull(2)?.let { if (it < 100) it + 2000 else it })
            if (d != null) {
                whenDay(d, 1)
                continue
            }
        }
        if (!goal) {
            val at = token == "at"
            val suffix = (if (at) after else next).takeIf { it == "am" || it == "pm" }.orEmpty()
            val t = taskTime((if (at) next else token) + suffix, at)
            if (t != null) {
                time = t
                i += (if (at) 2 else 1) + if (suffix.isEmpty()) 0 else 1
                continue
            }
        }
        keep += raw[i++]
    }
    if (keep.isEmpty()) return TaskInput(text.trim())
    if (day == null && time != null) day = if (time <= now.toLocalTime()) today.plusDays(1) else today
    if (day == null && repeatRule.isNotEmpty()) day = today
    return TaskInput(keep.joinToString(" "), day, time, repeatRule)
}

internal data class CardInput(val title: String, val assignee: String? = null, val priority: Int? = null)

private val cardPriority = Regex("""(?i)[,\s]+(?:(low|medium|normal|high|urgent)[ -]+priority|priority\s+([0-9]{1,4}))[.!]?$""")
private val cardOwner = Regex("""(?i)[,\s]+(?:assign(?:ed)?\s+to\s+@?|@)([^,\n]+?)[.!]?$""")

internal fun parseCardInput(text: String, people: List<Pair<String, String>>): CardInput {
    var title = text.trim()
    var owner: String? = null
    var priority: Int? = null
    for (index in 0..1) {
        val tail = title.takeLast(256)
        val level = cardPriority.find(tail)
        val person = cardOwner.find(tail)
        val remove = when {
            priority == null && level != null -> {
                priority = mapOf("low" to 1, "normal" to 2, "medium" to 2, "high" to 3, "urgent" to 5)[level.groupValues[1].lowercase()]
                    ?: level.groupValues[2].toIntOrNull()
                level.value.length
            }
            owner == null && person != null -> {
                val match = person.groupValues[1]
                owner = people.singleOrNull { it.first.equals(match, true) || it.second.equals(match, true) }?.first ?: break
                person.value.length
            }
            else -> break
        }
        title = title.dropLast(remove).trimEnd()
    }
    return if (title.isEmpty()) CardInput(text.trim()) else CardInput(title, owner, priority)
}

internal data class JobInput(val prompt: String, val schedule: String? = null)

private val recurrence = Regex(
    """(?i),?\s+(every\s+(?:day|morning|afternoon|evening|night|weekday|weekend|week|month|hour|15\s+minutes|sunday|monday|tuesday|wednesday|thursday|friday|saturday)|daily|weekdays|weekends|weekly|monthly|hourly)""" +
        """(?:\s+at\s+([0-9]{1,2})(?::([0-9]{2}))?(?:\s*([ap])\.?m\.?)?)?[.!]?$"""
)

internal fun parseJobInput(text: String): JobInput {
    val plain = JobInput(text.trim())
    val match = recurrence.find(plain.prompt.takeLast(120)) ?: return plain
    val prompt = plain.prompt.dropLast(match.value.length).trim()
    if (prompt.isEmpty()) return plain
    val (words, hourText, minuteText, marker) = match.destructured
    val unit = words.lowercase().split(spaces).last()
    if (unit in setOf("hour", "hourly", "minutes")) {
        if (hourText.isNotEmpty()) return plain
        return JobInput(prompt, if (unit == "minutes") "*/15 * * * *" else "0 * * * *")
    }
    var h = hourText.toIntOrNull() ?: when (unit) {
        "afternoon" -> 15
        "evening", "night" -> 20
        else -> 9
    }
    val m = minuteText.toIntOrNull() ?: 0
    if (h > 23 || m > 59) return plain
    if (marker.isNotEmpty()) {
        if (h !in 1..12) return plain
        h = h % 12 + if (marker.equals("p", true)) 12 else 0
    } else if (unit in setOf("afternoon", "evening", "night") && h in 1..11) h += 12
    val tail = when (unit) {
        "weekday", "weekdays" -> "* * 1-5"
        "weekend", "weekends" -> "* * 0,6"
        "weekly", "week" -> "* * 1"
        "monthly", "month" -> "1 * *"
        else -> days[unit]?.let { "* * ${it.value % 7}" } ?: "* * *"
    }
    return JobInput(prompt, "$m $h $tail")
}

internal enum class Frequency(val label: String) {
    DAILY("Daily"), WEEKDAYS("Weekdays"), WEEKLY("Weekly"), MONTHLY("Monthly"),
    HOURLY("Hourly"), QUARTER("Every 15 minutes"), CUSTOM("Custom")
}

internal data class Schedule(
    val frequency: Frequency = Frequency.DAILY, val time: LocalTime = LocalTime.of(9, 0),
    val weekdays: Set<Int> = setOf(1), val day: Int = 1, val raw: String = ""
) {
    fun expression(): String {
        val start = "${time.minute} ${time.hour}"
        return when (frequency) {
            Frequency.DAILY -> "$start * * *"
            Frequency.WEEKDAYS -> "$start * * 1-5"
            Frequency.WEEKLY -> "$start * * ${weekdays.sorted().joinToString(",")}"
            Frequency.MONTHLY -> "$start $day * *"
            Frequency.HOURLY -> "${time.minute} * * * *"
            Frequency.QUARTER -> "*/15 * * * *"
            Frequency.CUSTOM -> raw.trim()
        }
    }

    fun label(): String = when (frequency) {
        Frequency.HOURLY -> if (time.minute == 0) "At the top of every hour" else
            "Every hour at :" + time.minute.toString().padStart(2, '0')
        Frequency.QUARTER -> frequency.label
        Frequency.CUSTOM -> scheduleWords(raw) ?: raw
        Frequency.DAILY -> "Every day at " + clockLabel(time)
        Frequency.WEEKLY -> when {
            weekdays.size == 7 -> "Every day at " + clockLabel(time)
            weekdays == (1..5).toSet() -> "Weekdays at " + clockLabel(time)
            else -> scheduleWords(expression()) ?: frequency.label
        }
        Frequency.MONTHLY -> "Monthly on day $day at ${clockLabel(time)}"
        else -> "${frequency.label} at ${clockLabel(time)}"
    }
}

internal fun cronDayName(day: Int): String = DayOfWeek.of(if (day == 0) 7 else day)
    .getDisplayName(TextStyle.SHORT, Locale.getDefault())

internal fun readSchedule(text: String): Schedule {
    val custom = Schedule(Frequency.CUSTOM, raw = text)
    val p = text.trim().split(spaces)
    if (p.size != 5 || p[3] != "*") return custom
    if (p.joinToString(" ") == "*/15 * * * *") return Schedule(Frequency.QUARTER)
    val m = p[0].toIntOrNull()?.takeIf { it in 0..59 } ?: return custom
    if (p.drop(1).all { it == "*" }) return Schedule(Frequency.HOURLY, LocalTime.of(0, m))
    val h = p[1].toIntOrNull()?.takeIf { it in 0..23 } ?: return custom
    val time = LocalTime.of(h, m)
    if (p[2] != "*") {
        val day = p[2].toIntOrNull()?.takeIf { it in 1..31 } ?: return custom
        return if (p[4] == "*") Schedule(Frequency.MONTHLY, time, day = day) else custom
    }
    return when (p[4]) {
        "*" -> Schedule(Frequency.DAILY, time)
        "1-5" -> Schedule(Frequency.WEEKDAYS, time)
        else -> {
            val names = p[4].split(',').map { it.toIntOrNull()?.takeIf { day -> day in 0..7 } ?: return custom }
            Schedule(Frequency.WEEKLY, time, names.map { it % 7 }.toSet())
        }
    }
}


// Quick-entry selections are local input. They never imply permission to dispatch work.
internal data class TaskCapture(val text: String = "", val literal: Boolean = false, val chosen: TaskInput? = null) {
    val parsed get() = chosen ?: if (literal) TaskInput(text.trim()) else parseTaskInput(text)

    fun update(next: String): TaskCapture {
        if (next.isBlank() || chosen == null) return TaskCapture(next)
        val nextInput = parseTaskInput(next)
        if (nextInput.day != null || nextInput.repeatRule.isNotBlank()) return TaskCapture(next)
        return copy(text = next, chosen = chosen.copy(title = next.trim()))
    }
}

internal data class CardCapture(
    val text: String = "", val literal: Boolean = false, val owner: String? = null, val priority: Int? = null
) {
    fun update(next: String) = if (next.isBlank()) CardCapture() else copy(text = next, literal = false)

    fun recognized(people: List<Pair<String, String>>): CardCapture {
        if (literal) return this
        val parsed = parseCardInput(text, people)
        return copy(text = parsed.title, owner = owner ?: parsed.assignee, priority = priority ?: parsed.priority)
    }
}

internal fun cardPriorityName(value: Int) = when (value) {
    0 -> "None"
    1 -> "Low"
    2 -> "Medium"
    3 -> "High"
    5 -> "Urgent"
    else -> "Priority $value"
}

internal data class JobCapture(val text: String = "", val literal: Boolean = false, val chosen: String? = null) {
    val suggestion get() = parseJobInput(text)
    val schedule get() = if (literal) null else chosen ?: suggestion.schedule
    val prompt get() = if (literal) text.trim() else suggestion.prompt
    fun update(next: String) = if (next.isBlank() || suggestion.schedule != parseJobInput(next).schedule) JobCapture(next) else copy(text = next)
}
