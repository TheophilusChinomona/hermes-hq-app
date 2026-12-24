package com.hqbot.android.rich

/** Deterministic token cursor. Quoted and shaped labels never participate in arrow recognition. */
internal class FlowReader(private val state: Boolean, private var title: String) {
    private val nodes = linkedMapOf<String, Node>()
    private val edges = ArrayList<Edge>()
    private val groups = ArrayList<String>()
    private val stack = ArrayList<Int>()
    private var direction = Direction.TD
    private var current = ""
    private var pos = 0
    private var noteFor: String? = null
    private val noteLines = ArrayList<String>()

    fun read(header: String, lines: List<String>): Chart.Graph {
        val dir = header.tailWords()
        if (dir.isNotEmpty()) direction = direction(dir)
        for (statement in lines) {
            val key = statement.firstWord().lowercase()
            val words = statement.tailWords()
            when {
                noteFor != null -> {
                    if (statement.equals("end note", true)) {
                        appendNote(checkNotNull(noteFor), noteLines.joinToString("\n"))
                        noteFor = null
                        noteLines.clear()
                    } else noteLines += statement
                }
                key == "title" -> title = diagramLabel(words)
                key == "direction" -> if (stack.isEmpty()) direction = direction(words)
                !state && key == "subgraph" -> {
                    val caption = if ('[' in words && words.endsWith(']')) words.substringAfter('[').dropLast(1) else words
                    group(diagramLabel(caption))
                }
                (!state && statement.equals("end", true)) || (state && statement == "}") -> {
                    needChart(stack.isNotEmpty())
                    stack.removeAt(stack.lastIndex)
                }
                state -> stateLine(statement)
                else -> {
                    current = statement
                    pos = 0
                    var left = groupOfNodes()
                    while (pos < current.length) {
                        val connector = arrow()
                        val right = groupOfNodes()
                        needChart(left.size <= (MermaidParser.maxEdges - edges.size) / right.size)
                        for (from in left) for (to in right) edges += connector.copy(from = from, to = to)
                        left = right
                    }
                }
            }
        }
        needChart(nodes.isNotEmpty() && stack.isEmpty() && noteFor == null)
        return Chart.Graph(title, direction, nodes.values.toList(), edges, groups, state)
    }

    private fun direction(raw: String) = when (raw.uppercase()) {
        "TB", "TD" -> Direction.TD
        "BT" -> Direction.BT
        "LR" -> Direction.LR
        "RL" -> Direction.RL
        else -> invalidChart()
    }

    private fun group(label: String) {
        needChart(stack.size < 8 && groups.size < 32 && label.isNotBlank())
        stack += groups.size
        groups += label
    }

    private fun put(id: String, label: String? = null, shape: NodeShape? = null): String {
        needChart(id.isNotBlank() && id.length <= 160)
        val prior = nodes[id]
        val group = prior?.groups?.takeIf { it.isNotEmpty() } ?: stack.toList()
        nodes[id] = Node(id, label?.takeIf { it.isNotBlank() } ?: prior?.label ?: id,
            shape ?: prior?.shape ?: if (state) NodeShape.Round else NodeShape.Box, group)
        needChart(nodes.size <= MermaidParser.maxNodes)
        return id
    }

    private fun stateId(id: String, start: Boolean): String {
        if (id == "[*]") return if (start) put("\u0000start", "Start", NodeShape.Start) else put("\u0000end", "End", NodeShape.End)
        needChart(id.isNotEmpty() && id.none { it.isWhitespace() || it in "><:[]{}" })
        return put(id)
    }
    private fun appendNote(id: String, content: String) {
        val name = nodes[id]?.label ?: id
        put(id, "$name\n${diagramLabel(content)}")
    }
    private fun stateLine(line: String) {
        when {
            line.startsWith("note ", true) -> {
                val id = stateId(line.substringBefore(':').trim().substringAfterLast(' '), false)
                if (':' in line) appendNote(id, line.substringAfter(':')) else noteFor = id
            }
            line.startsWith("state ", true) -> {
                val composite = line.endsWith('{')
                val spec = line.tailWords().removeSuffix("{").trim()
                val split = spec.lastIndexOf(" as ", ignoreCase = true)
                val id = (if (split >= 0) spec.substring(split + 4) else spec).substringBefore("<<").trim()
                val label = diagramLabel(if (split >= 0) spec.substring(0, split) else id)
                if (composite) group(label) else put(id, label,
                    if (spec.contains("<<choice>>", true)) NodeShape.Diamond else NodeShape.Round)
            }
            "-->" in line.substringBefore(':') -> {
                val path = line.substringBefore(':').split("-->")
                val label = diagramLabel(line.substringAfter(':', ""))
                needChart(path.size == 2 && edges.size < MermaidParser.maxEdges)
                edges += Edge(stateId(path.first().trim(), true), stateId(path.last().trim(), false), label)
            }
            ':' in line -> {
                val id = stateId(line.substringBefore(':').trim(), true)
                appendNote(id, line.substringAfter(':'))
            }
            line == "--" || line.equals("hide empty description", true) -> Unit
            else -> stateId(line, true)
        }
    }

    private fun spaces() { while (pos < current.length && current[pos].isWhitespace()) pos++ }
    private fun eat(token: String): Boolean {
        if (!current.startsWith(token, pos)) return false
        pos += token.length
        return true
    }
    private fun groupOfNodes(): List<String> {
        val ids = ArrayList<String>()
        do {
            spaces()
            val start = pos
            while (pos < current.length) {
                val c = current[pos]
                if (c == '-' && (current.getOrNull(pos + 1) == '-' || current.getOrNull(pos + 1) == '.')) break
                if (!c.isLetterOrDigit() && c !in "_-.") break
                pos++
            }
            needChart(pos > start)
            val id = current.substring(start, pos)
            spaces()
            if (pos < current.length && current[pos] in "[({>") {
                val spec = shapeText()
                val (shape, label) = shape(spec)
                ids += put(id, diagramLabel(label), shape)
            } else ids += put(id)
            spaces()
            if (eat(":::")) {
                val classStart = pos
                while (pos < current.length && (current[pos].isLetterOrDigit() || current[pos] == '_')) pos++
                needChart(pos > classStart)
                spaces()
            }
            needChart(ids.size <= MermaidParser.maxNodes)
        } while (eat("&"))
        return ids
    }

    private fun shapeText(): String {
        val start = pos
        val closing = ArrayList<Char>()
        var quote = false
        val flag = current[pos] == '>'
        if (flag) { closing += ']'; pos++ }
        while (pos < current.length) {
            val c = current[pos++]
            if (quote && c == '\\' && pos < current.length) { pos++; continue }
            if (c == '"') { quote = !quote; continue }
            if (quote) continue
            when (c) {
                '[' -> closing += ']'
                '{' -> closing += '}'
                '(' -> closing += ')'
                ']', '}', ')' -> {
                    if (closing.isEmpty() || closing.removeAt(closing.lastIndex) != c) invalidChart()
                    if (closing.isEmpty()) return current.substring(start, pos)
                }
            }
            needChart(closing.size <= 32)
        }
        invalidChart()
    }
    private fun shape(s: String): Pair<NodeShape, String> {
        fun enclosed(left: String, right: String) = s.length >= left.length + right.length && s.startsWith(left) && s.endsWith(right)
        fun inner(count: Int) = s.substring(count, s.length - count)
        return when {
            enclosed("(((", ")))") -> NodeShape.Circle to inner(3)
            enclosed("([", "])") -> NodeShape.Stadium to inner(2)
            enclosed("[(", ")]") -> NodeShape.Cylinder to inner(2)
            enclosed("[[", "]]") -> NodeShape.Subroutine to inner(2)
            enclosed("((", "))") -> NodeShape.Circle to inner(2)
            enclosed("{{", "}}") -> NodeShape.Hexagon to inner(2)
            enclosed("[/", "/]") || enclosed("[\\", "\\]") || enclosed("[/", "\\]") || enclosed("[\\", "/]") -> NodeShape.Slant to inner(2)
            enclosed("[", "]") -> NodeShape.Box to inner(1)
            enclosed("(", ")") -> NodeShape.Round to inner(1)
            enclosed("{", "}") -> NodeShape.Diamond to inner(1)
            enclosed(">", "]") -> NodeShape.Flag to inner(1)
            else -> invalidChart()
        }
    }

    private fun marker(): Arrow = when {
        eat(">") -> Arrow.Point
        current.getOrNull(pos + 1)?.isWhitespace() != false && eat("o") -> Arrow.Circle
        current.getOrNull(pos + 1)?.isWhitespace() != false && eat("x") -> Arrow.Cross
        else -> Arrow.None
    }

    private fun arrow(): Edge {
        val tail = when {
            eat("<") -> Arrow.Point
            current.startsWith("o--", pos) -> { pos++; Arrow.Circle }
            current.startsWith("x--", pos) -> { pos++; Arrow.Cross }
            else -> Arrow.None
        }
        val kind = when {
            eat("-.") -> LineKind.Dashed
            eat("--") -> LineKind.Solid
            eat("==") -> LineKind.Thick
            else -> invalidChart()
        }
        var extended = false
        when (kind) {
            LineKind.Dashed -> {
                while (eat(".")) Unit
                extended = eat("-")
            }
            LineKind.Solid -> while (eat("-")) extended = true
            LineKind.Thick -> while (eat("=")) extended = true
        }
        var head = marker()
        var label = ""
        if (!extended && head == Arrow.None) {
            val close = when (kind) { LineKind.Solid -> "--"; LineKind.Thick -> "=="; LineKind.Dashed -> ".-" }
            val start = pos
            val finish = outsideQuotes(close)
            label = diagramLabel(current.substring(start, finish))
            needChart(label.isNotEmpty())
            if (kind == LineKind.Solid) while (eat("-")) extended = true
            if (kind == LineKind.Thick) while (eat("=")) extended = true
            head = marker()
            needChart(extended || head != Arrow.None)
        }
        spaces()
        if (eat("|")) {
            needChart(label.isEmpty())
            val start = pos
            val end = outsideQuotes("|")
            label = diagramLabel(current.substring(start, end))
        }
        return Edge("", "", label, kind, head, tail)
    }

    private fun outsideQuotes(token: String): Int {
        var quoted = false
        while (pos < current.length) {
            if (!quoted && eat(token)) return pos - token.length
            val c = current[pos++]
            if (c == '"') quoted = !quoted
            else if (quoted && c == '\\' && pos < current.length) pos++
        }
        invalidChart()
    }
}
