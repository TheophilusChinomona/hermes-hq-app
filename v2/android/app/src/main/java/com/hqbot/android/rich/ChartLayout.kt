package com.hqbot.android.rich

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Measure before placing anything. The same vector operations are used at every zoom level. */
internal class ChartLayout(private val widths: LetterWidths) {
    private var lineCount = 0

    fun scene(chart: Chart): VectorScene? = try {
        lineCount = 0
        val picture = when (chart) {
            is Chart.Graph -> graph(chart)
            is Chart.Sequence -> sequence(chart)
            is Chart.Pie -> pie(chart)
            is Chart.Plot -> plot(chart)
        }
        val title = label(chart.title, picture.width.coerceAtLeast(220f), 17f, Face.Emphasis)
        val width = max(picture.width, title.width) + 24f
        val offset = if (title.height > 0) 12f + title.height + 14f else 12f
        needChart(width <= 90_000 && picture.height + offset <= 90_000 && picture.ops.size < 12_000)
        VectorScene(width, offset + picture.height + 12f, buildList {
            title.draw(this, width / 2, 12f)
            add(VectorOp.Group((width - picture.width) / 2, offset, picture.ops))
        })
    } catch (_: BadChart) {
        null
    }

    private class Label(val lines: List<Pair<String, Float>>, val size: Float, val face: Face) {
        val width = lines.maxOfOrNull { it.second } ?: 0f
        val step = size * 1.32f
        val height = lines.size * step
        fun draw(ops: MutableList<VectorOp>, x: Float, top: Float, ink: Ink = Ink.Text, align: Float = .5f) {
            lines.forEachIndexed { i, (text, w) ->
                ops += VectorOp.Letters(text, x - w * align, top + size + step * i, size, face, ink)
            }
        }
        fun center(ops: MutableList<VectorOp>, p: Point, background: Boolean = false) {
            if (height == 0f) return
            if (background) ops += VectorOp.Rect(Frame(p.x - width / 2 - 5f, p.y - height / 2 - 2f,
                p.x + width / 2 + 5f, p.y + height / 2 + 2f), 5f, Ink.Paper)
            draw(ops, p.x, p.y - height / 2)
        }
    }

    private fun label(text: String, space: Float, size: Float = 14f, face: Face = Face.Body): Label {
        if (text.isBlank()) return Label(emptyList(), size, face)
        val lines = ArrayList<Pair<String, Float>>()
        fun width(s: String) = widths.width(s, size, face)
        for (raw in text.split('\n')) {
            var start = 0
            if (raw.isBlank()) lines += "" to 0f
            while (start < raw.length) {
                var low = start + 1
                var high = min(raw.length, start + 240)
                while (low < high) {
                    val mid = (high + low + 1) / 2
                    if (width(raw.substring(start, mid)) <= space) low = mid else high = mid - 1
                }
                var end = low
                if (end < raw.length && !raw[end].isWhitespace()) {
                    val split = raw.lastIndexOf(' ', end)
                    if (split > start) end = split
                    if (raw[end - 1].isHighSurrogate() && raw[end].isLowSurrogate()) {
                        end += if (end == start + 1) 1 else -1
                    }
                }
                val part = raw.substring(start, end).trimEnd()
                lines += part to width(part)
                start = end
                while (start < raw.length && raw[start].isWhitespace()) start++
                needChart(lines.size <= 100 && ++lineCount <= 3_000)
            }
        }
        return Label(lines, size, face)
    }

    private fun arrow(ops: MutableList<VectorOp>, edge: Edge, path: List<Point>, cubic: Boolean = false) {
        val thickness = if (edge.kind == LineKind.Thick) 3f else 1.6f
        val ink = if (edge.kind == LineKind.Thick) Ink.Accent else Ink.Muted
        ops += VectorOp.Path(path, ink, thickness, dashed = edge.kind == LineKind.Dashed, cubic = cubic)
        fun tip(kind: Arrow, p: Point, before: Point) {
            if (kind == Arrow.None) return
            val length = hypot(p.x - before.x, p.y - before.y).coerceAtLeast(.001f)
            val dx = (p.x - before.x) / length
            val dy = (p.y - before.y) / length
            fun point(d: Float, side: Float) = Point(p.x - d * dx - side * dy, p.y - d * dy + side * dx)
            when (kind) {
                Arrow.None -> Unit
                Arrow.Point, Arrow.Open -> {
                    val w = if (kind == Arrow.Point) 4.3f else 5f
                    ops += VectorOp.Path(listOf(point(9f, w), p, point(9f, -w)), ink,
                        1.6f, if (kind == Arrow.Point) ink else null)
                }
                Arrow.Circle -> {
                    val c = point(4f, 0f)
                    ops += VectorOp.Oval(Frame(c.x - 4, c.y - 4, c.x + 4, c.y + 4), Ink.Paper, ink)
                }
                Arrow.Cross -> {
                    ops += VectorOp.Path(listOf(point(0f, 4f), point(8f, -4f)), ink, 2f)
                    ops += VectorOp.Path(listOf(point(0f, -4f), point(8f, 4f)), ink, 2f)
                }
                Arrow.Inherits -> ops += VectorOp.Path(listOf(p, point(13f, 7f), point(13f, -7f)), ink, 1.6f, Ink.Paper)
                Arrow.Composes, Arrow.Aggregates -> ops += VectorOp.Path(listOf(p, point(8f, 5f), point(16f, 0f), point(8f, -5f)),
                    ink, 1.6f, if (kind == Arrow.Composes) ink else Ink.Paper)
                Arrow.One, Arrow.Optional, Arrow.Many, Arrow.Several -> {
                    fun bar(d: Float) { ops += VectorOp.Path(listOf(point(d, -6f), point(d, 6f)), ink) }
                    if (kind == Arrow.Many || kind == Arrow.Several) {
                        ops += VectorOp.Path(listOf(point(0f, 7f), point(10f, 0f), point(0f, -7f)), ink)
                    } else bar(5f)
                    if (kind == Arrow.Optional || kind == Arrow.Many) {
                        val c = point(15f, 0f)
                        ops += VectorOp.Oval(Frame(c.x - 4f, c.y - 4f, c.x + 4f, c.y + 4f), Ink.Paper, ink)
                    } else bar(14f)
                }
            }
        }
        tip(edge.head, path.last(), path[path.lastIndex - 1])
        tip(edge.tail, path.first(), path[1])
    }

    private class Vertex(val value: Node, val label: Label, val width: Float, val height: Float, val members: List<Label> = emptyList()) {
        var level = 0
        var along = 0f
        var across = 0f
        lateinit var frame: Frame
    }
    private fun vertex(node: Node): Vertex {
        val words = label(node.label, if (node.shape == NodeShape.Diamond) 135f else 178f, 14.5f, Face.Emphasis)
        if (node.shape == NodeShape.Record) {
            val members = node.members.map { label(it, 245f, 12.5f, Face.Mono) }
            val width = maxOf(110f, words.width + 28f, (members.maxOfOrNull { it.width } ?: 0f) + 22f)
            val height = members.fold(words.height + 21f) { h, member -> h + member.height + 6f }
            return Vertex(node, words, width, height, members)
        }
        var w = max(62f, words.width + 30f)
        var h = max(40f, words.height + 18f)
        when (node.shape) {
            NodeShape.Diamond -> { w = max(88f, words.width * 1.64f + 36f); h = max(68f, words.height * 1.95f + 27f) }
            NodeShape.Circle -> { w = max(54f, hypot(words.width, words.height) + 25f); h = w }
            NodeShape.Hexagon, NodeShape.Flag, NodeShape.Slant, NodeShape.Subroutine -> w += 20f
            NodeShape.Cylinder -> h += 17f
            NodeShape.Stadium, NodeShape.Start, NodeShape.End -> w += 14f
            else -> Unit
        }
        return Vertex(node, words, w, h)
    }

    private fun node(ops: MutableList<VectorOp>, v: Vertex) {
        val b = v.frame
        val shape = v.value.shape
        val filled = shape == NodeShape.Diamond || shape == NodeShape.Start || shape == NodeShape.End
        val fill = if (filled) Ink.Tint else Ink.Panel
        val ink = if (filled) Ink.Accent else Ink.Border
        fun shapePath(vararg points: Point) { ops += VectorOp.Path(points.toList(), ink, 1.6f, fill) }
        when (shape) {
            NodeShape.Record -> {
                ops += VectorOp.Rect(b, 6f, Ink.Panel, Ink.Border)
                v.label.draw(ops, b.cx, b.top + 7f)
                var top = b.top + v.label.height + 14f
                if (v.members.isNotEmpty()) ops += line(b.left, top, b.right, top, Ink.Border, 1f)
                for (member in v.members) {
                    member.draw(ops, b.left + 11f, top + 3f, align = 0f)
                    top += member.height + 6f
                }
                return
            }
            NodeShape.Circle -> ops += VectorOp.Oval(b, fill, ink)
            NodeShape.Diamond -> shapePath(Point(b.cx, b.top), Point(b.right, b.cy), Point(b.cx, b.bottom), Point(b.left, b.cy))
            NodeShape.Hexagon -> shapePath(Point(b.left, b.cy), Point(b.left + 14, b.top), Point(b.right - 14, b.top),
                Point(b.right, b.cy), Point(b.right - 14, b.bottom), Point(b.left + 14, b.bottom))
            NodeShape.Slant -> shapePath(Point(b.left + 14, b.top), Point(b.right, b.top),
                Point(b.right - 14, b.bottom), Point(b.left, b.bottom))
            NodeShape.Flag -> shapePath(Point(b.left, b.top), Point(b.right, b.top), Point(b.right, b.bottom),
                Point(b.left, b.bottom), Point(b.left + 12f, b.cy))
            NodeShape.Cylinder -> {
                val top = b.top + 7f
                val bottom = b.bottom - 7f
                ops += VectorOp.Rect(Frame(b.left, top, b.right, bottom), fill = fill)
                ops += VectorOp.Oval(Frame(b.left, bottom - 7f, b.right, bottom + 7f), fill)
                ops += line(b.left, top, b.left, bottom, ink)
                ops += line(b.right, top, b.right, bottom, ink)
                ops += curve(b.left, bottom, b.left, bottom + 9f, b.right, bottom + 9f, b.right, bottom, ink)
                ops += VectorOp.Oval(Frame(b.left, top - 7f, b.right, top + 7f), fill, ink)
            }
            else -> {
                val corner = when (shape) {
                    NodeShape.Round -> 12f
                    NodeShape.Stadium, NodeShape.Start, NodeShape.End -> b.height / 2
                    else -> 4f
                }
                ops += VectorOp.Rect(b, corner, fill, ink)
                if (shape == NodeShape.End) ops += VectorOp.Rect(b.inset(4f), corner, line = ink, width = 1f)
                if (shape == NodeShape.Subroutine) {
                    ops += line(b.left + 8, b.top, b.left + 8, b.bottom, ink)
                    ops += line(b.right - 8, b.top, b.right - 8, b.bottom, ink)
                }
            }
        }
        v.label.center(ops, Point(b.cx, b.cy))
    }

    /** Back edges use exterior tracks. Each connected component is ranked once, including cyclic diagrams. */
    private fun graph(chart: Chart.Graph): VectorScene {
        val vertices = chart.nodes.map(::vertex)
        val byId = vertices.associateBy { it.value.id }
        val outgoing = chart.edges.groupBy { it.from }
        val incoming = chart.edges.groupBy { it.to }
        val pending = vertices.associateWith { incoming[it.value.id]?.size ?: 0 }.toMutableMap()
        while (pending.isNotEmpty()) {
            val next = pending.entries.firstOrNull { it.value == 0 }?.key ?: pending.keys.first()
            pending.remove(next)
            for (edge in outgoing[next.value.id].orEmpty()) {
                val target = byId.getValue(edge.to)
                val left = pending[target] ?: continue
                pending[target] = left - 1
                target.level = maxOf(target.level, next.level + 1)
            }
        }
        val horizontal = chart.direction == Direction.LR || chart.direction == Direction.RL
        val reverse = chart.direction == Direction.BT || chart.direction == Direction.RL
        fun Vertex.length() = if (horizontal) width else height
        fun Vertex.breadth() = if (horizontal) height else width
        val layers = vertices.groupBy { it.level }.toSortedMap().values.toList()
        val labelMap = chart.edges.map { label(it.label, 144f, 13f) }
        val levelDepth = layers.map { layer -> layer.maxOf { it.length() } }
        val groupDepth = vertices.maxOf { it.value.groups.size }
        val between = if (groupDepth > 0) 46f else 24f
        val levelBreadth = layers.map { layer -> layer.fold(0f) { w, v -> w + v.breadth() } + (layer.size - 1) * between }
        val cross = max(levelBreadth.max(), (labelMap.maxOfOrNull { if (horizontal) it.height else it.width } ?: 0f) + 16f)
        val gaps = FloatArray(layers.size) { if (groupDepth > 0) 66f else 46f }
        val lanes = FloatArray(chart.edges.size)
        val external = FloatArray(chart.edges.size)
        var outside = cross + 20f
        chart.edges.forEachIndexed { i, e ->
            val from = byId.getValue(e.from)
            val to = byId.getValue(e.to)
            val name = labelMap[i]
            if (to.level == from.level + 1) {
                if (name.height > 0) {
                    val needed = (if (horizontal) name.width else name.height) + 14f
                    lanes[i] = gaps[from.level] - 23f + needed / 2
                    gaps[from.level] += needed
                }
            } else {
                val needed = (if (horizontal) name.height else name.width) + 20f
                external[i] = outside + needed / 2
                outside += needed
            }
        }
        val groupMargin = if (groupDepth > 0) 38f + groupDepth * 20f else 0f
        val margin = 22f + groupMargin
        var axis = margin
        for ((level, layer) in layers.withIndex()) {
            val depth = levelDepth[level]
            var cursor = (cross - levelBreadth[level]) / 2
            val ordered = layer.sortedWith(compareBy<Vertex> { it.value.groups.firstOrNull() ?: -1 }.thenBy { v ->
                val parents = incoming[v.value.id].orEmpty().map { byId.getValue(it.from) }.filter { it.level < level }
                if (parents.isEmpty()) 0.0 else parents.map { it.across.toDouble() }.average()
            })
            for (v in ordered) {
                v.along = axis + depth / 2
                v.across = cursor + v.breadth() / 2
                cursor += v.breadth() + between
            }
            axis += depth + if (level < layers.lastIndex) gaps[level] else 0f
        }
        val along = axis + margin
        val across = outside + margin * 2 - 20f
        fun map(a: Float, c: Float): Point {
            val primary = if (reverse) along - a else a
            return if (horizontal) Point(primary, c + margin) else Point(c + margin, primary)
        }
        for (v in vertices) {
            val p = map(v.along, v.across)
            v.frame = Frame(p.x - v.width / 2, p.y - v.height / 2, p.x + v.width / 2, p.y + v.height / 2)
        }
        val ops = ArrayList<VectorOp>()
        chart.groups.forEachIndexed { index, name ->
            val members = vertices.filter { index in it.value.groups }
            if (members.isEmpty()) return@forEachIndexed
            val depth = members.first().value.groups.indexOf(index)
            val pad = 12f + (groupDepth - depth - 1) * 9f
            val left = members.minOf { it.frame.left } - pad
            val right = members.maxOf { it.frame.right } + pad
            val label = label(name, (right - left - 12f).coerceAtLeast(72f), 12f, Face.Emphasis)
            val top = members.minOf { it.frame.top } - pad - label.height - (groupDepth - depth - 1) * 16f
            needChart(top >= 0f)
            ops += VectorOp.Rect(Frame(left, top, right, members.maxOf { it.frame.bottom } + pad),
                12f, line = Ink.Border, width = 1f, dashed = true)
            label.draw(ops, (left + right) / 2, top + 4f, Ink.Muted)
        }
        val annotations = ArrayList<Pair<Label, Point>>()
        chart.edges.forEachIndexed { index, edge ->
            val from = byId.getValue(edge.from)
            val to = byId.getValue(edge.to)
            val a = from.along + from.length() / 2
            val b = to.along - to.length() / 2
            val start = map(a, from.across)
            val end = map(b, to.across)
            val name = labelMap[index]
            if (external[index] > 0f) {
                val before = from.along + levelDepth[from.level] / 2 + 17f
                val after = to.along - levelDepth[to.level] / 2 - 17f
                val track = external[index]
                arrow(ops, edge, listOf(start, map(before, from.across), map(before, track),
                    map(after, track), map(after, to.across), end))
                annotations += name to map((before + after) / 2, track)
            } else {
                val middle = if (lanes[index] > 0f) from.along + levelDepth[from.level] / 2 + lanes[index] else (a + b) / 2
                if (lanes[index] > 0f && abs(from.across - to.across) > 1f) {
                    arrow(ops, edge, listOf(start, map(middle, from.across), map(middle, to.across), end))
                } else {
                    arrow(ops, edge, listOf(start, map((a + b) / 2, from.across), map((a + b) / 2, to.across), end), true)
                }
                annotations += name to map(middle, (from.across + to.across) / 2)
            }
        }
        for (v in vertices) node(ops, v)
        for ((name, p) in annotations) name.center(ops, p, true)
        return VectorScene(if (horizontal) along else across, if (horizontal) across else along, ops)
    }

    private fun sequence(chart: Chart.Sequence): VectorScene {
        val actors = chart.actors
        val headings = actors.map { label(it.label, 154f, 14.5f, Face.Emphasis) }
        val column = max(176f, headings.maxOf { it.width } + 32f)
        val xs = actors.mapIndexed { i, actor -> actor.id to (column * (i + .5f)) }.toMap()
        val headHeight = headings.maxOf { it.height } + 22f + if (actors.any { it.human }) 23f else 0f
        val width = actors.size * column
        var y = headHeight + 17f
        val foreground = ArrayList<VectorOp>()
        val life = ArrayList<VectorOp>()
        val active = mutableMapOf<String, Float>()
        fun activate(id: String, start: Boolean) {
            val x = xs.getValue(id)
            if (start) active.putIfAbsent(id, y) else {
                val begin = active.remove(id) ?: return
                life += VectorOp.Rect(Frame(x - 4f, begin, x + 4f, y), 2f, Ink.Tint, Ink.Accent, 1f)
            }
        }
        for (step in chart.steps) {
            when (step) {
                is SequenceStep.Activation -> activate(step.who, step.start)
                is SequenceStep.Fragment -> {
                    val x = step.depth * 6f
                    if (!step.end) {
                        val caption = label(step.label, width - 2 * x - 16f, 13f, Face.Emphasis)
                        foreground += VectorOp.Rect(Frame(x, y, width - x, y + caption.height + 10f), 4f, Ink.Panel)
                        caption.draw(foreground, x + 8f, y + 5f, Ink.Muted, 0f)
                        y += caption.height + 20f
                    } else {
                        foreground += line(x, y, width - x, y, Ink.Border, 1f, true)
                        y += 12f
                    }
                }
                is SequenceStep.Note -> {
                    val a = xs.getValue(step.from)
                    val b = xs.getValue(step.to)
                    val caption = label(step.label, abs(a - b) + column - 46f, 13f)
                    val center = (a + b) / 2
                    val box = Frame(center - caption.width / 2 - 10f, y, center + caption.width / 2 + 10f, y + caption.height + 14f)
                    foreground += VectorOp.Rect(box, 6f, Ink.Tint, Ink.Border, 1f)
                    caption.center(foreground, Point(center, box.cy))
                    y = box.bottom + 14f
                }
                is SequenceStep.Message -> {
                    val edge = step.edge
                    val a = xs.getValue(edge.from)
                    val b = xs.getValue(edge.to)
                    val self = a == b
                    val caption = label(edge.label, if (self) column - 30f else abs(a - b) - 29f, 13.5f)
                    caption.center(foreground, Point((a + b) / 2, y + caption.height / 2), true)
                    y += caption.height + 7f
                    if (self) {
                        arrow(foreground, edge, listOf(Point(a, y), Point(a + 45f, y), Point(a + 45f, y + 23f), Point(a, y + 23f)))
                        y += 23f
                    } else arrow(foreground, edge, listOf(Point(a, y), Point(b, y)))
                    if (step.activation == '+') activate(edge.to, true)
                    if (step.activation == '-') activate(edge.from, false)
                    y += 19f
                }
            }
        }
        active.keys.toList().forEach { activate(it, false) }
        val ops = ArrayList<VectorOp>()
        actors.forEachIndexed { i, actor ->
            val x = xs.getValue(actor.id)
            val box = Frame(x - column / 2 + 7f, 0f, x + column / 2 - 7f, headHeight)
            ops += VectorOp.Rect(box, 10f, Ink.Panel, Ink.Border)
            if (actor.human) {
                ops += VectorOp.Oval(Frame(x - 4f, 7f, x + 4f, 15f), line = Ink.Accent)
                ops += curve(x - 9f, 25f, x - 9f, 15f, x + 9f, 15f, x + 9f, 25f, Ink.Accent)
            }
            headings[i].center(ops, Point(x, box.cy + if (actor.human) 11f else 0f))
            ops += line(x, headHeight, x, y, Ink.Border, 1.4f, true)
        }
        ops.addAll(life)
        ops.addAll(foreground)
        return VectorScene(width, y, ops)
    }

    private fun pie(chart: Chart.Pie): VectorScene {
        val total = chart.slices.sumOf { it.value }
        val captions = chart.slices.map {
            val pct = (100 * it.value / total).roundToInt()
            label("${it.label} · ${plotNumber(it.value)} ($pct%)", 246f)
        }
        val legend = captions.fold(0f) { height, label -> height + label.height + 10f }
        val h = max(208f, legend)
        val box = Frame(0f, h / 2 - 96f, 192f, h / 2 + 96f)
        val ops = ArrayList<VectorOp>()
        var y = (h - legend) / 2
        var start = -90f
        chart.slices.forEachIndexed { i, slice ->
            val sweep = (slice.value * 360 / total).toFloat()
            if (sweep > 0f) ops += VectorOp.Slice(box, start, sweep, i)
            val text = captions[i]
            val center = y + text.height / 2
            ops += VectorOp.Rect(Frame(215f, center - 6f, 227f, center + 6f), 3f, Ink.Plot, paletteIndex = i)
            text.draw(ops, 237f, y, align = 0f)
            if (sweep >= 25f && chart.slices.size > 1) {
                val angle = Math.toRadians((start + sweep * .5f).toDouble())
                val loc = Point(box.cx + (66 * kotlin.math.cos(angle)).toFloat(), box.cy + (66 * kotlin.math.sin(angle)).toFloat())
                val value = if (chart.showData && plotNumber(slice.value).length <= 4) plotNumber(slice.value) else
                    "${(100 * slice.value / total).roundToInt()}%"
                label(value, 54f, 11f, Face.Emphasis).center(ops, loc, true)
            }
            y += text.height + 10f
            start += sweep
        }
        return VectorScene(237f + captions.maxOf { it.width }, h, ops)
    }

    private fun plot(chart: Chart.Plot): VectorScene {
        val ops = ArrayList<VectorOp>()
        val gap = max(62f, 362f / chart.categories.size)
        val names = chart.categories.map { label(it, gap - 8f, 12f) }
        val ticks = (0..4).map { i ->
            val value = chart.min + (chart.max - chart.min) * i / 4
            label(plotNumber(kotlin.math.round(value * 1000) / 1000), 138f, 12f)
        }
        val left = ticks.maxOf { it.width } + 14f
        val topLabel = label(chart.yLabel, 315f, 13f, Face.Emphasis)
        val xLabel = label(chart.xLabel, 315f, 13f, Face.Emphasis)
        val top = topLabel.height + 16f
        val bottom = top + 202f
        val width = left + gap * names.size
        fun x(i: Int) = left + gap * (i + .5f)
        fun y(v: Double) = bottom - ((v - chart.min) / (chart.max - chart.min) * (bottom - top)).toFloat()
        topLabel.draw(ops, left, 0f, align = 0f)
        ticks.forEachIndexed { i, text ->
            val y = bottom - (bottom - top) * i / 4
            ops += line(left, y, width, y, Ink.Border, .75f, i > 0)
            text.draw(ops, left - 8f, y - text.height / 2, Ink.Muted, 1f)
        }
        val zero = y(0.0.coerceIn(chart.min, chart.max))
        val bars = chart.series.filter { it.bars }
        val barWidth = gap * .7f / bars.size.coerceAtLeast(1)
        bars.forEachIndexed { index, series ->
            series.values.forEachIndexed { i, v ->
                val start = x(i) - gap * .35f + barWidth * index
                ops += VectorOp.Rect(Frame(start, min(y(v), zero), start + barWidth - 1f, max(y(v), zero)),
                    2f, Ink.Plot, paletteIndex = index)
            }
        }
        chart.series.filterNot { it.bars }.forEachIndexed { index, series ->
            val ink = if (index % 2 == 0) Ink.Accent else Ink.Text
            val points = series.values.mapIndexed { i, v -> Point(x(i), y(v)) }
            ops += VectorOp.Path(points, ink, 2.4f, dashed = index >= 2)
            for (p in points) ops += VectorOp.Oval(Frame(p.x - 3, p.y - 3, p.x + 3, p.y + 3), Ink.Paper, ink, 2f)
        }
        names.forEachIndexed { i, name -> name.draw(ops, x(i), bottom + 9f) }
        val labelY = bottom + names.maxOf { it.height } + 18f
        xLabel.draw(ops, (left + width) / 2, labelY)
        return VectorScene(width, labelY + xLabel.height, ops)
    }
}
