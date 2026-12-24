package com.hqbot.android.notebooks

import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** Fictional demo data. The keys are relative to the existing demo workspace root. */
object NotebookFixtures {
    const val GUIDE = "Field guide.md"
    const val NOTES = "Materials/Finish notes.md"
    const val INVENTORY = "Inventory.xlsx"

    fun files(): Map<String, ByteArray> = linkedMapOf(
        GUIDE to """
            # Sample library

            Compare the finish in daylight before choosing a panel.

            [Finish notes](Materials/Finish%20notes.md#Soft%20matte)
            [Packing list](#packing-list)

            ## Packing list
            - Two oak samples
            - One cedar sample
            - A soft brush
        """.trimIndent().toByteArray(),
        NOTES to """
            # Finish notes

            [Jump to soft matte](#soft-matte)

            ## Clear oil
            Check the grain against the untreated panel.

            ## Natural wax
            Buff a small patch. Leave the rest unpolished.

            ## Pale wash
            Test a thin coat on the edge before brushing the face.

            ## Soft matte
            Oak needs two light coats. Keep the cedar sample dry.
            Mark the second panel with a blue dot.

            [Return to the packing list](../Field%20guide.md#packing-list)
        """.trimIndent().toByteArray(),
        INVENTORY to workbook(),
        "Panel orders.csv" to "Item,Units,Notes\r\nOak,12,\"Soft, warm\"\r\nAsh,2,\"Two coats\r\nand a polish\"\r\n".toByteArray(),
        "Shelf sizes.tsv" to "Shelf\tWidth\tFinish\nShelf 10\t120\tOil\nShelf 2\t80\tMatte\n".toByteArray()
    )

    fun workbook(): ByteArray = archive(parts())

    internal fun archive(parts: Map<String, String>): ByteArray {
        val bytes = ByteArrayOutputStream()
        ZipOutputStream(bytes).use { zip ->
            for ((name, content) in parts) {
                zip.putNextEntry(ZipEntry(name).apply { time = 978_307_200_000L })
                zip.write(content.toByteArray())
                zip.closeEntry()
            }
        }
        return bytes.toByteArray()
    }

    internal fun parts(): MutableMap<String, String> {
        val ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
        val rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        val pkg = "http://schemas.openxmlformats.org/package/2006"
        val mime = "application/vnd.openxmlformats-officedocument.spreadsheetml"
        return linkedMapOf(
            "[Content_Types].xml" to """
                <Types xmlns="$pkg/content-types">
                  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
                  <Default Extension="xml" ContentType="application/xml"/>
                  <Override PartName="/xl/workbook.xml" ContentType="$mime.sheet.main+xml"/>
                  <Override PartName="/xl/worksheets/stock.xml" ContentType="$mime.worksheet+xml"/>
                  <Override PartName="/xl/worksheets/costs.xml" ContentType="$mime.worksheet+xml"/>
                  <Override PartName="/xl/sharedStrings.xml" ContentType="$mime.sharedStrings+xml"/>
                  <Override PartName="/xl/styles.xml" ContentType="$mime.styles+xml"/>
                </Types>
            """.trimIndent(),
            "_rels/.rels" to """<Relationships xmlns="$pkg/relationships">
                <Relationship Id="book" Type="$rel/officeDocument" Target="xl/workbook.xml"/>
                </Relationships>""",
            "xl/workbook.xml" to """<?xml version="1.0" encoding="UTF-8"?>
                <workbook xmlns="$ns" xmlns:r="$rel"><sheets>
                  <sheet name="Stock" sheetId="8" r:id="materials"/>
                  <sheet name="Costs" sheetId="3" r:id="prices"/>
                </sheets></workbook>""",
            "xl/_rels/workbook.xml.rels" to """
                <Relationships xmlns="$pkg/relationships">
                  <Relationship Id="prices" Target="/xl/worksheets/costs.xml" Type="$rel/worksheet"/>
                  <Relationship Id="strings" Target="sharedStrings.xml" Type="$rel/sharedStrings"/>
                  <Relationship Id="styles" Target="styles.xml" Type="$rel/styles"/>
                  <Relationship Id="materials" Target="worksheets/stock.xml" Type="$rel/worksheet"/>
                </Relationships>
            """.trimIndent(),
            "xl/sharedStrings.xml" to """<sst xmlns="$ns" count="8" uniqueCount="4">
                <si><t>Material</t></si><si><t>Cedar</t></si>
                <si><r><t>O</t></r><r><t>ak</t></r></si><si><t>Ash</t></si>
                </sst>""",
            "xl/styles.xml" to """<styleSheet xmlns="$ns">
                <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
                <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
                <borders count="1"><border/></borders>
                <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
                <cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="7" applyNumberFormat="1"/>
                  <xf numFmtId="10" applyNumberFormat="1"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs>
                </styleSheet>""",
            "xl/worksheets/stock.xml" to """<worksheet xmlns="$ns"><sheetData>
                <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Units</t></is></c>
                  <c r="C1" t="inlineStr"><is><t>Ready</t></is></c><c r="D1" t="inlineStr"><is><t>Finish</t></is></c></row>
                <row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>12</v></c><c r="C2" t="b"><v>1</v></c>
                  <c r="D2" t="inlineStr"><is><t>Clear oil</t></is></c></row>
                <row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3"><v>2</v></c><c r="C3" t="b"><v>0</v></c>
                  <c r="D3" t="inlineStr"><is><t>Soft matte&#10;Two coats</t></is></c></row>
                <row r="5"><c r="A5" t="s"><v>3</v></c><c r="B5"><v>2</v></c>
                  <c r="D5" t="inlineStr"><is><t>Wax &amp; polish</t></is></c></row>
                </sheetData></worksheet>""",
            "xl/worksheets/costs.xml" to """<worksheet xmlns="$ns"><sheetData>
                <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Unit price</t></is></c>
                  <c r="C1" t="inlineStr"><is><t>Share</t></is></c><c r="D1" t="inlineStr"><is><t>Review</t></is></c></row>
                <row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" s="1"><v>3.5</v></c>
                  <c r="C2" s="2"><v>0.25</v></c><c r="D2" s="3"><v>46023</v></c></row>
                <row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3" s="1"><v>12.25</v></c>
                  <c r="C3" s="2"><v>0.6</v></c><c r="D3" s="3"><v>46024</v></c></row>
                <row r="4"><c r="A4" t="s"><v>3</v></c><c r="B4" s="1"><v>2.75</v></c>
                  <c r="C4" s="2"><v>0.15</v></c><c r="D4" s="3"><v>46026</v></c></row>
                </sheetData></worksheet>"""
        )
    }
}
