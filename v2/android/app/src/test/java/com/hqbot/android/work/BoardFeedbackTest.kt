package com.hqbot.android.work

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BoardFeedbackTest {
    private val words = "Check the margin."
    private val task = obj("id" to "print", "board" to "binding", "assignee" to "ivy", "status" to "running",
        "current_run_id" to "r10", "rev" to 7, "current_run_started_at" to 15, "comment_count" to 1)
    private val old = obj("id" to "a", "author" to "ivy", "body" to "Which spread?")
    private val posted = obj("id" to "b", "author" to "desktop", "body" to words)
    private val before = obj("task" to task, "comments" to array(listOf(old)))
    private fun after(): JSONObject =
        obj("task" to task.copyJson().put("comment_count", 2).put("rev", 8).put("updated_at", 52),
            "comments" to array(listOf(posted.copyJson(), old.copyJson())))

    @Test fun postedFeedbackAllowsTheSameWorkerWithAnAdvancedRevision() {
        val reply = after()
        assertSame(reply.getJSONObject("task"), restartTarget(before, reply, " $words "))
    }

    @Test fun aDifferentRunOrModifiedAssignmentCannotBeInterrupted() {
        for ((key, changed) in listOf("status" to "done", "assignee" to "maple", "title" to "New title",
            "id" to "other", "current_run_id" to "r11", "current_run_started_at" to 26, "read_only" to true,
            "board" to "printing", "comment_count" to 3)) {
            val latest = after()
            latest.getJSONObject("task").put(key, changed)
            assertNull(key, restartTarget(before, latest, words))
        }
    }

    @Test fun verifyTheNewCommentAndTheOldConversation() {
        for ((key, changed) in listOf("body" to "Different comment", "author" to "ivy", "id" to "a")) {
            val latest = after()
            latest.getJSONArray("comments").getJSONObject(0).put(key, changed)
            assertNull(key, restartTarget(before, latest, words))
        }
        val edited = after()
        edited.getJSONArray("comments").getJSONObject(1).put("body", "Modified")
        assertNull(restartTarget(before, edited, words))
        assertNull(restartTarget(before, before, words))
        assertNull(restartTarget(before, after().put("read_only", true), words))
    }

    @Test fun successfulRestartChecksTwiceAndOnlyPostsReclaim() = runBlocking {
        val api = RecordingApi()
        api.respond = { call ->
            if (call.method == "GET") after()
            else {
                assertEquals(boardPath("tasks/print/reclaim", "binding"), call.path)
                assertEquals(0, call.body!!.length())
                obj("ok" to true, "task_id" to "print")
            }
        }
        BoardRepository(WorkClient(api)).restartAfterFeedback("binding", before, words)
        assertEquals(listOf("GET", "GET", "POST"), api.calls.map { it.method })
    }

    @Test fun finalWorkerSwapPreventsReclaimWithoutRepostingAnything() = runBlocking {
        val api = RecordingApi()
        api.respond = { after().apply {
            if (api.calls.size == 2) getJSONObject("task").put("current_run_id", "r11")
        } }
        val result = runCatching { BoardRepository(WorkClient(api)).restartAfterFeedback("binding", before, words) }
        assertTrue(result.exceptionOrNull() is WorkConflict)
        assertEquals(listOf("GET", "GET"), api.calls.map { it.method })
    }

    @Test fun keyboardAndInputMethodRules() {
        fun key(hardware: Boolean = true, shift: Boolean = false, option: Boolean = false,
            ime: Boolean = false, repeating: Boolean = false, ready: Boolean = true) =
            commentKey(hardware, shift, option, ime, repeating, ready)
        assertEquals(CommentKey.Pass, key(hardware = false))
        assertEquals(CommentKey.Pass, key(ime = true))
        assertEquals(CommentKey.Consume, key(repeating = true))
        assertEquals(CommentKey.Consume, key(ready = false))
        assertEquals(CommentKey.Newline, key(shift = true))
        assertEquals(CommentKey.Newline, key(option = true))
        assertEquals(CommentKey.Post, key())
    }
}
