package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DockActivityTest {
    private val primary = ThreadRef("ivy", "main", "Bot Chat", hidden = true, unread = true)
    private val other = ThreadRef("ivy", "other", "Field notes", unread = true)
    private val second = other.copy(profile = "maple")
    private val bots = listOf(Bot("ivy", "Ivy", primaryChat = primary.sid), Bot("maple", "Maple"))

    private fun badges(
        vararg rows: ThreadRef, details: Map<String, ChatSnapshot> = emptyMap(), combined: Boolean = false,
        prefs: JSONObject = JSONObject(), deleting: Set<String> = emptySet(), at: Long = 100,
    ) = dockActivity(bots, rows.toList(), details, deleting, prefs, combined, at)

    @Test fun numbersAreOptionalAndSpeechRetainsTheFullCount() {
        assertNull(DockBadge(0).label(true))
        assertNull(DockBadge(3).label(false))
        assertEquals("3", DockBadge(3).label(true))
        assertEquals("3", DockBadge(3, true).label(false))
        assertEquals("99", DockBadge(99).label(true))
        assertEquals("99+", DockBadge(100).label(true))
        assertEquals("99+", DockBadge(224, true).label(false))
        assertEquals("224 conversations need your reply", DockBadge(224, true).description())
        assertEquals("1 needs attention", DockBadge(1).description(jobs = true))
    }

    @Test fun countSavedConversationsPerBotAndSeparatePrimaryFromOtherChats() {
        val split = badges(primary, other, other, second)
        assertEquals(DockBadge(1), split.bots)
        assertEquals(DockBadge(2), split.sessions)
        assertEquals(DockBadge(3), badges(primary, other, other, second, combined = true).bots)
        assertEquals(DockBadge(0), badges(primary.copy(hidden = false, activity = "working")).bots)
        assertEquals(DockBadge(1), badges(primary.copy(hidden = false)).bots)
    }

    @Test fun muteAffectsUpdatesButNeverHidesAnExplicitRequest() {
        val prefs = JSONObject().put("muted", JSONArray().put("ivy"))
        val waiting = other.copy(activity = "needs-input")
        assertEquals(DockBadge(0), badges(primary, other, prefs = prefs).sessions)
        assertEquals(DockBadge(1, true), badges(primary, waiting, second, prefs = prefs).sessions)
        assertEquals(DockBadge(1, true), badges(primary, waiting, second, prefs = prefs, combined = true).bots)
        val cleared = mapOf(waiting.key to ChatSnapshot(waiting, "runtime"))
        assertEquals(DockBadge(1), badges(primary, waiting, second, prefs = prefs, details = cleared).sessions)
    }

    @Test fun severalQuestionsInOneChatCountOnceAndExpireIndependently() {
        val ask = Question("q", "approval", "live", 1, "Continue?", "", emptyList(), "", deadline = 120)
        val details = mapOf(other.key to ChatSnapshot(other, "live", questions = listOf(
            ask.copy(id = "old", deadline = 99), ask, ask.copy(id = "new", deadline = 150))))
        assertEquals(120L, badges(other, second, details = details).recheckAt)
        val first = badges(other, second, details = details, at = 120)
        assertEquals(DockBadge(1, true), first.sessions)
        assertEquals(150L, first.recheckAt)
        val last = badges(other, second, details = details, at = 150)
        assertEquals(DockBadge(2), last.sessions)
        assertNull(last.recheckAt)
    }

    @Test fun scheduledMuteExpiresWithoutChangingTheChat() {
        val prefs = JSONObject().put("muteUntil", JSONObject().put("ivy", 120L))
        val muted = badges(primary, other, prefs = prefs)
        assertEquals(120L, muted.recheckAt)
        assertEquals(0, muted.bots.count + muted.sessions.count)
        assertEquals(1, badges(other, at = 120, prefs = prefs).sessions.count)
    }

    @Test fun doNotLeakActivityFromArchivedDeletedScheduledOrHiddenRows() {
        val prefs = JSONObject().put("hiddenBots", JSONArray().put("ivy"))
        val state = badges(primary, other, second, second.copy(sid = "cron_7"),
            second.copy(sid = "closed", archived = true, activity = "needs-input"),
            deleting = setOf(second.key), prefs = prefs, combined = true)
        assertEquals(DockActivity(DockBadge(0), DockBadge(0), null), state)
    }

    @Test fun playbackVisitsEveryCellOnceAtSixtyFramesPerSecond() {
        assertEquals((0..63).toList(), (0..63).map { dockFrame(it / 64f) })
        assertEquals(0, dockFrame(-.1f))
        assertEquals(63, dockFrame(1f))
    }
}
