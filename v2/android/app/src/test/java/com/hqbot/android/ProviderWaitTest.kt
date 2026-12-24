package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class ProviderWaitTest {
    private val working = ChatSnapshot(ThreadRef("ivy", "sample", "A studio note"), "rt",
        running = true, generation = 3, subscription = "visible")
    private fun ChatSnapshot.receive(name: String, vararg pairs: Pair<String, Any>) =
        consume(GatewayEvent(name, "rt", obj(*pairs)), stamp = 123)
    private val wait = "⏳ Still waiting on the studio model"
    private fun waiting() = working.receive("thinking.delta", "text" to wait)

    @Test fun providerNoticesAreIndependentOfThoughtsAndSpinnerFrames() {
        val next = waiting()
        assertEquals("Still waiting on the studio model", next.providerWait)
        assertTrue(next.rows.isEmpty())
        for (status in listOf("Thinking", "⚙ unrelated", "Waiting on a model", "⏳ LoadingDock", "")) {
            val after = next.receive("thinking.delta", "text" to status)
            assertNull(after.providerWait)
            assertTrue(after.rows.isEmpty())
            assertTrue(after.running)
        }
    }

    @Test fun acceptsTheKnownFamiliesOnly() {
        val messages = listOf("Waiting on Ivy", "Loading the model", "Processing prompt",
            "No output", "No response yet", "Model returned no text", "Rate limited",
            "Provider overloaded", "Provider temporarily unavailable")
        for (prefix in listOf("⚙️ ", "↻ ", "⚠ ", "⏳")) for (message in messages) {
            assertEquals(message, ProviderWait.notice(obj("text" to "  " + prefix + message + "  ")))
        }
    }

    @Test fun summariesAreBoundedPublicAndSingleLine() {
        val text = "⏳ Loading HTTPS://sample.invalid/paper?color=test Bearer demo-phrase\nPrivate notes"
        assertEquals("Loading [address] [hidden]", ProviderWait.notice(obj("text" to text)))
        assertNull(ProviderWait.notice(obj("text" to text, "channel" to "analysis")))
        assertNull(ProviderWait.notice(obj("text" to text, "model_only" to true)))
        assertNull(ProviderWait.notice(obj("text" to text, "display_content" to "")))
        assertEquals(360, ProviderWait.notice(obj("text" to wait + "x".repeat(8192)))!!.length)
    }

    @Test fun staleOrOtherChatEventsCannotClearTheVisibleWait() {
        val next = waiting()
        assertSame(next, next.receive("message.start", "execution_generation" to 2))
        assertSame(next, next.receive("message.start", "subscription_id" to "archived"))
        assertSame(next, next.consume(GatewayEvent("message.delta", "foreign", obj("text" to "Hi"))))
        assertNull(next.receive("session.info", "execution_generation" to 4).providerWait)
    }

    @Test fun everyExitClearsTheWaitWithoutLeavingAnEntry() {
        for (name in listOf("message.delta", "message.interim", "message.complete", "message.start", "turn.started",
            "tool.start", "tool.generating", "tool.complete", "error", "turn.error", "turn.interrupted", "turn.complete",
            "reasoning.delta", "reasoning.available", "thinking.complete")) {
            val next = waiting().receive(name, "run_id" to "print", "text" to "New information")
            assertNull(name, next.providerWait)
            assertFalse(name, next.rows.any { "waiting" in it.text })
        }
        val stopped = waiting().receive("session.info", "running" to false)
        assertNull(stopped.providerWait)
        assertNull(stopped.receive("thinking.delta", "text" to wait).providerWait)
    }

    @Test fun completedThoughtShowsItsTimeOnlyOnTheOwningEntry() {
        val draft = waiting().receive("reasoning.delta", "text" to "Three", "run_id" to "note")
        assertTrue(draft.rows.single().partial)
        val note = draft.receive("thinking.complete", "run_id" to "note", "text" to "Three sheets.", "duration_s" to 2.5)
        assertEquals("2.5s", note.rows.single().thinkingTime())
        assertFalse(note.rows.single().partial)
        assertTrue(note.running)
        val final = note.receive("message.complete", "text" to "Finished", "run_id" to "reply", "duration_s" to 4)
        assertNull(final.rows.last().thinkingTime())
        assertEquals(listOf("Three sheets.", "Finished"), final.rows.map { it.text })
        assertFalse(final.running)
    }

    @Test fun hiddenInternalAndNonTextPayloadsStayOutOfTheTranscript() {
        for (event in listOf("reasoning.delta", "reasoning.available", "thinking.complete")) {
            assertTrue(working.receive(event, "text" to "Private", "model_only" to true).rows.isEmpty())
            assertTrue(working.receive(event, "text" to "Private", "display_kind" to "hidden").rows.isEmpty())
            assertTrue(working.receive(event, "text" to obj("hidden" to "Private")).rows.isEmpty())
        }
    }

    @Test fun durationNeverComesFromAnUnrelatedOrInvalidField() {
        for (invalid in listOf(0, -1, "12", 100000)) assertNull(obj("duration_s" to invalid).thinkingSeconds())
        val row = Bubble("n", "reasoning", "Summary", thinkingSeconds = 0.03)
        assertEquals("<0.1s", row.thinkingTime())
        assertEquals("3s", row.copy(thinkingSeconds = 3.0).thinkingTime())
        assertNull(row.copy(role = "tool").thinkingTime())
    }
}
