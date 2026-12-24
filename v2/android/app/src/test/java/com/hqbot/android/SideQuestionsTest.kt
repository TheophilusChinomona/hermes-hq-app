package com.hqbot.android

import com.hqbot.android.claw.ClawProtocol
import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class SideQuestionsTest {
    private val thread = ThreadRef("ivy", "floor", "Plans", updated = 100)
    private val snapshot = ChatSnapshot(thread, "active", subscription = "here")
    private val desk = SideDesk()
    private val request = SideRequest(SideKind.QUESTION, "How wide?")
    private fun reply(task: String, question: String = "How wide?", text: String = "About two meters.") =
        GatewayEvent("btw.complete", "active", obj("task_id" to task, "question" to question, "text" to text))
    private fun latest() = desk.chats.getValue(thread.key).last()

    @Test fun parsesOnlyCompleteCommands() {
        assertNull(parseSideRequest("/btwNotes", false))
        assertNull(parseSideRequest("/bg Test", true))
        assertNull(parseSideRequest("Please /btw", true))
        assertEquals("What?", parseSideRequest("/side What?", true)!!.text)
        assertEquals("Now\nLater", parseSideRequest(" /btw Now\nLater  ", false)!!.text)
        assertEquals(SideKind.BACKGROUND, parseSideRequest("/bg Queue", false)!!.kind)
    }

    @Test fun earlyEventNeedsMatchingReceiptAndConversation() {
        val turn = desk.start(snapshot, request)
        assertTrue(desk.event(snapshot, reply("wrong")))
        assertTrue(desk.event(snapshot, reply("ours")))
        assertTrue(latest().pending)
        desk.acknowledge(thread.key, turn, "ours")
        assertEquals("About two meters.", latest().answer)
        assertTrue(latest().unread)
        desk.markRead(thread.key, SideKind.QUESTION)
        desk.event(snapshot, reply("ours", text = "Replay"))
        assertFalse(latest().unread)
        assertEquals("About two meters.", latest().answer)
        assertTrue(snapshot.rows.isEmpty())
    }

    @Test fun wrongAccountSessionAndKindCannotCompleteTheTurn() {
        val turn = desk.start(snapshot, request)
        desk.acknowledge(thread.key, turn, "right")
        for (mismatch in listOf(reply("other"), reply("right", "Different"), reply("right").copy(session = "somewhere"),
            reply("right").copy(name = "background.complete"), reply("right").let { it.copy(payload = it.payload.put("profile", "wren")) },
            reply("right").let { it.copy(payload = it.payload.put("subscription_id", "prior")) })) {
            desk.event(snapshot, mismatch)
            assertTrue(latest().pending)
        }
        desk.event(snapshot, reply("right"))
        assertFalse(latest().pending)
        desk.clear()
        desk.event(snapshot, reply("right"))
        assertTrue(desk.chats.isEmpty())
    }

    @Test fun activeQuestionLocksOnlyItsOwnLane() {
        val turn = desk.start(snapshot, request)
        assertThrows(GatewayError::class.java) { desk.start(snapshot, request) }
        val background = desk.start(snapshot, request.copy(kind = SideKind.BACKGROUND))
        desk.fail(thread.key, turn.id)
        assertTrue(latest().pending)
        desk.acknowledge(thread.key, background, "bg")
        desk.event(snapshot, reply("bg").copy(name = "background.complete"))
        assertFalse(latest().pending)
        assertEquals(2, desk.chats[thread.key]!!.size)
        assertTrue(desk.chats[thread.key]!!.first().issue.isNotEmpty())
    }

    @Test fun readOnlyUnsavedOrMissingRuntimesNeverStart() {
        for (invalid in listOf(snapshot.copy(thread = thread.copy(protected = true)),
            snapshot.copy(thread = thread.copy(archived = true)), snapshot.copy(thread = thread.copy(sid = "")), snapshot.copy(runtime = ""))) {
            assertThrows(GatewayError::class.java) { desk.start(invalid, request) }
        }
        assertTrue(desk.chats.isEmpty())
    }

    @Test fun companionUsesTheAdvertisedSessionAndVerifiedSelection() {
        val chat = thread.copy(sid = "agent:ivy:floor")
        val params = companionParams(chat, request.copy(selection = "Choose a length"))
        assertEquals(chat.sid, params.getString("sessionKey"))
        assertEquals("ivy", params.getString("agentId"))
        assertEquals("Choose a length", params.getString("selectionContext"))
        assertEquals(4, params.length())
        assertThrows(GatewayError::class.java) { companionParams(chat, request.copy(text = "a".repeat(401))) }
        assertThrows(GatewayError::class.java) { companionParams(chat, request.copy(selection = "a".repeat(16001))) }
        assertThrows(GatewayError::class.java) { companionParams(chat, request.copy(kind = SideKind.BACKGROUND)) }
        ClawProtocol.checkParams("sessions.companion.ask", params)
        assertTrue(runCatching { ClawProtocol.checkParams("sessions.companion.reset", params) }.isFailure)
        assertFalse(ClawProtocol.allowed("sessions.companion.ask", listOf("operator.sessions.read")))
        assertTrue(ClawProtocol.allowed("sessions.companion.state", listOf("operator.sessions.read")))
        assertTrue(ClawProtocol.allowed("sessions.companion.ask", listOf("operator.sessions.write")))
    }

    @Test fun historyKeepsUnconfirmedTurnsAndSkipsOtherAgents() {
        val rows = JSONArray().put(obj("question" to "Width?", "answer" to "8 cm"))
            .put(obj("agentId" to "other", "question" to "Where?", "answer" to "Outside"))
        val prior = SideExchange("old", "Next?", SideKind.QUESTION, "active", issue = "Not sure")
        val history = companionHistory(obj("exchanges" to rows), thread, listOf(prior))
        assertEquals(listOf("Width?", "Next?"), history.map { it.question })
        assertEquals(history, companionHistory(obj("exchanges" to rows), thread, history))
        assertThrows(GatewayError::class.java) { companionHistory(obj("sessionKey" to "other", "exchanges" to rows), thread, emptyList()) }
    }

    @Test fun sideQuestionOnlyCallsItsOwnRpcOnce() = runTest {
        val calls = mutableListOf<String>()
        val api = object : MobileGateway by DemoGateway(thread.profile, SampleWorkspace(), this, {}) {
            override suspend fun rpc(method: String, params: org.json.JSONObject): org.json.JSONObject {
                calls += method
                assertEquals("active", params.text("session_id"))
                assertEquals("How wide?", params.text("text"))
                desk.event(snapshot, reply("arrived"))
                return obj("task_id" to "arrived")
            }
        }
        desk.submit(this, api, snapshot, request) { true }
        testScheduler.advanceUntilIdle()
        assertEquals(listOf("prompt.btw"), calls)
        assertEquals("About two meters.", latest().answer)
    }

    @Test fun drawerRestrictsResultsAndSearchToTheCurrentBot() {
        val previous = thread.copy(sid = "older", title = "Gallery list", updated = 50, unread = true)
        val all = listOf(thread, previous, thread.copy(profile = "juno"), thread.copy(sid = "hidden", hidden = true),
            thread.copy(sid = "archive", archived = true), thread.copy(sid = "main"), thread.copy(sid = ""), previous)
        fun results(filter: String = "All", term: String = "") = drawerItems(thread, all, "main", filter, term, setOf(previous.key),
            mapOf(thread.key to snapshot.copy(running = true)), mapOf(thread.key to Draft("Something to send")))
        assertEquals(listOf(previous, thread), results())
        assertEquals(listOf(previous), results("Unread"))
        assertEquals(listOf(previous), results("Pinned"))
        assertEquals(listOf(thread), results("Working"))
        assertEquals(listOf(thread), results("Drafts", "something"))
        assertEquals(listOf(previous), results(term = "gallery"))
        assertTrue(results("Needs You").isEmpty())
    }
}
