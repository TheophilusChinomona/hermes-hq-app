package com.hqbot.android.rich

import kotlin.math.roundToInt

internal enum class Direction { TD, BT, LR, RL }
internal enum class NodeShape { Box, Round, Stadium, Diamond, Circle, Cylinder, Hexagon, Subroutine, Slant, Flag, Start, End, Record }
internal enum class LineKind { Solid, Dashed, Thick }
internal enum class Arrow(val meaning: String = "") {
    None, Point, Open, Circle, Cross, Inherits("inherits"), Composes("composition"), Aggregates("aggregation"),
    One("one"), Optional("zero or one"), Many("zero or more"), Several("one or more"),
}
internal data class Node(
    val id: String, val label: String, val shape: NodeShape, val groups: List<Int> = emptyList(),
    val members: List<String> = emptyList(),
)
internal data class Edge(
    val from: String, val to: String, val label: String = "", val kind: LineKind = LineKind.Solid,
    val head: Arrow = Arrow.Point, val tail: Arrow = Arrow.None,
)
internal data class Actor(val id: String, val label: String, val human: Boolean)
internal sealed interface SequenceStep {
    data class Message(val edge: Edge, val activation: Char?) : SequenceStep
    data class Note(val from: String, val to: String, val label: String) : SequenceStep
    data class Fragment(val label: String, val depth: Int, val end: Boolean = false) : SequenceStep
    data class Activation(val who: String, val start: Boolean) : SequenceStep
}
internal data class Sector(val label: String, val value: Double)
internal data class PlotSeries(val bars: Boolean, val values: List<Double>)

internal sealed class Chart(val kind: String, val title: String) {
    class Graph(
        title: String, val direction: Direction, val nodes: List<Node>, val edges: List<Edge>,
        val groups: List<String>, val state: Boolean, val type: String = if (state) "State diagram" else "Flowchart",
    ) : Chart(type, title)
    class Sequence(title: String, val actors: List<Actor>, val steps: List<SequenceStep>) : Chart("Sequence diagram", title)
    class Pie(title: String, val slices: List<Sector>, val showData: Boolean) : Chart("Pie chart", title)
    class Plot(
        title: String, val xLabel: String, val yLabel: String, val categories: List<String>,
        val series: List<PlotSeries>, val min: Double, val max: Double,
    ) : Chart("XY chart", title)

    /** The nonvisual equivalent is assembled from labels, never HTML or content descriptions from markup. */
    fun description(): String = buildString {
        append(kind)
        if (title.isNotBlank()) append(". ").append(title)
        when (val chart = this@Chart) {
            is Graph -> {
                val labels = chart.nodes.associate { it.id to it.label }
                append(". ${chart.nodes.size} nodes. ${chart.edges.size} connections.")
                for (n in chart.nodes) {
                    if (length > 3_000) break
                    append(" ").append(n.label)
                    if (n.members.isNotEmpty()) append(", ").append(n.members.joinToString())
                    n.groups.lastOrNull()?.let { append(" in ").append(chart.groups[it]) }
                    append(".")
                }
                for (edge in chart.edges) {
                    if (length > 3_000) break
                    append(" ")
                    if (edge.tail.meaning.isNotEmpty()) append(edge.tail.meaning).append(" ")
                    append(labels[edge.from])
                    append(when {
                        edge.head.meaning.isNotEmpty() || edge.tail.meaning.isNotEmpty() -> " linked to "
                        edge.head == Arrow.None -> " joined to "
                        edge.tail != Arrow.None -> " both ways with "
                        else -> " to "
                    })
                    if (edge.head.meaning.isNotEmpty()) append(edge.head.meaning).append(" ")
                    append(labels[edge.to])
                    if (edge.label.isNotBlank()) append(", ").append(edge.label)
                    append(".")
                }
            }
            is Sequence -> {
                val labels = chart.actors.associate { it.id to it.label }
                append(". ").append(chart.actors.joinToString { it.label }).append(".")
                for (step in chart.steps) {
                    if (length > 3_000) break
                    when (step) {
                        is SequenceStep.Message -> {
                            val edge = step.edge
                            append(" ").append(labels[edge.from]).append(" to ").append(labels[edge.to])
                            append(", ").append(edge.label).append(".")
                        }
                        is SequenceStep.Note -> append(" Note, ").append(step.label).append(".")
                        is SequenceStep.Fragment -> if (!step.end) append(" ").append(step.label).append(".")
                        is SequenceStep.Activation -> Unit
                    }
                }
            }
            is Pie -> {
                val total = chart.slices.sumOf { it.value }
                chart.slices.forEach { append(". ${it.label}, ${plotNumber(it.value)}, ${(100 * it.value / total).roundToInt()} percent") }
            }
            is Plot -> {
                append(". ").append(chart.xLabel).append(". ").append(chart.yLabel)
                for (series in chart.series) {
                    append(if (series.bars) ". Bars" else ". Line")
                    series.values.forEachIndexed { i, y ->
                        if (length <= 3_000) append(". ${chart.categories[i]}, ${plotNumber(y)}")
                    }
                }
            }
        }
        if (length > 3_000) append(" Open source for the complete definition.")
    }
}

internal fun plotNumber(value: Double) = if (value == value.toLong().toDouble()) value.toLong().toString() else value.toString()

internal class BadChart : RuntimeException(null, null, false, false)
internal fun invalidChart(): Nothing = throw BadChart()
internal fun needChart(valid: Boolean) { if (!valid) invalidChart() }
internal fun String.firstWord() = takeWhile { !it.isWhitespace() }
internal fun String.tailWords() = dropWhile { !it.isWhitespace() }.trimStart()
internal fun String.unquoted(): String {
    val s = trim()
    return if (s.length >= 2 && s.first() == s.last() && s.first() in "\"'`") s.substring(1, s.lastIndex) else s
}

private val replacements = mapOf(
    "&amp;" to "&", "&lt;" to "<", "&gt;" to ">", "&quot;" to "\"", "#quot;" to "\"", "&#39;" to "'",
    "#amp;" to "&", "#35;" to "#", "#lt;" to "<", "#gt;" to ">", "&nbsp;" to " ", "\\\"" to "\"",
)
internal fun diagramLabel(raw: String): String {
    var words = raw.unquoted().unquoted()
    for ((old, new) in replacements) words = words.replace(old, new)
    val out = StringBuilder()
    var i = 0
    while (i < words.length) {
        if (words[i] == '<') {
            val end = words.indexOf('>', i + 1)
            if (end > i && end - i <= 12) {
                when (words.substring(i + 1, end).trim().lowercase().trim('/').trim()) {
                    "br" -> { out.append('\n'); i = end + 1; continue }
                    "b", "i", "em", "strong", "u", "code" -> { i = end + 1; continue }
                }
            }
        }
        if (words.startsWith("fa:fa-", i) || words.startsWith("fas:fa-", i) || words.startsWith("fab:fa-", i)) {
            while (i < words.length && !words[i].isWhitespace()) i++
            while (words.getOrNull(i) == ' ') i++
            continue
        }
        if (words.startsWith("**", i)) { i += 2; continue }
        out.append(words[i++])
    }
    return out.toString().trim()
}

internal object MermaidParser {
    const val maxSource = 16_000
    const val maxLines = 160
    const val maxLine = 1_200
    const val maxNodes = 160
    const val maxEdges = 400
    const val maxActors = 16
    const val maxMessages = 120
    const val maxSlices = 24
    private val blocked = listOf("%%{", "javascript:", "vbscript:", "data:", "@import", "<script", "<iframe",
        "<style", "<svg", "<img", "<object", "<embed", "url(", "href=", "src=", "onload=", "onerror=")

    fun parse(source: String): Chart? {
        if (source.length !in 1..maxSource || source.count { it == '\n' } >= maxLines) return null
        if (source.any { it.isISOControl() && it !in "\r\n\t" }) return null
        val compact = source.lowercase().filterNot { it.isWhitespace() }
        if (blocked.any { it in compact }) return null
        return try { parseChecked(source) } catch (_: BadChart) { null }
    }

    private fun parseChecked(source: String): Chart {
        val raw = source.lines()
        needChart(raw.size <= maxLines && raw.all { it.length <= maxLine })
        var start = raw.indexOfFirst { it.isNotBlank() }
        if (start < 0) invalidChart()
        var title = ""
        if (raw[start].trim() == "---") {
            start++
            while (start < raw.size && raw[start].trim() != "---") {
                val line = raw[start++].trim()
                if (line.startsWith("title:", true)) title = diagramLabel(line.substringAfter(':'))
            }
            needChart(start < raw.size)
            start++
        }
        val lines = raw.drop(start).map(::withoutComment).filter { it.isNotEmpty() }
        val first = lines.firstOrNull() ?: invalidChart()
        val family = first.substringBefore(';').firstWord().lowercase()
        val statements = if (family == "graph" || family == "flowchart" || family.startsWith("statediagram")) {
            lines.flatMap { splitStatements(it) }
        } else lines
        val header = statements.firstOrNull() ?: invalidChart()
        val body = statements.drop(1)
        if (family in setOf("sequencediagram", "classdiagram", "erdiagram")) needChart(header.equals(family, true))
        if (body.any { it.firstWord().lowercase() in setOf("click", "href", "linkstyle", "style", "classdef", "link", "links", "callback") }) invalidChart()
        return when (family) {
            "graph", "flowchart" -> FlowReader(false, title).read(header, body)
            "statediagram", "statediagram-v2" -> FlowReader(true, title).read(header, body)
            "sequencediagram" -> sequence(body, title)
            "pie" -> pie(header.tailWords(), body, title)
            "xychart", "xychart-beta" -> plot(header, body, title)
            "classdiagram", "erdiagram" -> RecordReader(family == "erdiagram", title).read(body)
            else -> invalidChart()
        }
    }

    private fun withoutComment(raw: String): String {
        var quoted = false
        var i = 0
        while (i < raw.length) {
            if (raw[i] == '\\' && quoted) { i += 2; continue }
            if (raw[i] == '"') quoted = !quoted
            if (!quoted && raw.startsWith("%%", i)) return raw.substring(0, i).trim()
            i++
        }
        return raw.trim()
    }

    private fun splitStatements(raw: String): List<String> {
        if (';' !in raw) return listOf(raw)
        val result = ArrayList<String>()
        var at = 0
        var from = 0
        var level = 0
        var quote = false
        var pipe = false
        while (at < raw.length) {
            val c = raw[at]
            if (quote && c == '\\') { at += 2; continue }
            if (c == '"') quote = !quote
            if (!quote) when (c) {
                '[', '(', '{' -> level++
                ']', ')', '}' -> if (level > 0) level--
                '|' -> if (level == 0) pipe = !pipe
                ';' -> if (level == 0 && !pipe) {
                    raw.substring(from, at).trim().takeIf { it.isNotEmpty() }?.let { result.add(it) }
                    from = at + 1
                }
            }
            at++
        }
        raw.substring(from).trim().takeIf { it.isNotEmpty() }?.let { result.add(it) }
        return result
    }

    private val sequenceArrows = listOf("<<-->>", "<<->>", "-->>", "->>", "-->", "->", "--x", "-x", "--)", "-)")
    private val fragmentStarts = setOf("loop", "alt", "opt", "par", "critical", "break", "rect", "box")
    private fun sequence(lines: List<String>, initial: String): Chart.Sequence {
        val people = linkedMapOf<String, Actor>()
        val events = ArrayList<SequenceStep>()
        var title = initial
        var numbered = false
        var count = 0
        var depth = 0
        fun actor(raw: String, label: String? = null, human: Boolean = false): String {
            val id = raw.trim()
            needChart(id.isNotEmpty() && id.length <= 120 && id.none { it in "<>:=" })
            if (id !in people || label != null) people[id] = Actor(id, label?.ifBlank { id } ?: id, human)
            needChart(people.size <= maxActors)
            return id
        }
        for (line in lines) {
            val key = line.firstWord().lowercase()
            val rest = line.tailWords()
            when (key) {
                "participant", "actor" -> {
                    val cut = rest.indexOf(" as ", ignoreCase = true)
                    if (cut < 0) actor(rest, diagramLabel(rest), key == "actor")
                    else actor(rest.substring(0, cut), diagramLabel(rest.substring(cut + 4)), key == "actor")
                }
                "title" -> title = diagramLabel(rest)
                "autonumber" -> numbered = true
                "note" -> {
                    val location = rest.substringBefore(':')
                    val targets = when {
                        location.startsWith("over ", true) -> location.drop(5)
                        location.startsWith("right of ", true) -> location.drop(9)
                        location.startsWith("left of ", true) -> location.drop(8)
                        else -> invalidChart()
                    }.split(',')
                    needChart(targets.size in 1..2 && ':' in rest)
                    events += SequenceStep.Note(actor(targets.first()), actor(targets.last()), diagramLabel(rest.substringAfter(':')))
                }
                "activate", "deactivate" -> events += SequenceStep.Activation(actor(rest), key == "activate")
                in fragmentStarts -> {
                    needChart(++depth <= 8)
                    events += SequenceStep.Fragment(diagramLabel(line), depth)
                }
                "else", "and", "option" -> { needChart(depth > 0); events += SequenceStep.Fragment(diagramLabel(line), depth) }
                "end" -> { needChart(depth > 0); events += SequenceStep.Fragment("", depth--, true) }
                else -> {
                    val path = line.substringBefore(':')
                    val (at, token) = path.findAnyOf(sequenceArrows) ?: invalidChart()
                    val from = actor(path.substring(0, at))
                    val rawTo = path.substring(at + token.length).trim()
                    val active = rawTo.firstOrNull()?.takeIf { it == '+' || it == '-' }
                    val to = actor(if (active == null) rawTo else rawTo.drop(1))
                    val label = diagramLabel(line.substringAfter(':', ""))
                    needChart(++count <= maxMessages)
                    val head = when {
                        token.endsWith('x') -> Arrow.Cross
                        token.endsWith(">>") -> Arrow.Point
                        else -> Arrow.Open
                    }
                    events += SequenceStep.Message(Edge(from, to, if (numbered) "$count. $label" else label,
                        if ("--" in token) LineKind.Dashed else LineKind.Solid,
                        head, if (token.startsWith("<<")) Arrow.Point else Arrow.None), active)
                }
            }
        }
        needChart(depth == 0 && people.isNotEmpty())
        return Chart.Sequence(title, people.values.toList(), events)
    }

    private fun pie(header: String, lines: List<String>, initial: String): Chart.Pie {
        val show = header.firstWord().equals("showData", true)
        val rest = if (show) header.tailWords() else header
        needChart(rest.isEmpty() || rest.startsWith("title ", true))
        var title = if (rest.startsWith("title ", true)) diagramLabel(rest.tailWords()) else initial
        val values = ArrayList<Sector>()
        for (line in lines) {
            if (line.startsWith("title ", true)) { title = diagramLabel(line.tailWords()); continue }
            val split = line.lastIndexOf(':')
            needChart(split > 0)
            val raw = line.substring(0, split).trim()
            val label = diagramLabel(raw)
            needChart(raw.startsWith('"') && raw.endsWith('"') && label.isNotBlank())
            val number = line.substring(split + 1).trim()
            needChart(number.length in 1..28 && number.all { it in '0'..'9' || it == '.' } && number.substringAfter('.', "").length <= 9)
            val value = number.toDoubleOrNull() ?: invalidChart()
            needChart(value.isFinite() && value in 0.0..1e15 && values.size < maxSlices)
            values += Sector(label, value)
        }
        needChart(values.any { it.value > 0 })
        return Chart.Pie(title, values, show)
    }

    private fun plot(header: String, lines: List<String>, initial: String): Chart.Plot {
        needChart(header.tailWords().isEmpty())
        var title = initial
        var x = ""
        var y = ""
        var categories = emptyList<String>()
        var low: Double? = null
        var high: Double? = null
        val series = ArrayList<PlotSeries>()
        fun number(s: String) = s.trim().toDoubleOrNull()?.takeIf { it.isFinite() && it in -1e12..1e12 } ?: invalidChart()
        fun values(s: String): List<String> {
            needChart(s.startsWith('[') && s.endsWith(']'))
            val parts = ArrayList<String>()
            var quoted = false
            var start = 1
            for (i in 1 until s.lastIndex) {
                if (s[i] == '"') quoted = !quoted
                if (s[i] == ',' && !quoted) { parts += s.substring(start, i).trim(); start = i + 1 }
            }
            parts += s.substring(start, s.lastIndex).trim()
            needChart(!quoted && parts.size in 1..64 && parts.none { it.isBlank() })
            return parts
        }
        for (line in lines) {
            val raw = line.tailWords()
            when (line.firstWord().lowercase()) {
                "title" -> title = diagramLabel(raw)
                "x-axis" -> {
                    x = diagramLabel(raw.substringBefore('['))
                    if ('[' in raw) categories = values(raw.substring(raw.indexOf('['))).map(::diagramLabel)
                }
                "y-axis" -> {
                    val name = if (raw.startsWith('"')) raw.lastIndexOf('"').also { needChart(it > 0) } + 1 else 0
                    y = diagramLabel(raw.take(name))
                    val range = raw.drop(name).trim()
                    if (range.isNotBlank()) {
                        needChart("-->" in range)
                        low = number(range.substringBefore("-->"))
                        high = number(range.substringAfter("-->"))
                    }
                }
                "line", "bar" -> {
                    needChart(series.size < 8)
                    series += PlotSeries(line.startsWith("bar", true), values(raw).map(::number))
                }
                else -> invalidChart()
            }
        }
        needChart(series.isNotEmpty())
        if (categories.isEmpty()) categories = List(series.first().values.size) { (it + 1).toString() }
        needChart(series.all { it.values.size == categories.size })
        val data = series.flatMap { it.values }
        val minimum = low ?: minOf(0.0, data.min())
        val maximum = high ?: maxOf(0.0, data.max()).let { if (it == minimum) it + 1 else it }
        needChart(maximum > minimum && data.all { it in minimum..maximum })
        return Chart.Plot(title, x, y, categories, series, minimum, maximum)
    }
}
