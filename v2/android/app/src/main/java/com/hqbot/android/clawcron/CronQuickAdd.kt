package com.hqbot.android.clawcron

import java.util.Locale

private val trailingSchedule = Regex(
    """(?:,?\s+)(every\s+(?:day|morning|afternoon|evening|night|weekday|weekend|week|month|hour|15\s+minutes|""" +
        """sunday|monday|tuesday|wednesday|thursday|friday|saturday)|daily|weekdays|weekends|weekly|monthly|hourly)""" +
        """(?:\s+at\s+([0-9]{1,2})(?::([0-9]{2}))?(?:\s*([ap])\.?m\.?)?)?[.!]?$""",
    RegexOption.IGNORE_CASE,
)
private val englishDays = listOf("sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday")

/** Only a complete trailing recurrence is eligible. The prompt always stays editable. */
private fun suggestion(text: String): Pair<String, Preset>? {
    val trimmed = text.trim()
    val match = trailingSchedule.find(trimmed.takeLast(120)) ?: return null
    val prompt = trimmed.dropLast(match.value.length).trim().takeIf { it.isNotEmpty() } ?: return null
    val (phrase, clock, minutes, marker) = match.destructured
    val unit = phrase.lowercase(Locale.ROOT).split(Regex("""\s+""")).last()
    val preset = when (unit) {
        "hour", "hourly", "minutes" -> {
            if (clock.isNotEmpty()) return null
            Preset(if (unit == "minutes") Frequency.Quarter else Frequency.Hourly)
        }
        "weekday", "weekdays" -> Preset(Frequency.Weekdays)
        "weekend", "weekends" -> Preset(Frequency.Weekly, weekdays = setOf(0, 6))
        "week", "weekly" -> Preset(Frequency.Weekly)
        "month", "monthly" -> Preset(Frequency.Monthly)
        "day", "daily", "morning" -> Preset()
        "afternoon" -> Preset(hour = 15)
        "evening", "night" -> Preset(hour = 20)
        else -> {
            val day = englishDays.indexOf(unit)
            if (day < 0) return null
            Preset(Frequency.Weekly, weekdays = setOf(day))
        }
    }
    if (clock.isEmpty()) return prompt to preset
    var hour = clock.toInt()
    val minute = minutes.toIntOrNull() ?: 0
    if (hour > 23 || minute > 59) return null
    if (marker.isNotEmpty()) {
        if (hour !in 1..12) return null
        hour = hour % 12 + if (marker.equals("p", true)) 12 else 0
    } else if (unit in listOf("afternoon", "evening", "night") && hour in 1..11) {
        hour += 12
    }
    return prompt to preset.copy(hour = hour, minute = minute)
}

internal data class QuickDraft(
    val text: String = "",
    val choice: Preset? = null,
    val keepWords: Boolean = false,
) {
    private val parsed = suggestion(text)
    val suggested get() = parsed?.second
    val preset get() = if (keepWords) null else choice ?: suggested
    val prompt get() = if (keepWords) text.trim() else parsed?.first ?: text.trim()

    fun update(next: String): QuickDraft {
        if (next.isBlank()) return QuickDraft()
        val fresh = QuickDraft(next)
        return if (suggested?.expression != fresh.suggested?.expression) fresh else copy(text = next)
    }

    fun choose(frequency: Frequency?): QuickDraft = when {
        frequency == null -> copy(choice = null, keepWords = suggested != null)
        frequency.timed || frequency == Frequency.Quarter ->
            copy(choice = (preset ?: suggested ?: Preset()).copy(frequency = frequency), keepWords = false)
        else -> this
    }

    fun initial() = CronDraft(prompt = prompt, timing = Timing(preset?.expression ?: Preset().expression))

    override fun toString() = "QuickDraft"
}

/** Only the ID authenticated in a successful create and its subsequent read-back can populate this. */
internal class RecentJob(val job: CronJob, val original: QuickDraft?)
