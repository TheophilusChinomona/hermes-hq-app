package com.hqbot.android.offers

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OfferParserTest {
    private val parser = OfferParser(studioScope)

    @Test fun listAndIdOnlyGoalAreDistinctAndOnlyUseStructuredFields() {
        val list = parser.parse(listRow()).single()
        val plan = parser.parse(goalRow()).single()
        assertEquals(OfferKind.LIST, list.kind)
        assertEquals("proposal:tour", list.key)
        assertEquals("Studio tours", list.title)
        assertEquals(OfferKind.PLAN, plan.kind)
        assertEquals("proposal:first-plan", plan.key)
        assertNull(plan.title)
        val rendered = listRow().apply {
            put("text", "A list is waiting.")
            put("content", checkNotNull(remove("result")).toString())
        }
        assertEquals(list, parser.history(rendered).single())
        assertEquals(OfferKind.GOAL, parser.history(tool("goals_offer", goalOffer("goal"))).single().kind)
        assertEquals(OfferKind.GOAL_TASKS, parser.parse(goalRow("tasks")).single().kind)
        assertEquals(OfferKind.CHECK_IN, parser.parse(goalRow("checkin")).single().kind)
    }

    @Test fun storedBridgePairsByIdAndPrefersNoPromptOverAnAmbiguousPair() {
        val bridge = obj("calls" to arr(obj("name" to "tasks_update", "arguments" to closeArgs())))
        val result = obj("role" to "tool", "tool_name" to "tasks_update", "tool_call_id" to "call-a",
            "content" to closing().toString())
        val cards = parser.history(arr(start("tool_call", bridge), result))
        assertEquals("closure:desk:3", cards.single().key)
        assertTrue(parser.history(result).isEmpty())
        val batch = obj("calls" to arr(bridge.first("calls"), bridge.first("calls")))
        assertTrue(parser.history(arr(start("tool_call", batch), result)).isEmpty())
        assertTrue(parser.history(arr(start("tasks_update", closeArgs()),
            start("tasks_update", closeArgs().put("id", "another")), result)).isEmpty())
        assertTrue(parser.history(arr(start("tasks_update", closeArgs()), obj("role" to "user"), result)).isEmpty())
    }

    @Test fun liveBridgeUsesSingleStartAndUnwrapsStringArguments() {
        val inner = obj("name" to "tasks_update", "arguments" to closeArgs().toString())
        val args = obj("calls" to arr(inner).toString())
        val begin = obj("type" to "tool.start", "session_id" to CHAT,
            "payload" to obj("tool_id" to "live-1", "name" to "tool_call", "args" to args))
        val finish = obj("type" to "tool.complete", "session_id" to CHAT,
            "payload" to obj("tool_id" to "live-1", "name" to "tool_call", "result" to closing().toString()))
        assertTrue(parser.parse(begin).isEmpty())
        assertTrue(parser.event("tool.progress", finish.getJSONObject("payload")).isEmpty())
        assertEquals("closure:desk:3", parser.event(finish).single().key)
        assertTrue(parser.event(finish).isEmpty())
        parser.event(begin)
        parser.event("message.complete", obj())
        assertTrue(parser.event(finish).isEmpty())
    }

    @Test fun aBridgeMayCompleteWithEmptyArgsButNeverReplaceThePairedInstruction() {
        val call = obj("name" to "tasks_update", "arguments" to closeArgs())
        fun startBridge() = parser.event("tool.start",
            obj("tool_id" to "one", "name" to "tool_call", "args" to obj("calls" to arr(call))))
        fun complete(args: JSONObject) = parser.event("tool.complete",
            obj("tool_id" to "one", "name" to "tool_call", "args" to args, "result" to closing()))
        startBridge()
        assertEquals("closure:desk:3", complete(obj()).single().key)
        assertTrue(complete(obj()).isEmpty())
        startBridge()
        assertTrue(complete(obj("calls" to arr(call, call))).isEmpty())
        startBridge()
        val conflict = call.duplicate().put("arguments", closeArgs().put("id", "other"))
        assertTrue(complete(obj("calls" to arr(conflict))).isEmpty())
        startBridge()
        assertTrue(complete(obj("calls" to "not a call")).isEmpty())
    }

    @Test fun canonicalLiveAndHistoryHaveTheSameKeyAndRespectScope() {
        val end = obj("type" to "tool.complete", "session_id" to CHAT,
            "payload" to obj("name" to "tasks_offer", "result_text" to obj("offer" to listOffer()).toString(),
                "tool_id" to "list-call"))
        assertEquals(parser.history(listRow()).single(), parser.parse(end).single())
        assertTrue(parser.parse(end.duplicate().put("session_id", "other")).isEmpty())
        assertTrue(parser.parse(end.duplicate().put("profile", "research")).isEmpty())
        assertTrue(parser.parse(end.duplicate().put("account_id", "other")).isEmpty())
        val runtime = OfferParser(studioScope.copy(runtimeSessionId = "running"))
        assertEquals(1, runtime.event(end.duplicate().put("session_id", "running")).size)
        assertTrue(parser.parse(listRow(listOffer().put("session_id", "other"))).isEmpty())
        assertTrue(parser.parse(listRow(listOffer().put("bot", "research"))).isEmpty())
        assertTrue(parser.parse(closeRow(closing().put("chat", obj("profile" to PROFILE, "session_id" to "other")))).isEmpty())
    }

    @Test fun aProtectedEnvelopeOrNestedRecordCannotCreateAnEditableCard() {
        val begin = obj("type" to "tool.start", "read_only" to true,
            "payload" to obj("name" to "tasks_update", "args" to closeArgs(), "tool_id" to "turn"))
        val end = obj("type" to "tool.complete",
            "payload" to obj("name" to "tasks_update", "result" to closing(), "tool_id" to "turn"))
        parser.event(begin)
        assertTrue(parser.event(end).single().locked)
        parser.event(begin.duplicate().put("read_only", false))
        assertTrue(parser.event(end.duplicate().put("protectedTurn", true)).single().locked)
        assertTrue(parser.parse(listRow(listOffer().put("protectedTurn", true))).single().locked)
        parser.event(begin)
        parser.event("message.complete", obj("role" to "assistant"))
        assertTrue(parser.event(end).isEmpty())
    }

    @Test fun aDisplayOmissionNeverFallsBackToPrivateContent() {
        for (field in listOf("model_only", "modelOnly", "hidden", "pending", "truncated", "toolFailed",
            "redacted", "partialOutput", "stopped", "outcomeUnavailable", "is_error")) {
            assertTrue(field, parser.parse(listRow().put(field, true)).isEmpty())
        }
        for (kind in listOf("hidden", "auto_continue", "internal", "commentary", "failed_turn", "content_refused")) {
            assertTrue(kind, parser.parse(listRow().put("display_kind", kind)).isEmpty())
        }
        for (empty in listOf("", JSONObject.NULL, arr())) {
            assertTrue(parser.parse(listRow().put("display_content", empty)).isEmpty())
        }
        assertTrue(parser.parse(listRow().put("display_metadata", obj("model_only" to true).toString())).isEmpty())
        assertTrue(parser.parse(listRow().put("channel", "analysis")).isEmpty())
        assertTrue(parser.parse(listRow().put("phase", "Analysis")).isEmpty())
        assertTrue(parser.parse(listRow().put("display_content", obj("offer" to listOffer()).toString())).single().locked)
        val copy = listRow().put("reasoning", "fictional-private-field").put("context", "fictional-internal-field")
        val parsed = parser.parse(copy).single().toString()
        assertFalse(parsed.contains("fictional-private-field"))
        assertFalse(parsed.contains("fictional-internal-field"))
    }

    @Test fun userTextAssistantProseAndNonProposalToolsCannotMintActions() {
        val text = obj("offer" to listOffer()).toString()
        for (role in listOf("user", "assistant", "system", "note")) {
            assertTrue(parser.parse(obj("role" to role, "content" to text, "name" to "tasks_offer")).isEmpty())
        }
        for (name in listOf("tasks_add", "todo.updated", "goals_update", "patch", "other")) {
            assertTrue(parser.parse(tool(name, text)).isEmpty())
        }
        val row = listRow()
        assertTrue(parser.parse(row.put("role", "user").put("payload", row.duplicate()).put("type", "tool.complete")).isEmpty())
        assertTrue(parser.event("message.delta", obj("text" to text)).isEmpty())
        assertTrue(parser.event("tool.complete", obj("name" to "tasks_offer", "summary" to text)).isEmpty())
        assertTrue(parser.parse(tool("tasks_offer", "Here is the answer " + text)).isEmpty())
        assertTrue(parser.parse(tool("tasks_offer", text + text)).isEmpty())
        assertTrue(parser.parse(tool("tasks_offer", text + " ".repeat(512_000))).isEmpty())
    }

    @Test fun refusedMalformedAndContradictoryResultsFailClosed() {
        for (failure in listOf(obj("ok" to false), obj("success" to false), obj("is_error" to true),
            obj("error" to "declined"), obj("status" to "failed"), obj("held" to true))) {
            assertTrue(parser.parse(tool("tasks_offer", failure.put("offer", listOffer()))).isEmpty())
        }
        assertTrue(parser.parse(goalRow().apply { getJSONObject("result").put("held", true) }).isEmpty())
        assertTrue(parser.parse(goalRow().apply { getJSONObject("result").put("kind", "goal") }).isEmpty())
        assertTrue(parser.parse(listRow().put("content", obj("offer" to listOffer("other")))).isEmpty())
        assertTrue(parser.parse(listRow().put("tool_name", "goals_offer")).isEmpty())
        assertTrue(parser.parse(listRow().put("args", obj("list" to "Other"))).isEmpty())
        assertTrue(parser.parse(listRow(listOffer().put("state", "waiting"))).isEmpty())
        assertTrue(parser.parse(listRow(listOffer().put("tasks", arr(obj("title" to "First"), "invalid")))).isEmpty())
        assertTrue(parser.parse(listRow(listOffer().put("tasks", arr(*Array(21) { obj("title" to "Task $it") })))).isEmpty())
        assertTrue(parser.parse(listRow(listOffer().put("why", "password=fictional-example"))).isEmpty())
        for (id in listOf(".", "..", "/escape", "a?b", "a#b", "%2Fdesk", "a\\b", "t\n", "a\u202eb", "")) {
            assertTrue(id, parser.parse(listRow(listOffer(id))).isEmpty())
        }
    }

    @Test fun closureRequiresMatchingIntentTaskOwnerReasonAndIntegerRevision() {
        val direct = parser.parse(closeRow()).single()
        assertEquals(OfferKind.CLOSE, direct.kind)
        assertEquals(direct, parser.parse(tool("tasks_update", obj("task" to closing()), closeArgs())).single())
        assertEquals(direct, parser.parse(tool("tasks_update", obj("tasks" to arr(task("other"), closing())), closeArgs())).single())
        assertTrue(parser.parse(tool("tasks_update", obj("tasks" to arr(closing(), closing())), closeArgs())).isEmpty())
        assertTrue(parser.parse(tool("tasks_update", closing())).isEmpty())
        assertTrue(parser.parse(tool("tasks_update", closing(), closeArgs().put("id", "other"))).isEmpty())
        assertTrue(parser.parse(tool("tasks_update", closing(), closeArgs().put("offer_done", "Different"))).isEmpty())
        assertTrue(parser.parse(closeRow(task())).isEmpty())
        assertTrue(parser.parse(closeRow(closing().put("who", "bot"))).isEmpty())
        assertTrue(parser.parse(closeRow(closing().put("bot", "research"))).isEmpty())
        for (value in listOf<Any>("3", -1, 1.5, JSONObject.NULL, 9007199254740992L, true)) {
            assertTrue(parser.parse(closeRow(closing().put("rev", value))).isEmpty())
        }
        for (key in listOf("by", "kept", "kind")) {
            val task = closing()
            task.getJSONObject("offer").put(key, if (key == "kept") true else "other")
            assertTrue(parser.parse(closeRow(task)).isEmpty())
        }
    }

    @Test fun askedCompletionRequiresBothDoneAndExplicitAsked() {
        val done = task().put("status", "done").put("asked", true)
        val args = obj("status" to "done", "id" to "desk")
        assertTrue((parser.parse(tool("tasks_update", done, args)).single() as Closure).askedDone)
        assertTrue(parser.parse(tool("tasks_update", done, obj())).isEmpty())
        assertTrue(parser.parse(tool("tasks_update", done.duplicate().put("asked", false), args)).isEmpty())
        assertTrue(parser.parse(tool("tasks_update", done.duplicate().put("who", "bot"), args)).isEmpty())
        assertTrue(parser.parse(tool("tasks_update", done.duplicate().put("status", "open"), args)).isEmpty())
    }
}
