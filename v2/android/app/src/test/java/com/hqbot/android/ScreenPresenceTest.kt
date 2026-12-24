package com.hqbot.android

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class ScreenPresenceTest {
    private val allowed = WatchContext(true, null, false, setOf("otto", "ivy"))
    private val ref = ThreadRef("otto", "gallery", "Studio")
    private val chat = ChatSnapshot(ref, "live-id", generation = 1)
    private fun frame(name: String = "computer_use", key: String = "screen-1", replay: Boolean = false) =
        GatewayEvent("tool.start", chat.runtime, obj("id" to key, "name" to name), replayed = replay)
    private fun initial() = ScreenPresence().accept(chat, frame(), allowed, 1000)

    @Test fun caseSensitivePrefixesMatchIos() {
        assertEquals(WatchKind.SCREEN, WatchKind.tool("computer_use"))
        assertEquals(WatchKind.SCREEN, WatchKind.tool("computer_use_click"))
        assertEquals(WatchKind.BROWSER, WatchKind.tool("browser_open"))
        for (raw in listOf("Browser_open", "computer", "read", "screen", "x_browser_open", "browser"))
            assertNull(WatchKind.tool(raw))
    }

    @Test fun activeRowsExpireAtNinetySecondsAndNeverRestartWhenTheClockIsRead() {
        val state = initial()
        assertEquals("gallery", state.notice!!.sid)
        assertNull(state.active("otto", 1200, "other"))
        assertNull(state.active("ivy", 1200))
        assertEquals(WatchKind.SCREEN, state.active("otto", 90999)?.kind)
        assertNull(state.active("otto", 91000))
        assertTrue(state.expire(91000).tools.isEmpty())
        assertNull(state.expire(91000).next(91000))
        assertNull(state.expire(91000).notice)
    }

    @Test fun noticeCooldownAppliesAcrossBothToolKindsAndOnlyToTheSameBot() {
        val state = initial().copy(notice = null)
        val quiet = state.accept(chat, frame("browser_scroll", "b"), allowed, 30999)
        assertNull(quiet.notice)
        assertEquals(WatchKind.BROWSER, quiet.active("otto", 30999)!!.kind)
        val ivy = chat.copy(thread = ref.copy(profile = "ivy"))
        assertEquals("ivy", quiet.accept(ivy, frame(), allowed, 30999).notice?.profile)
        assertEquals("otto", quiet.accept(chat, frame("browser_open", "c"), allowed, 31000).notice?.profile)
    }

    @Test fun noNoticeOnBackgroundOrViewerAndNoBrowserNudgeOverTheChatCard() {
        for (context in listOf(allowed.copy(foreground = false), allowed.copy(viewer = true), allowed.copy(enabled = emptySet()))) {
            val result = ScreenPresence().accept(chat, frame(), context, 1000)
            assertNull(result.notice)
            assertTrue(result.lastNotice.isEmpty())
        }
        val chatVisible = allowed.copy(visible = "otto")
        assertNull(ScreenPresence().accept(chat, frame("browser_open"), chatVisible, 1000).notice)
        assertNotNull(ScreenPresence().accept(chat, frame(), chatVisible, 1000).notice)
    }

    @Test fun replayWaitsForCoalescingAndACompletedTurnDoesNotFlash() {
        val replay = gatewayFrame(obj("type" to "tool.start", "session_id" to chat.runtime, "replayed" to true,
            "payload" to obj("name" to "computer_use", "tool_id" to "screen-1")))!!
        val state = ScreenPresence().accept(chat, replay, allowed, 1000)
        assertNull(state.notice)
        assertNull(state.active("otto", 1249))
        assertNotNull(state.active("otto", 1250))
        val done = state.accept(chat, GatewayEvent("message.complete", chat.runtime, obj()), allowed, 1120)
        assertNull(done.active("otto", 1250))
        assertEquals(done, done.accept(chat, frame(), allowed, 80000))
    }

    @Test fun completionIsScopedToTheChatAndTheMatchingTool() {
        val other = chat.copy(thread = ref.copy(sid = "other"))
        val two = initial().accept(other, frame(), allowed, 2000)
        val wrong = two.accept(chat, GatewayEvent("tool.end", chat.runtime, obj("id" to "different")), allowed, 3000)
        assertEquals(two, wrong)
        val done = two.accept(chat, GatewayEvent("tool.complete", chat.runtime, obj("tool_id" to "screen-1")), allowed, 3000)
        assertNull(done.notice)
        assertEquals("other", done.tools.single().sid)
        assertTrue(done.drop("otto").tools.isEmpty())
    }

    @Test fun asksUseOnlyOpaqueIdentityAndCannotJumpProfilesOrReviveClosedRows() {
        val browser = "ab".repeat(12)
        val row = obj("id" to browser, "profile" to "otto", "session_id" to "gallery", "control" to "bot",
            "url" to "https://studio.example.test/private", "active" to false, "ask" to "Review private sample")
        fun packet() = obj("schema" to "dispatch-browser.list.v3", "browsers" to JSONArray().put(row))
        fun rows() = browserPresence(packet(), allowed.enabled, listOf(ref), 1000, 200000L)
        val active = rows().single()
        assertEquals("gallery", active.sid)
        assertFalse(active.toString().contains("private"))
        val state = ScreenPresence().browserList(rows(), allowed, 1000)
        assertEquals(active, state.notice)
        assertNull(state.copy(notice = null).browserList(rows(), allowed, 2000).notice)
        row.put("ask", "New request")
        assertNotNull(state.copy(notice = null).browserList(rows(), allowed, 3000).notice)
        row.put("control", "person")
        assertTrue(rows().isEmpty())
        assertNull(state.browserList(rows(), allowed, 4000).notice)
        row.put("control", "bot").put("profile", "ivy")
        assertEquals("", rows().single().sid)
        row.put("profile", "unknown")
        assertTrue(rows().isEmpty())
        row.put("profile", "otto")
        val duplicated = packet().apply { getJSONArray("browsers").put(row) }
        assertTrue(browserPresence(duplicated, allowed.enabled, listOf(ref), 0).isEmpty())
    }

    @Test fun screenSwitchIsDefaultOnAndPatchesOnlyTheReadRevision() {
        val bot = Bot("otto", "Otto", profileRevision = 4, headRevision = 8)
        val row = bot.json()
        val meta = row.child("ui_meta").child("hermes-bots").put("favorite", true)
        assertFalse(meta.has("screenAutoOpen"))
        assertEquals(true, Bot.parse(row)!!.screenNotice)
        assertNull(screenNoticeChange(row, bot, true))
        val patch = screenNoticeChange(row, bot, false)!!
        assertEquals(4L, patch.child("ui_meta_expected_revisions").getLong("hermes-bots"))
        val updates = patch.child("ui_meta")
        assertEquals(1, updates.length())
        assertEquals(false, updates.child("hermes-bots").get("screenAutoOpen"))
        assertTrue(updates.child("hermes-bots").getBoolean("favorite"))
        assertFalse(meta.has("screenAutoOpen"))
        assertThrows(GatewayError::class.java) { screenNoticeChange(row, bot.copy(profileRevision = 0), false) }
        assertThrows(GatewayError::class.java) { screenNoticeChange(row.put("locked", true), bot, false) }
        meta.put("screenAutoOpen", false)
        assertFalse(Bot.parse(row)!!.screenNotice)
        assertFalse(Bot.parse(Bot.parse(row)!!.json())!!.screenNotice)
    }
}
