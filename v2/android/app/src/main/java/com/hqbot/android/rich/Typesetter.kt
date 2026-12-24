package com.hqbot.android.rich

import kotlin.math.max

/** Finite, non-expanding TeX grammar. A single unknown or incomplete construct rejects the whole formula. */
internal object Typesetter {
    const val EM = 19f
    const val maxDepth = 24
    const val maxAtoms = 800

    fun set(tex: String, display: Boolean, widths: LetterWidths): VectorScene? {
        if (tex.length !in 1..MAX_TEX || tex.isBlank() || tex.any { it.isISOControl() && !it.isWhitespace() }) return null
        return try {
            Reader(tex, widths).read(display).scene(EM)
        } catch (_: UnsupportedTex) {
            null
        }
    }

    private class UnsupportedTex : RuntimeException(null, null, false, false)
    private fun unsupported(): Nothing = throw UnsupportedTex()
    private data class Style(val size: Float, val display: Boolean, val face: Face? = null) {
        fun small(ratio: Float = .72f) = copy(size = max(EM * .5f, size * ratio), display = false)
    }

    private class Reader(val text: String, val widths: LetterWidths) {
        private var at = 0
        private var depth = 0
        private var atoms = 0

        private fun skip() { while (at < text.length && text[at].isWhitespace()) at++ }
        private fun eat(value: String): Boolean {
            if (!text.startsWith(value, at)) return false
            at += value.length
            return true
        }
        private fun boundary(word: String) = text.startsWith(word, at) && text.getOrNull(at + word.length)?.isLetter() != true
        private fun consume(c: Char) {
            skip()
            if (text.getOrNull(at) != c) unsupported()
            at++
        }
        private fun commandName(): String {
            if (!eat("\\") || at >= text.length) unsupported()
            val start = at
            while (at < text.length && (text[at] in 'a'..'z' || text[at] in 'A'..'Z')) at++
            if (at == start) at++
            if (at - start > 32) unsupported()
            return text.substring(start, at)
        }
        private fun rawGroup(): String {
            consume('{')
            val begin = at
            var balance = 1
            while (at < text.length) {
                when (text[at++]) {
                    '\\' -> if (at < text.length) at++
                    '{' -> if (++balance > maxDepth) unsupported()
                    '}' -> if (--balance == 0) return text.substring(begin, at - 1)
                }
            }
            unsupported()
        }

        fun read(display: Boolean): MathBox {
            val style = Style(EM, display)
            val rows = ArrayList<List<MathBox>>()
            do {
                rows += listOf(sequence(style))
                if (at == text.length) break
                if (!eat("\\\\") || rows.size >= 32) unsupported()
                skip()
            } while (at < text.length)
            return if (rows.size == 1) rows[0][0] else mathGrid(rows, "gathered", "", style.size)
        }

        private fun sequence(initial: Style, bracket: Boolean = false): MathBox {
            var style = initial
            val boxes = ArrayList<MathBox>()
            while (at < text.length) {
                skip()
                if (at >= text.length || text[at] == '}' || text[at] == '&' || (bracket && text[at] == ']') ||
                    text.startsWith("\\\\", at) || boundary("\\end") || boundary("\\right")) break
                if (text[at] == '\\') {
                    when {
                        boundary("\\displaystyle") -> { at += 13; style = style.copy(display = true); continue }
                        boundary("\\textstyle") -> { at += 10; style = style.copy(display = false); continue }
                        boundary("\\scriptstyle") -> { at += 12; style = style.small(); continue }
                        boundary("\\scriptscriptstyle") -> { at += 18; style = style.small(.5f); continue }
                    }
                }
                val base = atom(style)
                var sub: MathBox? = null
                var sup: MathBox? = null
                var stack = base.limits == Limits.AboveBelow || (base.limits == Limits.Display && style.display)
                while (at < text.length) {
                    skip()
                    when {
                        eat("^") -> { if (sup != null) unsupported(); sup = argument(style.small()) }
                        eat("_") -> { if (sub != null) unsupported(); sub = argument(style.small()) }
                        eat("'") -> {
                            if (sup != null) unsupported()
                            val start = at - 1
                            while (eat("'")) { if (at - start > 4) unsupported() }
                            sup = letters("′".repeat(at - start), style.small(), Face.Serif)
                        }
                        boundary("\\limits") -> { at += 7; stack = true }
                        boundary("\\nolimits") -> { at += 9; stack = false }
                        else -> break
                    }
                }
                boxes += scripted(base, sub, sup, stack, style.size)
            }
            return mathRow(boxes, style.size)
        }

        private fun argument(style: Style): MathBox {
            skip()
            if (at >= text.length || text[at] in "}^_&") unsupported()
            return atom(style)
        }
        private fun required(style: Style): MathBox = argument(style).also {
            if (it.ops.isEmpty()) unsupported()
        }

        private fun atom(style: Style): MathBox {
            if (++depth > maxDepth || ++atoms > maxAtoms || at >= text.length) unsupported()
            val c = text[at]
            val result = when (c) {
                '{' -> {
                    at++
                    val body = sequence(style)
                    consume('}')
                    body
                }
                '\\' -> command(commandName(), style)
                '^', '_', '}', '&', '$', '%', '#' -> unsupported()
                '~' -> { at++; mathSpace(.33f * style.size) }
                else -> {
                    val code = Character.codePointAt(text, at)
                    at += Character.charCount(code)
                    val value = when (c) {
                        '-' -> "−"
                        '*' -> "∗"
                        else -> String(Character.toChars(code))
                    }
                    symbol(value, style)
                }
            }
            depth--
            return result
        }

        private fun letters(
            value: String, style: Style, face: Face, kind: AtomKind = AtomKind.Ordinary,
            limits: Limits = Limits.Side, scale: Float = 1f,
        ): MathBox {
            if (value.isEmpty()) return mathSpace(0f)
            val displayed = styledLetter(value, face)
            val size = style.size * scale
            val italicPad = if (face == Face.Variable || face == Face.BoldVariable || face == Face.Script) .055f * size else 0f
            val width = widths.width(displayed, size, face) + italicPad
            val shift = .245f * (size - style.size)
            return MathBox(width, .8f * size - shift, .235f * size + shift,
                listOf(VectorOp.Letters(displayed, 0f, shift, size, face)), kind, limits)
        }
        private fun symbol(value: String, style: Style): MathBox {
            val kind = atomKind(value)
            val c = value.singleOrNull()
            if (c != null && c in largeOperators) {
                val integral = c in "∫∬∭∮"
                return letters(value, style, Face.Serif, kind,
                    if (integral) Limits.Side else Limits.Display,
                    if (style.display) (if (integral) 1.75f else 1.48f) else 1.15f)
            }
            val font = style.face ?: if (c != null && (c in 'a'..'z' || c in 'A'..'Z' || c in 'α'..'ω' || c in "ϵϑϰϖϱϕℓ")) Face.Variable else Face.Serif
            return letters(value, style, font, kind)
        }

        private fun delimiter(): String {
            skip()
            if (at >= text.length) unsupported()
            val token = if (text[at] == '\\') texSymbols[commandName()] ?: unsupported() else text[at++].toString()
            if (token !in texDelimiters) unsupported()
            return token
        }

        private fun textGroup(): String {
            val body = rawGroup()
            val out = StringBuilder()
            var i = 0
            while (i < body.length) {
                val c = body[i++]
                if (c == '\\') {
                    val escaped = body.getOrNull(i++) ?: unsupported()
                    if (escaped !in "{}%$&#_\\ ") unsupported()
                    out.append(escaped)
                } else if (c != '{' && c != '}') out.append(if (c.isWhitespace() || c == '~') ' ' else c)
            }
            return out.toString()
        }

        private fun command(name: String, style: Style): MathBox {
            val em = style.size
            texSymbols[name]?.let { return symbol(it, style) }
            if (name in uprightNames) {
                return letters(if (name == "bmod") "mod" else name, style, Face.Serif, AtomKind.Operator,
                    if (name in limitNames) Limits.Display else Limits.Side)
            }
            if (name in texAccents) return decorated(required(style), name, em)
            return when (name) {
                "frac", "tfrac", "dfrac", "cfrac", "binom", "dbinom", "tbinom" -> {
                    val binomial = name.endsWith("binom")
                    val large = name.startsWith('d') || name == "cfrac" || (!name.startsWith('t') && style.display)
                    val part = style.small(if (large) .97f else .81f)
                    val box = fraction(required(part), required(part), em, !binomial)
                    if (binomial) surrounded(box, "(", ")", em) else box
                }
                "sqrt" -> {
                    skip()
                    val degree = if (eat("[")) {
                        val root = sequence(style.small(.58f), bracket = true)
                        consume(']')
                        if (root.ops.isEmpty()) unsupported()
                        root
                    } else null
                    radical(required(style), degree, em)
                }
                "left" -> {
                    val left = delimiter()
                    val body = sequence(style)
                    if (!eat("\\right")) unsupported()
                    surrounded(body, left, delimiter(), em)
                }
                "middle" -> symbol(delimiter(), style)
                "big", "bigl", "bigr", "Big", "Bigl", "Bigr", "bigg", "biggl", "biggr", "Bigg", "Biggl", "Biggr" -> {
                    val size = if ("gg" in name) 1.8f else 1.24f
                    letters(delimiter(), style, Face.Serif, scale = if (name.first() == 'B') size + .28f else size)
                }
                "begin" -> environment(rawGroup(), style)
                "operatorname" -> {
                    val stack = eat("*")
                    letters(textGroup(), style, Face.Serif, AtomKind.Operator, if (stack) Limits.Display else Limits.Side)
                }
                "text", "textrm", "mbox", "textnormal", "textit", "textbf", "texttt", "textsf" -> {
                    val face = when (name) {
                        "textit" -> Face.Variable
                        "textbf" -> Face.BoldSerif
                        "texttt" -> Face.Mono
                        "textsf" -> Face.Body
                        else -> Face.Serif
                    }
                    letters(textGroup(), style, face)
                }
                "mathrm", "mathnormal", "mathbf", "boldsymbol", "bm", "mathit", "mathsf", "mathtt",
                "mathcal", "mathscr", "mathbb", "mathfrak" -> {
                    val face = when (name) {
                        "mathnormal" -> null
                        "mathbf" -> Face.BoldSerif
                        "boldsymbol", "bm" -> Face.BoldVariable
                        "mathit" -> Face.Variable
                        "mathsf" -> Face.Body
                        "mathtt" -> Face.Mono
                        "mathcal", "mathscr" -> Face.Script
                        "mathbb" -> Face.DoubleStruck
                        "mathfrak" -> Face.Fraktur
                        else -> Face.Serif
                    }
                    argument(style.copy(face = face))
                }
                "overset", "stackrel", "underset" -> {
                    val mark = required(style.small())
                    val body = required(style)
                    if (name == "underset") scripted(body, mark, null, true, em)
                    else scripted(body, null, mark, true, em)
                }
                "pmod", "pod" -> {
                    val value = required(style)
                    val inside = if (name == "pmod") mathRow(listOf(letters("mod ", style, Face.Serif), value), em) else value
                    mathRow(listOf(mathSpace(.6f * em), surrounded(inside, "(", ")", em)), em)
                }
                "tag" -> {
                    val plain = eat("*")
                    val tag = textGroup()
                    mathRow(listOf(mathSpace(em), letters(if (plain) tag else "($tag)", style, Face.Serif)), em)
                }
                "label" -> { rawGroup(); mathSpace(0f) }
                "notag", "nonumber" -> mathSpace(0f)
                "quad" -> mathSpace(em)
                "qquad" -> mathSpace(2 * em)
                "enspace", "enskip" -> mathSpace(.5f * em)
                " ", "space" -> mathSpace(.33f * em)
                ",", "thinspace" -> mathSpace(.167f * em)
                ":", "medspace" -> mathSpace(.22f * em)
                ";", "thickspace" -> mathSpace(.28f * em)
                "!", "negthinspace" -> mathSpace(-.13f * em)
                else -> unsupported()
            }
        }

        private fun environment(env: String, original: Style): MathBox {
            if (env !in mathEnvironments) unsupported()
            val style = when {
                env == "smallmatrix" -> original.small(.82f)
                env.contains("matrix") || env == "array" || env == "cases" -> original.copy(display = false)
                else -> original.copy(display = true)
            }
            val spec = when (env) {
                "array" -> rawGroup().filterNot { it.isWhitespace() }.also {
                    if (it.length !in 1..24 || it.any { c -> c !in "lcr" }) unsupported()
                }
                "alignedat", "alignat", "alignat*" -> {
                    val pairs = rawGroup().trim().toIntOrNull() ?: unsupported()
                    if (pairs !in 1..12) unsupported()
                    "rl".repeat(pairs)
                }
                else -> ""
            }
            val rows = ArrayList<List<MathBox>>()
            var row = ArrayList<MathBox>()
            var count = 0
            while (true) {
                skip()
                if (boundary("\\end")) {
                    if (row.isNotEmpty()) {
                        row += mathSpace(0f)
                        rows += row
                    }
                    if (rows.isEmpty()) unsupported()
                    at += 4
                    if (rawGroup() != env) unsupported()
                    break
                }
                if (at >= text.length || ++count > 192 || rows.size >= 32 || row.size >= 24) unsupported()
                row += sequence(style)
                when {
                    eat("&") -> continue
                    eat("\\\\") -> { rows += row; row = ArrayList() }
                    boundary("\\end") -> { rows += row; row = ArrayList() }
                    else -> unsupported()
                }
            }
            if (rows.all { cells -> cells.all { it.ops.isEmpty() } } ||
                (spec.isNotEmpty() && rows.any { it.size > spec.length })) unsupported()
            return mathGrid(rows, env, spec, style.size)
        }
    }
}
