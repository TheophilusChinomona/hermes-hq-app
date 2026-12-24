package com.hqbot.android.rich

/** All offsets are UTF-16 offsets in the original source. No reply-supplied string is a token. */
internal sealed interface ReplyPiece {
    val source: String
    data class Markdown(override val source: String) : ReplyPiece
    data class Inline(override val source: String, val formulas: List<FormulaSpan>) : ReplyPiece
    data class Equation(override val source: String, val formula: FormulaSpan) : ReplyPiece
    data class Grid(override val source: String, val table: ReplyTable) : ReplyPiece
    data class Diagram(override val source: String, val definition: String, val chart: Chart) : ReplyPiece
    data class Source(override val source: String, val label: String) : ReplyPiece
}

internal data class FormulaSpan(val start: Int, val end: Int, val tex: String, val display: Boolean) {
    fun relativeTo(offset: Int) = copy(start = start - offset, end = end - offset)
}

internal const val MAX_TEX = 2_000

/** Split only for lazy composition of large source views. The copied or saved string is always the original. */
internal fun sourceChunk(text: String, index: Int, amount: Int = 2_048): String {
    fun boundary(value: Int): Int {
        if (value >= text.length) return text.length
        if (value <= 0) return 0
        return if ((text[value].isLowSurrogate() && text[value - 1].isHighSurrogate()) ||
            (text[value] == '\n' && text[value - 1] == '\r')) value - 1 else value
    }
    val start = boundary(index * amount)
    val end = boundary(((index.toLong() + 1) * amount).coerceAtMost(text.length.toLong()).toInt())
    return text.substring(start, end)
}

internal val mathEnvironments = setOf(
    "align", "align*", "aligned", "equation", "equation*", "gather", "gather*", "gathered",
    "multline", "multline*", "eqnarray", "eqnarray*", "cases", "matrix", "pmatrix", "bmatrix",
    "vmatrix", "Bmatrix", "Vmatrix", "split", "array", "smallmatrix", "alignedat", "alignat", "alignat*",
)

/** A single pass indexes matching code spans of the same run length, including double backticks. */
internal fun codePairs(text: String): Map<Int, Int> {
    if ('`' !in text) return emptyMap()
    val previous = HashMap<Int, Int>()
    val pairs = HashMap<Int, Int>()
    var at = 0
    while (at < text.length) {
        when (text[at]) {
            '`' -> {
                val begin = at++
                while (text.getOrNull(at) == '`') at++
                previous.put(at - begin, begin)?.let { pairs[it] = at }
            }
            '\n' -> {
                at++
                var next = at
                while (text.getOrNull(next) == ' ' || text.getOrNull(next) == '\t' || text.getOrNull(next) == '\r') next++
                if (text.getOrNull(next) == '\n') previous.clear()
            }
            else -> at++
        }
    }
    return pairs
}

private fun environmentAt(s: String, at: Int): String? {
    if (!s.startsWith("\\begin{", at)) return null
    val nameStart = at + 7
    for (i in nameStart until minOf(nameStart + 16, s.length)) {
        if (s[i] == '}') return s.substring(nameStart, i).takeIf { it in mathEnvironments }
    }
    return null
}

private fun priceTier(s: String, from: Int): Boolean {
    val first = s.getOrNull(from) ?: return true
    if (first in "$,.;:)!?") return true
    var at = from
    while (at < s.length && at - from < 12 && s[at] in " \t") at++
    val connector = s.getOrNull(at) ?: return true
    when {
        connector in "-–—/" -> at++
        s.startsWith("to ", at, ignoreCase = true) -> at += 3
        else -> return false
    }
    while (at < s.length && at - from < 24 && s[at] in " \t") at++
    return s.getOrNull(at) == '$'
}

/** Never scan to the end of the message for every unmatched opener. The budget is shared by a run. */
internal fun formulasIn(text: String, limit: Int = 128): List<FormulaSpan> {
    if (limit <= 0 || ('$' !in text && '\\' !in text)) return emptyList()
    val spans = ArrayList<FormulaSpan>()
    val ticks = codePairs(text)
    var budget = text.length * 5L + 4096
    var at = 0
    while (at < text.length && spans.size < limit && budget > 0) {
        val c = text[at]
        val next = text.getOrNull(at + 1)
        if (c == '`') {
            val after = ticks[at]
            if (after != null) at = after else {
                do { at++ } while (text.getOrNull(at) == '`')
            }
            continue
        }
        // A link destination is opaque, including escaped parentheses and titles.
        if (c == ']' && next == '(') {
            var i = at + 2
            var depth = 1
            while (i < text.length && depth > 0 && text[i] != '\n') {
                when (text[i++]) {
                    '(' -> depth++
                    ')' -> depth--
                    '\\' -> if (i < text.length) i++
                }
            }
            at = i
            continue
        }
        if (c == '<' && (text.startsWith("http", at + 1, true) || text.startsWith("mailto:", at + 1, true))) {
            do { at++ } while (at < text.length && text[at] != '>' && text[at] != '\n')
            continue
        }
        if ((c == 'h' || c == 'H') && (text.startsWith("https://", at, true) || text.startsWith("http://", at, true))) {
            while (at < text.length && !text[at].isWhitespace()) at++
            continue
        }
        if (c != '\\' && c != '$') { at++; continue }
        val env = if (c == '\\') environmentAt(text, at) else null
        if (c == '\\' && next != '(' && next != '[' && env == null) { at += 2; continue }
        val single = c == '$' && next != '$'
        val block = env != null || (if (c == '$') !single else next == '[')
        val opener = when {
            env != null -> env.length + 8
            single -> 1
            else -> 2
        }
        val start = at + opener
        val close = when {
            env != null -> "\\end{$env}"
            c == '\\' -> if (block) "\\]" else "\\)"
            single -> "$"
            else -> "$$"
        }
        if (c == '$' && !single && text.getOrNull(start) == '$') {
            do { at++ } while (text.getOrNull(at) == '$')
            continue
        }
        if (start >= text.length || (single && text[start].isWhitespace()) ||
            (c == '$' && block && priceTier(text, start))) {
            at = start
            continue
        }
        var end = start
        var mathLike = false
        var closed = false
        var nested = 0
        val last = minOf(text.length - 1, start + if (single) 200 else MAX_TEX)
        while (end <= last && --budget > 0) {
            val ch = text[end]
            if (ch == '`' || (single && (ch == '\n' || ch == '\r'))) break
            if (!block && ch == '\n' && (text.getOrNull(end + 1) == '\n' || text.startsWith("\r\n", end + 1))) break
            if (text.startsWith(close, end)) {
                if (nested == 0) { closed = true; break }
                nested--
                end += close.length
            } else if (env != null && ch == '\\' && text.startsWith("\\begin{$env}", end)) {
                nested++
                end += opener
            } else if (ch == '\\') {
                mathLike = true
                end += 2
            } else {
                if (ch in "^_={}") mathLike = true
                end++
            }
        }
        val after = end + close.length
        if (!closed || end <= start || (single && (!mathLike || text[end - 1].isWhitespace() ||
                text.getOrNull(after)?.isDigit() == true))) {
            at = start
            continue
        }
        val tex = if (env != null) text.substring(at, after) else text.substring(start, end).trim()
        if (tex.isEmpty() || tex.length > MAX_TEX) { at = start; continue }
        spans.add(FormulaSpan(at, after, tex, block))
        at = after
    }
    return spans
}

private data class Fence(
    val char: Char, val length: Int, val language: String, val quotes: Int, val inList: Boolean,
)

private fun String.afterQuotes(count: Int): String? {
    var at = 0
    repeat(count) {
        val start = at
        while (getOrNull(at) == ' ' && at - start < 3) at++
        if (getOrNull(at) != '>') return null
        at++
        if (getOrNull(at) == ' ') at++
    }
    return substring(at)
}

private fun fenceStart(line: String): Fence? {
    if ("```" !in line && "~~~" !in line) return null
    var raw = line
    var quotes = 0
    while (quotes < 16) {
        raw = raw.afterQuotes(1) ?: break
        quotes++
    }
    var trimmed = raw.trimStart(' ')
    if (raw.length - trimmed.length > 3 || trimmed.length < 3) return null
    val number = trimmed.take(10).takeWhile { it.isDigit() }.length
    val bullet = when {
        trimmed[0] in "-+*" && trimmed[1].isWhitespace() -> 1
        number in 1..9 && trimmed.getOrNull(number) in listOf('.', ')') &&
            trimmed.getOrNull(number + 1)?.isWhitespace() == true -> number + 1
        else -> 0
    }
    if (bullet > 0) trimmed = trimmed.drop(bullet).trimStart()
    if (trimmed.length < 3) return null
    val marker = trimmed[0]
    if (marker != '`' && marker != '~') return null
    var n = 0
    while (trimmed.getOrNull(n) == marker) n++
    if (n < 3) return null
    val info = trimmed.substring(n).trim()
    if (marker == '`' && '`' in info) return null
    return Fence(marker, n, info.takeWhile { !it.isWhitespace() }.lowercase(), quotes, bullet > 0)
}

private fun Fence.closes(line: String): Boolean {
    val body = line.afterQuotes(quotes) ?: return false
    val trimmed = body.trimStart(' ')
    if ((!inList && body.length - trimmed.length > 3) || trimmed.length < length) return false
    var n = 0
    while (trimmed.getOrNull(n) == char) n++
    return n >= length && trimmed.substring(n).isBlank()
}

/** Block scanning takes precedence over inline math. Every part keeps its exact input range, even CRLF. */
internal object ReplyParser {
    const val maxLength = 512_000
    private const val maxLines = 16_384
    private const val maxBlocks = 96

    fun parse(text: String): List<ReplyPiece> {
        if (text.length > maxLength) return listOf(ReplyPiece.Source(text, "Reply source"))
        if (text.none { it == '|' || it == '$' || it == '\\' || it == '`' || it == '~' }) {
            return listOf(ReplyPiece.Markdown(text))
        }
        val starts = ArrayList<Int>()
        val lines = ArrayList<String>()
        var pos = 0
        while (pos < text.length) {
            if (lines.size >= maxLines) return listOf(ReplyPiece.Source(text, "Reply source"))
            starts += pos
            val br = text.indexOf('\n', pos).let { if (it == -1) text.length else it }
            lines += text.substring(pos, br).removeSuffix("\r")
            pos = br + 1
        }
        starts += text.length
        val out = ArrayList<ReplyPiece>()
        var pending = 0
        var prose = 0
        var mathLeft = 128
        var blockCount = 0
        fun flushMarkdown(end: Int) {
            if (pending < end) out += ReplyPiece.Markdown(text.substring(pending, end))
            pending = end
        }
        fun flushProse(end: Int) {
            if (prose >= end || mathLeft <= 0) { prose = end; return }
            val slice = text.substring(prose, end)
            val found = formulasIn(slice, mathLeft)
            if (found.isEmpty()) { prose = end; return }
            mathLeft -= found.size
            flushMarkdown(prose)
            var from = 0
            val inline = ArrayList<FormulaSpan>()
            fun emit(to: Int) {
                if (to <= from) return
                val body = slice.substring(from, to)
                if (inline.isEmpty()) out += ReplyPiece.Markdown(body)
                else out += ReplyPiece.Inline(body, inline.map { it.relativeTo(from) })
                inline.clear()
                from = to
            }
            for (span in found) {
                if (span.display && onOwnLines(slice, span)) {
                    val front = slice.lastIndexOf('\n', span.start - 1) + 1
                    val next = slice.indexOf('\n', span.end).let { if (it < 0) slice.length else it + 1 }
                    emit(front)
                    out += ReplyPiece.Equation(slice.substring(front, next), span.relativeTo(front))
                    from = next
                } else inline += span
            }
            emit(slice.length)
            pending = end
            prose = end
        }

        var line = 0
        var inlineEnd = 0
        val hasPipes = '|' in text
        val code by lazy { codePairs(text) }
        var displayEnd = 0
        var lookaheadBudget = text.length * 3 + 8192
        while (line < lines.size) {
            if (blockCount >= maxBlocks) {
                flushProse(starts[line])
                flushMarkdown(starts[line])
                out += ReplyPiece.Source(text.substring(starts[line]), "Reply source")
                pending = text.length
                prose = text.length
                break
            }
            val raw = lines[line]
            val fence = fenceStart(raw)
            if (fence != null) {
                flushProse(starts[line])
                var close = line + 1
                while (close < lines.size && !fence.closes(lines[close]) &&
                    (fence.quotes == 0 || lines[close].afterQuotes(fence.quotes) != null)) close++
                val closed = close < lines.size && fence.closes(lines[close])
                val after = if (closed) close + 1 else close
                if (closed && fence.quotes == 0 && !fence.inList && (fence.language == "mermaid" || fence.language == "mmd")) {
                    flushMarkdown(starts[line])
                    val written = text.substring(starts[line], starts[after])
                    val body = text.substring(starts[line + 1], starts[close]).removeSuffix("\n").removeSuffix("\r")
                    val chart = MermaidParser.parse(body)
                    out += if (chart == null) ReplyPiece.Source(written, "Mermaid source")
                    else ReplyPiece.Diagram(written, body, chart)
                    pending = starts[after]
                    blockCount++
                }
                line = after
                prose = starts[line]
                inlineEnd = prose
                displayEnd = prose
                continue
            }
            if (starts[line] < displayEnd || starts[line] < inlineEnd) { line++; continue }
            if (raw.isBlank() || raw.startsWith("    ") || raw.startsWith('\t')) {
                flushProse(starts[line])
                line++
                prose = starts[line]
                continue
            }
            // A bare environment or bracket block may include indented rows, blank lines and alignment pipes.
            val leading = raw.trimStart(' ')
            if (mathLeft > 0 && lookaheadBudget > 0 && (
                    (leading.startsWith("\\begin{") && "\\end{" !in leading) ||
                    (leading.startsWith("\\[") && "\\]" !in leading) ||
                    (leading.startsWith("$$") && leading.indexOf("$$", 2) < 0))) {
                val start = starts[line] + raw.length - leading.length
                val sample = text.substring(start, minOf(text.length, start + MAX_TEX + 6))
                lookaheadBudget -= sample.length
                val span = formulasIn(sample, 1).firstOrNull()
                if (span != null && span.start == 0 && span.display) {
                    displayEnd = start + span.end
                    line++
                    continue
                }
            }
            if ('`' in raw && hasPipes) {
                var cursor = starts[line]
                while (cursor < starts[line] + raw.length) {
                    if (text[cursor] == '\\') { cursor += 2; continue }
                    if (text[cursor] != '`') { cursor++; continue }
                    val stop = code[cursor]
                    if (stop == null) do { cursor++ } while (text.getOrNull(cursor) == '`')
                    else { inlineEnd = stop; cursor = stop }
                }
            }
            val candidate = if (line + 1 < lines.size && '|' in raw && '|' in lines[line + 1]) {
                readTable(lines, line, mathLeft)
            } else null
            if (candidate != null) {
                flushProse(starts[line])
                flushMarkdown(starts[line])
                val written = text.substring(starts[line], starts[candidate.after])
                out += if (candidate.table != null) ReplyPiece.Grid(written, candidate.table)
                else ReplyPiece.Source(written, "Table source")
                mathLeft = (mathLeft - candidate.formulaCount).coerceAtLeast(0)
                blockCount++
                line = candidate.after
                pending = starts[line]
                prose = pending
            } else line++
        }
        flushProse(text.length)
        flushMarkdown(text.length)
        return out.ifEmpty { listOf(ReplyPiece.Markdown(text)) }
    }

    private fun onOwnLines(text: String, span: FormulaSpan): Boolean {
        var at = span.start - 1
        while (at >= 0 && text[at] != '\n') if (!text[at--].isWhitespace()) return false
        at = span.end
        while (at < text.length && text[at] != '\n') if (!text[at++].isWhitespace()) return false
        return true
    }
}
