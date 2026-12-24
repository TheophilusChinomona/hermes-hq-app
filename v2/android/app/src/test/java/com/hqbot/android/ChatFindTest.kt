package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class ChatFindTest {
    private val rows = listOf(
        Bubble("a", "user", "Bring the map."),
        Bubble("b", "tool", "checking", label = "Map files"),
        Bubble("c", "assistant", "A map, a MAP and a 🗺 map."),
    )
    @Test fun eachOccurrenceHasItsOwnSelectionAndWraps() {
        val index = ChatIndex.find(rows, " map ")
        assertEquals(listOf("c", "c", "c", "b", "a"), index.hits.map { it.row })
        assertEquals(3, index.byRow.getValue("c").size)
        assertEquals(listOf(2, 9, rows.last().text.lastIndexOf("map")), index.byRow.getValue("c").map { it.offset })
        assertTrue(index.hits[3].label)
        assertEquals(index.hits[0], index.move(index.hits.last(), 1))
        assertEquals(index.hits.last(), index.move(index.hits.first(), -1))
    }
    @Test fun earlierPagesAndNewArrivalsKeepTheSameTextSelected() {
        val selected = ChatIndex.find(rows, "map").hits[1]
        val changed = listOf(Bubble("x", "user", "map")) + rows + Bubble("y", "user", "map again")
        val index = ChatIndex.find(changed, "map")
        assertEquals(index.hits[2], selected)
        assertEquals("a", index.move(selected, 3)!!.row)
        assertEquals("x", index.move(selected, 4)!!.row)
    }
    @Test fun literalsOnlyAndBoundedWork() {
        assertTrue(ChatIndex.find(rows, ".*").hits.isEmpty())
        assertNull(ChatIndex.find(rows, "\n  ").move(null, 1))
        val match = ChatIndex.find(listOf(Bubble("a", "assistant", "abc".repeat(3000))), "abc", limit = 64)
        assertEquals(64, match.hits.size)
        assertTrue(match.limited)
    }
    @Test fun concealedThinkingIsNotIndexed() {
        val before = rows + Bubble("z", "reasoning", "map")
        val visible = ChatSnapshot(ThreadRef("ivy", "floor", "Gallery"), "active", before).timeline(obj(), "map")
        assertFalse(ChatIndex.find(visible.rows, "map").byRow.containsKey("z"))
    }
}
