package com.hqbot.android.rich

import org.junit.Assert.*
import org.junit.Test

internal val fixtureWidths = LetterWidths { text, size, _ -> text.codePointCount(0, text.length) * size * .56f }

class MathTypesetterTest {
    private fun layout(text: String, block: Boolean = true): VectorScene {
        val scene = checkNotNull(Typesetter.set(text, block, fixtureWidths)) { "Could not typeset $text" }
        assertTrue(scene.width > 0f && scene.width.isFinite())
        assertTrue(scene.height > 0f && scene.height.isFinite())
        assertTrue(scene.baseline in 0f..scene.height)
        return scene
    }

    private fun VectorScene.words(): List<VectorOp.Letters> {
        val result = ArrayList<VectorOp.Letters>()
        fun visit(children: List<VectorOp>, x: Float, y: Float) {
            for (op in children) when (op) {
                is VectorOp.Group -> visit(op.children, x + op.dx, y + op.dy)
                is VectorOp.Letters -> result += op.copy(x = x + op.x, baseline = y + op.baseline)
                else -> Unit
            }
        }
        visit(ops, 0f, 0f)
        return result
    }
    private fun VectorScene.paths(): List<VectorOp.Path> {
        val result = ArrayList<VectorOp.Path>()
        fun visit(children: List<VectorOp>) {
            for (op in children) when (op) {
                is VectorOp.Group -> visit(op.children)
                is VectorOp.Path -> result += op
                else -> Unit
            }
        }
        visit(ops)
        return result
    }

    @Test fun inlineVariablesScriptsUprightNamesAndOperatorsHaveRealBaselines() {
        val scene = layout("x_i^2 = \\sin t", false)
        val words = scene.words().associateBy { it.text }
        val x = words.getValue("x")
        val sup = words.getValue("2")
        val sub = words.getValue("i")
        assertEquals(Face.Variable, x.face)
        assertEquals(Face.Serif, words.getValue("sin").face)
        assertTrue(sub.x > x.x && sup.x > x.x)
        assertTrue(sub.baseline > x.baseline && sup.baseline < x.baseline)
        assertTrue(sup.size < x.size && sub.size < x.size)
        assertEquals(scene.baseline, x.baseline, .001f)
    }

    @Test fun fractionRadicalAndLargeOperatorsUseStackedGeometry() {
        val fraction = layout("\\frac{1}{2}")
        val digit = fraction.words().associateBy { it.text }
        assertTrue(digit.getValue("1").baseline < fraction.baseline)
        assertTrue(digit.getValue("2").baseline > fraction.baseline)
        assertEquals(digit.getValue("1").x, digit.getValue("2").x, .01f)
        assertTrue(fraction.paths().any { it.points.size == 2 && it.points.first().y == it.points.last().y })
        val root = layout("\\sqrt[3]{\\frac{a}{b}}")
        assertTrue(root.paths().any { it.points.size >= 5 })
        assertTrue(root.height > fraction.height)
        val sum = layout("\\sum_{i=1}^{n}").words().associateBy { it.text }
        assertTrue(sum.getValue("n").baseline < sum.getValue("∑").baseline)
        assertTrue(sum.getValue("i").baseline > sum.getValue("∑").baseline)
        assertTrue(sum.getValue("∑").size > sum.getValue("i").size)
    }

    @Test fun alignmentAndCasesShareColumnsAndStretchDelimiters() {
        val aligned = layout("\\begin{aligned} a &= 3 \\\\ xy &= 4 \\end{aligned}")
        val equals = aligned.words().filter { it.text == "=" }
        assertEquals(2, equals.size)
        assertEquals(equals[0].x, equals[1].x, .01f)
        assertTrue(equals[0].baseline < equals[1].baseline)
        val matrix = layout("\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}")
        val cells = matrix.words().associateBy { it.text }
        assertEquals(cells.getValue("a").x, cells.getValue("c").x, .01f)
        assertEquals(cells.getValue("a").baseline, cells.getValue("b").baseline, .01f)
        assertTrue(matrix.paths().count { it.cubic } >= 2)
        val cases = layout("g(t)=\\begin{cases} t^2 & \\text{if } t \\ge 0 \\\\ -t & \\text{otherwise} \\end{cases}")
        assertTrue(cases.paths().any { it.cubic })
        assertTrue(cases.words().any { it.text == "otherwise" })
    }

    @Test fun commonNativeFormulaFamiliesProduceInk() {
        val samples = listOf(
            "E=mc^2",
            "x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}",
            "\\lVert\\vec{v}\\rVert=\\sqrt{\\sum_{i=1}^n v_i^2}",
            "\\vec{v}\\in\\mathbb{R}^n",
            "\\sum_{i=1}^{n} i=\\frac{n(n+1)}{2}\\qquad\\int_0^\\infty e^{-x^2}\\,dx=\\frac{\\sqrt\\pi}{2}",
            "\\begin{aligned}(a+b)^2 &=(a+b)(a+b) \\\\ &=a^2+2ab+b^2\\end{aligned}",
            "\\begin{align}\\nabla\\cdot\\mathbf{E}&=\\frac{\\rho}{\\varepsilon_0} \\\\ \\nabla\\times\\mathbf{B}&=\\mu_0\\mathbf{J}\\end{align}",
            "\\begin{align*}a&=b\\tag{1} \\\\ c&=d\\label{eq:q}\\end{align*}",
            "\\begin{equation}\\dfrac{\\partial u}{\\partial t}=\\alpha\\nabla^2u\\end{equation}",
            "\\lim_{x\\to 0}\\frac{\\sin x}{x}=1",
            "\\left(\\frac{a}{b}\\right)^n\\cdot\\binom{n}{k}",
            "\\mathcal{L}=\\operatorname{argmin}_\\theta\\mathbb{E}[\\ell(\\theta)]",
            "\\hat{y}=\\sigma(\\mathbf{W}\\mathbf{x}+\\mathbf{b})",
            "P(A\\mid B)=\\frac{P(B\\mid A)\\,P(A)}{P(B)}",
            "\\overline{z}\\cdot\\underbrace{a+b}_{c}\\to\\infty",
            "\\boxed{x=1}\\quad\\text{and}\\quad\\boldsymbol{\\beta}\\neq\\emptyset",
            "\\begin{gather}a=b \\\\ c=d\\end{gather}",
            "\\begin{array}{cc}a&b\\\\c&d\\end{array}",
            "a\\equiv b\\pmod{n},\\quad\\mathrm{d}x,\\quad x\\mapsto x^2,\\quad\\forall\\epsilon>0\\ \\exists\\delta",
            "\\begin{Bmatrix}1\\\\2\\end{Bmatrix}\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}",
            "\\begin{bmatrix}1&0\\\\0&1\\end{bmatrix}\\begin{Vmatrix}x\\\\y\\end{Vmatrix}",
            "e^{i\\pi}+1=0", "\\frac12", "\\sqrt[3]{a^2+b^2}", "\\overset{!}{=}\\quad\\ddot{y}+\\dot{x}",
        )
        for (tex in samples) assertTrue(tex, layout(tex).words().isNotEmpty())
        assertEquals("ℝ", layout("\\mathbb{R}").words().single().text)
        assertEquals("ℒ", layout("\\mathcal{L}").words().single().text)
    }

    @Test fun incompleteUnsafeUnknownAndOversizedSyntaxFallsBackAsOneUnit() {
        for (tex in listOf("", "  ", "{}", "\\frac{a}", "x^^2", "x_{a", "x}", "^2", "\\sqrt[]{}", "\\left(x",
            "\\left(x\\right", "\\notacommand{x}", "x+\\href{https://example.com}{y}", "\\input{a}",
            "\\newcommand{\\bad}{x}\\bad", "\\includegraphics{image}", "\\text{\\unsupported}",
            "\\begin{aligned}x&=0\\end{align}", "\\begin{unknown}1\\end{unknown}", "\\begin{matrix}x&",
            "\\begin{array}{lr}a&b&c\\end{array}", "\\begin{matrix}" + "x&".repeat(25) + "y\\end{matrix}",
            "{".repeat(30) + "x" + "}".repeat(30), "\\sqrt".repeat(30) + "x",
            "a".repeat(Typesetter.maxAtoms + 1), "a".repeat(MAX_TEX + 1))) {
            assertNull(tex.take(50), Typesetter.set(tex, true, fixtureWidths))
        }
    }
}
