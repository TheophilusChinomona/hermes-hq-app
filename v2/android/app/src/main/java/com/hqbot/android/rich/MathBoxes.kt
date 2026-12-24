package com.hqbot.android.rich

import kotlin.math.max
import kotlin.math.min

internal enum class AtomKind { Ordinary, Binary, Relation, Operator, Open, Close, Punctuation, Space }
internal enum class Limits { Side, Display, AboveBelow }

/** A TeX box has a baseline at y=0, with positive depth below it. */
internal data class MathBox(
    val width: Float, val up: Float, val down: Float, val ops: List<VectorOp>,
    val kind: AtomKind = AtomKind.Ordinary, val limits: Limits = Limits.Side,
) {
    val height get() = up + down
    fun at(x: Float, y: Float = 0f) = VectorOp.Group(x, y, ops)
    fun scene(em: Float): VectorScene? {
        if (width <= 0 || height <= 0 || width > 24_000f || height > 6_000f || !width.isFinite() || !height.isFinite()) return null
        val pad = em * .12f
        return VectorScene(width + 2 * pad, height + 2 * pad, listOf(at(pad, up + pad)), up + pad)
    }
}

internal fun mathSpace(width: Float) = MathBox(width, 0f, 0f, emptyList(), AtomKind.Space)

internal fun mathRow(boxes: List<MathBox>, em: Float): MathBox {
    if (boxes.size == 1) return boxes.first()
    var x = 0f
    var up = 0f
    var down = 0f
    var previous: AtomKind? = null
    val ops = ArrayList<VectorOp>()
    boxes.forEachIndexed { index, box ->
        var kind = box.kind
        if (kind == AtomKind.Binary && (previous == null || previous == AtomKind.Open ||
                previous == AtomKind.Binary || previous == AtomKind.Relation ||
                index == boxes.lastIndex || boxes[index + 1].kind == AtomKind.Close)) kind = AtomKind.Ordinary
        val gap = when {
            previous == null || previous == AtomKind.Open || kind == AtomKind.Close ||
                previous == AtomKind.Space || kind == AtomKind.Space || kind == AtomKind.Punctuation -> 0f
            kind == AtomKind.Relation || previous == AtomKind.Relation -> .255f
            kind == AtomKind.Binary || previous == AtomKind.Binary -> .19f
            previous == AtomKind.Punctuation || previous == AtomKind.Operator || kind == AtomKind.Operator -> .135f
            else -> 0f
        }
        x += gap * em
        if (box.ops.isNotEmpty()) ops += box.at(x)
        x += box.width
        up = max(up, box.up)
        down = max(down, box.down)
        previous = kind
    }
    return MathBox(x.coerceAtLeast(0f), up, down, ops)
}

internal fun scripted(base: MathBox, sub: MathBox?, sup: MathBox?, stack: Boolean, em: Float): MathBox {
    if (sub == null && sup == null) return base
    val ops = mutableListOf<VectorOp>()
    var up = base.up
    var down = base.down
    val width: Float
    if (stack) {
        width = maxOf(base.width, sub?.width ?: 0f, sup?.width ?: 0f) + .1f * em
        ops += base.at((width - base.width) / 2)
        if (sup != null) {
            val y = -base.up - .08f * em - sup.down
            up = sup.up - y
            ops += sup.at((width - sup.width) / 2, y)
        }
        if (sub != null) {
            val y = base.down + .09f * em + sub.up
            down = y + sub.down
            ops += sub.at((width - sub.width) / 2, y)
        }
    } else {
        val x = base.width + em * .035f
        width = x + max(sup?.width ?: 0f, sub?.width ?: 0f) + .055f * em
        ops += base.at(0f)
        var bottomOfSup = -em * .22f
        if (sup != null) {
            val y = -max(max(.45f * em, base.up - .27f * em), .2f * em + sup.down)
            up = max(up, sup.up - y)
            bottomOfSup = y + sup.down
            ops += sup.at(x, y)
        }
        if (sub != null) {
            val y = maxOf(.26f * em, base.down + .08f * em,
                if (sup != null) bottomOfSup + .11f * em + sub.up else sub.up - .38f * em)
            down = max(down, y + sub.down)
            ops += sub.at(x, y)
        }
    }
    return MathBox(width, up, down, ops, base.kind)
}

internal fun fraction(top: MathBox, bottom: MathBox, em: Float, bar: Boolean = true): MathBox {
    val width = max(top.width, bottom.width) + .33f * em
    val axis = -.245f * em
    val gap = (if (bar) .16f else .07f) * em
    val above = axis - gap - top.down
    val below = axis + gap + bottom.up
    return MathBox(width, top.up - above, below + bottom.down, buildList {
        add(top.at((width - top.width) / 2, above))
        add(bottom.at((width - bottom.width) / 2, below))
        if (bar) add(line(.04f * em, axis, width - .04f * em, axis, stroke = em * .057f))
    })
}

internal fun radical(body: MathBox, root: MathBox?, em: Float): MathBox {
    val leading = max(0f, (root?.width ?: 0f) - .31f * em)
    val ruleY = -max(body.up, em * .66f) - .115f * em
    val bottom = body.down + .055f * em
    val h = bottom - ruleY
    val left = leading + .83f * em
    val width = left + body.width + .09f * em
    val rootY = bottom - .62f * h
    return MathBox(width, max(-ruleY + .045f * em, (root?.up ?: 0f) - rootY), bottom + .025f * em, buildList {
        add(body.at(left))
        if (root != null) add(root.at(0f, rootY))
        add(VectorOp.Path(listOf(
            Point(leading + .04f * em, bottom - .4f * h),
            Point(leading + .18f * em, bottom - .5f * h),
            Point(leading + .4f * em, bottom),
            Point(leading + .73f * em, ruleY), Point(width, ruleY)
        ), width = em * .061f))
        add(line(leading + .205f * em, bottom - .46f * h, leading + .39f * em, bottom - .045f * h,
            stroke = em * .085f))
    })
}

/** Stretch delimiters geometrically, without stretching the text or needing a bundled math font. */
private fun delimiter(value: String, up: Float, down: Float, em: Float): MathBox {
    if (value == "." || value.isEmpty()) return mathSpace(0f)
    val top = -up
    val bottom = down
    val mid = (top + bottom) / 2
    val w = when (value) {
        "|", "‖" -> .31f
        "{", "}" -> .56f
        else -> .42f
    } * em
    val reflected = value in listOf(")", "]", "}", "⟩", "⌉", "⌋", "\\")
    fun x(f: Float) = if (reflected) w * (1 - f) else w * f
    val stroke = em * .061f
    val ops = buildList<VectorOp> {
        when (value) {
            "(", ")" -> add(curve(x(.87f), top, x(.05f), top + (mid - top) * .46f,
                x(.05f), bottom - (bottom - mid) * .46f, x(.87f), bottom, stroke = stroke))
            "{", "}" -> {
                val d = min((bottom - top) / 4, .32f * em)
                add(curve(x(.92f), top, x(.15f), top, x(.89f), mid - d, x(.09f), mid, stroke = stroke))
                add(curve(x(.09f), mid, x(.89f), mid + d, x(.15f), bottom, x(.92f), bottom, stroke = stroke))
            }
            "⟨", "⟩" -> add(VectorOp.Path(listOf(Point(x(.88f), top), Point(x(.18f), mid),
                Point(x(.88f), bottom)), width = stroke))
            "|", "‖" -> {
                val offsets = if (value == "|") listOf(.5f) else listOf(.23f, .77f)
                for (f in offsets) add(line(x(f), top, x(f), bottom, stroke = stroke))
            }
            "/", "\\" -> add(line(x(.9f), top, x(.08f), bottom, stroke = stroke))
            else -> {
                add(line(x(.33f), top, x(.33f), bottom, stroke = stroke))
                if (value != "⌊" && value != "⌋") add(line(x(.33f), top, x(.91f), top, stroke = stroke))
                if (value != "⌈" && value != "⌉") add(line(x(.33f), bottom, x(.91f), bottom, stroke = stroke))
            }
        }
    }
    return MathBox(w, up + stroke, down + stroke, ops)
}

internal fun surrounded(body: MathBox, open: String, close: String, em: Float): MathBox {
    val up = max(.77f * em, body.up + .03f * em)
    val down = max(.22f * em, body.down + .03f * em)
    return mathRow(listOf(delimiter(open, up, down, em), mathSpace(.045f * em), body,
        mathSpace(.045f * em), delimiter(close, up, down, em)), em).copy(kind = AtomKind.Ordinary)
}

internal fun decorated(body: MathBox, name: String, em: Float): MathBox {
    val width = max(.42f * em, body.width)
    val mid = width / 2
    val stroke = .055f * em
    if (name == "boxed" || name == "fbox") {
        val pad = .2f * em
        return MathBox(width + 2 * pad, body.up + pad, body.down + pad, listOf(
            body.at(pad), VectorOp.Rect(Frame(stroke / 2, -body.up - pad + stroke / 2,
                width + 2 * pad - stroke / 2, body.down + pad - stroke / 2), line = Ink.Text, width = stroke)))
    }
    val below = name.startsWith("under")
    val direction = if (below) 1f else -1f
    val y = if (below) body.down + .09f * em else -body.up - .045f * em
    val rise = direction * .17f * em
    val ops = mutableListOf<VectorOp>(body.at((width - body.width) / 2))
    when (name) {
        "hat", "widehat", "check" -> {
            val edge = if (name == "check") y + rise else y
            val apex = if (name == "check") y else y + rise
            ops += VectorOp.Path(listOf(Point(.06f * width, edge), Point(mid, apex),
                Point(.94f * width, edge)), width = stroke)
        }
        "tilde", "widetilde" -> ops += curve(0f, y + .25f * rise, mid * .75f, y + 1.8f * rise,
            mid * 1.25f, y - .65f * rise, width, y + .75f * rise, stroke = stroke)
        "dot", "ddot", "dddot" -> {
            val count = name.length - 2
            for (i in 0 until count) {
                val x = mid + (i - (count - 1) / 2f) * em * .2f
                val center = y + .55f * rise
                val r = .061f * em
                ops += VectorOp.Oval(Frame(x - r, center - r, x + r, center + r), Ink.Text)
            }
        }
        "vec", "overrightarrow", "overleftarrow", "overleftrightarrow" -> {
            val cy = y + rise * .5f
            ops += line(0f, cy, width, cy, stroke = stroke)
            if (name != "overleftarrow") ops += VectorOp.Path(listOf(Point(width - .13f * em, y + rise),
                Point(width, cy), Point(width - .13f * em, y)), width = stroke)
            if (name.contains("left")) ops += VectorOp.Path(listOf(Point(.13f * em, y + rise),
                Point(0f, cy), Point(.13f * em, y)), width = stroke)
        }
        "underbrace", "overbrace" -> {
            ops += curve(0f, y, 0f, y + rise, mid - .16f * em, y, mid, y + rise, stroke = stroke)
            ops += curve(mid, y + rise, mid + .16f * em, y, width, y + rise, width, y, stroke = stroke)
        }
        "cancel" -> ops += line(0f, body.down, width, -body.up, stroke = stroke)
        else -> ops += line(0f, y, width, y, stroke = stroke)
    }
    val extra = (if (name == "cancel") 0f else if (name.endsWith("line") || name == "bar") .15f else .27f) * em
    return MathBox(width, body.up + if (below) 0f else extra, body.down + if (below) extra else 0f,
        ops, limits = if (name.endsWith("brace")) Limits.AboveBelow else Limits.Side)
}

internal fun mathGrid(rows: List<List<MathBox>>, env: String, spec: String, em: Float): MathBox {
    val count = rows.maxOf { it.size }
    val widths = FloatArray(count) { c -> rows.maxOf { it.getOrNull(c)?.width ?: 0f } }
    val aligned = env.startsWith("align") || env == "split" || env.startsWith("eqnarray")
    val gaps = FloatArray((count - 1).coerceAtLeast(0)) { c ->
        when {
            aligned && c % 2 == 0 -> .17f * em
            aligned -> 1.35f * em
            env == "cases" -> 1.1f * em
            else -> .78f * em
        }
    }
    val width = widths.sum() + gaps.sum()
    val heights = rows.map { row ->
        max(.78f * em, row.maxOf { it.up }) to max(.22f * em, row.maxOf { it.down })
    }
    val gap = (if (aligned || env == "cases") .38f else .28f) * em
    val height = heights.fold(0f) { acc, (u, d) -> acc + u + d } + gap * (rows.size - 1)
    val up = height / 2 + .24f * em
    var top = -up
    val ops = ArrayList<VectorOp>()
    rows.forEachIndexed { r, row ->
        var x = 0f
        val (ascent, descent) = heights[r]
        row.forEachIndexed { c, cell ->
            val alignment = when {
                env == "cases" -> 'l'
                aligned -> if (c % 2 == 0) 'r' else 'l'
                else -> spec.getOrNull(c) ?: 'c'
            }
            val free = widths[c] - cell.width
            val start = when (alignment) { 'r' -> free; 'l' -> 0f; else -> free / 2 }
            ops += cell.at(x + start, top + ascent)
            x += widths[c] + gaps.getOrElse(c) { 0f }
        }
        top += ascent + descent + gap
    }
    val body = MathBox(width, up, height - up, ops)
    return when (env) {
        "cases" -> surrounded(body, "{", ".", em)
        "pmatrix" -> surrounded(body, "(", ")", em)
        "bmatrix" -> surrounded(body, "[", "]", em)
        "Bmatrix" -> surrounded(body, "{", "}", em)
        "vmatrix" -> surrounded(body, "|", "|", em)
        "Vmatrix" -> surrounded(body, "‖", "‖", em)
        else -> body
    }
}
