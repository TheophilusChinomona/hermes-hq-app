package com.hqbot.android.notebooks

import java.util.Locale
import org.xml.sax.Attributes

private data class Definition(val name: String, val id: String, val visible: Boolean)

private class WorkbookInfo : WorkbookXml("workbook") {
    val sheets = mutableListOf<Definition>()
    var from1904 = false

    override fun begin(tag: String, attrs: Attributes) {
        if (tag == "workbookPr" && at("workbookPr")) from1904 = attrs.attr("date1904").flag()
        if (tag != "sheet" || !at("sheets", "sheet")) return
        withinLimit(sheets.size < 32)
        val ids = listOfNotNull(
            attrs.getValue(OFFICE, "id"), attrs.getValue(STRICT_OFFICE, "id"),
            attrs.getValue("urn:relationships", "id")
        )
        val id = ids.single()
        require(id.isNotBlank() && id.length <= 128 && sheets.none { it.id == id })
        val label = previewText(attrs.attr("name").orEmpty()).trim().replace(Regex("""\s+"""), " ")
            .ifBlank { "Sheet " + (sheets.size + 1) }
        require(label.length <= 128 && sheets.none { it.name.equals(label, ignoreCase = true) })
        sheets.add(Definition(label, id, (attrs.attr("state") ?: "visible") == "visible"))
    }
}

private fun String?.flag() = this == "1" || this == "true"
private val worksheetPath = Regex("""(?:/?xl/)?(worksheets/[a-zA-Z0-9_-][a-zA-Z0-9 ._-]{0,126}\.xml)""")

private class WorkbookRelations : WorkbookXml("Relationships") {
    val targets = mutableMapOf<String, String?>()
    override fun begin(tag: String, attrs: Attributes) {
        if (tag != "Relationship" || !at("Relationship")) return
        withinLimit(targets.size < 1_024)
        val id = requireNotNull(attrs.attr("Id"))
        require(id.isNotBlank() && id.length <= 128 && !targets.containsKey(id))
        val inside = (attrs.attr("TargetMode") ?: "Internal") == "Internal"
        val type = attrs.attr("Type")
        val worksheet = type == null || type == "$OFFICE/worksheet" || type == "$STRICT_OFFICE/worksheet"
        val path = worksheetPath.matchEntire(attrs.attr("Target").orEmpty())?.groupValues?.get(1)
        targets[id] = if (inside && worksheet && path != null) "xl/$path" else null
    }
}

internal fun readXlsx(bytes: ByteArray, checkpoint: () -> Unit): List<Sheet> {
    val archive = WorkbookArchive(bytes, checkpoint)
    val info = WorkbookInfo()
    info.parse(requireNotNull(archive.xml("xl/workbook.xml")), checkpoint)
    val relations = WorkbookRelations()
    relations.parse(requireNotNull(archive.xml("xl/_rels/workbook.xml.rels")), checkpoint)
    val mapped = hashSetOf<String>()
    // Check aliases even for hidden sheets. Never guess sheetN.xml from the position.
    for (sheet in info.sheets) {
        val part = relations.targets[sheet.id]
        if (part != null) require(mapped.add(part.lowercase(Locale.ROOT)))
        else require(!sheet.visible)
    }
    val visible = info.sheets.filter { it.visible }
    require(visible.isNotEmpty())
    val shared = StringTable()
    archive.xml("xl/sharedStrings.xml")?.let { shared.parse(it, checkpoint) }
    val styles = WorkbookStyles(info.from1904)
    archive.xml("xl/styles.xml")?.let { styles.parse(it, checkpoint) }
    val budget = SheetBudget()
    return visible.map { sheet ->
        checkpoint()
        val part = requireNotNull(relations.targets[sheet.id])
        val builder = SheetBuilder(sheet.name, budget)
        val reader = Worksheet(builder, shared.values, styles)
        reader.parse(requireNotNull(archive.xml(part)), checkpoint)
        require(reader.hasData)
        builder.build()
    }
}

private val addressPattern = Regex("""([a-zA-Z]{1,3})([1-9]\d{0,6})""")

private class Worksheet(
    private val builder: SheetBuilder,
    private val shared: List<Cell>,
    private val styles: WorkbookStyles
) : WorkbookXml("worksheet") {
    var hasData = false
        private set
    private var previousRow = 0
    private var row = 0
    private var column = -1
    private var hiddenRow = false
    private val hiddenColumns = BooleanArray(MAX_COLUMNS)
    private var type = ""
    private var style = 0
    private var formula = false
    private var hasValue = false
    private var keep = false
    private val value = StringBuilder()
    private val inlineText = StringBuilder()
    private var reading: StringBuilder? = null

    override fun begin(tag: String, attrs: Attributes) {
        reading = null
        when {
            tag == "col" && at("cols", "col") && attrs.attr("hidden").flag() -> {
                require(!hasData)
                val first = requireNotNull(attrs.attr("min")).toInt()
                val last = requireNotNull(attrs.attr("max")).toInt()
                require(first in 1..16_384 && last in first..16_384)
                for (i in first..minOf(last, MAX_COLUMNS)) hiddenColumns[i - 1] = true
            }
            tag == "sheetData" && at("sheetData") -> {
                require(!hasData)
                hasData = true
            }
            tag == "row" && at("sheetData", "row") -> {
                row = attrs.attr("r")?.toInt() ?: 0
                require(row == 0 && attrs.attr("r") == null || row in previousRow + 1..1_048_576)
                column = -1
                hiddenRow = attrs.attr("hidden").flag()
            }
            tag == "c" && at("sheetData", "row", "c") -> startCell(attrs)
            tag == "f" && at("sheetData", "row", "c", "f") -> formula = true
            tag == "v" && at("sheetData", "row", "c", "v") -> {
                require(!hasValue)
                hasValue = true
                if (keep) reading = value
            }
            keep && tag == "t" && (at("sheetData", "row", "c", "is", "t") ||
                at("sheetData", "row", "c", "is", "r", "t")) -> reading = inlineText
        }
    }

    private fun startCell(attrs: Attributes) {
        val ref = attrs.attr("r")
        val next = if (ref != null) {
            val match = requireNotNull(addressPattern.matchEntire(ref))
            val line = match.groupValues[2].toInt()
            if (row == 0) row = line
            require(row == line)
            match.groupValues[1].fold(0) { n, ch -> n * 26 + (ch.uppercaseChar() - 'A') + 1 } - 1
        } else column + 1
        if (row == 0) row = previousRow + 1
        require(row in previousRow + 1..1_048_576 && next in column + 1 until 16_384)
        column = next
        keep = !hiddenRow && row <= MAX_ROWS + 1 && column < MAX_COLUMNS && !hiddenColumns[column]
        type = attrs.attr("t") ?: "n"
        style = attrs.attr("s")?.toInt() ?: 0
        formula = false
        hasValue = false
        value.setLength(0)
        inlineText.setLength(0)
    }

    override fun characters(ch: CharArray, start: Int, length: Int) {
        val target = reading ?: return
        withinLimit(target.length + length <= MAX_CELL_CHARS)
        target.append(ch, start, length)
    }

    override fun end(tag: String) {
        reading = null
        if (tag == "c" && at("sheetData", "row", "c")) {
            builder.put(row, column, if (keep) cell() else blankCell)
            keep = false
        } else if (tag == "row" && at("sheetData", "row")) {
            if (row == 0) row = previousRow + 1
            require(row in previousRow + 1..1_048_576)
            builder.row(row)
            previousRow = row
        }
    }

    private fun cell(): Cell {
        // Formula text never reaches a buffer. Only a separate saved value may be displayed.
        if (formula && (!hasValue || type == "inlineStr")) return blankCell
        val raw = value.toString()
        if (type != "inlineStr" && raw.isEmpty()) return blankCell
        return when (type) {
            "inlineStr" -> textCell(inlineText.toString())
            "s" -> shared[raw.trim().toInt()]
            "b" -> when (raw.trim()) {
                "1", "true" -> Cell("TRUE")
                "0", "false" -> Cell("FALSE")
                else -> blankCell
            }
            "n" -> {
                val number = numericValue(raw) ?: return blankCell
                Cell(styles.display(raw, number, style), number)
            }
            "str", "d", "e" -> textCell(raw)
            else -> blankCell
        }
    }
}
