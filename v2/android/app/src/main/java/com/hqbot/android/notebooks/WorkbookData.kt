package com.hqbot.android.notebooks

import java.math.BigDecimal
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.util.concurrent.CancellationException

/** Apply before obtaining bytes in the parent as well. Parsing never opens a path or URL. */
const val WORKBOOK_BYTE_LIMIT = 8_000_000
const val DELIMITED_BYTE_LIMIT = 2 * 1024 * 1024
internal const val MAX_COLUMNS = 80
internal const val MAX_ROWS = 1_000
internal const val MAX_CELL_CHARS = 32_767
private const val MAX_CELLS = 40_000

internal class TooLarge : IllegalArgumentException()
internal fun withinLimit(ok: Boolean) { if (!ok) throw TooLarge() }

internal sealed interface WorkbookRead {
    class Ready(val sheets: List<Sheet>) : WorkbookRead
    class Unavailable(val reason: String, val sample: String? = null) : WorkbookRead
}

internal data class Cell(val text: String, val number: BigDecimal? = null)
internal val blankCell = Cell("")
private val hiddenCell = Cell(REDACTED)
private fun formulaLike(text: String): Boolean {
    var atStart = true
    for (c in text) {
        if (c == '\n' || c == '\r' || c == '\t') atStart = true
        else if (atStart && !c.isWhitespace()) {
            if (c in "=+-@＝＋－＠") return true
            atStart = false
        }
    }
    return false
}
private val numberPattern = Regex("""[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d{1,3})?""")

internal fun numericValue(raw: String): BigDecimal? {
    if (raw.length > 96) return null
    val value = raw.trim()
    return if (numberPattern.matches(value)) value.toBigDecimalOrNull() else null
}

// No cell ever contains a formula to evaluate, display, or pass on to another spreadsheet.
// A signed number is still a number. Sanitize *before* checking the first visible character.
internal fun textCell(raw: String, inferNumbers: Boolean = false): Cell {
    if (raw.isEmpty()) return blankCell
    withinLimit(raw.length <= MAX_CELL_CHARS)
    val text = previewText(raw)
    val first = text.firstOrNull { !it.isWhitespace() }
    val numeric = if (inferNumbers || first == '+' || first == '-') numericValue(text) else null
    if (numeric == null && formulaLike(text)) return Cell("[formula hidden]")
    return Cell(text, if (inferNumbers) numeric else null)
}

internal fun cellSnippet(text: String, query: String): String {
    val index = if (query.isEmpty()) 0 else text.indexOf(query, ignoreCase = true)
    var start = (index - 8).coerceAtLeast(0)
    if (start > 0 && text[start].isLowSurrogate()) start--
    val excerpt = if (start == 0) text else "…" + text.substring(start, minOf(text.length, start + 193))
    return excerpt.abbreviate(192).replace('\r', ' ').replace('\n', ' ').replace('\t', ' ')
}

internal class Sheet(
    val name: String,
    val header: List<Cell>,
    val rows: List<List<Cell>>,
    val totalRows: Int,
    val totalColumns: Int
) {
    val clipped get() = totalRows > rows.size || totalColumns > header.size

    fun heading(column: Int) = header[column].text.ifBlank { "Column " + columnName(column) }

    /** Body indices are always from the source. Blanks sort last both ways. Ties keep file order. */
    fun order(query: String, sort: ColumnSort?, checkpoint: () -> Unit = {}): List<Int> {
        val filter = query.trim()
        val matches = rows.indices.filter { index ->
            checkpoint()
            filter.isEmpty() || rows[index].any { it.text.contains(filter, ignoreCase = true) }
        }
        if (sort == null) return matches
        return matches.sortedWith { a, b ->
            checkpoint()
            val x = rows[a][sort.column]
            val y = rows[b][sort.column]
            val blank = x.text.isBlank().compareTo(y.text.isBlank())
            if (blank != 0) blank else {
                val difference = when {
                    x.number != null && y.number != null -> x.number.compareTo(y.number)
                    x.number != null -> -1
                    y.number != null -> 1
                    else -> naturalOrder(x.text, y.text)
                }
                if (sort.ascending) difference else -difference
            }
        }
    }

    fun asText(order: List<Int>, separator: Char = '\t', column: Int? = null): String? {
        val data = sequenceOf(header) + order.asSequence().map { rows[it] }
        return tableText(if (column == null) data else data.map { listOf(it[column]) }, separator)
    }
}

internal data class ColumnSort(val column: Int, val ascending: Boolean)
internal fun nextSort(current: ColumnSort?, column: Int): ColumnSort? = when {
    current == null || current.column != column -> ColumnSort(column, true)
    current.ascending -> ColumnSort(column, false)
    else -> null
}

internal fun columnName(column: Int): String {
    var n = column + 1
    var label = ""
    while (n > 0) {
        label = ('A' + (n - 1) % 26) + label
        n = (n - 1) / 26
    }
    return label
}

// Compare digit runs by significant length, then digit by digit. Never parse arbitrary IDs as Int.
private fun naturalOrder(a: String, b: String): Int {
    var i = 0
    var j = 0
    while (i < a.length && j < b.length) {
        if (a[i] in '0'..'9' && b[j] in '0'..'9') {
            while (i < a.length && a[i] == '0') i++
            while (j < b.length && b[j] == '0') j++
            val left = i
            val right = j
            while (i < a.length && a[i] in '0'..'9') i++
            while (j < b.length && b[j] in '0'..'9') j++
            val length = (i - left).compareTo(j - right)
            if (length != 0) return length
            for (offset in 0 until i - left) {
                val digit = a[left + offset].compareTo(b[right + offset])
                if (digit != 0) return digit
            }
        } else {
            val order = a[i++].lowercaseChar().compareTo(b[j++].lowercaseChar())
            if (order != 0) return order
        }
    }
    return (a.length - i).compareTo(b.length - j)
}

/** Never place a partial field or partial row on the clipboard. */
internal fun tableText(rows: Sequence<List<Cell>>, separator: Char = '\t'): String? {
    val out = StringBuilder()
    var first = true
    for (row in rows) {
        if (!first) out.append('\n')
        first = false
        for ((column, cell) in row.withIndex()) {
            if (column > 0) out.append(separator)
            val value = cell.text
            if (value.length > COPY_LIMIT - out.length) return null
            if (value.any { it == separator || it == '"' || it == '\r' || it == '\n' }) {
                out.append('"').append(value.replace("\"", "\"\"")).append('"')
            } else out.append(value)
            if (out.length > COPY_LIMIT) return null
        }
    }
    return out.toString()
}

// Bound expansion separately from archive size. A shared string can be referenced many times,
// and a single cell at XFD1048576 must never cause an allocation of that size.
internal class SheetBudget {
    private var remainingText = 3_000_000
    private var remainingCells = 120_000
    fun consume(text: String) {
        remainingText -= text.length
        withinLimit(remainingText >= 0)
    }
    fun allocate(count: Int) {
        remainingCells -= count
        withinLimit(remainingCells >= 0)
    }
}

internal class SheetBuilder(private val name: String, private val budget: SheetBudget) {
    private val data = mutableMapOf<Int, MutableList<Cell>>()
    private var height = 0
    private var width = 0

    fun row(number: Int) {
        height = maxOf(height, number)
    }

    fun put(number: Int, column: Int, cell: Cell) {
        row(number)
        width = maxOf(width, column + 1)
        if (number > MAX_ROWS + 1 || column >= MAX_COLUMNS || (number - 1) * (column + 1) > MAX_CELLS) return
        if (cell.text.isEmpty()) return
        budget.consume(cell.text)
        val line = data.getOrPut(number) { mutableListOf() }
        while (line.size <= column) line.add(blankCell)
        line[column] = cell
    }

    fun build(): Sheet {
        val columns = minOf(width, MAX_COLUMNS)
        val count = if (columns == 0) 0 else minOf(height, MAX_ROWS + 1, 1 + MAX_CELLS / columns)
        budget.allocate(columns * count)
        val header = List(columns) { data[1]?.getOrNull(it) ?: blankCell }
        val privateColumns = header.map { privateLabel(it.text) }
        val body = List((count - 1).coerceAtLeast(0)) { index ->
            val source = data[index + 2]
            var privateRow = false
            List(columns) { column ->
                val cell = source?.getOrNull(column) ?: blankCell
                val hide = privateColumns[column] || privateRow
                if (privateLabel(cell.text)) privateRow = true
                if (hide && cell.text.isNotBlank()) hiddenCell else cell
            }
        }
        return Sheet(name, header, body, (height - 1).coerceAtLeast(0), width)
    }
}

internal fun readWorkbook(name: String, bytes: ByteArray, checkpoint: () -> Unit = {}): WorkbookRead {
    val type = extension(name)
    return try {
        checkpoint()
        when (type) {
            "xlsx" -> {
                withinLimit(bytes.size <= WORKBOOK_BYTE_LIMIT)
                WorkbookRead.Ready(readXlsx(bytes, checkpoint))
            }
            "csv", "tsv" -> {
                withinLimit(bytes.size <= DELIMITED_BYTE_LIMIT)
                val source = decodeTable(bytes)
                require('\u0000' !in source)
                val separator = if (type == "tsv") '\t' else guessSeparator(source)
                val sheet = delimitedSheet(displayName(name), source, separator, checkpoint)
                if (sheet == null) {
                    // A malformed record can cross a private column. Do not offer copy or drafts here.
                    val sample = if (unsafeSample.containsMatchIn(source)) null
                        else previewText(source).abbreviate(8_000)
                    WorkbookRead.Unavailable("The rows don’t form a regular table. Check the delimiters and quotes.", sample)
                } else WorkbookRead.Ready(listOf(sheet))
            }
            else -> WorkbookRead.Unavailable("Choose an XLSX, CSV or TSV file.")
        }
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (_: TooLarge) {
        WorkbookRead.Unavailable("This file exceeds the preview limits. Choose a smaller file.")
    } catch (_: Exception) {
        WorkbookRead.Unavailable("Can’t read this file. Choose an intact, unencrypted copy.")
    }
}

private val unsafeSample = Regex("""(?i)password|secret|token|credential|auth|cookie|key|pin|passcode|pwd|otp|://|[<=>@＋－＝＠]""")

private fun decodeTable(bytes: ByteArray): String {
    if (bytes.size >= 2) {
        val a = bytes[0].toInt() and 255
        val b = bytes[1].toInt() and 255
        if (a == 255 && b == 254 || a == 254 && b == 255) return decodeStrict(bytes, Charsets.UTF_16)
    }
    return try {
        decodeStrict(bytes)
    } catch (invalid: CharacterCodingException) {
        if (bytes.size >= 3 && bytes[0] == 0xef.toByte() && bytes[1] == 0xbb.toByte() && bytes[2] == 0xbf.toByte()) throw invalid
        decodeStrict(bytes, Charset.forName("windows-1252"))
    }
}

private fun guessSeparator(text: String): Char {
    val options = charArrayOf(',', ';', '\t')
    val counts = IntArray(3)
    var quoted = false
    for (c in text.take(4_000)) {
        if (c == '"') quoted = !quoted
        if (quoted) continue
        if ((c == '\r' || c == '\n') && counts.any { it > 0 }) break
        val index = options.indexOf(c)
        if (index >= 0) counts[index]++
    }
    return options[counts.indices.maxByOrNull { counts[it] } ?: 0]
}

private fun delimitedSheet(name: String, input: String, delimiter: Char, checkpoint: () -> Unit): Sheet? {
    val sheet = SheetBuilder(name, SheetBudget())
    var number = 1
    var width = 0
    var column = 0
    val value = StringBuilder()
    var quoted = false
    var closed = false
    var i = 0
    while (i <= input.length) {
        if (i % 4096 == 0) checkpoint()
        val char = input.getOrNull(i++)
        when {
            quoted -> when {
                char == null -> return null
                char != '"' -> value.append(char)
                input.getOrNull(i) == '"' -> { value.append('"'); i++ }
                else -> { quoted = false; closed = true }
            }
            char == null || char == delimiter || char == '\r' || char == '\n' -> {
                val blank = column == 0 && value.isEmpty() && !closed
                if (blank && char == null) break
                withinLimit(number <= 100_000 && column < 16_384)
                val cell = if (number <= MAX_ROWS + 1 && column < MAX_COLUMNS) {
                    textCell(value.toString(), inferNumbers = true)
                } else blankCell
                sheet.put(number, column++, cell)
                value.setLength(0)
                closed = false
                if (char != delimiter) {
                    if (char == '\r' && input.getOrNull(i) == '\n') i++
                    if (!blank) {
                        if (width == 0) width = column
                        if (column != width) return null
                    }
                    number++
                    column = 0
                }
            }
            closed -> return null
            char == '"' && value.isEmpty() -> quoted = true
            char == '"' -> return null
            else -> value.append(char)
        }
        withinLimit(value.length <= MAX_CELL_CHARS)
    }
    return if (width < 2 || number < 3) null else sheet.build()
}
