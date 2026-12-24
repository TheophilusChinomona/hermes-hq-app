package com.hqbot.android

import com.hqbot.android.compare.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ChatComparisonsTest {
    private val now = 1_790_000_000_000L
    private val chat = ChatSnapshot(ThreadRef("otto", "one", "Sample"), "room")
    private fun sample(route: String = "shopping") = ComparisonSamples.sampleCall(route, "fixture")
    private fun turn(call: JSONObject = sample()) = obj("row_id" to 42, "timestamp" to now, "role" to "assistant",
        "tool_calls" to JSONArray().put(call))
    private fun rows(vararg values: JSONObject) = Bubble.history(obj("messages" to JSONArray(values.toList())))
    private fun frame(name: String, payload: JSONObject = obj("tool_id" to "fixture")) =
        GatewayEvent(name, "room", payload)

    @Test fun supportsAllFourTypesOnlyAsAssistantCalls() {
        for (route in listOf("shopping", "flights", "hotels", "orders")) {
            val content = turn(sample(route))
            val row = rows(content).single()
            assertEquals(route, row.comparisons.single().card.route)
            assertTrue(row.protectedTurn)
            assertTrue(row.text.isEmpty())
            assertFalse(row.json().toString().contains("argsText"))
            assertTrue(rows(content.copyObject().put("role", "user")).isEmpty())
            assertTrue(rows(content.copyObject().put("role", "tool")).isEmpty())
            assertTrue(rows(content.copyObject().put("redacted", true)).isEmpty())
            assertTrue(rows(content.copyObject().put("display_kind", "hidden")).isEmpty())
            assertTrue(rows(turn(sample(route).put("model_only", true))).isEmpty())
        }
    }

    @Test fun displayProjectionCannotFallBackToRawPrivateHistory() {
        val data = obj("messages" to JSONArray().put(turn()), "display_messages" to JSONArray())
        assertTrue(Bubble.history(data).isEmpty())
    }

    @Test fun rawToolResultsAreNeverUsedAndAReportedFailureSuppressesTheOffer() {
        val result = obj("role" to "tool", "tool_call_id" to "fixture", "content" to "untrusted output")
        assertEquals(1, rows(turn(), result).single().comparisons.size)
        assertTrue(rows(turn(), result.put("is_error", true)).isEmpty())
        val text = rows(turn().put("content", "Sample options"), result).single()
        assertEquals("Sample options", text.text)
        assertTrue(text.comparisons.isEmpty())
    }

    @Test fun rejectsDuplicateAndConflictingIdentities() {
        val content = turn()
        content.getJSONArray("tool_calls").put(sample("orders"))
        assertTrue(rows(content).isEmpty())
        assertTrue(rows(turn(sample().put("tool_id", "different"))).isEmpty())
    }
    @Test fun toolStartCannotGrantAReviewBeforeConfirmedCompletion() {
        val running = chat.consume(frame("tool.start", sample().put("summary", "raw payload")), now)
        assertTrue(running.comparisonEvents().isEmpty())
        assertFalse(running.rows.single().text.contains("payload"))
        val stopped = running.consume(frame("turn.interrupted"))
        assertTrue(stopped.comparisonEvents().isEmpty())
        val failed = running.consume(frame("tool.end", obj("tool_id" to "fixture", "error" to true)))
        assertTrue(failed.comparisonEvents().isEmpty())
        val done = running.consume(frame("tool.complete", obj("tool_id" to "fixture", "output" to "untrusted output")))
        assertEquals("shopping", (done.comparisonEvents().single() as ComparisonCard).route)
        assertFalse(done.cache().toString().contains("untrusted"))
        assertFalse(done.cache().toString().contains("products"))
        assertTrue(done.timeline(obj("tools" to false), "").rows.single().comparisons.isNotEmpty())
    }
    @Test fun completionCanCarryACardWithoutTextAndDoesNotDuplicateLiveCall() {
        val complete = frame("message.complete", turn())
        val cardOnly = chat.consume(complete, now)
        assertEquals(1, cardOnly.rows.single().comparisons.size)
        assertNotNull(completedRunVisible(chat, cardOnly, complete))
        val earlier = chat.consume(frame("tool.start", sample()), now).consume(frame("tool.complete"))
        assertEquals(1, earlier.consume(complete, now).comparisonEvents().filterIsInstance<ComparisonCard>().size)
    }
    @Test fun approvalsAndShoppingGuidanceAreSeparateAndDoNotAddWorkTabs() {
        val pages = Directory.shown(Engine.HERMES, obj())
        assertEquals("payments", Directory.search("Shopping", pages).first().id)
        assertEquals(listOf("more", "settings", "payments"), Directory.path(Directory["payments"]!!))
        assertTrue(Directory.shown(Engine.OPENCLAW, obj()).none { it.id == "payments" })
        assertTrue(pages.none { it.id in listOf("shopping", "flights", "orders", "hotels") })
    }

    @Test fun durableRowsAndQueueReceiptsRetainTheDecisionWithoutExposingTheProtocol() {
        val source = turn()
        val stored = rows(source).single()
        assertFalse(stored.needsStoredComparison())
        assertTrue(stored.copy(key = "stream").needsStoredComparison())
        assertTrue(stored.copy(rowId = null).needsStoredComparison())
        assertTrue(stored.copy(role = "tool").needsStoredComparison())
        val card = stored.comparisons.single().card
        val item = card.content.items.first()
        val p = ReviewBook(listOf(card)).propose(card, item.id, Ask.PRICE, now)!!
        assertFalse(p.allowedListing(setOf("example.com")))
        val command = p.action()!!.message
        assertNull(Draft("My draft").withComparison(command))
        val message = obj("row_id" to 43, "role" to "user", "content" to command)
        val history = rows(source, message)
        val shown = history.last()
        assertEquals("Notify me of a price drop: Pebble 18 L day pack", shown.text)
        assertTrue(shown.protectedTurn)
        assertEquals(ComparisonReply(item.id, Ask.PRICE), shown.comparisonReply)
        for (word in listOf("[Hermes HQ", "https://", "scheduled job")) assertFalse(shown.json().toString().contains(word))
        val queued = Queued.parse(obj("text" to command, "admission_id" to "a", "status" to "queued",
            "controls" to JSONArray().put("edit").put("steer")), 1)
        assertTrue(queued.controls.isEmpty())
        assertEquals(shown.text, queued.text)
        assertEquals(shown.comparisonReply, queued.comparisonReply)
        for (snapshot in listOf(chat.copy(rows = history), chat.copy(rows = listOf(stored), queue = listOf(queued)))) {
            val book = ReviewBook(snapshot.comparisonEvents())
            assertNull(book.propose(card, item.id, Ask.PRICE, now))
            assertNotNull(book.propose(card, item.id, Ask.PURCHASE, now))
        }
        val automatic = chat.copy(rows = listOf(stored), queue = listOf(queued.copy(automatic = true)))
        assertNotNull(ReviewBook(automatic.comparisonEvents()).propose(card, item.id, Ask.PRICE, now))
    }

    @Test fun ambiguousOrFailedCallsNeverAcquireAnOwner() {
        val first = turn()
        val other = turn().put("row_id", 45)
        assertTrue(rows(first, other).none { it.comparisons.isNotEmpty() })
        assertTrue(rows(first, other.put("model_only", true)).none { it.comparisons.isNotEmpty() })
        for (flag in listOf("cancelled", "redacted", "stopped", "read_only", "truncated", "partial"))
            assertTrue(flag, rows(turn(sample().put(flag, true))).isEmpty())
        val truncated = turn().put("display_content", "Only this sentence is shown")
        assertTrue(rows(truncated).single().comparisons.isEmpty())
        val hiddenResult = obj("role" to "function", "tool_call_id" to "fixture", "display_kind" to "hidden")
        assertTrue(rows(turn(), hiddenResult).isEmpty())
    }
}
