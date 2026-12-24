package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SessionReadingsTest {
    private val thread = ThreadRef("ivy", "saved", "Colors")
    private val active = ChatSnapshot(thread, "rt", generation = 9, subscription = "sub", replayEpoch = "era")
    private val rich = obj("usage" to obj("input" to 200L, "prompt" to 1220, "output" to 92, "calls" to 3,
        "avg_tps" to 11.1, "avg_latency_s" to 8.4, "context_used" to 1900, "context_max" to 128000,
        "cache_hit_pct" to 32.8, "cost_usd" to 0.0062, "reasoning" to 70, "compressions" to 1))

    @Test fun sidebarKeepsOnlySafeFieldsAndRoundTripsWithoutGuessingCharges() {
        val input = obj("profile" to "ivy", "id" to "saved", "model" to "Studio",
            "git_branch" to "proposal", "source" to "telegram", "handoff_state" to "pending",
            "handoff_platform" to "whatsapp", "message_count" to 34, "estimated_cost_usd" to 0.25,
            "actual_cost_usd" to "0.12", "input_tokens" to 0, "output_tokens" to -1,
            "token" to "fictional-access", "api_key" to "fictional-key", "authorization" to "do not save")
        val parsed = ThreadRef.parse(input)!!
        val encoded = parsed.json()
        assertFalse(encoded.has("token") || encoded.has("api_key") || encoded.has("authorization"))
        assertEquals(SavedSessionInfo("Studio", "proposal", "telegram", "", null, 0.25, 34, 0, null), parsed.savedInfo)
        assertEquals(parsed.savedInfo, ThreadRef.parse(encoded)!!.savedInfo)
        assertEquals(SavedSessionInfo(), ThreadRef.parse(obj("id" to "old"))!!.savedInfo)
    }

    @Test fun malformedMetadataDoesNotTurnIntoNumbersOrAllowExtraRows() {
        val details = SavedSessionInfo.read(obj("message_count" to 1e30, "input_tokens" to true, "model" to "a\nCost: 1",
            "actual_cost_usd" to -1, "estimated_cost_usd" to JSONObject.NULL, "git_branch" to "a".repeat(260)))
        assertEquals(SavedSessionInfo(), details)
        assertEquals(0.0, SavedSessionInfo.read(obj("actual_cost_usd" to 0)).actualCost)
    }

    @Test fun runtimeAndCompletionMergeSparseUpdatesWithoutMistakingAReplyForUsage() {
        val current = snapshot(thread, obj("stored_session_id" to "saved", "session_id" to "rt",
            "info" to obj("profile_name" to "ivy", "model" to "Brush", "cwd" to "/studio",
                "git_branch" to "blue", "reasoning_effort" to "high", "fast" to true).put("usage", rich.get("usage"))))
        val updated = current.consume(GatewayEvent("session.usage", "rt", obj("output" to 108, "cache_hit_pct" to 137)))
            .consume(GatewayEvent("message.complete", "rt", obj("text" to "Ready", "calls" to 1,
                "usage" to obj("total" to 1500, "cost_usd" to JSONObject.NULL))))
        assertEquals("blue", updated.liveInfo.branch)
        assertEquals("/studio", updated.liveInfo.cwd)
        assertEquals(true, updated.liveInfo.fast)
        assertEquals("high", updated.liveInfo.effort)
        assertEquals(ChatUsage(1500, 200, 108, 1220, 70, 3, 1, 0.0062, 100.0, 11.1, 8.4, 1900, 128000),
            updated.liveInfo.usage)
    }

    @Test fun oldOrUnownedEventsCannotMixSessionTotals() {
        for ((key, value) in listOf("subscription_id" to "old", "execution_generation" to 8,
            "replay_epoch" to "old", "profile" to "other", "stored_session_id" to "other")) {
            val next = active.consume(GatewayEvent("session.usage", "rt", obj(key to value, "total" to 5)))
            assertNull(key, next.liveInfo.usage.total)
        }
        for (sid in listOf("other", "", "saved")) {
            assertNull(active.consume(GatewayEvent("session.usage", sid, rich)).liveInfo.usage.total)
            assertNull(active.consume(GatewayEvent("session.usage", sid, rich)).liveInfo.usage.input)
        }
    }

    @Test fun fallbackShowsOnlyAnsweringIdsAndClearsOnRestore() {
        val event = obj("text" to "Model fallback: Brush via hub failed (private failure); using Ink via studio. Primary retry eligible in 4s")
        val fallback = active.consume(GatewayEvent("status.update", "rt", event))
        assertEquals("Ink", fallback.liveInfo.answeredBy)
        assertEquals("studio", fallback.liveInfo.via)
        assertFalse(fallback.liveInfo.toString().contains("private failure"))
        val cleared = fallback.consume(GatewayEvent("status.update", "rt", obj("text" to "Primary model restored: Brush")))
        assertEquals("", cleared.liveInfo.answeredBy)
    }

    @Test fun breakdownIsOnlyAFallbackWithARealLimit() {
        val statistics = ChatUsage(input = 40)
        assertSame(statistics, statistics.withBreakdown(obj("context_used" to 100)))
        val estimate = statistics.withBreakdown(obj("context_max" to 10000, "context_used" to 119,
            "cost_usd" to 88, "calls" to 14))
        assertEquals(ChatUsage(input = 40, max = 10000, used = 119, estimated = true), estimate)
        assertSame(estimate, estimate.withBreakdown(obj("context_max" to 12000)))
        assertEquals(ChatUsage(input = 40, used = 222, max = 9000),
            estimate.merge(obj("context_max" to 9000, "context_used" to 222)))
    }

    @Test fun fullReadingNeedsOneScopedReadAndNoResumeEvenWhenReadOnly() = runTest {
        val calls = mutableListOf<String>()
        var chat = active
        val gateway = object : HqApi by DemoGateway("ivy", SampleWorkspace(), this, {}) {
            override val readOnly = true
            override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                assertTrue(GatewayReads.permits(method, params))
                assertEquals(setOf("session_id"), params.keys().asSequence().toSet())
                assertEquals("rt", params.getString("session_id"))
                assertEquals("ivy", scopedParams(profile, method, params).text("profile"))
                calls += method
                return rich
            }
        }
        refreshChatUsage(gateway, chat, { chat }) { chat = it }
        assertEquals(listOf("session.usage"), calls)
        assertEquals(1220L, chat.liveInfo.usage.prompt)
        refreshChatUsage(gateway, chat.copy(runtime = ""), { chat }) { fail() }
        assertEquals(1, calls.size)
    }

    @Test fun failureReadsContextOnceAndKeepsChargesUnknown() = runTest {
        var chat = active
        val calls = mutableListOf<String>()
        val gateway = object : HqApi by DemoGateway("ivy", SampleWorkspace(), this, {}) {
            override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                calls += method
                if (method == "session.usage") throw GatewayError()
                return obj("context_max" to 128000, "context_used" to 1200, "cost_usd" to 42)
            }
        }
        refreshChatUsage(gateway, chat, { chat }) { chat = it }
        assertEquals(listOf("session.usage", "session.context_breakdown"), calls)
        assertEquals(ChatUsage(used = 1200, max = 128000, estimated = true), chat.liveInfo.usage)
    }

    @Test fun newStreamDataWinsOverALateSheetReading() = runTest {
        var chat = active
        val gateway = object : HqApi by DemoGateway("ivy", SampleWorkspace(), this, {}) {
            override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                chat = active.consume(GatewayEvent("session.usage", "rt", rich))
                return obj("total" to 1, "context_max" to 1, "cost_usd" to 1)
            }
        }
        refreshChatUsage(gateway, chat, { chat }) { fail() }
        assertEquals(128000L, chat.liveInfo.usage.max)
    }

    @Test fun secondRuntimeRetiresSheetAndMisaddressedAnswersAreIgnored() = runTest {
        var chat = active
        var reads = 0
        val gateway = object : HqApi by DemoGateway("ivy", SampleWorkspace(), this, {}) {
            override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                reads++
                chat = active.copy(runtime = "reconnected")
                return rich
            }
        }
        refreshChatUsage(gateway, chat, { chat }) { fail() }
        assertEquals(1, reads)
        for ((field, wrong) in listOf("session_id" to "other", "stored_session_id" to "other",
            "profile_name" to "other", "profile" to "other", "subscription_id" to "other",
            "replay_epoch" to "other", "execution_generation" to 8)) {
            assertFalse(active.acceptsUsage(obj(field to wrong)))
        }
    }
}
