package com.hqbot.android.reminders

import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.time.DateTimeException
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.ResolverStyle
import java.util.Locale

internal const val MAX_REMINDERS = 500
internal const val MAX_CALENDAR_BYTES = 1024 * 1024
private const val MAX_LINE = 16 * 1024

internal class ReminderFileException(val hint: String) : Exception(hint)

/** An all-day value stays a date. A timed value always has its reviewed offset and seconds. */
internal data class ReminderDeadline(
    val wire: String,
    val zone: String? = null,
    val floating: Boolean = false,
    val localTime: String? = null
)

internal data class CalendarReminder(
    val number: Int,
    val title: String,
    val deadline: ReminderDeadline?,
    val completed: Boolean,
    val uidKey: String?,
    val warnings: List<String>
) {
    val keys = reminderKeys(title, deadline, uidKey)
}

internal data class ReminderCalendar(
    val reminders: List<CalendarReminder>,
    val skipped: List<String>,
    val warnings: List<String>
)

private fun invalidFile(): Nothing =
    throw ReminderFileException("Choose a complete iCalendar file with a VTODO list.")

// Unfold bytes before decoding. Some exporters even fold between bytes of a UTF-8 character.
private fun readCalendar(input: InputStream): String {
    val bytes = ByteArray(MAX_CALENDAR_BYTES + 1)
    var size = 0
    while (size < bytes.size) {
        val count = input.read(bytes, size, bytes.size - size)
        if (count < 0) break
        if (count == 0) invalidFile()
        size += count
    }
    if (size > MAX_CALENDAR_BYTES) throw ReminderFileException("Choose a smaller .ics file, up to 1 MB.")
    var start = 0
    var end = 0
    var i = 0
    while (i < size) {
        val b = bytes[i++].toInt()
        if (b == 13) {
            if (i == size || bytes[i++].toInt() != 10) invalidFile()
        }
        if (b == 13 || b == 10) {
            if (i < size && (bytes[i].toInt() == 32 || bytes[i].toInt() == 9)) {
                if (start == end) invalidFile()
                i++
            } else {
                bytes[end++] = 10
                start = end
            }
        } else {
            if (b == 0) invalidFile()
            if (end - start >= MAX_LINE) throw ReminderFileException("A line is too long. Export without attachments.")
            bytes[end++] = b.toByte()
        }
    }
    return try {
        Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes, 0, end)).toString().removePrefix("\uFEFF")
    } catch (_: CharacterCodingException) {
        throw ReminderFileException("Choose an .ics file saved as UTF-8 text.")
    }
}

private data class Field(val name: String, val params: Map<String, String>, val value: String)
private val token = Regex("[A-Za-z0-9-]{1,100}")

// Colons and semicolons inside a quoted parameter (such as ALTREP) are not delimiters.
private fun field(line: String): Field {
    var quoted = false
    var start = 0
    var name = ""
    val params = mutableMapOf<String, String>()
    for ((i, char) in line.withIndex()) {
        if (char == '"') quoted = !quoted
        if (quoted || (char != ';' && char != ':')) continue
        val part = line.substring(start, i)
        if (start == 0) {
            if (!token.matches(part)) invalidFile()
            name = part.uppercase(Locale.ROOT)
        } else {
            val key = part.substringBefore('=').uppercase(Locale.ROOT)
            val value = part.substringAfter('=', "")
            if (!token.matches(key) || value.isEmpty() || params.size >= 32 || key in params) invalidFile()
            params[key] = value.removeSurrounding("\"")
        }
        if (char == ':') return Field(name, params, line.substring(i + 1))
        start = i + 1
    }
    invalidFile()
}

private class Skip(val reason: String) : Exception()
private fun skip(reason: String): Nothing = throw Skip(reason)

private fun unsafe(char: Char): Boolean = when (char.category) {
    CharCategory.CONTROL, CharCategory.LINE_SEPARATOR, CharCategory.PARAGRAPH_SEPARATOR -> true
    CharCategory.FORMAT -> char != '\u200C' && char != '\u200D' // Preserve joiners in words and emoji.
    else -> false
}

private fun textValue(field: Field, title: Boolean): String {
    val value = field.value
    val result = StringBuilder()
    var i = 0
    while (i < value.length) {
        val c = value[i++]
        if (unsafe(c)) skip("The text contains hidden controls.")
        if (c != '\\') {
            result.append(c)
        } else {
            if (i >= value.length) skip("Incomplete text escape.")
            when (val escaped = value[i++]) {
                ',', ';', '\\' -> result.append(escaped)
                'n', 'N' -> if (title) result.append('\n') else skip("Invalid reminder ID.")
                else -> skip("Unsupported text escape.")
            }
        }
    }
    return result.toString()
}

private val dayFormat = DateTimeFormatter.ofPattern("uuuuMMdd", Locale.ROOT).withResolverStyle(ResolverStyle.STRICT)
private val timeFormat = DateTimeFormatter.ofPattern("uuuuMMdd'T'HHmmss", Locale.ROOT).withResolverStyle(ResolverStyle.STRICT)
private val wireFormat = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ssxxx", Locale.ROOT)
private val localFormat = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss", Locale.ROOT)

private fun deadline(field: Field, local: ZoneId): ReminderDeadline {
    val value = field.value.uppercase(Locale.ROOT)
    val type = field.params["VALUE"]?.uppercase(Locale.ROOT)
    val zone = field.params["TZID"]
    try {
        if (value.length == 8 && (type == null || type == "DATE") && zone == null) {
            val day = LocalDate.parse(value, dayFormat)
            if (day.year < 1) skip("Invalid due date.")
            return ReminderDeadline(day.toString())
        }
        val utc = value.endsWith('Z')
        val stamp = value.removeSuffix("Z")
        if (stamp.length != 15 || (type != null && type != "DATE-TIME") || (utc && zone != null)) {
            skip("Invalid due date or time zone.")
        }
        val time = LocalDateTime.parse(stamp, timeFormat)
        if (time.year < 1) skip("Invalid due date.")
        val source = when {
            utc -> ZoneOffset.UTC
            zone == null -> local
            zone.isBlank() || zone.length > 128 -> skip("Unknown time zone.")
            else -> ZoneId.of(zone.removePrefix("/"))
        }
        val offset = source.rules.getValidOffsets(time).singleOrNull()
            ?: skip("The due time is missing or ambiguous during a clock change.")
        if (offset.totalSeconds % 60 != 0) skip("Unsupported time zone offset.")
        val fixed = time.atOffset(offset)
        val device = fixed.atZoneSameInstant(local)
        val converted = if (device.offset == offset) null else device.format(localFormat) + " · " + local.id
        return ReminderDeadline(fixed.format(wireFormat), if (utc) "UTC" else source.id,
            floating = !utc && zone == null, localTime = converted)
    } catch (_: DateTimeException) {
        skip("Invalid due date or unknown time zone.")
    }
}

private class Todo(val number: Int) {
    private val fields = mutableMapOf<String, Field>()
    private val omitted = linkedSetOf<String>()
    private var problem: String? = null

    fun omit(name: String) { omitted.add(name) }

    fun accept(field: Field) {
        val name = field.name
        when (name) {
            "SUMMARY", "UID", "DUE", "STATUS", "COMPLETED", "PERCENT-COMPLETE" -> {
                if (fields.put(name, field) != null) problem = "More than one $name field."
                for ((key, value) in field.params) when (key) {
                    "ENCODING" -> if (!value.equals("8BIT", true)) problem = "Encoded text is unsupported."
                    "CHARSET" -> if (!value.equals("UTF-8", true)) problem = "Unsupported character set."
                    "VALUE" -> if (name != "DUE") {
                        val expected = when (name) {
                            "COMPLETED" -> "DATE-TIME"
                            "PERCENT-COMPLETE" -> "INTEGER"
                            else -> "TEXT"
                        }
                        if (!value.equals(expected, true)) problem = "Unsupported $name format."
                    }
                    "TZID" -> if (name != "DUE") problem = "Unexpected time zone."
                    "LANGUAGE" -> Unit
                    else -> omit("extra field parameters")
                }
            }
            "CREATED", "DTSTAMP", "LAST-MODIFIED", "SEQUENCE" -> Unit
            "DESCRIPTION", "COMMENT", "X-ALT-DESC" -> omit("notes")
            "DTSTART", "DURATION" -> omit("start or duration")
            "RRULE", "RDATE", "EXDATE", "EXRULE", "RECURRENCE-ID" -> omit("repeats")
            "URL", "ATTACH" -> omit("links or attachments")
            "ATTENDEE", "ORGANIZER", "CONTACT" -> omit("people and assignments")
            "LOCATION", "GEO" -> omit("location")
            "PRIORITY", "CATEGORIES" -> omit("priority or tags")
            else -> omit("other calendar fields")
        }
    }

    fun finish(local: ZoneId): CalendarReminder {
        problem?.let { skip(it) }
        val status = fields["STATUS"]?.value?.uppercase(Locale.ROOT)
        when (status) {
            "CANCELLED" -> skip("Cancelled reminder.")
            "IN-PROCESS" -> omit("progress")
            null, "NEEDS-ACTION", "COMPLETED" -> Unit
            else -> skip("Unknown completion status.")
        }
        val percent = fields["PERCENT-COMPLETE"]?.let {
            it.value.toIntOrNull()?.takeIf { n -> n in 0..100 } ?: skip("Invalid completion percentage.")
        }
        if (percent != null && percent in 1..99) omit("progress")
        fields["COMPLETED"]?.let {
            if (!it.value.endsWith("Z", true)) skip("Invalid completion time.")
            deadline(it, local)
            omit("original completion time")
        }
        val done = status == "COMPLETED" || "COMPLETED" in fields || percent == 100
        if (done && ((status != null && status != "COMPLETED") || (percent != null && percent < 100))) {
            skip("Conflicting completion fields.")
        }
        val summary = fields["SUMMARY"] ?: skip("Missing title.")
        val decoded = textValue(summary, title = true)
        val title = decoded.replace('\n', ' ').trim()
        if (title.all { it.isWhitespace() || it == '\u200C' || it == '\u200D' }) skip("Missing title.")
        if (title.length > 200) skip("Title exceeds 200 characters.")
        val id = fields["UID"]?.let {
            val uid = textValue(it, title = false).trim()
            if (uid.length !in 1..1024) skip("Invalid reminder ID.")
            reminderUidKey(uid)
        }
        val due = fields["DUE"]?.let { deadline(it, local) }
        val warnings = buildList {
            if (omitted.isNotEmpty()) add("Left out " + omitted.joinToString() + ".")
            if ('\n' in decoded) add("Title line breaks become spaces.")
        }
        return CalendarReminder(number, title, due, done, id, warnings)
    }
}

/** Consumes one calendar, with only direct VTODO children eligible. Never follows a link or opens an attachment. */
internal fun parseReminderCalendar(input: InputStream, local: ZoneId): ReminderCalendar {
    val rows = mutableListOf<CalendarReminder>()
    val skipped = mutableListOf<String>()
    val warnings = linkedSetOf<String>()
    val stack = mutableListOf<String>()
    var started = false
    var todo: Todo? = null
    var count = 0
    for (line in readCalendar(input).lineSequence()) {
        if (line.isEmpty()) continue
        val field = field(line)
        when (field.name) {
            "BEGIN" -> {
                val component = field.value.uppercase(Locale.ROOT)
                if (field.params.isNotEmpty() || !token.matches(component) || stack.size >= 8) invalidFile()
                when {
                    stack.isEmpty() -> {
                        if (started || component != "VCALENDAR") invalidFile()
                        started = true
                    }
                    component == "VCALENDAR" -> invalidFile()
                    component == "VTODO" -> {
                        if (stack.size != 1) invalidFile()
                        if (++count > MAX_REMINDERS) throw ReminderFileException("Choose a file with up to $MAX_REMINDERS reminders.")
                        todo = Todo(count)
                    }
                    todo != null -> todo.omit(if (component == "VALARM") "alarms" else "nested items")
                    component == "VTIMEZONE" -> warnings.add("Named time zones use Android’s rules. Custom calendar rules are ignored.")
                    stack.size == 1 -> warnings.add("Events and other calendar items are skipped.")
                }
                stack.add(component)
            }
            "END" -> {
                if (field.params.isNotEmpty() || stack.isEmpty() || !field.value.equals(stack.last(), true)) invalidFile()
                if (stack.removeAt(stack.lastIndex) == "VTODO") {
                    val item = todo ?: invalidFile()
                    try {
                        rows.add(item.finish(local))
                    } catch (e: Skip) {
                        skipped.add("Reminder " + item.number + " · " + e.reason)
                    }
                    todo = null
                }
            }
            else -> when {
                stack.isEmpty() -> invalidFile()
                stack.last() == "VTODO" -> todo?.accept(field)
                stack.size == 1 -> when (field.name) {
                    "VERSION" -> if (field.value != "2.0") invalidFile()
                    "CALSCALE" -> if (!field.value.equals("GREGORIAN", true)) {
                        throw ReminderFileException("Choose an export with Gregorian dates.")
                    }
                    "METHOD" -> if (!field.value.equals("PUBLISH", true)) {
                        throw ReminderFileException("Choose a reminder export. Calendar requests and cancellations can’t be imported.")
                    }
                    "X-WR-TIMEZONE" -> warnings.add("Times without a zone use the device time zone shown below.")
                    "PRODID", "X-WR-CALNAME", "NAME" -> Unit
                    else -> warnings.add("Extra calendar settings are left out.")
                }
            }
        }
    }
    if (!started || stack.isNotEmpty()) invalidFile()
    return ReminderCalendar(rows, skipped, warnings.toList())
}

internal fun fictionalReminderCalendar(): ReminderCalendar {
    val text = """
        BEGIN:VCALENDAR
        VERSION:2.0
        BEGIN:VTODO
        UID:lantern-kit
        SUMMARY:Pack the lantern kits
        DUE;VALUE=DATE:20310416
        STATUS:NEEDS-ACTION
        END:VTODO
        BEGIN:VTODO
        UID:lantern-poster
        SUMMARY:Print the workshop posters
        DUE:20310417T153000Z
        DESCRIPTION:Use the blue paper
        BEGIN:VALARM
        ACTION:DISPLAY
        TRIGGER:-PT15M
        END:VALARM
        END:VTODO
        BEGIN:VTODO
        UID:lantern-test
        SUMMARY:Test the paper lanterns
        STATUS:COMPLETED
        END:VTODO
        BEGIN:VTODO
        UID:lantern-kit
        SUMMARY:Pack the lantern kits
        DUE;VALUE=DATE:20310416
        END:VTODO
        END:VCALENDAR
    """.trimIndent()
    return text.byteInputStream().use { parseReminderCalendar(it, ZoneOffset.UTC) }
}
