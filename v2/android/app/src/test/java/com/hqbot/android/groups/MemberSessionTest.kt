package com.hqbot.android.groups

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class MemberSessionTest {
    private val turn = MemberTurn("id", "identity", "ivy", "binding", "thread", "stored", 1,
        sha("reviewed group prompt"), "anchor", 4)
    private val session = MemberSession("ivy", "binding", "stored", "thread", "Group: room · thread", baseline = 1)
    private val user = json("role" to "user", "content" to "reviewed group prompt")
    private val rows = listOf(json("role" to "assistant", "content" to "old"), user,
        json("role" to "assistant", "text" to "public reply"))
    private fun snapshot(raw: JSONObject = json(), transcript: List<JSONObject> = rows) =
        MemberSnapshot("runtime", "stored", session.title, transcript, 4, false, raw)

    private fun request(command: String = "Read sample") = json("id" to "frame", "method" to "approval",
        "params" to json("request_id" to "ask", "session_id" to "runtime", "command" to command,
            "choices" to listOf("once", "always", "deny", "session")))

    private fun mobile(vararg requests: JSONObject) = json("stored_session_id" to "stored", "session_id" to "runtime",
        "title" to session.title, "profile" to "ivy", "execution_generation" to 4, "running" to true,
        "messages" to rows, "open_requests" to requests.toList())

    @Test fun onlyTheVerifiedPostPromptPublicReplyCanReachTheGroup() = runBlocking<Unit> {
        val more = rows + listOf(
            json("role" to "tool", "content" to "tool details"),
            json("role" to "assistant", "text" to "private notes", "commentary" to true),
            json("role" to "assistant", "text" to "analysis", "channel" to "analysis"),
            json("role" to "assistant", "text" to "tool call", "tool_calls" to listOf(json("id" to 1))),
            json("role" to "assistant", "text" to "hidden reply", "hidden" to true))
        assertEquals("public reply", snapshot(transcript = more).reply(turn))
        assertNull(snapshot(transcript = rows.dropLast(1) + json("role" to "assistant", "text" to "(pass)")).reply(turn))
        refused { snapshot(transcript = more + user).reply(turn) }
        refused { snapshot().reply(turn.copy(signature = sha("another prompt"))) }
        refused { snapshot().reply(turn.copy(generation = 5)) }
        refused { snapshot().reply(turn.copy(stored = "other")) }
        refused { snapshot().reply(turn.copy(before = rows.size)) }
        refused { snapshot(json("inflight" to json("status" to "error"))).reply(turn) }
        refused { snapshot(json("pending_connection" to json("name" to "unknown"))).reply(turn) }
        refused { snapshot(json("queued" to json("user" to "new"))).reply(turn) }
    }

    @Test fun mobileApprovalRechecksTheExactRuntimeAndCommand() = runBlocking<Unit> {
        val f = GroupFixture()
        val api = MemberSessions(f.gateway)
        val opened = snapshot(mobile(request())).decisions(turn, false).single()
        assertEquals("ask", opened.request)
        assertTrue(opened.permits("deny"))
        assertFalse(opened.permits("session"))
        assertFalse(opened.permits("always"))
        var current = mobile(request("Different file"))
        f.before = { method, _ -> when (method) {
            "session.resume" -> current
            "approval.respond" -> json("resolved" to 1)
            else -> null
        } }
        refused(TURN_CHANGED) { api.answer(turn, session, opened, "once") }
        current = mobile(request()).put("session_id", "rotated")
        refused(TURN_CHANGED) { api.answer(turn, session, opened, "once") }
        f.expectNoWrites()
        current = mobile(request())
        api.answer(turn, session, opened, "once")
        val args = f.named("approval.respond").single()
        assertEquals(setOf("profile", "session_id", "request_id", "choice"), args.keysList().toSet())
        assertEquals("ivy", args.str("profile"))
        assertEquals("runtime", args.str("session_id"))
        assertEquals("ask", args.str("request_id"))
        assertEquals("once", args.str("choice"))
    }

    @Test fun mobileClarificationUsesTheExactFrameAndQuestion() = runBlocking<Unit> {
        val q = json("qid" to "q0", "question" to "Which colour?", "choices" to listOf("Red", "Blue"))
        val frame = json("id" to "frame", "method" to "clarify", "params" to
            json("session_id" to "runtime", "questions" to listOf(q)))
        val value = mobile(frame)
        val opened = snapshot(value).decisions(turn, false).single()
        assertFalse(opened.permits("Green"))
        assertTrue(opened.permits("Blue"))
        val f = GroupFixture()
        f.before = { method, _ -> when (method) {
            "session.resume" -> value
            "clarify.lock" -> json("status" to "ok")
            else -> null
        } }
        MemberSessions(f.gateway).answer(turn, session, opened, "Blue")
        val args = f.named("clarify.lock").single()
        assertEquals("frame", args.str("request_id"))
        assertEquals("q0", args.str("question_id"))
        assertEquals("Blue", args.str("answer"))
        assertEquals("ivy", args.str("profile"))
        q.put("multi_select", true)
        assertTrue(snapshot(value).decisions(turn, false).isEmpty())
    }

    @Test fun malformedAndExpiredChoicesStayUnavailable() {
        val expired = request()
        expired.obj("params").put("expires_at", "not a date")
        assertFalse(snapshot(mobile(expired)).decisions(turn, false).single().permits("once"))
        val malformed = request()
        malformed.obj("params").put("choices", array(listOf("once", 1)))
        assertTrue(snapshot(mobile(malformed)).decisions(turn, false).isEmpty())
        val wrongRuntime = request()
        wrongRuntime.obj("params").put("session_id", "somewhere-else")
        assertTrue(snapshot(mobile(wrongRuntime)).decisions(turn, false).isEmpty())
        val approval = hostedDecision(json("kind" to "approval", "member_id" to "ivy", "task_id" to "t",
            "request_id" to "request", "execution_generation" to 2, "approval" to json()))!!
        assertFalse(approval.permits("once"))
        assertTrue(approval.permits("deny"))
    }

    @Test fun approvalChangesIncludeTheEntireProposedEdit() {
        val base = json("kind" to "approval", "member_id" to "ivy", "task_id" to "a",
            "request_id" to "id", "execution_generation" to 1,
            "approval" to json("description" to "Update sample", "edit" to json("after" to "first")))
        val item = hostedDecision(base)!!
        assertTrue(item.proposedEdit.contains("first"))
        assertTrue(item.permits("once"))
        base.obj("approval").obj("edit").put("after", "second")
        assertNotEquals(item, hostedDecision(base))
        base.obj("approval").obj("edit").put("after", "x".repeat(33000))
        val oversized = hostedDecision(base)!!
        assertFalse(oversized.permits("once"))
        assertTrue(oversized.permits("deny"))
        base.obj("approval").put("edit", "unsupported")
        assertNull(hostedDecision(base))
    }

    @Test fun canonicalResponseUsesGenerationAndPromptId() = runBlocking<Unit> {
        val f = GroupFixture(GroupsPolicy(sessions = GroupSessionProtocol.Canonical))
        val prompt = json("kind" to "approval", "prompt_id" to "p7", "execution_generation" to 4,
            "command" to "Read sample", "choices" to listOf("once", "deny"))
        val body = mobile().put("prompts", array(listOf(prompt)))
        val item = snapshot(body).decisions(turn, true).single()
        f.before = { method, _ -> when (method) {
            "session.resume" -> body
            "approval.respond" -> json("status" to "resolved", "prompt_id" to "p7")
            else -> null
        } }
        MemberSessions(f.gateway).answer(turn, session, item, "deny")
        val args = f.named("approval.respond").single()
        assertEquals(4L, args.count("execution_generation"))
        assertEquals("p7", args.str("prompt_id"))
        assertFalse(args.has("request_id"))
        prompt.put("execution_generation", 8)
        refused { MemberSessions(f.gateway).answer(turn, session, item, "once") }
        assertEquals(1, f.writes.size)
    }

    @Test fun unknownOrUntrustedResponsesNeverBecomeNewSessions() = runBlocking<Unit> {
        val f = GroupFixture()
        val room = f.room("studio")
        val api = MemberSessions(f.gateway)
        f.before = { method, _ -> if (method == "session.resume") json("error" to
            json("code" to 5000, "message" to "temporary failure")) else null }
        refused { api.prepare(room, room.member("ivy")!!, "thread", null) }
        for (bad in listOf(mobile().put("messages_omitted", true), mobile().put("hidden", false),
                mobile().put("profile", "research"), mobile().put("title", "Private chat"),
                mobile().put("message_count", 200), mobile().put("stored_session_id", "different"))) {
            f.before = { _, _ -> bad }
            refused(TURN_CHANGED) { api.read(session) }
        }
        f.expectNoWrites()
    }
}
