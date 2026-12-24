package com.hqbot.android.rich

/** The desktop also accepts Mermaid class and ER records. Preserve endpoint direction and cardinality. */
internal class RecordReader(private val entity: Boolean, private var title: String) {
    private val records = linkedMapOf<String, Node>()
    private val links = ArrayList<Edge>()
    private var open: String? = null
    private var direction = Direction.TD
    private var memberCount = 0

    fun read(lines: List<String>): Chart.Graph {
        for (raw in lines) {
            val line = raw.removeSuffix(";").trimEnd()
            val current = open
            when {
                current != null -> {
                    if (line == "}") open = null else {
                        val last = line.endsWith('}')
                        member(current, line.removeSuffix("}").trim())
                        if (last) open = null
                    }
                }
                line.startsWith("direction ", true) -> direction = when (line.tailWords().uppercase()) {
                    "TD", "TB" -> Direction.TD
                    "BT" -> Direction.BT
                    "LR" -> Direction.LR
                    "RL" -> Direction.RL
                    else -> invalidChart()
                }
                line.startsWith("title ", true) -> title = diagramLabel(line.tailWords())
                !entity && line.startsWith("class ", true) -> declare(line.tailWords())
                entity && '{' in line && "--" !in line && ".." !in line -> declare(line)
                entity -> entityLink(line)
                else -> classLine(line)
            }
        }
        needChart(open == null && records.isNotEmpty())
        return Chart.Graph(title, direction, records.values.toList(), links, emptyList(), false,
            if (entity) "Entity relationship diagram" else "Class diagram")
    }

    private fun record(raw: String): String {
        val token = raw.trim()
        val labelAt = token.indexOf('[')
        if (labelAt >= 0) needChart(token.endsWith(']') && labelAt < token.length - 2)
        val id = token.substringBefore('[').trim().unquoted()
        needChart(id.length in 1..120 && id.all { it.isLetterOrDigit() || it in "_-.~" || (it == ' ' && token.startsWith('"')) })
        val old = records[id]
        val label = if (labelAt < 0) old?.label ?: id else diagramLabel(token.substring(labelAt + 1, token.lastIndex))
        needChart(label.isNotBlank())
        records[id] = old?.copy(label = label) ?: Node(id, label, NodeShape.Record)
        needChart(records.size <= MermaidParser.maxNodes)
        return id
    }

    private fun declare(spec: String) {
        val id = record(spec.substringBefore('{'))
        if ('{' !in spec) return
        val rest = spec.substringAfter('{').trim()
        open = if (rest.endsWith('}')) null else id
        if (rest.removeSuffix("}").isNotBlank()) member(id, rest.removeSuffix("}"))
    }

    private fun member(id: String, raw: String) {
        val value = raw.trim()
        val record = records.getValue(id)
        needChart(value.isNotBlank() && '{' !in value && '}' !in value && record.members.size < 40 && ++memberCount <= 200)
        if (entity) needChart(value.any { it.isWhitespace() })
        records[id] = record.copy(members = record.members + value)
    }

    private fun add(edge: Edge) {
        needChart(links.size < MermaidParser.maxEdges)
        links += edge
    }

    private fun endpoint(raw: String, left: Boolean): Pair<String, String> {
        val part = raw.trim()
        val first = part.indexOf('"')
        if (first < 0) return record(part) to ""
        val last = part.lastIndexOf('"')
        needChart(first < last && (if (left) last == part.lastIndex else first == 0))
        val amount = part.substring(first + 1, last).trim()
        needChart(amount.length in 1..32)
        return record(if (left) part.substring(0, first) else part.substring(last + 1)) to amount
    }

    private fun classLine(line: String) {
        val path = line.substringBefore(':').trim()
        val label = line.substringAfter(':', "").trim()
        val match = path.findAnyOf(listOf("<|--", "--|>", "<|..", "..|>", "*--", "--*", "o--", "--o",
            "<--", "-->", "<..", "..>", "--", ".."))
        if (match == null) {
            needChart(label.isNotBlank())
            member(record(path), label)
            return
        }
        val (at, arrow) = match
        val (a, countA) = endpoint(path.substring(0, at), true)
        val (b, countB) = endpoint(path.substring(at + arrow.length), false)
        val counts = if (countA.isEmpty() && countB.isEmpty()) "" else "$countA → $countB".trim()
        val caption = listOf(counts, diagramLabel(label)).filter { it.isNotEmpty() }.joinToString(" · ")
        fun marker(s: String) = when (s) {
            "<|", "|>" -> Arrow.Inherits
            "*" -> Arrow.Composes
            "o" -> Arrow.Aggregates
            "<", ">" -> Arrow.Open
            "" -> Arrow.None
            else -> invalidChart()
        }
        val dash = if (".." in arrow) ".." else "--"
        add(Edge(a, b, caption, if (dash == "..") LineKind.Dashed else LineKind.Solid,
            marker(arrow.substringAfter(dash)), marker(arrow.substringBefore(dash))))
    }

    private fun entityLink(line: String) {
        val path = line.substringBefore(':').trim()
        val match = path.findAnyOf(listOf("--", ".."))
        if (match == null) {
            needChart(':' !in line)
            record(path)
            return
        }
        val (at, style) = match
        needChart(at >= 3 && at + 4 < path.length && ':' in line)
        val left = path.substring(at - 2, at)
        val right = path.substring(at + 2, at + 4)
        fun cardinality(symbol: String) = when (symbol) {
            "||" -> Arrow.One
            "|o", "o|" -> Arrow.Optional
            "}o", "o{" -> Arrow.Many
            "}|", "|{" -> Arrow.Several
            else -> invalidChart()
        }
        val a = record(path.substring(0, at - 2))
        val b = record(path.substring(at + 4))
        add(Edge(a, b, diagramLabel(line.substringAfter(':')), if (style == "..") LineKind.Dashed else LineKind.Solid,
            cardinality(right), cardinality(left)))
    }
}
