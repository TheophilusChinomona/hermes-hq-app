package com.hqbot.android.notebooks

import java.util.concurrent.CancellationException
import org.junit.Assert.*
import org.junit.Test

class WorkbookDataTest {
    private fun sheet(data: ByteArray, name: String = "Sample.csv"): Sheet =
        (readWorkbook(name, data) as WorkbookRead.Ready).sheets.single()

    @Test fun quotedRecordsRoundTripWithWhitespaceAndBlankRows() {
        val input = "\uFEFFMaterial,Notes,Price\r\n  Oak  ,\"Soft, \"\"warm\"\"\r\nfinish\",-0.25\r\n\r\nAsh,,\r\n"
        val table = sheet(input.toByteArray())
        assertEquals(3, table.totalRows)
        assertEquals(listOf("  Oak  ", "Soft, \"warm\"\r\nfinish", "-0.25"), table.rows[0].map { it.text })
        assertEquals(List(3) { "" }, table.rows[1].map { it.text })
        assertEquals("Material,Notes,Price\n  Oak  ,\"Soft, \"\"warm\"\"\r\nfinish\",-0.25\n,,\nAsh,,",
            table.asText(listOf(0, 1, 2), ','))
        for (delimiter in charArrayOf(',', '\t')) {
            val shown = requireNotNull(table.asText(listOf(0, 1, 2), delimiter))
            val again = sheet(shown.toByteArray(), if (delimiter == ',') "Copy.csv" else "Copy.tsv")
            assertEquals(table.header, again.header)
            assertEquals(table.rows, again.rows)
        }
    }

    @Test fun tabsEmbeddedQuotesLeadingBlankAndFinalNewlines() {
        val table = sheet("\nA\tB\nC\t\"x\ty\"\n\n".toByteArray(), "Notes.TSV")
        assertEquals(listOf("", ""), table.header.map { it.text })
        assertEquals(3, table.rows.size)
        assertEquals("x\ty", table.rows[1][1].text)
        assertEquals("\t\nA\tB\nC\t\"x\ty\"\n\t", table.asText(table.rows.indices.toList()))
        assertEquals("Column B", table.heading(1))
        assertEquals("AA", columnName(26))
        assertEquals("CB", columnName(79))
    }

    @Test fun utf16AndSemicolonDetectionIgnoreQuotedPunctuation() {
        val value = "\"A,B,C\";City;Count\rBirch;Bois;12\r"
        val table = sheet(value.toByteArray(Charsets.UTF_16))
        assertEquals(listOf("A,B,C", "City", "Count"), table.header.map { it.text })
        assertEquals("12", table.rows.single()[2].text)
        assertEquals(2, sheet("A\tB\n1\t2".toByteArray()).header.size)
    }

    @Test fun sortResetsKeepsSourceIndicesAndAlwaysPutsBlanksLast() {
        val table = sheet("Name,Units\nBox 10,12\nBox 2,2\nBox 3,\nBox 1,2\nBox 4,-1\nBox 5,Later".toByteArray())
        val up = nextSort(null, 1)
        val down = nextSort(up, 1)
        val reset = nextSort(down, 1)
        assertEquals(listOf(4, 1, 3, 0, 5, 2), table.order("", up))
        assertEquals(listOf(5, 0, 1, 3, 4, 2), table.order("", down))
        assertNull(reset)
        assertEquals((0..5).toList(), table.order("", reset))
        assertEquals(listOf(3, 1, 2, 4, 5, 0), table.order("bOx", nextSort(down, 0)))
        val filtered = table.order("2", up)
        assertEquals(listOf(1, 3, 0), filtered)
        assertEquals("Name\nBox 2\nBox 1\nBox 10", table.asText(filtered, column = 0))
        assertTrue(table.order("not found", up).isEmpty())
    }

    @Test fun finiteNumericKeysRetainPrecisionAndDoNotEvaluateExpressions() {
        val data = "Name,Amount\nA,9007199254740993\nB,9007199254740992\nC,1.2e-3\nD,+2\nE,   =unused\nF,@unused"
        val table = sheet(data.toByteArray())
        assertEquals(listOf(2, 3, 1, 0, 4, 5), table.order("", ColumnSort(1, true)))
        val copy = requireNotNull(table.asText(table.rows.indices.toList()))
        assertFalse(copy.contains("unused"))
        assertTrue(copy.contains("+2"))
        assertTrue(copy.contains("[formula hidden]"))
    }

    @Test fun credentialColumnsAndLabeledValuesAreExcludedFromSearchAndCopies() {
        val table = sheet("Label,API key,Value\nOak,fictional marker,12\nToken,discard,private sample\nAsh,,password: sample".toByteArray())
        assertTrue(table.order("fictional", null).isEmpty())
        val copy = requireNotNull(table.asText(table.rows.indices.toList()))
        assertFalse(copy.contains("marker"))
        assertFalse(copy.contains("discard"))
        assertFalse(copy.contains("sample"))
        assertEquals(REDACTED, table.rows[0][1].text)
        assertEquals("12", table.rows[0][2].text)
        val maskedHeader = sheet("Name,Secret:\nOak,fictional marker".toByteArray())
        assertEquals(REDACTED, maskedHeader.rows.single()[1].text)
    }

    @Test fun malformedUnsupportedAndOversizedInputsDoNotBecomeTables() {
        for (bad in listOf("A,B\nOne", "A,B\nx,\"open", "A,B\nx,\"value\"extra", "A,B\nx,y,z", "A,B\nx,\u0000", "A,B\n")) {
            assertTrue(readWorkbook("Bad.csv", bad.toByteArray()) is WorkbookRead.Unavailable)
        }
        val broken = readWorkbook("Bad.csv", "A,B\nx,\"open".toByteArray()) as WorkbookRead.Unavailable
        assertTrue(broken.sample.orEmpty().contains("open"))
        val hidden = readWorkbook("Bad.csv", "Label,Password\nx,\"private sample".toByteArray()) as WorkbookRead.Unavailable
        assertNull(hidden.sample)
        assertTrue(readWorkbook("Book.xls", byteArrayOf(1)) is WorkbookRead.Unavailable)
        assertTrue(readWorkbook("Table.tsv", ByteArray(DELIMITED_BYTE_LIMIT + 1)) is WorkbookRead.Unavailable)
        assertTrue(readWorkbook("Table.csv", ("A,B\nx," + "c".repeat(MAX_CELL_CHARS + 1)).toByteArray()) is WorkbookRead.Unavailable)
    }

    @Test fun clippedPreviewsCountAllRowsAndColumnsWithoutCopyingTheTail() {
        val wide = (1..81).joinToString(",") { "C$it" }
        val table = sheet((wide + "\n" + ("$wide\n").repeat(1_002)).toByteArray())
        assertEquals(81, table.totalColumns)
        assertEquals(80, table.header.size)
        assertEquals(1_002, table.totalRows)
        assertEquals(500, table.rows.size)
        assertTrue(table.clipped)
        assertTrue(table.order("C81", null).isEmpty())
        assertNull(table.asText(table.rows.indices.toList()))
        val boundary = "a".repeat(COPY_LIMIT)
        assertEquals(boundary, tableText(sequenceOf(listOf(Cell(boundary)))))
        assertNull(tableText(sequenceOf(listOf(Cell(boundary), Cell("x")))))
        assertNull(tableText(sequenceOf(listOf(Cell("\"".repeat(COPY_LIMIT / 2))))))
    }

    @Test fun cancellationIsNeverReportedAsDamage() {
        for (name in listOf("Data.csv", "Data.xlsx")) {
            val failure = runCatching { readWorkbook(name, byteArrayOf()) { throw CancellationException() } }
            assertTrue(failure.exceptionOrNull() is CancellationException)
        }
    }

    @Test fun aLateMatchIsVisibleAndReviewableWithoutShorteningTheCopy() {
        val text = "🌳".repeat(1_800) + "\r\n" + "Swatch ".repeat(200) + "Needle\tOak"
        val cell = textCell(text)
        val snippet = cellSnippet(cell.text, "needle")
        assertTrue(snippet.contains("Needle"))
        assertTrue(snippet.length <= 192)
        val proposed = requireNotNull(draftExcerpt("Cell C5", cell.text, "needle"))
        assertTrue(proposed.length <= EXCERPT_LIMIT)
        assertTrue(proposed.contains("Needle"))
        assertTrue(proposed.startsWith("Cell C5\n\n…"))
        assertEquals("\"$text\"", tableText(sequenceOf(listOf(cell))))
        val full = "🌳".repeat(800) + "\r\n".repeat(2_000) + text
        val chunks = previewChunks(full)
        assertTrue(chunks.all { it.length <= 1_201 && !it.last().isHighSurrogate() && it.last() != '\r' })
        assertEquals(full, chunks.joinToString(""))
        assertEquals("[formula hidden]", textCell("Label\n  =unused").text)
        assertEquals("[formula hidden]", textCell("Name\t@unused").text)
    }

    @Test fun parentCanDispatchTheFictionalLibraryWithoutHostTypes() {
        assertEquals(NotebookIntegration.NOTE, NotebookIntegration.kind("Folder/Guide.MD#overview"))
        assertEquals(NotebookIntegration.DELIMITED, NotebookIntegration.kind("Orders.tsv"))
        assertEquals(NotebookIntegration.WORKBOOK, NotebookIntegration.kind(NotebookFixtures.INVENTORY))
        assertNull(NotebookIntegration.kind("Unsupported.xlsm"))
        for ((path, data) in NotebookFixtures.files()) {
            val kind = requireNotNull(NotebookIntegration.kind(path))
            assertTrue(data.size <= kind.byteLimit)
            if (kind != NotebookIntegration.NOTE) assertTrue(readWorkbook(path, data) is WorkbookRead.Ready)
        }
    }
}
