package com.hqbot.android.projectlook

import org.junit.Assert.*
import org.junit.Test

class ProjectIconStyleTest {
    @Test fun exactSharedCatalogHasNoDuplicateOrFabricatedSymbolIds() {
        assertEquals(listOf("Outline", "Solid", "Ring", "Disc", "Tile", "Letters", "Emoji"),
            ProjectIconStyle.entries.map { it.label })
        assertEquals(listOf(35, 28, 21, 21, 9, 26), projectSymbols.values.map { it.size })
        assertEquals(30, projectEmojis.distinct().size)
        assertEquals("🚀", projectEmojis.first())
        val items = projectSymbols.values.flatten()
        assertEquals(items.size, items.distinctBy { it.id }.size)
        for ((kind, choices) in projectSymbols) for (item in choices) {
            val appearance = ProjectAppearance(symbol = item.id)
            assertEquals(kind, appearance.iconStyle)
            assertEquals(item.label, appearance.summaryLabel)
            assertEquals(appearance, ProjectAppearance.fromJson(appearance.toJson()))
        }
    }

    @Test fun phoneDockSequencePreservesASelectedTileWhenBrowsingRing() {
        val start = AppearanceDraft(ProjectAppearance(color = 6))
        val rocket = start.chooseStyle(ProjectIconStyle.Emoji).chooseEmoji(projectEmojis.first())
        assertEquals("🚀", rocket.look.emoji)
        val tile = rocket.chooseStyle(ProjectIconStyle.Tile)
        assertEquals(rocket.look, tile.look)
        val star = tile.chooseSymbol(findProjectSymbol("star.square.fill")!!)
        val result = star.chooseStyle(ProjectIconStyle.Ring).look
        assertEquals("Star · Teal · Tile", result.accessibleLook)
        assertEquals("star.square.fill", result.symbol)
        assertNull(result.emoji)
        assertFalse(result.toJson().has("style"))
        assertEquals(result, ProjectAppearance.fromJson(result.toJson()))
    }

    @Test fun lettersAreExplicitWireSymbolsIndependentOfRenaming() {
        val letters = AppearanceDraft(ProjectAppearance()).chooseStyle(ProjectIconStyle.Letters)
        assertTrue(letters.look.empty)
        for (letter in 'a'..'z') {
            val id = letter + ".square"
            val selection = letters.chooseSymbol(findProjectSymbol(id)!!)
            assertEquals(id, selection.look.toJson().getString("symbol"))
            assertEquals(letter.uppercase() + " · Letters", selection.look.accessibleLook)
            assertTrue(selection.chooseSymbol(findProjectSymbol(id)!!).look.empty)
        }
    }

    @Test fun selectingOnlyAnEligibleItemReplacesOrClearsTheMark() {
        val initial = ProjectAppearance(color = 9, symbol = "book.fill")
        val draft = AppearanceDraft(initial)
        val browse = draft.chooseStyle(ProjectIconStyle.Emoji)
        assertEquals(initial, browse.chooseStyle(ProjectIconStyle.Solid).look)
        assertEquals(initial, browse.editEmoji("").look)
        assertEquals(ProjectAppearance(color = 9), browse.chooseEmoji("📚").chooseEmoji("📚").look)
        assertTrue(browse.reset().look.empty)
        assertEquals(draft, draft.chooseSymbol(findProjectSymbol("star.square.fill")!!))
        assertEquals(ProjectAppearance(color = 9), draft.chooseSymbol(findProjectSymbol("book.fill")!!).look)
    }

    @Test fun changingColorDoesNotDiscardAnUnknownShapeOrSynthesizeAnAppleIdentifier() {
        val source = ProjectAppearance(symbol = "custom.flower.fill", style = "future")
        val recolored = AppearanceDraft(source).chooseColor(0)
        assertEquals(source.copy(color = 0), recolored.look)
        assertEquals("custom.flower.fill", recolored.chooseStyle(ProjectIconStyle.Tile).look.symbol)
        val framed = AppearanceDraft(ProjectAppearance(symbol = "server.rack")).chooseStyle(ProjectIconStyle.Disc)
        assertEquals("server.rack", framed.look.symbol)
        assertEquals(ProjectIconStyle.Outline, framed.look.iconStyle)
    }
}
