package com.hqbot.android

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class TerminalPreferencesTest {
    private val owner = Account("fictional-key", "Studio", "https://studio.invalid", Engine.HERMES, "maple")
    private val home = owner.terminalOwner()
    private val first = "a".repeat(32)
    private val second = "b".repeat(32)
    private val tabs = TerminalBook.enable(home, listOf(first, second))

    @Test fun permissionIsScopedToTheAccountComputerAndUser() {
        val prefs = obj(TERMINAL_PREFS to tabs.json())
        assertEquals(tabs, TerminalBook.read(prefs, owner.copy(name = "Renamed").terminalOwner()))
        for (other in listOf(owner.copy(key = "second"), owner.copy(base = "https://other.invalid"),
            owner.copy(engine = Engine.OPENCLAW), owner.copy(signIn = "ivy"))) {
            assertNull(TerminalBook.read(prefs, other.terminalOwner()))
        }
        assertFalse(prefs.toString().contains("studio.invalid"))
        assertFalse(prefs.toString().contains("maple"))
        for (category in SharedDoc.entries) {
            assertFalse(TERMINAL_PREFS in category.localKeys)
            assertFalse(category.project(prefs).toString().contains(home))
        }
    }

    @Test fun shellHistoryAloneNeverGrantsPermission() {
        assertNull(TerminalBook.read(obj("terminalTabs" to JSONArray(listOf(first))), home))
        assertNull(TerminalBook.read(obj(TERMINAL_PREFS to tabs.json().put("allowed", "true")), home))
        assertNull(TerminalBook.read(obj(TERMINAL_PREFS to tabs.json().put("allowed", false)), home))
    }

    @Test fun restoresOnlyNamesSizeTabsAndTheSelectedShell() {
        val configured = tabs.choose(second).options("  Poster proofs  ", 16)
        val restored = requireNotNull(TerminalBook.read(obj(TERMINAL_PREFS to configured.json()), home))
        assertEquals(configured, restored)
        assertEquals("Poster proofs", restored.tabs[1].name)
        assertEquals("Shell 1", restored.tabs.first().title(0))
        assertEquals(16, restored.size)
        assertEquals(first, restored.remove().selected)
        assertEquals(second, restored.choose(first).remove().selected)
        assertTrue(restored.remove().remove().selected.isEmpty())
    }

    @Test fun malformedOrExcessShellMetadataIsIgnored() {
        val book = TerminalBook.enable(home, listOf("bad", first, first, second, ""))
        assertEquals(tabs, book)
        val corrupted = tabs.json().put("size", 100).put("selected", "foreign")
        corrupted.getJSONArray("tabs").getJSONObject(0).put("title", "Bad\nheading")
        val read = requireNotNull(TerminalBook.read(obj(TERMINAL_PREFS to corrupted), home))
        assertEquals(32, read.size)
        assertEquals("", read.tabs[0].name)
        assertEquals(first, read.selected)
        assertEquals(tabs, tabs.options("a".repeat(49), 14))
        assertEquals(tabs, tabs.options("Day", 33))
        assertEquals(tabs, tabs.choose("not-a-tab"))
        var grown = tabs
        repeat(15) { grown = grown.add() }
        assertEquals(8, grown.tabs.size)
        assertEquals(grown.tabs.last().id, grown.selected)
    }

    @Test fun returnNormalizationNeverAddsATrailingLineTwice() {
        val text = requireNotNull(terminalInput("Blue\r\nGreen\r"))
        val lines = TerminalLines(text, true, 1)
        assertEquals("Blue\nGreen\n", text)
        assertEquals(2, lines.count)
        assertEquals("Blue\rGreen\r", lines.bytes)
        assertTrue(lines.sendsReturn)
        assertTrue(lines.copy(enter = false).sendsReturn)
        assertEquals("Blue\rGreen", lines.copy(text = text.trimEnd(), enter = false).bytes)
        assertFalse(lines.copy(text = text.trimEnd(), enter = false).sendsReturn)
    }

    @Test fun changedInputOrConnectionNeedsNewReview() {
        val input = "Maple\nIvy"
        val pending = TerminalLines(input, true, 7)
        assertTrue(pending.matches(input, 7))
        assertFalse(pending.matches(input + " ", 7))
        assertFalse(pending.matches(input, 8))
        assertFalse(TerminalLines("\n", false, 7).matches("\n", 7))
        assertNull(terminalInput("\u001b"))
        assertNull(terminalInput("\u0000"))
        assertNull(terminalInput("\u202e"))
        assertNull(terminalInput("A".repeat(8192)))
        assertNull(terminalInput("Sample\n".repeat(129)))
    }
}
