package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BotChatRowsTest {
    private val rows = (1..12).map { i ->
        ThreadRef("ivy", "room" + i, "Studio " + i, updated = i.toLong(), pinned = i <= 7)
    }
    private fun picked(mode: ChatsUnder, list: List<ThreadRef> = rows, shortcuts: Set<String> = emptySet()) =
        botChatRows("ivy", list, mode, shortcuts, ThreadRef::pinned, { null }, { it.project == "kept" })

    @Test fun offByDefaultAndPerBotKeysOverrideTheCurrentChoiceOnly() {
        val prefs = JSONObject()
        assertEquals(ChatsUnder.OFF, ChatsUnder.forBot(prefs, "ivy"))
        prefs.put("chatsUnder", "recent:2").put("chatsUnderBots", obj("ivy" to "active"))
        assertEquals(ChatsUnder.TWO, ChatsUnder.forBot(prefs, "herald"))
        assertEquals(ChatsUnder.ACTIVE, ChatsUnder.forBot(prefs, "ivy"))
        prefs.child("chatsUnderBots").put("ivy", "future")
        assertEquals(ChatsUnder.TWO, ChatsUnder.forBot(prefs, "ivy"))
        assertTrue(picked(ChatsUnder.OFF).shown.isEmpty())
    }

    @Test fun pinCapAndRecentRowsLeaveAnExactMoreCount() {
        val display = picked(ChatsUnder.THREE, rows + rows + rows.map { it.copy(profile = "other") })
        assertEquals(listOf(7, 6, 5, 4, 3, 12, 11, 10), display.shown.map { it.updated.toInt() })
        assertEquals(4, display.more)
        assertEquals(5, picked(ChatsUnder.PINNED).shown.size)
        assertEquals(0, picked(ChatsUnder.PINNED, rows.filterNot { it.pinned }).more)
    }

    @Test fun manualChatIsUniqueAndCanBeShownOutsideItsProject() {
        val manual = rows[1].copy(project = "kept")
        val list = listOf(manual, rows[2].copy(hidden = true), rows[3].copy(archived = true),
            rows[4].copy(sid = ""), rows[5].copy(project = "kept"), rows.last())
        val keys = setOf(manual.key, rows[2].key, rows[3].key)
        assertEquals(listOf(manual), picked(ChatsUnder.OFF, list, keys).shown)
        assertEquals(listOf(manual, rows.last()), picked(ChatsUnder.TWO, list, keys).shown)
        assertEquals(listOf(rows.last()), picked(ChatsUnder.TWO, list).shown)
    }

    @Test fun activePrioritizesNeedsYouThenWorkingThenUnread() {
        val active = rows.map { when (it.updated) {
            1L -> it.copy(activity = "needs-input")
            3L -> it.copy(activity = "working")
            else -> it.copy(unread = true)
        } }
        assertEquals(listOf(1, 3, 12, 11, 10), picked(ChatsUnder.ACTIVE, active).shown.map { it.updated.toInt() })
        assertTrue(ThreadRef.parse(obj("id" to "a", "is_running" to true))!!.working(null))
        assertTrue(ThreadRef.parse(obj("id" to "b", "status" to "needs-input"))!!.needsAnswer(null))
    }

    @Test fun renameRebindsOnlyTheExactBotAndRemovalForgetsAllItsShortcuts() {
        val keys = listOf(threadKey("ivy", "same"), threadKey("ivy2", "same"))
        val prefs = obj("chatsUnderBots" to obj("ivy" to "recent:5"),
            "botChatShortcuts" to JSONArray(keys), "pinnedLook" to "rows")
        val moved = prefs.rebindProfile("ivy", "elm")
        assertEquals(listOf(threadKey("elm", "same"), keys[1]), moved.namesOf("botChatShortcuts"))
        assertEquals(ChatsUnder.FIVE, ChatsUnder.forBot(moved, "elm"))
        assertEquals("rows", moved.text("pinnedLook"))
        assertEquals(listOf(keys[1]), prefs.rebindProfile("ivy", null).namesOf("botChatShortcuts"))
        assertEquals(keys, prefs.namesOf("botChatShortcuts"))
    }
}
