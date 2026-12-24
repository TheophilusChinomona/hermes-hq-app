package com.hqbot.android

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class ShortcutBotTest {
    private val ivy = Bot("ivy", "Ivy")
    private val juno = Bot("juno", "Juno")
    private val bots = listOf(ivy, juno)
    private val prefs get() = obj(SHORTCUT_BOT to "ivy")

    @Test fun useOnlyAnExplicitVisibleUnambiguousProfile() {
        assertNull(shortcutBot(bots, obj()))
        assertEquals(ivy, shortcutBot(bots, prefs))
        assertNull(shortcutBot(bots + ivy, prefs))
        assertNull(shortcutBot(listOf(juno), prefs))
        assertNull(shortcutBot(listOf(ivy.copy(hidden = true)), prefs))
        assertNull(shortcutBot(bots, prefs.put("hiddenBots", JSONArray(listOf("ivy")))))
    }

    @Test fun deletionRetiresTheChoiceAndOnlyConfirmedRenameFollowsTheBot() {
        val renamed = prefs.rebindProfile("ivy", "iris")
        assertNull(shortcutBot(bots, renamed))
        assertEquals("iris", shortcutBot(bots + ivy.copy(key = "iris"), renamed)?.key)
        assertNull(shortcutBot(bots, prefs.rebindProfile("ivy", null)))
        assertEquals(ivy, shortcutBot(bots, prefs.rebindProfile("juno", null)))
    }

    @Test fun shortcutsAreGenericStableNavigationsAndSearchFindsTheRightSetting() {
        assertEquals(listOf("compose", "sessions", "tasks", "bots"), entryRoutes.keys.take(4))
        assertTrue(entryRoutes.keys.containsAll(botShortcuts))
        assertTrue(entryRoutes.values.none { "Ivy" in it || "Juno" in it })
        for (engine in Engine.entries) {
            val pages = Directory.shown(engine, obj())
            assertEquals(SHORTCUT_BOT, searchControls("Side Button", pages, engine).single().key)
            assertEquals(PIN_SHORTCUTS, searchControls("Home screen shortcuts", pages, engine).single().key)
        }
    }
}
