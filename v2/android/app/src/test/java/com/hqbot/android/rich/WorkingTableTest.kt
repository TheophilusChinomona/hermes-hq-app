package com.hqbot.android.rich

import org.junit.Assert.*
import org.junit.Test

class WorkingTableTest {
    private val sample = "| Project | Units | Status |\n| --- | ---: | --- |\n" +
        "| Ember | 12 | Ready |\n| Lilac | 2 | New |\n| Fern | 4 | Ready |"

    private fun table(markdown: String = sample) = ReplyParser.parse(markdown)
        .filterIsInstance<ReplyPiece.Grid>().single().table

    @Test fun cellsIncludeOnlyVisibleWordsAndKeepTheirFormattingAndMath() {
        val source = "## Plan variants\n\n| Item | Cost | Code | Notes |\n| --- | ---: | :---: | :--- |\n" +
            "| [**Quartz**](https://example.com/hidden(path)) | \$5 | `a|b` | one\\|two |\n" +
            "| _Moss_ | 14.3% (9 booked) | `a\\|b` | \$x_i\$ |\n" +
            "| ~~Old~~ | — | `ref` |"
        val t = table(source)
        assertEquals("Plan variants", t.caption)
        assertEquals(listOf("Quartz", "\$5", "a|b", "one|two"), t.rows[0].map { it.words })
        assertEquals(setOf(CellMark.Link, CellMark.Bold), t.rows[0][0].runs.map { it.mark }.toSet())
        assertEquals(CellMark.Code, t.rows[1][2].runs.single().mark)
        assertEquals("a|b", t.rows[1][2].words)
        assertEquals("x_i", t.rows[1][3].formulas.single().tex)
        assertEquals("", t.rows.last().last().words)
        assertEquals(listOf(false, true, false, false), t.numeric)
        assertEquals(listOf(CellAlignment.Natural, CellAlignment.Right, CellAlignment.Center, CellAlignment.Left), t.alignments)
        assertEquals("3 trials", table("2. **3 trials**:\n\n$sample").caption)
        assertNull(table("An ordinary sentence.\n\n$sample").caption)
    }

    @Test fun noOuterPipesAndRaggedRowsAreSupportedButExtraDataIsNeverTruncated() {
        val t = table("Item | Count | Note\n:--- | --- | ---\nA | 12\nB | 24 | Good")
        assertEquals(listOf("A", "12", ""), t.rows.first().map { it.words })
        assertEquals(CellAlignment.Right, t.alignment(1))
        assertTrue(ReplyParser.parse("| a | b |\n|---|---|\n| 1 | 2 | 3 |").single() is ReplyPiece.Source)
        assertTrue(ReplyParser.parse("| a | b |\n|---|--x|\n| 1 | 2 |").single() is ReplyPiece.Markdown)
        assertTrue(ReplyParser.parse("| a | b |\n|---|---|---|\n| 1 | 2 |").single() is ReplyPiece.Markdown)
        assertEquals(1, table("| a |\n|:-:|\n| b |").rows.size)
    }

    @Test fun amountParsingDistinguishesUnitsNotesDatesAndWords() {
        val amounts = mapOf("20.7%" to 20.7, "\$1,234" to 1234.0, "−3" to -3.0, "-\$5" to -5.0,
            "¥-8.4" to -8.4, "1.2M" to 1_200_000.0, "900k" to 900_000.0, "1bn" to 1e9,
            "14.3% (9 booked)" to 14.3, ".5" to .5, "3 Bedrooms" to 3.0, "2 MB" to 2.0)
        for ((text, value) in amounts) assertEquals(text, value, checkNotNull(leadingNumber(text)).value, .000001)
        for (text in listOf("Q3", "", "Amber", "--5", ".", "9".repeat(400))) assertNull(text, leadingNumber(text))
        for (text in listOf("14.3% (9 booked)", "3x", "10 GB", "€12.50", ".5")) {
            assertTrue(text, leadingNumber(text)?.wholeCell == true)
        }
        for (text in listOf("14.3% (9 booked) or so", "2030-08-30", "5 seats", "v2", "3 Bedrooms")) {
            assertFalse(text, leadingNumber(text)?.wholeCell == true)
        }
    }

    @Test fun stableThreeStateSortAndKeyboardTrackTheOriginalRow() {
        val t = table()
        val start = TableQuery(t.columns)
        val up = start.cycle(1)
        val down = up.cycle(1)
        val asc = TableView(t, up)
        val cell = TableAddress(0, 1)
        assertEquals(listOf(1, 2, 0), asc.rows)
        assertEquals(listOf(0, 2, 1), TableView(t, down).rows)
        assertEquals(listOf(0, 1, 2), TableView(t, down.cycle(1)).rows)
        assertEquals(cell, asc.visible(cell))
        assertEquals(TableAddress(2, 1), asc.move(cell, GridMove.UP))
        assertEquals(TableAddress(null, 1), asc.move(cell, GridMove.PAGE_UP))
        assertEquals(TableAddress(1, 1), asc.move(TableAddress(null, 1), GridMove.DOWN))
        assertEquals(TableAddress(0, 2), asc.move(cell, GridMove.END))
        assertEquals(TableAddress(null, 0), asc.move(cell, GridMove.FIRST))
        assertEquals(TableAddress(0, 2), asc.move(cell, GridMove.LAST))
        assertEquals(TableAddress(0, 0), asc.move(cell, GridMove.HOME))
    }

    @Test fun mixedNumericSortKeepsWordsAndBlanksLastInBothDirections() {
        val t = table("Item | Value\n---|---\nItem 10 | 1.2M\nItem 2 | 900k\nItem 1 | unknown\n" +
            "Item 5 | 2\nItem 4 | —\nItem 9 | 2\nItem 3 | —")
        assertEquals(listOf(3, 5, 1, 0, 2, 4, 6), t.ordered(TableSort(1)))
        assertEquals(listOf(0, 1, 3, 5, 2, 4, 6), t.ordered(TableSort(1, false)))
        assertEquals(listOf(2, 1, 6, 4, 3, 5, 0), t.ordered(TableSort(0)))
    }

    @Test fun columnFiltersComposeWithGlobalSearchAndHideHiddenCells() {
        val t = table()
        val base = TableQuery(t.columns).cycle(1).withFilter(2, "READy")
        assertEquals(listOf(2, 0), TableView(t, base).rows)
        val scoped = TableView(t, base.copy(search = "  emB  "))
        assertEquals(listOf(0), scoped.rows)
        assertNull(scoped.visible(TableAddress(2, 0)))
        val hidden = base.toggleColumn(2)
        assertTrue(hidden.filters.isEmpty())
        assertTrue(TableView(t, hidden.copy(search = "Ready")).rows.isEmpty())
        assertEquals(listOf(0, 1), hidden.columns)
        assertEquals(listOf(0, 1, 2), hidden.toggleColumn(2).columns)
        assertNull(hidden.toggleColumn(1).sort)
        assertEquals(listOf(0), hidden.toggleColumn(1).toggleColumn(0).columns)
        val empty = TableView(t, base.copy(search = "none"))
        assertNull(empty.move(TableAddress(1, 0), GridMove.DOWN))
        assertEquals(TableAddress(null, 0), empty.move(TableAddress(null, 0), GridMove.DOWN))
        assertTrue(TableReview(empty, null, emptySet()).scopes.isEmpty())
    }

    @Test fun reviewUsesOnlySortedFilteredRowsAndExplicitScope() {
        val t = table()
        val up = TableQuery(t.columns).cycle(1)
        val address = TableAddress(0, 1)
        val column = TableReview(TableView(t, up), address, emptySet())
        assertEquals("Units\n2\n4\n12", column.render(CopyScope.Column, TableFormat.TSV))
        val narrowed = TableView(t, up.toggleColumn(2))
        val checked = TableReview(narrowed, address, setOf(0, 2))
        assertEquals("Project\tUnits\nFern\t4\nEmber\t12", checked.render(CopyScope.Checked, TableFormat.TSV))
        assertEquals("Units\n4\n12", checked.render(CopyScope.Column, TableFormat.TSV))
        assertNull(checked.render(CopyScope.Shown, TableFormat.TSV))
        assertEquals("12", checked.render(CopyScope.Cell, TableFormat.TSV))
        assertEquals("12", checked.render(CopyScope.Cell, TableFormat.Markdown))
        assertEquals("| Ember | 12 |", checked.render(CopyScope.Row, TableFormat.Markdown))
        assertEquals("Ember,12", checked.render(CopyScope.Row, TableFormat.CSV))
        val view = TableView(t, TableQuery(t.columns, search = "Ready"))
        val shown = TableReview(view, address, emptySet())
        assertEquals("Project\tUnits\tStatus\nEmber\t12\tReady\nFern\t4\tReady", shown.render(CopyScope.Shown, TableFormat.TSV))
        assertEquals("Ember\t12\tReady", shown.render(CopyScope.Row, TableFormat.TSV))
        val inaccessible = TableReview(view, TableAddress(1, 1), setOf(1))
        assertTrue(inaccessible.scopes.isEmpty())
        assertNull(inaccessible.render(CopyScope.Checked, TableFormat.TSV))
        assertNull(TableReview(view, TableAddress(1, 1), emptySet()).render(CopyScope.Cell, TableFormat.TSV))
        assertTrue(TableReview(view, TableAddress(1, 1), emptySet()).scopes.isEmpty())
        assertNull(TableReview(narrowed, TableAddress(1, 2), emptySet()).render(CopyScope.Column, TableFormat.TSV))
        assertTrue(TableReview(narrowed, TableAddress(1, 2), emptySet()).scopes.isEmpty())
    }

    @Test fun safeCsvAndMarkdownPreserveDisplayedContent() {
        val t = table("| Item | Note |\n| :---: | ---: |\n| Tea, green | said \"hi\" |\n| a\\|b | =2+3 |")
        val selection = TableReview(TableView(t, TableQuery(t.columns)), null, emptySet())
        assertEquals("Item,Note\n\"Tea, green\",\"said \"\"hi\"\"\"\na|b,'=2+3", selection.render(CopyScope.Shown, TableFormat.CSV))
        assertEquals("| Item | Note |\n| :---: | ---: |\n| Tea, green | said \"hi\" |\n| a\\|b | =2+3 |",
            selection.render(CopyScope.Shown, TableFormat.Markdown))
        assertEquals("Milk fresh", spreadsheetCell("Milk\t\r\nfresh"))
        for (untrusted in listOf("=2+3", "+SUM(A1)", "-CMD", "@data", "\uFEFF=1", "\u200B+query", "＝1", "\t =1")) {
            assertTrue(untrusted, spreadsheetCell(untrusted).startsWith("'"))
        }
        for (number in listOf("-12", "+13.2", "-1,500")) assertEquals(number, spreadsheetCell(number))
    }

    @Test fun resizingNeverHidesTheLastColumnAndLargeTablesKeepAllRows() {
        assertEquals(listOf(100, 300), fitColumns(listOf(50, 150), listOf(20, 20), 400))
        val fit = fitColumns(listOf(200, 100, 300), listOf(50, 100, 100), 400)
        assertEquals(400, fit.sum())
        assertEquals(100, fit[1])
        assertEquals(listOf(150, 200), fitColumns(listOf(200, 300), listOf(150, 200), 300))
        val t = table("Item|Number\n---|---\n" + (1..240).joinToString("\n") { "Row $it|$it" })
        val view = TableView(t, TableQuery(t.columns, search = "Row 173", sort = TableSort(1, false)))
        assertEquals(listOf(172), view.rows)
        assertEquals("Item\tNumber\nRow 173\t173", TableReview(view, null, emptySet()).render(CopyScope.Shown, TableFormat.TSV))
        val over = "| A | B |\n|---|---|\n" + "| 1 | 2 |\n".repeat(2_001)
        assertEquals(over, (ReplyParser.parse(over).single() as ReplyPiece.Source).source)
    }

    @Test fun questionsAreBoundedAndIncludeOnlyReviewedWords() {
        assertNull(questionDraft("  ", "Facts"))
        assertNull(questionDraft("Why?", ""))
        assertNull(questionDraft("Why?", "x".repeat(12_001)))
        assertNull(questionDraft("y".repeat(2_001), "Facts"))
        assertEquals("Why?\n\n> Units\n> 4\n> 12", questionDraft(" Why? ", "Units\n4\n12"))
    }

    @Test fun searchTreatsRepeatedPrefixesAndSpecialCharactersLiterally() {
        assertEquals(4, TableNeedle("aBAc").find("ababaBaC"))
        assertEquals(4, TableNeedle(".*").find("seed.*spec"))
        assertEquals(-1, TableNeedle("a".repeat(159) + "b").find("A".repeat(4_096)))
        assertEquals(4, TableNeedle("Seed").find("seedSEED", 4))
        assertEquals(0, TableNeedle(" ").find("plum"))
    }
}
