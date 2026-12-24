package com.hqbot.android.device

import java.time.Clock
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.ResolverStyle
import java.util.Locale

internal val eventDurations = listOf(15, 30, 45, 60, 90, 120, 180, 240)
internal val reminderChoices = listOf(null, 0, 5, 15, 30, 60, 1_440)
internal val timeFormat: DateTimeFormatter =
    DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT).withResolverStyle(ResolverStyle.STRICT)

internal val ZoneId.deviceLabel: String
    get() = if (this == ZoneOffset.UTC) "UTC" else id

internal fun reminderLabel(minutes: Int?): String = when (minutes) {
    null -> "No reminder requested"
    0 -> "At the start"
    60 -> "1 hour before"
    1_440 -> "1 day before"
    else -> "$minutes minutes before"
}

private fun ZonedDateTime.stamp(): String =
    format(DateTimeFormatter.ofPattern("EEE, d MMM uuuu · HH:mm xxx", Locale.US))

internal data class ScheduleForm(
    val title: String,
    val date: String,
    val time: String,
    val reminderOnly: Boolean = false,
    val duration: Int = 60,
    val lead: Int? = 15,
    val place: String = "",
    val notes: String = "",
) {
    companion object {
        fun initial(clock: Clock): ScheduleForm {
            val next = ZonedDateTime.now(clock).plusHours(2).withMinute(0)
            return ScheduleForm("", next.toLocalDate().toString(), next.format(timeFormat))
        }
    }

    fun review(clock: Clock): DraftCheck {
        if (title.isBlank() || !title.reviewable(200)) {
            return DraftCheck.Invalid("Enter a title on one line, up to 200 characters.")
        }
        if (!notes.reviewable(2_000, multiline = true)) {
            return DraftCheck.Invalid("Use plain text up to 2,000 characters for notes.")
        }
        val local = try {
            val day = LocalDate.parse(date)
            if (day.year !in 1970..9999) return DraftCheck.Invalid("Choose a four-digit year.")
            LocalDateTime.of(day, LocalTime.parse(time, timeFormat))
        } catch (_: DateTimeException) {
            return DraftCheck.Invalid("Check the date and time. Use YYYY-MM-DD and a 24-hour time such as 14:30.")
        }
        // Never silently advance a time out of a spring gap or choose a side of a fall overlap.
        val offsets = clock.zone.rules.getValidOffsets(local)
        if (offsets.size != 1) {
            return DraftCheck.Invalid("The clocks change around that time. Choose a different time.")
        }
        val start = ZonedDateTime.ofStrict(local, offsets.single(), clock.zone)
        val now = clock.instant()
        if (!start.toInstant().isAfter(now)) return DraftCheck.Invalid("Choose a time in the future.")
        if (reminderOnly) return DraftCheck.Ready(ReminderDraft(title.trim(), start, notes.trim()))

        if (!place.reviewable(300)) return DraftCheck.Invalid("Keep the place on one line within 300 characters.")
        if (duration !in eventDurations || lead !in reminderChoices) {
            return DraftCheck.Invalid("Check the duration and reminder.")
        }
        val reminder = lead?.let {
            val whenDue = start.minusMinutes(it.toLong())
            if (!whenDue.toInstant().isAfter(now)) {
                return DraftCheck.Invalid("That reminder time has passed. Choose a shorter lead time or a later start.")
            }
            // A companion reminder only needs a title and time. Keep place and notes in the event.
            ReminderDraft(title.trim(), whenDue, "")
        }
        val description = listOfNotNull(
            notes.trim().takeIf { it.isNotEmpty() },
            lead?.let { "Requested reminder · ${reminderLabel(it)}" },
        ).joinToString("\n\n")
        return DraftCheck.Ready(
            EventDraft(title.trim(), start, start.plusMinutes(duration.toLong()), place.trim(), description, reminder)
        )
    }
}

internal sealed interface ScheduleDraft : AppDraft {
    val title: String
    val start: ZonedDateTime
    val description: String

    fun expired(now: Instant): Boolean = !start.toInstant().isAfter(now)
}

internal class EventDraft(
    override val title: String,
    override val start: ZonedDateTime,
    val end: ZonedDateTime,
    val place: String,
    override val description: String,
    val reminder: ReminderDraft?,
) : ScheduleDraft {
    override val text: String = buildString {
        append("Calendar event · $title")
        append("\nStarts · ${start.stamp()}")
        append("\nEnds · ${end.stamp()}")
        append("\nTime zone · ${start.zone.deviceLabel}")
        if (place.isNotEmpty()) append("\nPlace · $place")
        if (description.isNotEmpty()) append("\n\n$description")
        if (reminder != null) append("\nReminder time · ${reminder.start.stamp()}")
    }

    override fun expired(now: Instant): Boolean =
        super.expired(now) || reminder?.expired(now) == true
}

internal class ReminderDraft(
    override val title: String,
    override val start: ZonedDateTime,
    override val description: String,
) : ScheduleDraft {
    override val text: String = buildString {
        append("Reminder · $title")
        append("\nWhen · ${start.stamp()}")
        append("\nTime zone · ${start.zone.deviceLabel}")
        if (description.isNotEmpty()) append("\n\n$description")
    }

    /** A separately previewed alternative for phones without an Android reminder editor. */
    fun calendarAlternative(): EventDraft = EventDraft(
        title, start, start.plusMinutes(15), "",
        listOf(description, "Requested reminder · At the start").filter { it.isNotEmpty() }.joinToString("\n\n"),
        reminder = null,
    )
}
