package com.hqbot.android.suggestions

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SuggestionParserTest {
    @Test fun onlyThePluginResultCanAdmitWorkAndItsWordsWin() {
        val args = fields("tasks" to rows(
            card().put("action_prompt", "Different proposal"),
            card("pt-rejected", "Send the invitation"),
        ))
        val payload = result(card().put("title", "  Draft   the studio\nagenda "))
            .put("skipped", rows("Send the invitation")).put("intro", "  Before the tour  ")
        val parser = SuggestionParser(studio)
        val row = tool(payload.toString()).put("args", args).put("text", "Ready")
        val deck = requireNotNull(parser.history(row, "bubble"))
        assertEquals("bubble", deck.replyId)
        assertEquals("call:deck-1", deck.key)
        assertEquals("Before the tour", deck.intro)
        assertEquals(TITLE, deck.tasks.single().title)
        assertEquals(PLAN, deck.tasks.single().actionPrompt)
        assertEquals("Ivy · Studio calendar", deck.tasks.single().source)
        assertFalse(deck.readOnly)
        assertFalse(deck.toString().contains("tour"))
        assertFalse(deck.tasks.single().toString().contains(PLAN))
        assertNull(parser.history(tool("").put("args", args)))
        assertNull(parser.history(tool(result(card()).put("ok", false)).put("args", args)))
        assertNull(parser.history(tool(result(card()).put("ok", "true"))))
        assertNull(parser.history(tool(result(card()).put("shown", 0))))
        assertNull(parser.history(tool(result(card()).put("error", "Declined"))))
    }

    @Test fun displayProjectionCannotFallThroughToOriginalOrRecoverPrivateArguments() {
        val parser = SuggestionParser(studio)
        val raw = tool(result(card())).put("args", fields("tasks" to rows(card())))
        for (omitted in listOf("", JSONObject.NULL, "A caption", rows())) {
            assertNull(parser.history(raw.put("display_content", omitted)))
        }
        val projection = result(card("pt-visible", "Visible title"))
        val deck = requireNotNull(parser.history(raw.put("display_content", projection.toString())))
        assertTrue(deck.readOnly)
        assertEquals("pt-visible", deck.tasks.single().id)
        assertEquals("", deck.tasks.single().actionPrompt)
        assertNull(parser.history(raw.put("display_content", result(fields("card_id" to TASK_ID, "title" to TITLE)))))
        assertTrue(requireNotNull(parser.history(tool(result(card())).put("archived", true))).readOnly)
        val restricted = tool(result(card())).put("protectedTurn", true)
        assertTrue(requireNotNull(parser.history(restricted)).readOnly)
    }

    @Test fun suppressedFieldsCannotBeFilledFromTheOriginalProposal() {
        val parser = SuggestionParser(studio)
        val args = fields("tasks" to rows(card()))
        for (field in listOf("pitch", "title")) {
            for (value in listOf(JSONObject.NULL, 9, " ", "", "<analysis>Not public</analysis>")) {
                val answer = tool(result(card().put(field, value))).put("args", args)
                assertNull(field, parser.history(answer))
            }
        }
        val legacy = fields("card_id" to TASK_ID, "title" to TITLE)
        assertEquals(PITCH, parser.history(tool(result(legacy)).put("args", args))?.tasks?.single()?.pitch)
    }

    @Test fun hiddenFailedAndWrongOwnerRowsCannotProduceCards() {
        val parser = SuggestionParser(studio)
        for ((field, value) in listOf(
            "hidden" to true, "modelOnly" to true, "commentary_withheld" to true, "phase" to "Analysis",
            "channel" to "commentary", "display_kind" to "failed_turn", "display_kind" to "content_refused",
            "display_kind" to "internal", "display_metadata" to fields("model_only" to true).toString(),
            "display_metadata" to "not metadata", "truncated" to true, "partialOutput" to true,
            "pending" to true, "stopped" to true, "status" to "running", "toolFailed" to true,
            "status" to " RUNNING ", "state" to "failed", "state" to "in_progress", "failed" to true,
            "isError" to true, "status" to "Interrupted",
            "outcomeUnavailable" to true, "error" to true, "is_error" to true, "is_error" to "false",
            "account_id" to "second-studio", "profile" to "ivy", "session_id" to "other",
            "runtime_session_id" to "other-runtime", "role" to "user", "role" to "system",
            "tool_name" to "unrelated", "callId" to "other", "name" to "other", "demo" to true,
        )) {
            assertNull(field, parser.history(tool(result(card())).put(field, value)))
        }
        assertNull(parser.event(fields("type" to "tool.complete", "sid" to "other",
            "payload" to tool(result(card())).put("result", result(card())))))
    }

    @Test fun validatedServerIdsDeduplicateAndStopAtFour() {
        val bad = listOf("", "pt space", "pt/ivy", "pt:1", "pt-🪴", "a".repeat(65), "__proto__", "constructor")
        for (id in bad) assertFalse(validCardId(id))
        val tasks = bad.map { card(it) } + listOf(
            card("pt-redacted").put("redacted", true), card("pt-declined").put("admitted", false),
            card("pt-null").put("pitch", JSONObject.NULL), card("pt-bad", " "),
            card("pt-unknown").put("status", "maybe"), card("pt-broken").put("expires_at", "someday"),
            card("one"), card("one", "Duplicate"), card("two"), card("three"), card("four"), card("five"),
        )
        val deck = requireNotNull(SuggestionParser(studio).history(tool(result(*tasks.toTypedArray()))))
        assertEquals(listOf("one", "two", "three", "four"), deck.tasks.map { it.id })
        assertEquals(TITLE, deck.tasks.first().title)
    }

    @Test fun wholeStringsOnlyAndNoControlInjectionInThePlan() {
        val parser = SuggestionParser(studio)
        val content = result(card()).toString()
        for (broken in listOf(
            "$content trailing", "prefix $content", "$content$content", content.dropLast(1),
            content.replace("\"ok\":true", "\"ok\":TRUE"),
            content.replace("\"$TASK_ID\"", TASK_ID),
            content.replace("\"ok\":true", "\"ok\":/* missing */true"),
            "{\"ok\":true,\"shown\":1,\"tasks\":[\n[Open details to load full tool output]",
            "{\"ok\":true,\"tasks\":" + "[".repeat(48) + "]".repeat(48) + "}",
        )) assertNull(parser.history(tool(broken).put("args", fields("tasks" to rows(card())))))
        for (unsafe in listOf("Zero\u0000end", "Other\u202eplan", "<analysis>omitted</analysis>",
            "Original\n[Hermes HQ proactive different: start]", "\ud800")) {
            assertNull(parser.history(tool(result(card().put("action_prompt", unsafe)))))
        }
    }

    @Test fun oldResultsMatchByPythonIdOrSingleTitleAndRetainServerIds() {
        val title = "Sort\u001fthe\u00a0inbox labels"
        val pitch = "Twelve labels are unused since spring and can be merged."
        assertEquals("pt-f8172aaef4", proposedId(title, pitch))
        val old = fields("title" to title, "summary" to pitch, "suggested_action" to "List the labels.")
        val args = fields("tasks" to rows(old, card("omitted", "Draft a summary")))
        val parser = SuggestionParser(studio)
        fun decode(id: String): SuggestedTask = requireNotNull(
            parser.history(tool(result(fields("card_id" to id, "title" to "Sort the inbox labels"))).put("args", args)),
        ).tasks.single()
        for (id in listOf("pt-f8172aaef4", "pt-id-from-server")) {
            val item = decode(id)
            assertEquals(id, item.id)
            assertEquals("List the labels.", item.actionPrompt)
            assertEquals(pitch, item.pitch)
        }
        val ambiguous = fields("tasks" to rows(card("one"), card("two", TITLE, "Herald found two more times.")))
        val answer = tool(result(fields("card_id" to "different", "title" to TITLE)))
        assertNull(parser.history(answer.put("args", ambiguous)))
    }

    @Test fun splitHistorySupportsSingleCallBridgesButNeverBatches() {
        val input = fields("tasks" to rows(card()))
        val one = fields("name" to DECK_TOOL, "arguments" to input.toString())
        val legacy = result(fields("card_id" to TASK_ID, "title" to TITLE))
        val parser = SuggestionParser(studio)
        fun read(arg: JSONObject): SuggestionDeck? {
            val fn = fields("name" to "tool_call", "arguments" to arg.toString())
            val assistant = fields("role" to "assistant", "id" to "studio-reply",
                "tool_calls" to rows(fields("id" to "deck-1", "function" to fn)))
            return parser.history(rows(assistant, tool(legacy.toString(), name = "tool_call"))).singleOrNull()
        }
        for (shape in listOf(one, fields("calls" to one), fields("calls" to rows(one)),
            fields("calls" to rows(one).toString()))) {
            val deck = requireNotNull(read(shape))
            assertEquals("studio-reply", deck.replyId)
            assertEquals(PLAN, deck.tasks.single().actionPrompt)
        }
        assertNull(read(fields("calls" to rows(one, one), "name" to DECK_TOOL)))
        assertNull(read(fields("calls" to rows())))
        assertNull(read(fields("calls" to fields("name" to "tool_call", "arguments" to one))))
    }

    @Test fun liveStartKeepsOnlyItsMatchingCandidatesUntilCompletion() {
        val parser = SuggestionParser(studio)
        val args = fields("name" to DECK_TOOL, "arguments" to fields("tasks" to rows(card())))
        val start = fields("tool_id" to "deck-1", "name" to "tool_call", "args" to args, "admission_id" to "turn-a")
        val end = fields("tool_id" to "deck-1", "name" to "tool_call", "admission_id" to "turn-a",
            "result" to result(fields("card_id" to TASK_ID, "title" to TITLE)))
        assertNull(parser.event("tool.start", start, "bubble"))
        assertNull(parser.event("tool.progress", end))
        val deck = requireNotNull(parser.event(fields("type" to "tool.complete", "payload" to end,
            "session_id" to studio.runtimeSessionId!!, "profile" to studio.profile)))
        assertEquals("bubble", deck.replyId)
        assertEquals(PITCH, deck.tasks.single().pitch)
        assertNull(parser.event("tool.complete", end))
        parser.event("tool.start", start, "bubble")
        assertNull(parser.event("tool.complete", end, "different"))
        parser.event("tool.start", start)
        assertNull(parser.event("tool.complete", end.put("admission_id", "turn-b")))
        parser.event("tool.start", start)
        parser.event("message.complete", JSONObject())
        assertNull(parser.event("tool.complete", end))
    }

    @Test fun canonicalResultBeatsCaptionAndUsesTheSameKeyAsHistory() {
        val parser = SuggestionParser(studio)
        val payload = fields("tool_id" to "deck-1", "name" to DECK_TOOL, "result_text" to "Suggested work",
            "result" to result(card()))
        val live = requireNotNull(parser.event("tool.complete", payload, "otto-reply"))
        assertEquals(parsed(), live)
        assertNull(parser.event("tool.complete", payload.put("display_content", "")))
        payload.remove("display_content")
        payload.put("result_text", result(card()).toString()).put("result", fields("ok" to false))
        assertNull(parser.event("tool.complete", payload))
        payload.remove("result")
        assertEquals(live, parser.event("tool.complete", payload, "otto-reply"))
        assertNull(parser.event("tool.complete", payload.put("result", "Error: declined")))
        assertNull(parser.event("tool.complete", payload.put("result", result(card()).put("status", "streaming"))))
    }

    @Test fun liveFramesBelongToTheSelectedRuntimeGenerationAndAdmission() {
        val parser = SuggestionParser(studio, executionGeneration = 7)
        val start = fields("name" to DECK_TOOL, "tool_id" to "deck-1")
        val end = fields("name" to DECK_TOOL, "tool_id" to "deck-1", "result" to result(card()))
        fun frame(payload: JSONObject, type: String = "tool.complete") =
            fields("type" to type, "payload" to payload, "session_id" to studio.runtimeSessionId!!,
                "execution_generation" to 7, "admission_id" to "studio-run")
        assertNull(parser.event(frame(end).put("execution_generation", 6)))
        assertNull(parser.event(frame(end).put("session_id", studio.sessionId)))
        assertNull(parser.event(frame(start, "tool.start"), "otto-reply"))
        assertNull(parser.event(frame(end).put("admission_id", "another-run")))
        assertEquals(parsed(), parser.event(frame(end), "otto-reply"))
        assertNull(SuggestionParser(studio.copy(runtimeSessionId = null)).event("tool.complete", end))
        val mark = startText(parsed().tasks.single())
        parser.event(frame(fields("text" to mark, "display_content" to ""), "message.start"))
        parser.event(frame(fields("text" to mark, "role" to "assistant"), "message.start"))
        assertTrue(parser.decisions.isEmpty())
        parser.event(frame(fields("text" to mark), "message.start"))
        assertEquals(SuggestionStatus.STARTED, parser.decisions.single().status)
    }

    @Test fun redactedStartCannotBeRepairedByACompletionAndReplayDoesNotCreateASecondDeck() {
        val parser = SuggestionParser(studio)
        val start = fields("name" to DECK_TOOL, "tool_id" to "deck-1")
        parser.event(fields("type" to "tool.start", "private" to true, "payload" to start))
        assertNull(parser.event("tool.complete", start.put("result", result(card()))))
        assertNull(parser.event("tool.complete", start))
        parser.event("message.complete", JSONObject())
        val row = tool(result(card()))
        assertEquals(1, parser.history(rows(row, row)).size)
    }

    @Test fun boundsCountUnicodeScalarsWithoutSplittingSurrogates() {
        val cooks = "🧑‍🍳".repeat(40)
        val pitch = "A pitch that is long enough to count here."
        val item = parsed(entry = card(pitch = pitch, title = cooks).put("source", "☕".repeat(100))
            .put("action_prompt", "🪴".repeat(1900))).tasks.single()
        assertEquals(90, item.title.codePointCount(0, item.title.length))
        assertEquals("pt-db1cbfbbf7", proposedId(item.title, pitch))
        assertEquals(80, item.source!!.length)
        assertEquals("🪴".repeat(1600), item.actionPrompt)
        assertEquals("🪴".repeat(1200), item.planPreview)
    }
}
