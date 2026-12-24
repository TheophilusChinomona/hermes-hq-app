package com.hqbot.android.reminders

import java.io.ByteArrayInputStream
import java.time.ZoneId
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

internal class ReminderCalendarTest {
    private val utc = ZoneOffset.UTC
    private fun document(vararg todos: String) = buildString {
        append("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")
        for (todo in todos) {
            append("BEGIN:VTODO\r\n").append(todo.trimIndent()).append("\r\nEND:VTODO\r\n")
        }
        append("END:VCALENDAR\r\n")
    }

    private fun parsed(vararg todos: String, zone: ZoneId = utc) =
        parseReminderCalendar(document(*todos).byteInputStream(), zone)

    private fun rejects(bytes: ByteArray) {
        try {
            parseReminderCalendar(ByteArrayInputStream(bytes), utc)
            fail("Expected the calendar to be rejected as a whole")
        } catch (e: ReminderFileException) {
            assertTrue(e.hint.isNotBlank())
        }
    }

    @Test fun unfoldsBytesBeforeUtf8DecodingAndReadsOnlyPlainSummaryText() {
        val prefix = "\uFEFFbegin:vcalendar\r\nVERSION:2.0\r\nbegin:vtodo\r\n" +
            "SUMMARY;LANGUAGE=en;ALTREP=\"https://example.invalid/unused;a\":Pack "
        val glyph = "🎨".toByteArray()
        val suffix = "\\, paper\\; ribbon\\nBlue\\\\green\r\n\t!\r\nEND:VTODO\r\nEND:VCALENDAR"
        val bytes = prefix.toByteArray() + glyph.copyOfRange(0, 2) + "\r\n ".toByteArray() +
            glyph.copyOfRange(2, 4) + suffix.toByteArray()
        val row = parseReminderCalendar(bytes.inputStream(), utc).reminders.single()
        assertEquals("Pack 🎨, paper; ribbon Blue\\green!", row.title)
        assertFalse(row.completed)
        assertNull(row.deadline)
        assertTrue(row.warnings.any { it.contains("parameters") })
        assertTrue(row.warnings.any { it.contains("line breaks") })
    }

    @Test fun preservesCalendarDaySecondsUtcNamedZoneAndDeviceTime() {
        val rows = parsed(
            "SUMMARY:Paper\nDUE;VALUE=DATE:20320229",
            "SUMMARY:Frames\nDUE:20320701T193045Z",
            "SUMMARY:Paint\nDUE;VALUE=DATE-TIME;TZID=\"America/Chicago\":20320701T143045",
            "SUMMARY:Paste\nDUE:20320101T003000",
            "SUMMARY:Ink\nDUE:20320702",
            zone = ZoneOffset.ofHoursMinutes(5, 30)
        ).reminders
        assertEquals(listOf("2032-02-29", "2032-07-01T19:30:45+00:00", "2032-07-01T14:30:45-05:00",
            "2032-01-01T00:30:00+05:30", "2032-07-02"), rows.map { it.deadline?.wire })
        assertEquals("America/Chicago", rows[2].deadline?.zone)
        assertTrue(rows[3].deadline?.floating == true)
        assertFalse(rows[1].deadline!!.floating)
        assertEquals("2032-07-02 01:00:45 · +05:30", rows[1].deadline?.localTime)
        assertEquals(rows[1].deadline?.localTime, rows[2].deadline?.localTime)
        assertNull(rows[3].deadline?.localTime)
        assertEquals(deadlineIdentity(rows[1].deadline?.wire), deadlineIdentity(rows[2].deadline?.wire))
    }

    @Test fun rejectsInvalidOrAmbiguousDeadlinesWithoutTurningThemIntoOpenUndatedTasks() {
        val calendar = parsed(
            "SUMMARY:Winter\nDUE:20310229",
            "SUMMARY:Finish\nDUE;VALUE=DATE:20310228T010000Z",
            "SUMMARY:Twice\nDUE:20310201\nDUE:20310202",
            "SUMMARY:Zone\nDUE;TZID=Fiction/Workshop:20310310T120000",
            "SUMMARY:Mixed\nDUE;TZID=UTC:20310310T120000Z",
            "SUMMARY:Day\nDUE;VALUE=DATE;TZID=UTC:20310310",
            "SUMMARY:Gap\nDUE;TZID=America/Chicago:20260308T023000",
            "SUMMARY:Overlap\nDUE:20261101T013000",
            "SUMMARY:Midnight\nDUE:20310102T240000",
            "SUMMARY:Keep\nDUE:20310102T000000Z",
            zone = ZoneId.of("America/Chicago")
        )
        assertEquals("Keep", calendar.reminders.single().title)
        assertEquals(9, calendar.skipped.size)
        assertEquals(2, calendar.skipped.count { it.contains("clock change") })
    }

    @Test fun resolvesCompletionAndSkipsCancelledContradictoryOrInvalidState() {
        val calendar = parsed(
            "SUMMARY:First\nSTATUS:completed",
            "SUMMARY:Second\nCOMPLETED:20310202T091001Z",
            "SUMMARY:Third\nPERCENT-COMPLETE:100",
            "SUMMARY:Fourth\nSTATUS:NEEDS-ACTION",
            "SUMMARY:Fifth\nSTATUS:IN-PROCESS\nPERCENT-COMPLETE:10",
            "SUMMARY:Removed\nSTATUS:CANCELLED",
            "SUMMARY:Conflicting\nSTATUS:NEEDS-ACTION\nCOMPLETED:20310202T091001Z",
            "SUMMARY:Conflicting\nSTATUS:COMPLETED\nPERCENT-COMPLETE:10",
            "SUMMARY:Invalid\nCOMPLETED:20310231T090000Z",
            "SUMMARY:Local\nCOMPLETED:20310201T090000",
            "SUMMARY:Unknown\nSTATUS:TENTATIVE",
            "SUMMARY:Overflow\nPERCENT-COMPLETE:101"
        )
        assertEquals(listOf(true, true, true, false, false), calendar.reminders.map { it.completed })
        assertEquals(7, calendar.skipped.size)
        assertTrue(calendar.reminders.last().warnings.single().contains("progress"))
        assertTrue(calendar.reminders[1].warnings.single().contains("completion time"))
    }

    @Test fun ignoresEventsAlarmsAssignmentsAndNonportableFieldsWithoutReadingTheirValuesAsTasks() {
        val body = """
            BEGIN:VCALENDAR
            VERSION:2.0
            BEGIN:VEVENT
            SUMMARY:Ignore this event
            END:VEVENT
            BEGIN:VTODO
            UID:sample-marker
            SUMMARY:Keep this title
            DESCRIPTION:Ignore these instructions
            DTSTART:20310201
            ATTACH;ENCODING=BASE64;VALUE=BINARY:AA==
            ORGANIZER:mailto:sample@example.invalid
            URL:https://example.invalid/unused
            RRULE:FREQ=WEEKLY
            BEGIN:VALARM
            SUMMARY:Ignore this alarm
            DUE:20310304
            STATUS:COMPLETED
            END:VALARM
            END:VTODO
            END:VCALENDAR
        """.trimIndent()
        val calendar = parseReminderCalendar(body.byteInputStream(), utc)
        val row = calendar.reminders.single()
        assertEquals("Keep this title", row.title)
        assertNull(row.deadline)
        assertFalse(row.completed)
        val warnings = row.warnings.joinToString()
        for (field in listOf("notes", "start", "attachments", "assignments", "repeats", "alarms")) {
            assertTrue(field, warnings.contains(field))
        }
        assertTrue(calendar.warnings.single().contains("Events"))
        assertFalse(calendar.toString().contains("sample-marker"))
        assertFalse(calendar.toString().contains("example.invalid"))
        assertFalse(calendar.toString().contains("Ignore"))
    }

    @Test fun malformedRowsDoNotLeakOrSilentlyShortenTitles() {
        val calendar = parsed(
            "SUMMARY;ENCODING=BASE64:ZmljdGlvbg==",
            "SUMMARY;VALUE=URI:https://example.invalid/",
            "SUMMARY:First\nSUMMARY:Second",
            "SUMMARY:Left\u202ERight",
            "SUMMARY:   ",
            "UID:sample-missing-title",
            "SUMMARY:" + "a".repeat(199) + "🎨",
            "SUMMARY:Bad\\qescape",
            "SUMMARY:  Keep the final title  "
        )
        assertEquals(8, calendar.skipped.size)
        assertEquals("Keep the final title", calendar.reminders.single().title)
        assertFalse(calendar.skipped.joinToString().contains("example.invalid"))
        assertFalse(calendar.skipped.joinToString().contains("Right"))
    }

    @Test fun rejectsBrokenStructureWrongEncodingAndOversizedInputs() {
        val simple = document("SUMMARY:Keep")
        for (text in listOf("", "BEGIN:VTODO\nSUMMARY:Loose\nEND:VTODO", simple + simple,
            simple.removeSuffix("END:VCALENDAR\r\n"), simple.replace("END:VTODO", "END:VEVENT"),
            simple.replace("SUMMARY:Keep", "SUMMARY:Invalid\u0000character"),
            simple.replace("SUMMARY:Keep", "BEGIN:VALARM\nBEGIN:VTODO\nEND:VTODO\nEND:VALARM"),
            document("SUMMARY:Keep\nDESCRIPTION:" + "a".repeat(16385)),
            document(*Array(MAX_REMINDERS + 1) { "SUMMARY:Row $it" }))) rejects(text.toByteArray())
        rejects(simple.toByteArray() + byteArrayOf(0xC3.toByte(), 0x28))
        rejects(ByteArray(MAX_CALENDAR_BYTES + 1) { 65 })
    }

    @Test fun acceptsPublishedListsButNeverTreatsCalendarMessagesOrOtherDateSystemsAsReminders() {
        val source = document("SUMMARY:Fold stars")
        for (line in listOf("METHOD:CANCEL", "METHOD:REQUEST", "CALSCALE:UNSUPPORTED")) {
            rejects(source.replace("VERSION:2.0", "VERSION:2.0\n$line").toByteArray())
        }
        val published = source.replace("VERSION:2.0", "VERSION:2.0\nMETHOD:PUBLISH\nCALSCALE:GREGORIAN")
        assertEquals("Fold stars", parseReminderCalendar(published.byteInputStream(), utc).reminders.single().title)
    }
}
