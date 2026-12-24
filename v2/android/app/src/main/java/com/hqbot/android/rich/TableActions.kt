package com.hqbot.android.rich

import kotlin.math.floor

internal data class TableSort(val column: Int, val ascending: Boolean = true)

internal data class TableQuery(
    val columns: List<Int>,
    val search: String = "",
    val filters: Map<Int, String> = emptyMap(),
    val sort: TableSort? = null,
) {
    fun cycle(column: Int): TableQuery {
        if (column !in columns) return this
        return copy(sort = when {
            sort == null || sort.column != column -> TableSort(column)
            sort.ascending -> TableSort(column, false)
            else -> null
        })
    }

    fun toggleColumn(column: Int): TableQuery {
        if (column !in columns) return copy(columns = (columns + column).sorted())
        if (columns.size == 1) return this
        return copy(columns = columns - column, filters = filters - column, sort = sort?.takeUnless { it.column == column })
    }

    fun withFilter(column: Int, value: String): TableQuery = when {
        column !in columns -> this
        value.isEmpty() -> copy(filters = filters - column)
        else -> copy(filters = filters + (column to value.take(160)))
    }
}

private fun compareWords(left: String, right: String): Int {
    var a = 0
    var b = 0
    while (a < left.length && b < right.length) {
        if (left[a] in '0'..'9' && right[b] in '0'..'9') {
            while (left.getOrNull(a) == '0') a++
            while (right.getOrNull(b) == '0') b++
            val firstA = a
            val firstB = b
            while (a < left.length && left[a] in '0'..'9') a++
            while (b < right.length && right[b] in '0'..'9') b++
            val length = (a - firstA).compareTo(b - firstB)
            if (length != 0) return length
            for (i in 0 until a - firstA) {
                val order = left[firstA + i].compareTo(right[firstB + i])
                if (order != 0) return order
            }
        } else {
            val order = left[a++].lowercaseChar().compareTo(right[b++].lowercaseChar())
            if (order != 0) return order
        }
    }
    return (left.length - a).compareTo(right.length - b)
}

/** Indices always refer to the source, even after resetting sort order, filtering or hiding a column. */
internal fun ReplyTable.ordered(sort: TableSort?): List<Int> {
    if (sort == null || sort.column !in columns) return rows.indices.toList()
    val cells = rows.map { it[sort.column].words.trim() }
    val blanks = cells.map { it.isMissing() }
    val values = cells.map { leadingNumber(it)?.value }
    val filled = blanks.count { !it }
    val numeric = filled > 0 && values.count { it != null } * 2 >= filled
    return rows.indices.sortedWith(Comparator { a, b ->
        val x = values[a]
        val y = values[b]
        when {
            blanks[a] != blanks[b] -> if (blanks[a]) 1 else -1
            blanks[a] -> a.compareTo(b)
            numeric && (x == null) != (y == null) -> if (x == null) 1 else -1
            else -> {
                val result = if (numeric && x != null && y != null) x.compareTo(y) else compareWords(cells[a], cells[b])
                if (result == 0) a.compareTo(b) else if (sort.ascending) result else -result
            }
        }
    })
}

/** Prefix matching keeps repeated-character queries linear even on a page of long, similar cells. */
internal class TableNeedle(input: String) {
    private val text = input.trim().take(160)
    val length get() = text.length
    private val failure = IntArray(length)
    init {
        var matched = 0
        for (i in 1 until length) {
            while (matched > 0 && !text[i].equals(text[matched], ignoreCase = true)) matched = failure[matched - 1]
            if (text[i].equals(text[matched], ignoreCase = true)) matched++
            failure[i] = matched
        }
    }
    fun find(words: String, from: Int = 0): Int {
        if (length == 0) return from
        var matched = 0
        for (i in from until words.length) {
            while (matched > 0 && !words[i].equals(text[matched], ignoreCase = true)) matched = failure[matched - 1]
            if (words[i].equals(text[matched], ignoreCase = true)) matched++
            if (matched == length) return i - length + 1
        }
        return -1
    }
}

internal class TableView(
    val table: ReplyTable,
    val query: TableQuery,
    order: List<Int> = table.ordered(query.sort),
) {
    val columns = query.columns.filter { it in table.columns }.distinct()
    val rows: List<Int>
    init {
        val term = TableNeedle(query.search)
        val active = query.filters.filter { it.key in columns && it.value.isNotBlank() }.mapValues { TableNeedle(it.value) }
        rows = if (columns.isEmpty()) emptyList() else order.filter { id ->
            val row = table.rows[id]
            active.all { (c, value) -> value.find(row[c].words) >= 0 } &&
                (term.length == 0 || columns.any { c -> term.find(row[c].words) >= 0 })
        }
    }

    fun visible(cell: TableAddress?): TableAddress? = cell?.takeIf {
        it.column in columns && (it.row == null || it.row in rows)
    }

    /** Row -1 is represented by a null source ID and means the stationary header. */
    fun move(from: TableAddress, key: GridMove, page: Int = 8): TableAddress? {
        if (visible(from) == null) return null
        var row = from.row?.let { rows.indexOf(it) } ?: -1
        var column = columns.indexOf(from.column)
        when (key) {
            GridMove.LEFT -> column--
            GridMove.RIGHT -> column++
            GridMove.UP -> row--
            GridMove.DOWN -> row++
            GridMove.HOME -> column = 0
            GridMove.END -> column = columns.lastIndex
            GridMove.FIRST -> { column = 0; row = -1 }
            GridMove.LAST -> { column = columns.lastIndex; row = rows.lastIndex }
            GridMove.PAGE_UP -> row -= page.coerceAtLeast(1)
            GridMove.PAGE_DOWN -> row += page.coerceAtLeast(1)
        }
        return TableAddress(rows.getOrNull(row.coerceIn(-1, rows.lastIndex)), columns[column.coerceIn(0, columns.lastIndex)])
    }
}

internal data class TableAddress(val row: Int?, val column: Int)
internal enum class GridMove { LEFT, RIGHT, UP, DOWN, HOME, END, FIRST, LAST, PAGE_UP, PAGE_DOWN }
internal enum class CopyScope(val label: String) {
    Cell("Cell"), Row("Row"), Column("Column"), Checked("Selected rows"), Shown("Shown table"),
}
internal enum class TableFormat(val label: String, val mime: String, val extension: String) {
    TSV("TSV", "text/tab-separated-values", "tsv"),
    CSV("CSV", "text/csv", "csv"),
    Markdown("Markdown", "text/markdown", "md"),
}

/** Freeze a projection when Review opens. A stale or hidden selection cannot expand into all rows. */
internal class TableReview(view: TableView, address: TableAddress?, checked: Set<Int>) {
    private val table = view.table
    private val columns = view.columns.toList()
    private val rows = view.rows.filter { checked.isEmpty() || it in checked }
    val focus = view.visible(address)?.takeIf { it.row == null || it.row in rows }
    val rowCount get() = rows.size
    val columnCount get() = columns.size
    val scopes = buildList {
        if (rows.isNotEmpty() && columns.isNotEmpty() && (address == null || focus != null || checked.isNotEmpty())) {
            if (checked.isNotEmpty()) add(CopyScope.Checked)
            if (focus?.row != null) { add(CopyScope.Cell); add(CopyScope.Row) }
            if (focus != null) add(CopyScope.Column)
            if (checked.isEmpty()) add(CopyScope.Shown)
        }
    }

    fun render(scope: CopyScope, format: TableFormat): String? {
        if (scope !in scopes) return null
        val cols = if (scope == CopyScope.Cell || scope == CopyScope.Column) listOf(checkNotNull(focus).column) else columns
        val oneRow = scope == CopyScope.Cell || scope == CopyScope.Row
        val ids = if (oneRow) listOf(checkNotNull(focus?.row)) else rows
        val includeHeader = !oneRow
        val data = buildList {
            if (includeHeader) add(cols.map { table.header[it].words })
            for (id in ids) add(cols.map { table.rows[id][it].words })
        }
        if (data.all { row -> row.all { it.isBlank() } }) return null
        return when (format) {
            TableFormat.Markdown -> {
                fun escape(value: String) = value.replace("\\", "\\\\").replace("|", "\\|")
                    .replace("<", "&lt;").replace(">", "&gt;")
                fun line(row: List<String>) = row.joinToString(" | ", "| ", " |") { escape(it) }
                if (scope == CopyScope.Cell) return escape(data.single().single())
                if (scope == CopyScope.Row) return line(data.single())
                val rule = cols.map { c ->
                    when (table.alignments[c]) {
                        CellAlignment.Natural -> "---"
                        CellAlignment.Left -> ":---"
                        CellAlignment.Center -> ":---:"
                        CellAlignment.Right -> "---:"
                    }
                }
                buildString {
                    append(line(data.first()))
                    append('\n').append(line(rule))
                    for (row in data.drop(1)) append('\n').append(line(row))
                }
            }
            else -> {
                val csv = format == TableFormat.CSV
                data.joinToString("\n") { row ->
                    row.joinToString(if (csv) "," else "\t") {
                        val value = spreadsheetCell(it)
                        if (csv && (',' in value || '"' in value)) "\"${value.replace("\"", "\"\"")}\"" else value
                    }
                }
            }
        }
    }
}

/** Neutralize formulas in exported cells, including prefixes behind a BOM or directional controls. */
internal fun spreadsheetCell(raw: String): String {
    val flat = buildString {
        var inBreak = false
        for (c in raw) {
            val isBreak = c == '\t' || c == '\n' || c == '\r' || c == '\u2028' || c == '\u2029'
            if (!isBreak) append(c) else if (!inBreak) append(' ')
            inBreak = isBreak
        }
    }.trim()
    val stripped = flat.trimStart {
        it.isWhitespace() || it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt()
    }
    val first = stripped.firstOrNull() ?: return flat
    if (first !in "=+-@＝＋－＠") return flat
    if (first == '-' || first == '+') {
        val value = stripped.substring(1).replace(",", "")
        if (value.isNotEmpty() && value.all { it in '0'..'9' || it == '.' } && value.toDoubleOrNull()?.isFinite() == true) return flat
    }
    return "'$flat"
}

/** Quote the reviewed data. The caller must still show the result before invoking onDraft. */
internal fun questionDraft(question: String, reviewed: String): String? {
    val prompt = question.trim()
    if (prompt.isEmpty() || prompt.length > 2_000 || reviewed.isBlank() || reviewed.length > 12_000) return null
    return "$prompt\n\n" + reviewed.lineSequence().joinToString("\n") { "> $it" }
}

/** Proportional free space and shrinkage above per-column floors. Oversize grids scroll. */
internal fun fitColumns(natural: List<Int>, minimum: List<Int>, room: Int): List<Int> {
    if (natural.isEmpty() || room <= 0 || minimum.size != natural.size) return natural
    val floors = natural.indices.map { minimum[it].coerceIn(0, natural[it]) }
    val low = floors.sum()
    val total = natural.sum()
    if (low >= room) return floors
    if (total == 0) return natural
    val lengths = natural.indices.map { i ->
        floor(if (total <= room) natural[i] * room.toDouble() / total
        else floors[i] + (natural[i] - floors[i]) * (room - low).toDouble() / (total - low)).toInt()
    }.toMutableList()
    lengths[lengths.lastIndex] += room - lengths.sum()
    return lengths
}
