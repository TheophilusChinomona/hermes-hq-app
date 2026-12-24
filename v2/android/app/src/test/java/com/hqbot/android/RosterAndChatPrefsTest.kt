package com.hqbot.android

import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class RosterAndChatPrefsTest {
    private val bots = listOf(Bot("default", "Otto"), Bot("ivy", "Ivy", hidden = true), Bot("herald", "Herald", pinned = true))
    private val thread = ThreadRef("ivy", "1", "Studio")

    @Test fun deviceChoicesOverrideSharedPinsAndHiddenBotsIncludingEmptyLists() {
        val prefs = JSONObject()
        assertEquals(listOf("default", "herald"), botPins(bots, prefs))
        assertEquals(listOf("ivy"), hiddenBots(bots, prefs))
        prefs.put("botPins", JSONArray()).put("hiddenBots", JSONArray())
        assertTrue(botPins(bots, prefs).isEmpty())
        assertTrue(hiddenBots(bots, prefs).isEmpty())
        val remote = obj("name" to "default", "ui_meta" to obj("hermes-bots" to obj("hidden" to true)))
        assertFalse(Bot.parse(remote)!!.hidden)
    }

    @Test fun manualOrderKeepsRecentUnlistedBotsAndCanSwitchToAlphabetical() {
        val recent = mapOf("ivy" to thread.copy(updated = 50), "herald" to thread.copy(updated = 20))
        val prefs = JSONObject()
        assertEquals("ivy", orderedBots(bots, prefs, recent).first().key)
        prefs.put("rowOrder", JSONArray(listOf("default", "missing")))
        assertEquals(listOf("default", "ivy", "herald"), orderedBots(bots, prefs, recent).map(Bot::key))
        prefs.put("alphabetical", true)
        assertEquals(listOf("herald", "ivy", "default"), orderedBots(bots, prefs, recent).map(Bot::key))
    }

    @Test fun muteDeadlineIsExclusiveAndDoesNotLeakBetweenProfiles() {
        val prefs = JSONObject().changeMute("ivy", 8, 100).changeMute("herald", -1, 100)
        val end = 8 * 3600000L + 100
        assertTrue(prefs.isMuted("ivy", end - 1))
        assertFalse(prefs.isMuted("ivy", end))
        assertTrue(prefs.isMuted("herald", end))
        assertFalse(prefs.isMuted("default", end))
        val next = prefs.changeMute("herald", 0, end)
        assertFalse(next.isMuted("herald", end))
        assertEquals(0, next.child("muteUntil").length())
        assertFalse(exportPreferences(prefs).toString().contains("herald"))
    }

    @Test fun snippetsUseAppleReferenceTimeAndStaleEditingCannotOverwriteSync() {
        val start = JSONObject()
        val saved = start.updatePrompt(Snippet(), Snippet(title = "Check", text = "Read the brief"), 978307204500L)
        val prefs = obj("snippets" to saved)
        val first = prefs.prompts().single()
        assertEquals(4.5, first.updated, .0001)
        assertTrue(first.matches("brief check"))
        assertFalse(first.matches("other"))
        val after = prefs.updatePrompt(first, first.copy(title = "Checklist"), 978307201000L)
        val changed = obj("snippets" to after)
        assertTrue(changed.prompts().single().updated > first.updated)
        assertThrows(GatewayError::class.java) { changed.updatePrompt(first, null) }
        assertThrows(GatewayError::class.java) { changed.updatePrompt(first, first.copy(text = "old")) }
        assertEquals(0, prefs.updatePrompt(first, null).length())
        assertFalse(exportPreferences(prefs).toString().contains("brief"))
        val restored = JSONObject()
        SharedDoc.LIBRARY.adopt(restored, SharedDoc.LIBRARY.project(changed))
        assertEquals(changed.prompts(), restored.prompts())
    }

    @Test fun liveStepsMoveWithoutChangingHistoryOrRevealingReasoning() {
        val rows = listOf(Bubble("a", "tool", "ready", label = "load"),
            Bubble("b", "user", "Review"), Bubble("c", "reasoning", "internal"),
            Bubble("d", "tool", "Working", label = "search", partial = true))
        val live = ChatSnapshot(thread, "rt", rows, running = true)
        for (style in toolStyles.keys) {
            val prefs = obj("toolStyle" to style, "keepSteps" to false)
            val timeline = live.timeline(prefs, "")
            assertEquals(if (style in setOf("rows", "bubbles")) listOf("b", "d") else listOf("b"), timeline.rows.map(Bubble::key))
            assertEquals(listOf("d"), (timeline.live + timeline.rows.filter { it.role == "tool" }).map(Bubble::key))
            assertEquals(listOf(rows.first()), live.timeline(prefs, "load").rows)
            assertTrue(live.timeline(prefs, "internal").rows.isEmpty())
        }
        assertEquals(rows, live.rows)
    }

    @Test fun failuresStayVisibleEvenWhenTheStartWasMissed() {
        val prefs = obj("tools" to false, "keepSteps" to false)
        val empty = ChatSnapshot(thread, "rt")
        val end = GatewayEvent("tool.complete", "rt", obj("id" to "x", "name" to "read", "error" to true))
        val live = empty.consume(end).consume(end)
        val failure = live.timeline(prefs, "").rows.single()
        assertTrue(failure.failed)
        assertEquals(failure, Bubble.parse(failure.json(), 0))
        val begin = GatewayEvent("tool.start", "rt", obj("id" to "x", "name" to "read"))
        assertTrue(empty.consume(begin).consume(end).rows.single().failed)
    }
}
