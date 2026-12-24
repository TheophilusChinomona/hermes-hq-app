package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ReplyStreamTest {
    private val ref = ThreadRef("ivy", "studio", "Sample")
    private val base = ChatSnapshot(ref, "demo", generation = 3)
    private fun ChatSnapshot.frame(type: String, vararg fields: Pair<String, Any?>, run: String = "one") =
        consume(GatewayEvent(type, "demo", obj(*fields).put("run_id", run), sequence + 1), 500 + sequence)
    private fun ChatSnapshot.delta(text: String, vararg extra: Pair<String, Any?>) =
        frame("message.delta", "text" to text, *extra)

    @Test fun overlapsUseUtf16AndDoNotRepeatTextAroundNullFrames() {
        val chat = base.delta("Hi 🪴", "segment" to 1, "offset" to 0)
            .delta("🪴 friend", "segment" to 1, "offset" to 3)
            .frame("message.delta", "text" to JSONObject.NULL)
            .delta("!", "segment" to 1, "offset" to 12)
        assertEquals("Hi 🪴 friend!", chat.rows.single().text)
        assertEquals("Hi 🪴 friend!", chat.frame("message.complete").rows.single().text)
        assertFalse(chat.cache().toString().contains("friend"))
    }

    @Test fun offsetGapWaitsForSnapshotOrFinalEvenIfMissingChunkArrives() {
        val broken = base.delta("Do ").delta("do it", "offset" to 7)
        assertTrue(broken.rows.isEmpty())
        val late = broken.delta("not ", "offset" to 3)
        assertTrue(late.rows.isEmpty())
        assertTrue(late.frame("message.complete").rows.isEmpty())
        val replaced = late.delta("Never", "replace" to true).delta(" now.", "offset" to 5)
        assertEquals("Never now.", replaced.rows.single().text)
        assertEquals("Do not do it", late.frame("message.complete", "text" to "Do not do it").rows.single().text)
    }

    @Test fun emptyReplacementsClearPreviousAnswerAndRetainNoPrivateSource() {
        val chat = base.delta("Earlier").delta("", "replace" to true)
        assertTrue(chat.rows.isEmpty())
        val hidden = chat.delta("<think>private")
        assertFalse(hidden.toString().contains("private"))
        assertTrue(hidden.rows.isEmpty())
        val visible = hidden.delta("</think>New")
        assertEquals("New", visible.rows.single().text)
        assertTrue(visible.frame("message.complete", "text" to "earlier", "display_content" to "").rows.isEmpty())
        assertTrue(visible.frame("message.complete", "display_content" to JSONObject.NULL).rows.isEmpty())
    }

    @Test fun interimSettlesIndependentlyOfTheNextSegmentAndReactionTarget() {
        val interim = base.delta("Checking", "segment" to 0)
            .frame("message.interim", "text" to "Checking…", "already_streamed" to true)
            .frame("message.interim", "text" to "Checking…", "already_streamed" to true)
        assertTrue(interim.rows.single().commentary)
        assertNull(interim.voiceReply())
        val showing = interim.frame("tool.start", "tool_id" to "r", "name" to "read_file")
            .frame("tool.complete", "tool_id" to "r", "result_text" to "Two files")
            .delta("Done", "segment" to 1)
        val done = showing.frame("message.complete", "text" to "Done\nMEDIA: /Studio/report.png",
            "persisted_turn" to obj("final_assistant_row_id" to 500))
        assertEquals(listOf("Checking…", "Two files", "Done"), done.rows.map { it.text })
        assertEquals(listOf("assistant", "tool", "assistant"), done.rows.map { it.role })
        assertEquals(500L, done.rows.last().reactionTarget)
        assertEquals("report.png", done.rows.last().media.single().name)
        assertFalse(done.rows.any { it.partial })
        assertNull(done.stream)
        val repeated = done.frame("message.complete", "text" to "Done",
            "persisted_turn" to obj("final_assistant_row_id" to 500), run = "two")
        assertEquals(done.rows, repeated.rows)
        assertTrue(cachedSnapshot(done.cache())!!.rows.first().commentary)
    }

    @Test fun changedSegmentsRetainTheInterveningToolAndDiscardOlderFrames() {
        val chat = base.delta("Looking", "segment" to 0)
            .frame("tool.start", "id" to "a").delta("Found ", "segment" to 1, "offset" to 0)
            .delta("late", "segment" to 0).delta("it", "segment" to 1, "offset" to 6)
        assertEquals(listOf("Looking", "Working…", "Found it"), chat.rows.map { it.text })
        assertEquals("Found it", chat.frame("message.complete").rows.last().text)
    }

    @Test fun overlappingToolCompletionsPreserveLiveLabelAndAnswerInEveryLayout() {
        val chat = base.frame("tool.start", "id" to "a", "name" to "Read")
            .frame("tool.start", "id" to "b", "name" to "Check")
            .frame("tool.complete", "id" to "b", "summary" to "Ready")
        assertTrue(chat.rows.hasActiveStep())
        assertEquals("Read", chat.rows.currentTool()?.label)
        val first = chat.delta("Found")
        val second = first.frame("tool.complete", "id" to "a", "summary" to "Loaded")
        assertEquals(first.stream, second.stream)
        val done = second.delta(" it.").frame("message.complete", "text" to "Found it.")
        for (style in toolStyles.keys) {
            val prefs = obj("toolStyle" to style)
            assertEquals(listOf("Loaded", "Ready", "Found it."), done.timeline(prefs, "").rows.map { it.text })
            assertEquals("Found it.", done.timeline(prefs.put("keepSteps", false), "").rows.single().text)
        }
        assertEquals(done.rows, done.frame("tool.progress", "id" to "a", "summary" to "stale").rows)
        assertEquals(done.rows, done.frame("tool.start", "id" to "a").rows)
    }

    @Test fun quietHeartbeatSettlesAllStepsAndLateFinalRevisesOneRow() {
        val stopped = base.copy(revision = 8).frame("tool.start", "id" to "a", "name" to "Find")
            .delta("First draft").frame("session.info","running" to false, "revision" to 7)
        assertFalse(stopped.running)
        assertEquals(8L, stopped.revision)
        assertFalse(stopped.rows.any { it.partial })
        val late = stopped.frame("message.complete", "text" to "Revised")
            .frame("tool.complete", "id" to "a", "result_text" to "Found")
        assertEquals(listOf("Found", "Revised"), late.rows.map { it.text })
        assertFalse(late.running)
        assertNull(late.stream)
    }

    @Test fun hiddenAndSilentResponsesNeverEnterDisplayOrCachedTranscript() {
        val channels = listOf("channel" to "analysis", "phase" to "analysis",
            "modelOnly" to true, "display_kind" to "failed_turn", "commentary_withheld" to true)
        for (hidden in channels) {
            val frame = base.delta("secret", hidden).frame("message.complete", "text" to "secret", hidden)
            assertTrue(frame.rows.isEmpty())
            assertFalse(frame.cache().toString().contains("secret"))
            assertNull(Bubble.parse(obj("role" to "assistant", "content" to "secret", hidden), 0))
        }
        val row = obj("role" to "assistant", "text" to "private",
            "content" to JSONArray().put(obj("type" to "image", "path" to "/Studio/photo.png")),
            "display_content" to JSONArray().put(obj("type" to "text", "display_content" to "Public", "text" to "private")))
        val shown = requireNotNull(Bubble.parse(row, 0))
        assertEquals("Public", shown.text)
        assertTrue(shown.media.isEmpty())
        for (silent in listOf("[SILENT]", "NO_REPLY", "HEARTBEAT_OK", "[No response needed]")) {
            assertNull(Bubble.parse(obj("role" to "assistant", "content" to silent), 0))
            assertEquals(silent, Bubble.parse(obj("role" to "user", "content" to silent), 0)!!.text)
        }
    }

    @Test fun privateReasoningCannotLeakAcrossSplitTagsOrLiteralExamples() {
        assertEquals("Here ", replyText("Here <thi", true))
        assertEquals("", replyText("<think>unclosed"))
        assertEquals("Here <think> is a tag", replyText("Here <think> is a tag"))
        assertEquals("Done", replyText("<think>A<analysis>B</analysis></think>\nDone"))
        assertEquals("one two", replyText("one <reasoning>omit</reasoning> two"))
        val examples = "Use `<think>example</think>`\n```xml\n<analysis>code</analysis>\n```"
        assertEquals(examples, replyText(examples))
        val final = base.delta("<thi").delta("nk>private</think>").delta("Here").frame("message.complete")
        assertEquals("Here", final.rows.single().text)
        assertFalse(final.cache().toString().contains("private"))
    }
    @Test fun sealedDraftKeepsOnlyPublicWordsAndReopensForANewTurn() {
        val prior = base.delta("<think>hidden</think>Visible.").frame("session.info", "running" to false)
        assertEquals("Visible.", prior.stream?.source)
        assertEquals("Visible.", prior.delta("Stale").rows.single().text)
        val current = prior.frame("message.start", run = "two")
            .frame("message.delta", "text" to "Another.", run = "two")
        assertEquals(listOf("Visible.", "Another."), current.rows.map { it.text })
        assertEquals(current.rows, current.frame("message.complete", "text" to "Stale.").rows)
        assertTrue(current.frame("message.complete", "text" to "Stale.").running)
    }

    @Test fun replayedInterimAfterAToolRemainsASingleComment() {
        val prior = base.delta("Checking").frame("message.interim", "text" to "Checking")
            .frame("tool.start", "id" to "director", "name" to "Inspect")
            .frame("message.interim", "already_streamed" to true, "text" to "Checking")
        assertEquals(1, prior.rows.count { it.commentary })
        assertEquals(1, prior.rows.count { it.role == "tool" })
    }
}
