package com.hqbot.android

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class ReplyTransferTest {
    private val ref = ThreadRef("maple", "room", "Fictional private title")
    private val chat = ChatSnapshot(ref, "rt", generation = 2, running = true, activeAdmission = "job")
    private val prefs = obj("notifications" to true, "liveReplies" to true)

    @Test fun requiresSeparateOptInAndAnEligibleChat() {
        assertFalse(obj("notifications" to true).wantReplyProgress(ref, false, true))
        assertFalse(obj("liveReplies" to true).wantReplyProgress(ref, false, true))
        assertFalse(prefs.wantReplyProgress(ref, true, true))
        assertFalse(prefs.wantReplyProgress(ref, false, false))
        assertFalse(prefs.wantReplyProgress(ref.copy(archived = true), false, true))
        assertTrue(prefs.wantReplyProgress(ref, false, true))
        assertFalse(prefs.changeMute("maple", -1).wantReplyProgress(ref, false, true))
    }

    @Test fun progressContainsOnlyCountersFromThisRun() {
        val rows = JSONArray().put(obj("content" to "Private work", "status" to "completed"))
            .put(obj("content" to "Another private step", "status" to "in_progress"))
        val origin = ChatActivitySource.read(obj(), 2)
        val update = origin.event(GatewayEvent("todo.updated", "rt", obj("admission_id" to "job", "todos" to rows)), 2, 0)
        val live = chat.copy(activity = update)
        val summary = requireNotNull(live.replyProgress("route", 1, false))
        assertEquals(1, summary.done)
        assertEquals(2, summary.total)
        assertFalse(summary.toString().contains("private", true))
        assertEquals(0, live.copy(activeAdmission = "later").replyProgress("route", 1, false)?.total)
        assertEquals(0, live.replyProgress("route", 2, false)?.total)
    }

    @Test fun queuedAndPausedWorkDoesNotLeaveAStaleProgressNotification() {
        assertNull(chat.copy(held = true).replyProgress("route", 1, true))
        assertNull(chat.copy(running = false).replyProgress("route", 1, false))
        assertEquals(ReplyProgress.Phase.Sending, chat.copy(running = false).replyProgress("route", 1, true)?.phase)
        val partial = Bubble("1", "assistant", "Never show me", partial = true)
        assertEquals(ReplyProgress.Phase.Receiving, chat.copy(rows = listOf(partial)).replyProgress("route", 1, false)?.phase)
    }
}
