package com.hqbot.android

import com.hqbot.android.suggestions.DECK_TOOL
import com.hqbot.android.suggestions.PLAN
import com.hqbot.android.suggestions.StudioApi
import com.hqbot.android.suggestions.SuggestionStatus
import com.hqbot.android.suggestions.TASK_ID
import com.hqbot.android.suggestions.card
import com.hqbot.android.suggestions.result
import com.hqbot.android.suggestions.rows
import com.hqbot.android.suggestions.studio
import com.hqbot.android.suggestions.tool
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ChatSuggestionsTest {
    private val thread = ThreadRef(studio.profile, studio.sessionId, "Open studio")
    private val route = studio.runtimeSessionId!!
    private val first = obj("role" to "assistant", "row_id" to 6, "content" to "Here are a few ideas.",
        "tool_calls" to rows(obj("id" to "deck-1", "function" to obj("name" to DECK_TOOL, "arguments" to obj()))))
    private val answer = tool(result(card())).put("row_id", 7)
    private fun chat(vararg messages: JSONObject): ChatSnapshot =
        snapshot(thread, obj("session_id" to route, "stored_session_id" to thread.sid, "profile" to thread.profile,
            "execution_generation" to 4, "messages" to rows(*messages)), StudioApi())

    @Test fun bindsResultToAssistantAndDoesNotCacheThePlan() {
        val value = chat(first, answer)
        assertEquals("6", value.rows.single().key)
        assertEquals("6", value.suggestions!!.newest!!.replyId)
        assertTrue(value.rows.single().protectedTurn)
        assertFalse(value.rows.single().json().toString().contains("action_prompt"))
        assertFalse(value.rows.single().json().toString().contains(PLAN))
        assertEquals(TASK_ID, value.suggestions!!.newest!!.tasks.single().id)
    }

    @Test fun standaloneResultsWithoutRowIdsStillHaveAnOwner() {
        answer.remove("row_id")
        val value = chat(answer)
        assertEquals(value.rows.single().key, value.suggestions!!.newest!!.replyId)
        assertTrue(value.rows.single().protectedTurn)
    }

    @Test fun rejectsStaleFramesAndNeverShowsRawTaskArguments() {
        val before = chat()
        val start = obj("tool_id" to "deck-1", "name" to DECK_TOOL, "execution_generation" to 4,
            "args" to obj(), "summary" to "PRIVATE INPUT")
        val opened = before.consume(GatewayEvent("tool.start", route, start, 1))
        val output = obj("tool_id" to "deck-1", "name" to DECK_TOOL, "result" to result(card()),
            "execution_generation" to 3)
        assertTrue(opened.rows.isEmpty())
        assertNull(opened.consume(GatewayEvent("tool.complete", route, output, 2)).suggestions!!.newest)
        output.put("execution_generation", 4)
        assertSame(opened, opened.consume(GatewayEvent("tool.complete", "other", output, 2)))
        val done = opened.consume(GatewayEvent("tool.complete", route, output, 2))
        assertEquals(done.rows.single().key, done.suggestions!!.newest!!.replyId)
        assertEquals("Check-in suggestions", done.rows.single().text)
        assertTrue(done.rows.single().protectedTurn)
    }

    @Test fun aTruncatedOrUnconfirmedDeckNeverEnablesStart() {
        assertNull(chat(first).suggestions!!.newest)
        val bad = tool(obj("ok" to false, "tasks" to rows(card()), "shown" to 1))
        val value = chat(first, bad)
        assertNull(value.suggestions!!.newest)
        assertTrue(value.rows.none { it.text.contains("action_prompt") })
    }

    @Test fun labelsAndReservesHumanAndQueueReceipts() {
        val raw = "[Hermes HQ proactive pt-agenda: start]\nStudio tour\n[Plan: notes]"
        val value = chat(first, answer, obj("role" to "user", "content" to raw))
        assertEquals(SuggestionStatus.STARTED, value.suggestions!!.observed.single().status)
        assertEquals("Studio tour", value.rows.last().text)
        assertTrue(value.rows.last().protectedTurn)
        val row = obj("text" to raw, "status" to "queued", "admission_id" to "a", "controls" to rows("replace", "steer"))
        val queued = Queued.parse(row, 4)
        assertEquals("Studio tour", queued.text)
        assertEquals(TASK_ID, queued.suggestionId)
        assertTrue(queued.controls.isEmpty())
        assertThrows(GatewayError::class.java) { ensureOrdinaryMessage(raw) }
        assertEquals("Studio tour", ThreadRef.parse(obj("id" to "alpha", "profile" to "otto", "preview" to raw))?.preview)
    }
}
