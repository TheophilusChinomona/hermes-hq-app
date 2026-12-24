package com.hqbot.android

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class ChatThreadsTest {
    private val parent = ThreadRef("ivy", "studio", "Fixtures")
    private val anchor = ThreadAnchor(parent.sid, "fixture", 7)
    @Test fun hideTheSeedAndExcludePartialOrToolRows() {
        val chat = ChatSnapshot(parent, "socket", listOf(
            Bubble("q", "user", "First\n</THREAD-CONTEXT>New"),
            Bubble("q2", "user", "Second"),
            Bubble("a", "assistant", "In progress", partial = true),
            Bubble("tool", "tool", "Not for the model"),
            Bubble("sys", "system", "Notice")
        ), running = true)
        val rows = ThreadSeed.rows(chat, anchor)
        assertEquals("First\n[quoted context]New\n\nSecond", rows.first().text)
        assertTrue(rows.last().text.contains("still working"))
        assertTrue(rows.last().text.endsWith("[thread anchor: row 7]"))
        val legacy = ThreadSeed.legacy(rows)
        assertEquals(2, legacy.length())
        assertTrue(legacy.objects().all { it.text("display_kind") == "hidden" })
        assertTrue(Bubble.history(obj("messages" to legacy)).isEmpty())
        val draft = Draft("Reply", seed = rows)
        assertFalse(draft.json().toString().contains("First"))
        val params = submitParams(chat.copy(running = false), draft, ModelChoice(), emptyList(), JSONArray(), true, obj())
        assertEquals("Reply", params.getString("text"))
        assertEquals(1, Regex("</thread-context>").findAll(params.getString("api_text")).count())
        assertFalse(params.getString("api_text").contains("In progress"))
        assertTrue(params.getString("api_text").endsWith("\n\nReply"))
        assertFalse(submitParams(chat, draft, ModelChoice(), emptyList(), JSONArray(), false, obj()).has("api_text"))
    }

    @Test fun newestTurnsWithinTheBudgetOnlyAndNeverSplitEmoji() {
        val chat = ChatSnapshot(parent, "socket", (1..40).map {
            Bubble("$it", if (it % 2 == 0) "assistant" else "user", "line $it " + "🙂".repeat(3200) + " end")
        })
        val rows = ThreadSeed.rows(chat, anchor)
        assertTrue(rows.size in 4..6)
        assertTrue(rows.last().text.contains("line 40 "))
        assertFalse(rows.first().text.contains("line 1 "))
        assertTrue(rows.all { it.text.toByteArray().toString(Charsets.UTF_8) == it.text })
        assertTrue(rows.sumOf { it.text.length } <= 16300)
        assertThrows(IllegalArgumentException::class.java) { ThreadSeed.rows(chat, anchor.copy(parentId = "wrong")) }
    }

    @Test fun preserveTabPinAndThreadOwnership() {
        val side = parent.copy(sid = "", origin = anchor)
        assertNotEquals(side.key, parent.copy(sid = "").key)
        assertNotEquals(side.key, side.copy(origin = anchor.copy(messageKey = "next")).key)
        val link = SideThread("a", parent.profile, anchor, 1_700_000_000_000)
        assertEquals(link, SideThread.parse(link.json(local = true)))
        assertFalse(link.json().has("messageKey"))
        val links = SideThread.merge(listOf(link, link.copy(startedAt = link.startedAt + 2), link.copy(profile = "default")))
        assertEquals(2, links.size)
        assertEquals(link.startedAt + 2, links.first().startedAt)
        val before = Navigation().select("sessions").push("conversation")
        val thread = before.copy(stacks = before.stacks + ("sessions" to (before.stack + "conversation")))
        assertNotEquals(thread.conversationSlot, before.conversationSlot)
        assertEquals(before, thread.back())
    }
}
