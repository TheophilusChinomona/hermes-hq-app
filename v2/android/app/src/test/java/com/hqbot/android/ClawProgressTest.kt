package com.hqbot.android

import com.hqbot.android.claw.ClawProtocol
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class ClawProgressTest {
    private val chat = ThreadRef("ivy", "agent:ivy:main", "Gallery")
    private fun checklist(status: String = "in_progress") = obj(
        "revision" to 2, "agentId" to "ivy", "sessionKey" to "agent:ivy:main",
        "steps" to JSONArray().put(obj("step" to "Open plans", "status" to "completed"))
            .put(obj("step" to "Review details", "status" to status)),
        "markdown" to "# Build\n- [x] Open plans\n- [ ] Review details\n- [ ] Ask about the lighting")

    @Test fun activeChecklistMakesNotesReadableWithoutRepeatingRows() {
        val plan = ClawPlan.read(obj("card" to checklist()), chat)!!
        assertEquals("1 of 2", plan.count)
        assertEquals("Review details", plan.active!!.text)
        assertEquals("Build\n☐ Ask about the lighting", plan.notes)
        assertTrue(plan.visible(null, false))
        assertFalse(plan.visible(2, false))
        assertTrue(plan.visible(1, false))
    }

    @Test fun completedAndSavedPlansStayInInspector() {
        val done = ClawPlan.read(obj("card" to checklist("completed")), chat)!!
        assertTrue(done.complete)
        assertFalse(done.visible(null, false))
        assertTrue(done.visible(null, true))
        val waiting = ClawPlan.read(obj("card" to checklist("pending")), chat)!!
        assertFalse(waiting.visible(null, false))
        val note = ClawPlan.read(obj("card" to obj("markdown" to "Planning")), chat)!!
        assertFalse(note.visible(null, false))
        assertNull(ClawPlan.read(obj(), chat))
    }

    @Test fun cardAndEventMustBelongToTheCurrentConversation() {
        assertTrue(progressMatches(obj("sessionKey" to chat.sid), chat, true))
        assertTrue(progressMatches(obj("sessionKey" to "main", "agentId" to "ivy"), chat, true))
        assertFalse(progressMatches(obj("sessionKey" to "main"), chat, true))
        assertFalse(progressMatches(obj("sessionKey" to "agent:juno:main"), chat, true))
        assertFalse(progressMatches(obj("agentId" to "ivy"), chat, true))
        assertFalse(progressMatches(obj(), chat.copy(sid = "")))
        for (item in listOf(obj("card" to checklist().put("agentId", "wren")),
            obj("sessionKey" to "agent:ivy:other", "card" to checklist()))) {
            assertThrows(GatewayError::class.java) { ClawPlan.read(item, chat) }
        }
    }

    @Test fun refreshNeedsAnExplicitWriteGrantAndIdempotencyKey() {
        assertTrue(ClawProtocol.allowed("progressCard.get", listOf("operator.sessions.read")))
        for (grant in listOf("operator.read", "operator.sessions.read", "operator.sessions.write"))
            assertFalse(ClawProtocol.allowed("progressCard.refresh", listOf(grant)))
        assertTrue(ClawProtocol.allowed("progressCard.refresh", listOf("operator.write")))
        val params = obj("agentId" to "ivy", "sessionKey" to chat.sid)
        assertTrue(runCatching { ClawProtocol.checkParams("progressCard.refresh", params) }.isFailure)
        ClawProtocol.checkParams("progressCard.refresh", params.put("idempotencyKey", id()))
        assertTrue(runCatching { ClawProtocol.checkParams("progressCard.refresh", params.put("unexpected", true)) }.isFailure)
    }

    @Test fun sensitiveLinesDoNotAppearInProgress() {
        val card = checklist().put("markdown", "Token: fictional-only")
        val plan = ClawPlan.read(obj("card" to card), chat)!!
        assertFalse(plan.notes.contains("fictional-only"))
    }
}
