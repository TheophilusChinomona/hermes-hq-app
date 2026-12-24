package com.hqbot.android.notebooks

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.*
import org.junit.Test

class WorkbookXlsxTest {
    private val book = "xl/workbook.xml"
    private val relations = "xl/_rels/workbook.xml.rels"
    private val stock = "xl/worksheets/stock.xml"
    private val strings = "xl/sharedStrings.xml"

    private fun changed(update: MutableMap<String, String>.() -> Unit): ByteArray =
        NotebookFixtures.archive(NotebookFixtures.parts().apply(update))

    private fun sheets(data: ByteArray) = (readWorkbook("Table.XLSX", data) as WorkbookRead.Ready).sheets

    private fun rejected(data: ByteArray) {
        val result = readWorkbook("Table.xlsx", data)
        assertTrue(result is WorkbookRead.Unavailable)
        assertNull((result as WorkbookRead.Unavailable).sample)
    }

    private fun worksheet(body: String) = "<worksheet><sheetData>$body</sheetData></worksheet>"

    @Test fun demoUsesWorkbookOrderRealRelationshipsAndCachedDisplayValues() {
        val all = sheets(NotebookFixtures.workbook())
        assertEquals(listOf("Stock", "Costs"), all.map { it.name })
        val inventory = all.first()
        assertEquals(listOf("Material", "Units", "Ready", "Finish"), inventory.header.map { it.text })
        assertEquals(listOf("Oak", "2", "FALSE", "Soft matte\nTwo coats"), inventory.rows[1].map { it.text })
        assertEquals("Wax & polish", inventory.rows[3][3].text)
        assertEquals(List(4) { blankCell }, inventory.rows[2])
        assertEquals(listOf(1, 3, 0, 2), inventory.order("", ColumnSort(1, true)))
        assertEquals(listOf(0, 1, 3, 2), inventory.order("", ColumnSort(1, false)))
        val match = inventory.order("COATS", null)
        assertEquals(listOf(1), match)
        assertEquals("Material\tUnits\tReady\tFinish\nOak\t2\tFALSE\t\"Soft matte\nTwo coats\"",
            inventory.asText(match))
        val costs = all.last()
        assertEquals(listOf(2, 0, 1), costs.order("", ColumnSort(1, true)))
        assertTrue(costs.rows[1][1].text.startsWith("$"))
        assertEquals("12.25", costs.rows[1][1].number?.toPlainString())
        assertEquals("0.6", costs.rows[1][2].number?.toPlainString())
        assertTrue(costs.rows[1][3].text.matches(Regex("""\d{4}-\d\d-\d\d""")))
    }

    @Test fun namespacePrefixesRunsAndSavedValuesAreIndependentOfFormulaMarkup() {
        val data = changed {
            this[book] = getValue(book).replace("xmlns:r=", "xmlns:link=").replace("r:id=", "link:id=")
            this[strings] = getValue(strings).replace("</r></si>", "</r><rPh><t>ignored</t></rPh></si>")
            this[stock] = worksheet("""
                <row><c t="s"><v>0</v></c><c t="str"><v>Units</v></c></row>
                <row><c t="s"><v>2</v></c><c><f>unread</f><v>4</v></c></row>
                <row><c t="inlineStr"><is><r><t>Ce</t></r><r><t>dar</t></r></is></c><c><f>unread</f></c></row>
                <row><c t="inlineStr"><f>unread</f><is><t>unread</t></is></c><c t="b"><v>true</v></c></row>
            """)
        }
        val result = sheets(data).first()
        assertEquals("Material\tUnits\nOak\t4\nCedar\t\n\tTRUE", result.asText(result.rows.indices.toList()))
    }

    @Test fun hiddenSheetsRowsAndColumnsCannotLeakIntoSearchOrCopy() {
        val data = changed {
            this[book] = getValue(book).replace("""name="Costs"""", """name="Costs" state="veryHidden"""")
            this[stock] = getValue(stock)
                .replace("<sheetData>", """<cols><col min="4" max="4" hidden="1"/></cols><sheetData>""")
                .replace("""<row r="3">""", """<row r="3" hidden="true">""")
        }
        val visible = sheets(data).single()
        assertEquals("Stock", visible.name)
        assertTrue(visible.order("Oak", null).isEmpty())
        assertEquals(List(4) { blankCell }, visible.rows[1])
        assertFalse(requireNotNull(visible.asText(visible.rows.indices.toList())).contains("Clear oil"))
    }

    @Test fun sparseExtremesAndEmptySheetsUseBoundedStorage() {
        val first = sheets(changed {
            this[stock] = worksheet("""
                <row><c r="A1" t="str"><v>Item</v></c></row>
                <row><c r="A103" t="str"><v>Near</v></c></row>
                <row r="1048576"><c r="XFD1048576" t="str"><v>Far</v></c></row>
            """)
            this["xl/worksheets/costs.xml"] = worksheet("")
        })
        assertEquals(1_048_575, first[0].totalRows)
        assertEquals(16_384, first[0].totalColumns)
        assertEquals(500, first[0].rows.size)
        assertEquals(80, first[0].header.size)
        assertEquals(listOf(101), first[0].order("near", null))
        assertTrue(first[0].order("far", null).isEmpty())
        assertTrue(first[0].clipped)
        assertTrue(first[1].rows.isEmpty())
        assertTrue(first[1].header.isEmpty())
    }

    @Test fun earlyExcelDatesAnd1904WorkbooksKeepNumericSortKeys() {
        fun values(flag: Boolean): Sheet = sheets(changed {
            if (flag) this[book] = getValue(book).replace("<sheets>", """<workbookPr date1904="1"/><sheets>""")
            this[stock] = worksheet("""<row><c t="str"><v>When</v></c></row>
                <row><c s="3"><v>61</v></c></row><row><c s="3"><v>1</v></c></row>
                <row><c s="3"><v>60</v></c></row>""")
        }).first()
        val early = values(false)
        assertEquals(listOf("1900-03-01", "1900-01-01", "60"), early.rows.map { it.single().text })
        assertEquals(listOf(1, 2, 0), early.order("", ColumnSort(0, true)))
        assertEquals("1904-01-02", values(true).rows[1].single().text)
    }

    @Test fun brokenAmbiguousAndExternalSheetsNeverFallBackToAPosition() {
        for (target in listOf(
            """Target="worksheets/no.xml"""", """TargetMode="External" Target="worksheets/stock.xml"""",
            """Target="https://example.invalid/sheet.xml"""", """Target="../worksheets/stock.xml"""",
            """Target="worksheets/%2e%2e/stock.xml"""", """Target="worksheets/costs.xml""""
        )) {
            rejected(changed { this[relations] = getValue(relations).replace("""Target="worksheets/stock.xml"""", target) })
        }
        rejected(changed { this[relations] = getValue(relations).replace("""Id="prices"""", """Id="materials"""") })
        rejected(changed { this[relations] = getValue(relations).replace("/worksheet\"", "/chartsheet\"") })
        rejected(changed { remove(relations) })
        rejected(changed { remove(book) })
        rejected(changed { this[stock] = "<worksheet><sheetData>" })
        rejected(changed { this[stock] = "<worksheet/>" })
        for (row in listOf(
            """<row r="3"><c r="B5"/></row>""", """<row r="0"/>""", """<row r="1048577"/>""",
            """<row r="3"/><row r="2"/>""", """<row><c r="XFE1"/></row>""",
            """<row><c r="A1"/><c r="A1"/></row>""", """<row><c t="s"><v>99</v></c></row>"""
        )) rejected(changed { this[stock] = worksheet(row) })
    }

    @Test fun declarationsActiveMarkupAndOversizedExpansionAreRejected() {
        for (prefix in listOf(
            "<!DOCTYPE worksheet>", """<!DOCTYPE worksheet SYSTEM "urn:fictional">""",
            """<?xml-stylesheet href="urn:fictional"?>""", """<?other unused?>""",
            """<?xml version="1.0" encoding="UTF-16"?>"""
        )) rejected(changed { this[stock] = prefix + worksheet("") })
        rejected(changed { this[stock] = worksheet("<x>".repeat(42) + "</x>".repeat(42)) })
        rejected(changed { this[stock] = worksheet("""<xi:include xmlns:xi="http://www.w3.org/2001/XInclude"/>""") })
        rejected(changed { this[strings] = "<sst><si><t>" + "X".repeat(MAX_CELL_CHARS + 1) + "</t></si></sst>" })
        rejected(changed {
            this[strings] = "<sst><si><t>" + "X".repeat(30_000) + "</t></si></sst>"
            this[stock] = worksheet("""<row><c t="s"><v>0</v></c></row>""".repeat(105))
        })
    }

    @Test fun storedAndDeflatedZipEntriesWorkAndDamagedCopiesFailClosed() {
        val buffer = ByteArrayOutputStream()
        ZipOutputStream(buffer).use { zip ->
            NotebookFixtures.parts().forEach { (path, content) ->
                val data = content.toByteArray()
                zip.putNextEntry(ZipEntry(path).apply {
                    method = ZipEntry.STORED
                    size = data.size.toLong()
                    compressedSize = size
                    crc = CRC32().apply { update(data) }.value
                })
                zip.write(data)
                zip.closeEntry()
            }
        }
        val stored = buffer.toByteArray()
        assertEquals(2, sheets(stored).size)
        rejected(stored.copyOf(stored.size - 12))
        rejected(ByteArray(WORKBOOK_BYTE_LIMIT + 1))
        rejected(byteArrayOf(1, 2, 3))
        for (bad in listOf("../unused.xml", "/unused.xml", "xl\\unused.xml", "xl//unused.xml",
            "XL/WORKBOOK.XML", "xl/vbaProject.bin")) rejected(changed { this[bad] = "unused" })

        fun changedEntry(patch: (ByteBuffer, Int, Int) -> Unit): ByteArray {
            val data = NotebookFixtures.workbook()
            val view = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
            val end = data.size - 22
            var at = view.getInt(end + 16)
            while (at < end) {
                val length = view.getShort(at + 28).toInt() and 0xffff
                val extra = view.getShort(at + 30).toInt() and 0xffff
                val comment = view.getShort(at + 32).toInt() and 0xffff
                if (String(data, at + 46, length, Charsets.UTF_8) == book) {
                    val local = view.getInt(at + 42)
                    val start = local + 30 + length + (view.getShort(local + 28).toInt() and 0xffff)
                    val descriptor = start + view.getInt(at + 20)
                    assertEquals(0x08074b50, view.getInt(descriptor))
                    patch(view, at, descriptor)
                    return data
                }
                at += 46 + length + extra + comment
            }
            error("Missing fixture entry")
        }
        rejected(changedEntry { view, at, desc -> view.putInt(at + 16, 0); view.putInt(desc + 4, 0) })
        rejected(changedEntry { view, at, desc -> view.putInt(at + 24, 1); view.putInt(desc + 12, 1) })
        rejected(changedEntry { view, at, desc -> view.putInt(at + 24, 8_000_001); view.putInt(desc + 12, 8_000_001) })
        rejected(changedEntry { view, at, _ -> view.putShort(at + 8, 1.toShort()) })
        rejected(changedEntry { view, at, _ -> view.putInt(at + 42, Int.MAX_VALUE) })
    }
}
