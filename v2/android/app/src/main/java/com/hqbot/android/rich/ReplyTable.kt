package com.hqbot.android.rich

internal enum class CellAlignment { Natural, Left, Center, Right }
internal enum class CellMark { Bold, Italic, Code, Strike, Link }
internal data class CellRun(val start: Int, val end: Int, val mark: CellMark)
internal data class TableCell(
    val words: String,
    val runs: List<CellRun> = emptyList(),
    val formulas: List<FormulaSpan> = emptyList(),
)

internal class ReplyTable(
    val header: List<TableCell>,
    val rows: List<List<TableCell>>,
    val alignments: List<CellAlignment>,
    val caption: String?,
) {
    val columns = header.indices.toList()
    val numeric = columns.map { column ->
        var any = false
        rows.all { row ->
            val words = row[column].words
            if (words.isMissing()) true else {
                any = true
                leadingNumber(words)?.wholeCell == true
            }
        } && any
    }

    fun name(column: Int) = header[column].words.ifBlank { "Column ${column + 1}" }

    fun alignment(column: Int) = if (alignments[column] == CellAlignment.Natural && numeric[column]) {
        CellAlignment.Right
    } else alignments[column]
}

internal data class ParsedTable(val after: Int, val table: ReplyTable?, val formulaCount: Int = 0)
private const val MAX_COLUMNS = 48
private const val MAX_ROWS = 2_000
private const val MAX_CELLS = 24_000
private const val MAX_CELL_LENGTH = 4_096

/** Split only structural pipes, keeping code, TeX, escaped pipes and literal backslashes intact. */
private fun pipeCells(line: String): List<String>? {
    val text = line.trim()
    if ('|' !in text) return null
    val code = codePairs(text)
    val formulas = if ('$' in text || '\\' in text) formulasIn(text).associateBy { it.start } else emptyMap()
    val cells = ArrayList<String>()
    var from = if (text.startsWith('|')) 1 else 0
    var pos = from
    var pipe = from == 1
    while (pos < text.length) {
        val span = formulas[pos]
        when {
            span != null -> pos = span.end
            text[pos] == '\\' -> pos += 2
            text[pos] == '`' -> {
                val end = code[pos]
                if (end != null) pos = end else do { pos++ } while (text.getOrNull(pos) == '`')
            }
            text[pos] == '|' -> {
                pipe = true
                cells += text.substring(from, pos).trim()
                if (cells.size > MAX_COLUMNS) return cells
                from = ++pos
            }
            else -> pos++
        }
    }
    if (!pipe) return null
    if (from < text.length) cells += text.substring(from).trim()
    return cells.takeIf { it.isNotEmpty() }
}

private fun rule(cell: String): CellAlignment? {
    val left = cell.startsWith(':')
    val right = cell.endsWith(':')
    val from = if (left) 1 else 0
    val end = cell.length - if (right) 1 else 0
    if (from >= end || (from until end).any { cell[it] != '-' }) return null
    return when {
        left && right -> CellAlignment.Center
        left -> CellAlignment.Left
        right -> CellAlignment.Right
        else -> CellAlignment.Natural
    }
}

internal fun readTable(lines: List<String>, start: Int, formulaBudget: Int): ParsedTable? {
    val ruleLine = lines.getOrNull(start + 1) ?: return null
    if (ruleLine.none { it == '-' } || ruleLine.any { it !in "-|: \t" } ||
        ruleLine.startsWith("    ") || ruleLine.startsWith('\t') || lines[start].trimStart().startsWith('>')) return null
    val rules = pipeCells(ruleLine) ?: return null
    val align = rules.map { rule(it) ?: return null }
    val headers = pipeCells(lines[start]) ?: return null
    if (headers.size != align.size || headers.all { it.isBlank() }) return null
    val width = headers.size
    var invalid = width > MAX_COLUMNS || headers.any { it.length > MAX_CELL_LENGTH }
    val rawRows = ArrayList<List<String>>()
    var line = start + 2
    while (line < lines.size) {
        val text = lines[line]
        if (text.isBlank() || '|' !in text || text.trimStart().let {
                it.startsWith("```") || it.startsWith("~~~") || it.startsWith('>') || it.startsWith("# ")
            }) break
        // A second header immediately followed by a rule owns the next table.
        if (line + 1 < lines.size && '|' in lines[line + 1] &&
            lines[line + 1].all { it in "-|: \t" } && '-' in lines[line + 1]) break
        val cells = pipeCells(text) ?: break
        if (cells.size > width || cells.any { it.length > MAX_CELL_LENGTH } ||
            rawRows.size >= MAX_ROWS || (rawRows.size + 2) * width > MAX_CELLS) invalid = true
        if (!invalid) rawRows += List(width) { cells.getOrElse(it) { "" } }
        line++
    }
    if (invalid) return ParsedTable(line, null)
    var formulas = 0
    fun decode(raw: String): TableCell {
        val cell = cellContents(raw, formulaBudget - formulas)
        formulas += cell.formulas.size
        return cell
    }
    val header = headers.map(::decode)
    val rows = rawRows.map { it.map(::decode) }
    var before = start - 1
    while (before >= 0 && lines[before].isBlank()) before--
    val caption = if (before >= 0) captionFor(lines[before]) else null
    return ParsedTable(line, ReplyTable(header, rows, align, caption), formulas)
}

private fun captionFor(input: String): String? {
    if (input.length > 240 || '|' in input) return null
    val text = input.trim()
    val heading = text.startsWith('#') && text.dropWhile { it == '#' }.startsWith(' ')
    var line = cellContents(text.trimStart('#', ' '), 0).words
    if (!heading && !line.endsWith(':')) return null
    line = line.trimEnd(':', ' ').trimStart('•', '◦', '▪', '–', '-', '*', '☐', '☑', ' ')
    val digits = line.takeWhile { it.isDigit() }.length
    if (digits in 1..9 && line.getOrNull(digits) in listOf('.', ')') && line.getOrNull(digits + 1)?.isWhitespace() == true) {
        line = line.drop(digits + 1).trimStart()
    }
    return line.takeIf { it.length in 2..80 }
}

private val entities = mapOf("&amp;" to "&", "&lt;" to "<", "&gt;" to ">", "&quot;" to "\"",
    "&#39;" to "'", "&nbsp;" to " ", "&vert;" to "|", "&#124;" to "|", "<br>" to " ", "<br/>" to " ", "<br />" to " ")

/** Named links expose only their visible label. No URL or image span is created by a cell. */
internal fun cellContents(raw: String, formulaBudget: Int = 0): TableCell {
    if (raw.isEmpty()) return TableCell("")
    val text = StringBuilder()
    val marks = ArrayList<CellRun>()
    val math = ArrayList<FormulaSpan>()
    val spans = formulasIn(raw, formulaBudget).associateBy { it.start }
    val ticks = codePairs(raw)
    val opened = mutableMapOf<String, Int>()
    val links = ArrayList<Pair<Int, Boolean>>()
    var at = 0
    while (at < raw.length) {
        val span = spans[at]
        val c = raw[at]
        val next = raw.getOrNull(at + 1)
        if (span != null) {
            math += span.relativeTo(at - text.length)
            text.append(raw, at, span.end)
            at = span.end
        } else if (c == '\\' && next != null && next in "\\`*_{}[]()#+-.!|>~$") {
            text.append(next)
            at += 2
        } else if (c == '`' && ticks[at] != null) {
            val end = ticks.getValue(at)
            var after = at + 1
            while (raw.getOrNull(after) == '`') after++
            val content = raw.substring(after, end - (after - at)).replace("\\|", "|")
            val begin = text.length
            text.append(if (content.length > 1 && content.startsWith(' ') && content.endsWith(' ') &&
                content.isNotBlank()) content.substring(1, content.lastIndex) else content)
            marks += CellRun(begin, text.length, CellMark.Code)
            at = end
        } else if (c == '[' || (c == '!' && next == '[')) {
            links += text.length to (c == '!')
            if (c == '!') { text.append('!'); at++ }
            text.append('[')
            at++
        } else if (c == ']' && next == '(' && links.isNotEmpty()) {
            var depth = 1
            var end = at + 2
            while (end < raw.length && depth > 0) {
                when (raw[end++]) {
                    '(' -> depth++
                    ')' -> depth--
                    '\\' -> if (end < raw.length) end++
                }
            }
            if (depth > 0) {
                text.append(raw, at, raw.length)
                break
            }
            val (from, image) = links.removeAt(links.lastIndex)
            val shift = if (image) 2 else 1
            text.delete(from, from + shift)
            for (i in marks.lastIndex downTo 0) {
                val mark = marks[i]
                if (mark.start < from) break
                marks[i] = mark.copy(start = mark.start - shift, end = mark.end - shift)
            }
            for (i in math.lastIndex downTo 0) {
                if (math[i].start < from) break
                math[i] = math[i].relativeTo(shift)
            }
            marks += CellRun(from, text.length, CellMark.Link)
            at = end
        } else if (c == '*' || c == '_' || (c == '~' && next == '~')) {
            val count = if (next == c) 2 else 1
            val key = raw.substring(at, at + count)
            val from = opened.remove(key)
            if (from != null && from < text.length && !text.last().isWhitespace()) {
                val style = if (c == '~') CellMark.Strike else if (count == 2) CellMark.Bold else CellMark.Italic
                marks += CellRun(from, text.length, style)
            } else if ((c != '_' || raw.getOrNull(at - 1)?.isLetterOrDigit() != true) &&
                raw.getOrNull(at + count)?.isWhitespace() == false && raw.indexOf(key, at + count) > at + count) {
                opened[key] = text.length
            } else text.append(key)
            at += count
        } else if (c == '&' || c == '<') {
            val entity = entities.entries.firstOrNull { raw.startsWith(it.key, at, ignoreCase = true) }
            if (entity == null) { text.append(c); at++ }
            else { text.append(entity.value); at += entity.key.length }
        } else {
            if (c == ']' && links.isNotEmpty()) links.removeAt(links.lastIndex)
            text.append(if (c == '\t' || c == '\n' || c == '\r') ' ' else c)
            at++
        }
    }
    // A malformed delimiter must not create an out-of-range formatting span.
    return TableCell(text.toString(), marks.filter { it.start >= 0 && it.start < it.end && it.end <= text.length },
        math.filter { it.start >= 0 && it.start < it.end && it.end <= text.length })
}

private val emptyValues = setOf("", "-", "–", "—", "n/a", "N/A", "NA", "?")
internal fun String.isMissing() = trim() in emptyValues

internal data class CellNumber(val value: Double, val wholeCell: Boolean)
private val suffixes = listOf("GB", "MB", "KB", "TB", "bn", "pts", "pt", "pp", "ms", "%", "x", "×", "k", "K", "M", "B", "s", "h")

/** A leading amount can sort a mixed column without classifying a date or a sentence as a figure. */
internal fun leadingNumber(words: String): CellNumber? {
    val s = words.trim()
    var pos = 0
    var negative = false
    fun spaces() { while (s.getOrNull(pos)?.isWhitespace() == true) pos++ }
    fun sign() {
        when (s.getOrNull(pos)) {
            '-', '−' -> { negative = true; pos++ }
            '+' -> pos++
        }
    }
    sign()
    spaces()
    if (pos < s.length && s[pos] in "$€£¥") { pos++; spaces(); sign() }
    val begin = pos
    var digits = 0
    while (pos < s.length) {
        if (s[pos] in '0'..'9') digits++
        else if (s[pos] != ',' || digits == 0 || s.getOrNull(pos + 1)?.isDigit() != true) break
        pos++
    }
    if (s.getOrNull(pos) == '.' && s.getOrNull(pos + 1)?.isDigit() == true) {
        pos++
        while (pos < s.length && s[pos] in '0'..'9') { digits++; pos++ }
    }
    if (digits == 0 || digits > 308) return null
    val number = s.substring(begin, pos).replace(",", "").toDoubleOrNull() ?: return null
    spaces()
    val unit = suffixes.firstOrNull { s.startsWith(it, pos) && s.getOrNull(pos + it.length)?.isLetter() != true }
    val scale = when (unit) {
        "k", "K" -> 1e3
        "M" -> 1e6
        "B", "bn" -> 1e9
        else -> 1.0
    }
    val value = number * scale * if (negative) -1.0 else 1.0
    if (!value.isFinite()) return null
    val rest = s.substring(pos + (unit?.length ?: 0)).trim()
    val whole = rest.isEmpty() || (rest.length >= 2 && rest.first() == '(' && rest.last() == ')' &&
        rest.substring(1, rest.lastIndex).none { it == '(' || it == ')' })
    return CellNumber(value, whole)
}
