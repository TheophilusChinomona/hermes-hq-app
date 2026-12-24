package com.hqbot.android

import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BotReplyPreviewTest {
    private fun canonical() = obj("id" to "studio", "profile" to "ivy", "hidden" to true,
        "preview" to "New question", "message_count" to 3, "last_active" to 100)
    private fun bot(data: JSONObject = canonical()) =
        Bot.parse(obj("name" to "ivy", "canonical_session" to data))!!
    private val owner = bot().primaryMark!!
    private fun message(role: String, words: String, id: Long) = obj("row_id" to id,
        "timestamp" to 100 + id, "role" to role, "content" to words)
    private fun page(vararg rows: JSONObject) = obj("messages" to JSONArray(rows.toList()))
    private val early = message("user", "When?", 1)
    private val last = message("assistant", "Friday.", 2)
    private val ask = message("user", "What time?", 3)

    @Test fun knownMainOnlyWithoutPrivateOrArchivedOwners() {
        assertEquals("studio", owner.session)
        assertNull(bot(canonical().put("source", "kanban_task")).primaryMark)
        assertNull(bot(canonical().put("archived", true)).primaryMark)
        assertNull(bot(canonical().put("profile", "default")).primaryMark)
        assertNull(bot(obj("id" to "studio")).primaryMark)
        assertFalse(bot().json().toString().contains("New question"))
    }

    @Test fun latestSettledAssistantWinsRegardlessOfWireOrderAndNewestQuestion() {
        val result = botTailPage(owner, page(ask, last, early))
        assertEquals("Friday.", result.line)
        assertEquals(103000L, result.newest)
        assertTrue(result.settled)
    }

    @Test fun neitherSilentToolPhaseNorBackgroundDeliverySupersedesTheReply() {
        for (other in listOf("[SILENT]", "NO_REPLY", "HEARTBEAT_OK", "[System note: Board status]",
            "[Cron delivery: Daily]\nReport", "Message from agent 'bot': private", "<analysis>private</analysis>")) {
            assertEquals(other, "Friday.", botTailPage(owner, page(early, last, message("assistant", other, 4))).line)
        }
        for (extra in listOf("channel" to "analysis", "model_only" to true, "partial" to true,
            "phase" to "commentary", "display_kind" to "hidden", "finish_reason" to "tool_calls")) {
            val other = message("assistant", "Unsettled", 8).put(extra.first, extra.second)
            assertEquals("Friday.", botTailPage(owner, page(early, last, other)).line)
        }
        val foreign = message("user", "Message from agent 'cedar': notes", 4)
        assertEquals("Friday.", botTailPage(owner, page(early, last, foreign, message("assistant", "Private", 5))).line)
    }

    @Test fun stripsDecorationsAndPrivateReasoningWithoutBreakingEmoji() {
        val words = "<think>internal</think>**At**\n\n[studio](https://example.test) " + "🍁".repeat(300)
        val shown = botTailPage(owner, page(early, message("assistant", words, 6))).line
        assertTrue(shown.startsWith("At studio 🍁"))
        assertEquals(200, shown.codePointCount(0, shown.length))
        assertTrue(shown.endsWith("🍁"))
        assertEquals("", botTailPage(owner, page(early, ask)).line)
    }

    @Test fun noCrossProfileOrCrossSessionTail() {
        for (body in listOf(obj(), page(last).put("profile", "otto"), page(last).put("session_id", "wrong"),
            page(JSONObject(last.toString()).put("profile", "otto")), page(last).put("error", "busy")))
            assertThrows(GatewayError::class.java) { botTailPage(owner, body) }
    }

    @Test fun deepReadOnlyWhenToolRowsHideTheEarlierReply() = runBlocking {
        val calls = mutableListOf<String>()
        val tools = Array(30) { message("tool", "Output", it + 10L) }
        val demo = DemoGateway("default", SampleWorkspace(), this) {}
        val api = object : HqApi by demo {
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
                assertEquals("ivy", profile)
                assertEquals("GET", method)
                assertNull(body)
                calls += path
                return if (calls.size == 1) page(*tools) else page(early, last, *tools)
            }
        }
        val result = readBotReply(api, owner) { true }
        assertEquals("Friday.", result.line)
        assertEquals(listOf(30, 160).map {
            "/api/sessions/studio/messages?limit=$it&order=latest&inline_images=false"
        }, calls)
    }

    @Test fun reportsThatAskNothingLeaveABotChatRead() = runBlocking {
        val report = message("user", "[Cron delivery: Daily notes]\nThe print run finished.", 4)
        val filed = message("assistant", "Filed the notes.", 5)
        val asking = message("user", "[Cron delivery: Daily notes]\n1. Should I water the plants today?", 4)
        val thread = ThreadRef("ivy", "studio", "Bot Chat", updated = 105_000, unread = true, readThrough = 103_000)
        suspend fun settled(ref: ThreadRef, marker: Long?, vararg rows: JSONObject): Boolean {
            val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
            val api = object : HqApi by demo {
                override suspend fun request(path: String, method: String, body: JSONObject?, profile: String) = page(*rows)
            }
            val book = BotPreviews()
            assertEquals(ref, book.settle(ref, marker))
            assertTrue(book.load(api, listOf(owner)) { true })
            val saved = BotPreviews().also { it.restore(book.json().objects(), listOf(bot())) }
            assertEquals(book.settle(ref, marker), saved.settle(ref, marker))
            return !book.settle(ref, marker).unread
        }
        assertTrue(settled(thread, null, early, last, report, filed))
        assertTrue(settled(thread, null, early, last, message("user", "Message from agent 'cedar': notes", 4), message("assistant", "[SILENT]", 5)))
        assertFalse("a question", settled(thread, null, early, last, asking, filed))
        assertFalse("a question back", settled(thread, null, early, last, report, message("assistant", "Shall I send it?", 5)))
        assertFalse("a reply", settled(thread, null, early, last, message("assistant", "One more thing.", 5)))
        assertFalse("marked unread here", settled(thread, -1L, early, last, report, filed))
        assertFalse("marked unread elsewhere", settled(thread.copy(readThrough = 105_000), null, early, last, report, filed))
        assertFalse("no read time", settled(thread.copy(readThrough = null), null, early, last, report, filed))
        assertFalse("newer than the page", settled(thread.copy(updated = 106_000), null, early, last, report, filed))
        val long = Array(160) { message("assistant", "Filed.", 10L + it).put("source", "cron") }
        assertFalse("history not reached", settled(thread.copy(updated = 200_000), null, *long))
        assertTrue(quietUpdate("[Cron delivery: Daily notes] Done."))
        assertFalse(quietUpdate("Thanks"))
    }

    @Test fun cacheChecksChatIdentityAndUsesCountBeforeHeartbeatChanges() = runBlocking {
        var calls = 0
        val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
        val api = object : HqApi by demo {
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
                calls++
                return page(early, last, ask)
            }
        }
        val book = BotPreviews()
        val thread = ThreadRef("ivy", "studio", "Bot Chat", preview = "What time?")
        assertEquals("", book.show(bot(), thread, null)?.preview)
        assertTrue(book.load(api, listOf(owner)) { true })
        assertFalse(book.load(api, listOf(owner)) { true })
        assertTrue(book.load(api, listOf(owner.copy(messages = 4))) { true })
        assertTrue(book.load(api, listOf(owner.copy(messages = 4, live = 2))) { true })
        assertEquals(3, calls)
        assertEquals("Friday.", book.show(bot(), thread, null)?.preview)
        val restored = BotPreviews()
        restored.restore(book.json().objects(), listOf(bot()))
        assertEquals("Friday.", restored.show(bot(), thread, null)?.preview)
        val replacement = bot(canonical().put("id", "garden"))
        restored.retain(listOf(replacement))
        assertEquals(0, restored.json().length())
    }

    @Test fun atMostThreeReadsAndNoStaleAdoption() = runBlocking {
        var active = 0
        var peak = 0
        var retained = true
        val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
        val api = object : HqApi by demo {
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
                active++
                peak = maxOf(peak, active)
                delay(1)
                active--
                if (profile == "retired") retained = false
                return page(early, last)
            }
        }
        val book = BotPreviews()
        assertTrue(book.load(api, List(10) { owner.copy(profile = "studio-$it") }) { true })
        assertEquals(3, peak)
        assertFalse(book.load(api, listOf(owner.copy(profile = "retired"))) { retained })
        assertEquals(10, book.json().length())
    }
}
