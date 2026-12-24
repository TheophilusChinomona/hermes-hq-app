package com.hqbot.android

import android.graphics.Bitmap
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** All paths are names on the fictional host. No device files or external URLs are opened. */
internal object FilesQaDocuments {
    const val HOME = "/studio/gallery"
    const val REPO = "/studio/Print room"
    const val PROOFS = "$REPO/Signs + labels"
    const val OUTSIDE = "/studio/Samples"
    const val LOG = "$PROOFS/layout + colors.log"
    const val IVY_LOG = "/paper/layout + colors.log"
    const val START = "$HOME/Guides/Start.md"
    const val CUT = "$HOME/Plans/Cut list.md"
    const val BOOK = "$HOME/Orders.xlsx"
    const val DAMAGED = "$HOME/Partial.xlsx"
    const val PHOTO = "/archive/swatch.png"
    const val LEDGER = "/archive/schedule.txt"
    const val ORDER = "/archive/order.txt"
    const val REPORT = "$HOME/totals.html"

    private val swatch by lazy {
        val image = Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888)
        try {
            image.eraseColor(0xff39756e.toInt())
            ByteArrayOutputStream().also { check(image.compress(Bitmap.CompressFormat.PNG, 100, it)) }.toByteArray()
        } finally {
            image.recycle()
        }
    }
    private val book by lazy { workbook() }

    fun bytes(path: String, bot: String, edited: Boolean): ByteArray {
        val text = when (path) {
            PHOTO -> return swatch
            BOOK -> return book
            DAMAGED -> return book.copyOf(book.size - 22)
            LOG -> if (edited) "Second proof in blue ink." else "First proof in gold ink."
            IVY_LOG -> "Ivy’s copy uses violet ink."
            LEDGER -> "Mount the winter prints before Friday."
            ORDER -> if (bot == "ivy") "Ivy kept the violet order." else "Maple kept the gold order."
            REPORT -> "<html><body><h1>Print totals</h1><p>Seven frames are ready.</p></body></html>"
            START -> """
                # Print guide

                [Mounting instructions](../Plans/Cut%20list.md#brass-rings)

                [Unavailable shortcut](../Plans/Alias.md)

                [Outside the folder](../../Elsewhere.md)
            """.trimIndent()
            CUT -> buildString {
                appendLine("# Packing")
                repeat(36) { appendLine("\nPacking step $it.") }
                appendLine("\n## Brass rings")
                appendLine("Use four clips per frame.")
                appendLine("\n## Labels")
                appendLine("Never include this heading in the excerpt.")
            }
            else -> error("Unlisted fixture file")
        }
        return text.toByteArray()
    }

    // A small ordinary XLSX. Resolve the sheets by relationship, not by their ZIP order.
    // The saved value is deliberately different from the result of evaluating the formula.
    private fun workbook(): ByteArray {
        val out = ByteArrayOutputStream()
        val main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
        val rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        val pkg = "http://schemas.openxmlformats.org/package/2006"
        val types = "application/vnd.openxmlformats-officedocument.spreadsheetml"
        ZipOutputStream(out).use { zip ->
            fun part(path: String, xml: String) {
                zip.putNextEntry(ZipEntry(path).apply { time = 1_700_000_000_000L })
                zip.write(xml.trimIndent().toByteArray())
                zip.closeEntry()
            }
            part("[Content_Types].xml", """
                <Types xmlns="$pkg/content-types">
                  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
                  <Default Extension="xml" ContentType="application/xml"/>
                  <Override PartName="/xl/workbook.xml" ContentType="$types.sheet.main+xml"/>
                  <Override PartName="/xl/worksheets/supplies.xml" ContentType="$types.worksheet+xml"/>
                  <Override PartName="/xl/worksheets/packing.xml" ContentType="$types.worksheet+xml"/>
                </Types>
            """)
            part("_rels/.rels", """
                <Relationships xmlns="$pkg/relationships">
                  <Relationship Id="r1" Type="$rel/officeDocument" Target="xl/workbook.xml"/>
                </Relationships>
            """)
            part("xl/workbook.xml", """
                <workbook xmlns="$main" xmlns:r="$rel"><sheets>
                  <sheet name="Packing" sheetId="1" r:id="r2"/>
                  <sheet name="Supplies" sheetId="2" r:id="r1"/>
                </sheets></workbook>
            """)
            part("xl/_rels/workbook.xml.rels", """
                <Relationships xmlns="$pkg/relationships">
                  <Relationship Id="r1" Type="$rel/worksheet" Target="worksheets/supplies.xml"/>
                  <Relationship Id="r2" Type="$rel/worksheet" Target="worksheets/packing.xml"/>
                </Relationships>
            """)
            part("xl/worksheets/supplies.xml", """
                <worksheet xmlns="$main"><sheetData>
                  <row r="1"><c t="inlineStr"><is><t>Item</t></is></c><c t="inlineStr"><is><t>Units</t></is></c></row>
                  <row r="2"><c t="inlineStr"><is><t>Large clips</t></is></c><c><v>12</v></c></row>
                  <row r="3"><c t="inlineStr"><is><t>Small clips</t></is></c><c><f>9+9</f><v>3</v></c></row>
                  <row r="4"><c t="inlineStr"><is><t>Paper</t></is></c><c><v>7</v></c></row>
                </sheetData></worksheet>
            """)
            part("xl/worksheets/packing.xml", """
                <worksheet xmlns="$main"><sheetData>
                  <row r="1"><c t="inlineStr"><is><t>Destination</t></is></c></row>
                  <row r="2"><c t="inlineStr"><is><t>East wall</t></is></c></row>
                </sheetData></worksheet>
            """)
        }
        return out.toByteArray()
    }
}
