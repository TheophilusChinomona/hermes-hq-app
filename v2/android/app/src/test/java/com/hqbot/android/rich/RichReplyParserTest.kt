package com.hqbot.android.rich

import org.junit.Assert.*
import org.junit.Test

class RichReplyParserTest {
    private fun pieces(text: String): List<ReplyPiece> {
        val plan = ReplyParser.parse(text)
        assertEquals("No dropped or repeated bytes", text, plan.joinToString("") { it.source })
        return plan
    }

    private fun formulas(text: String) = pieces(text).flatMap {
        when (it) {
            is ReplyPiece.Inline -> it.formulas
            is ReplyPiece.Equation -> listOf(it.formula)
            else -> emptyList()
        }
    }

    @Test fun plainMarkdownIsOneExactCallbackIncludingItsOuterWhitespace() {
        for (text in listOf("", "   ", "\n**Notes**\n\n- One  \n- Two \n", " \r\n    indented\r\n\r\n",
            "List | of words\n-- not a rule --\n\$30 and \$45", "```kt\nval x = 2\n```\n\nA paragraph.")) {
            assertEquals(listOf(ReplyPiece.Markdown(text)), pieces(text))
        }
    }

    @Test fun preservesPricesCodeEscapesAndMixedInlineAndDisplayOrder() {
        val text = "Only \$30 or \$45. \$\$–\$\$\$ coffee. `\$a^b\$`\n~~~txt\n\$z^2\$\n~~~\n" +
            "\\(x+1\\) or \$E=mc^2\$, and \$\$\\int_0^1 x\\,dx\$\$.\n\\[\\frac{1}{2}\\]"
        val found = formulas(text)
        assertEquals(listOf("x+1", "E=mc^2", "\\int_0^1 x\\,dx", "\\frac{1}{2}"), found.map { it.tex })
        assertEquals(listOf(false, false, true, true), found.map { it.display })
        assertEquals(1, pieces(text).filterIsInstance<ReplyPiece.Equation>().size)
        for (input in listOf("A \$5 and \$10.", "Near \$\$, then \$\$-\$\$\$.", "Just \$x\$ and \$12.50.",
            "Prices \$\$ – \$\$\$, then \$\$ to \$\$\$.", "https://example.com/\$x_1\$/index",
            "\\\$n^2\$ and \$x^2", "a \$x^2\$5", "\$a^2 \$", "\$a_\nb\$", "Text \$\$\\frac{a}{", "\\(unfinished",
            "\$" + "x".repeat(300) + "^3\$", "See [plan](https://example.com/\$v_2\$).")) {
            assertTrue(input, formulas(input).isEmpty())
        }
    }

    @Test fun everyPartKeepsItsCrlfRangeAndMathStaysInItsSentence() {
        val text = "  First  \r\n\r\nThe result is \$x_2\$.\r\n\r\n" +
            "| Item | Rate |\r\n|:---|---:|\r\n| Plum | 12 |\r\n\r\n" +
            "\\[x^2\\]\r\n\r\n~~~MMD\r\ngraph LR; A-->B\r\n~~~  \r\n\r\nFinal.  "
        val parts = pieces(text)
        val inline = parts.filterIsInstance<ReplyPiece.Inline>().single()
        assertEquals("The result is \$x_2\$.\r\n", inline.source)
        val span = inline.formulas.single()
        assertEquals("\$x_2\$", inline.source.substring(span.start, span.end))
        val content = parts.filterNot { it is ReplyPiece.Markdown }
        assertTrue(content[0] is ReplyPiece.Inline)
        assertTrue(content[1] is ReplyPiece.Grid)
        assertTrue(content[2] is ReplyPiece.Equation)
        assertEquals("graph LR; A-->B", (content[3] as ReplyPiece.Diagram).definition)
        assertTrue(parts.last().source.endsWith("Final.  "))
    }

    @Test fun nestedLiteralsAndIncompleteFencesRemainOrdinaryMarkdown() {
        val inner = "```mermaid\nflowchart TD\nA --> B\n```"
        val table = "| Code | Cost |\n| --- | --- |\n| \$x^2\$ | \$8 |"
        val code = listOf(
            "````md\n$inner\n$table\n````",
            "~~~~~~~\n~~~\n$table\n$inner\n~~~~~~~",
            "  ```example\n```still text\n$table\n  ```",
            "```mermaid\ngraph LR\nA --> B\n$table",
            "~~~unclosed\n$table",
            "> ~~~text\n> \$x^2\$\n> ~~~",
            "- ```md\n  \$x^2\$\n  ```",
            "``one ` and \$a_1\$`` then ```\$z^2\$```",
            "Use ``this example\n$table\nend`` literally.",
            "    \$x^2\$\n    | A | B |\n    |---|---|\n    | C | D |",
        )
        for (source in code) assertEquals(source, listOf(ReplyPiece.Markdown(source)), pieces(source))
        assertEquals(listOf("z^3"), formulas("```inline``` then \$z^3\$").map { it.tex })
        assertEquals(listOf("x_1"), formulas("````\n$inner\n````\n\$x_1\$").map { it.tex })
    }

    @Test fun bareAndIndentedMultilineEnvironmentsAreKeptWhole() {
        val env = "\\begin{align}\n    a &= b \\\\\n    c &= d\n\\end{align}"
        val own = pieces("First:\n\n$env\n\nAfter").filterIsInstance<ReplyPiece.Equation>().single()
        assertEquals(env, own.formula.tex)
        assertTrue(formulas("```\n$env\n```").isEmpty())
        assertTrue(formulas("\\begin{align}x &= 1").isEmpty())
        assertTrue(formulas("\\begin{document}text\\end{document}").isEmpty())
        assertEquals("x + y", formulas("\\[\n    x + y\n\\]").single().tex)
        val nested = "\\begin{matrix}a&\\begin{matrix}b\\end{matrix}\\end{matrix}"
        assertEquals(nested, formulas(nested).single().tex)
    }

    @Test fun singleDollarMathRequiresEvidenceAndDoesNotStripPrivateUseText() {
        val words = "\uE0000\uE001 `\$x_1\$` \\(u\\) and \$x_2\$."
        val inline = pieces(words).single() as ReplyPiece.Inline
        assertEquals(listOf("u", "x_2"), inline.formulas.map { it.tex })
        assertEquals("\uE0000\uE001", inline.source.take(3))
        assertEquals("t^2", formulas("`not closed \$t^2\$").single().tex)
        assertTrue(formulas("\$x\$\n\$2.00\$\n\\\$x_2\$").isEmpty())
    }

    @Test fun invalidOrActiveMermaidUsesOneInertSourceFallback() {
        for (body in listOf("gantt\ntitle A", "graph TD\nA[missing --> B", "flowchart LR\nclick A href \"https://example.com\"",
            "sequenceDiagram\nU->>", "pie\n\"Empty\": 0", "graph TD\n%%{init: {}}%%\nA-->B")) {
            val raw = "```mermaid\n$body\n```\n"
            assertEquals(ReplyPiece.Source(raw, "Mermaid source"), pieces(raw).single())
        }
    }

    @Test fun finiteBudgetsKeepTheRemainderVerbatim() {
        assertEquals(128, formulas("\$x^2\$ ".repeat(160)).size)
        val huge = "x".repeat(ReplyParser.maxLength + 1)
        assertTrue(pieces(huge).single() is ReplyPiece.Source)
        val runs = "\\(".repeat(2_048) + "\\begin{align}".repeat(100)
        assertTrue(formulas(runs).isEmpty())
        val many = "~~~mermaid\npie\n\"Tea\": 1\n~~~\n".repeat(101)
        val parsed = pieces(many)
        assertEquals(96, parsed.filterIsInstance<ReplyPiece.Diagram>().size)
        assertTrue(parsed.last() is ReplyPiece.Source)
    }

    @Test fun sourcePaginationDoesNotSplitEmojiOrCrLfPairs() {
        for (text in listOf("123🚀ABC", "123\r\n456\r\n7", "αβγ🙂x🚀2")) {
            val pages = (0..text.lastIndex / 4).map { sourceChunk(text, it, 4) }
            assertEquals(text, pages.joinToString(""))
            assertTrue(pages.none { it.lastOrNull()?.isHighSurrogate() == true || it.endsWith('\r') })
            assertTrue(pages.none { it.firstOrNull()?.isLowSurrogate() == true })
        }
    }
}
