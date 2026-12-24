package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ToolOutputTest {
    private val thread = ThreadRef("ivy", "gallery", "Opening")
    private fun tool() = obj("row_id" to 15, "role" to "tool", "name" to "terminal",
        "display_payload_ref" to obj("schema" to "tool.content.v1", "row_id" to 15, "profile" to "ivy",
            "session_id" to "gallery", "bytes" to 25000))

    @Test fun onlyAdvertisedPluginVersionsEnableTheAlternatePath() {
        val options = obj("performance" to obj("version" to 1, "history_path" to "dispatch-performance.v1",
            "history_display" to 1, "history_tool_refs" to 1))
        val features = HistoryFeatures.read(options)
        assertEquals("/api/plugins/dispatch-performance/sessions/gallery/messages?limit=100&order=latest&offset=51" +
            "&projection=display.v1&max_bytes=65536&tool_refs=content.v1", features.endpoint("gallery", 51))
        val bad = options.child("performance").put("history_path", "https://third.example.test").put("history_display", true)
        assertEquals(HistoryFeatures.standard, HistoryFeatures.read(options))
        bad.put("history_path", "hermes-hq-performance.v1").put("version", 2)
        assertEquals(HistoryFeatures.standard, HistoryFeatures.read(options))
        assertEquals("/api/sessions/gallery/messages?limit=100&order=latest&offset=0", HistoryFeatures.standard.endpoint("gallery", 0))
    }

    @Test fun projectedReferenceAndJsonDiffSurviveReload() {
        val metadata = obj("tool_result_metadata" to obj("inline_diff" to "-oak\n+brass", "error" to true).toString())
        val row = checkNotNull(Bubble.parse(tool().put("display_metadata", metadata.toString()), 0))
        assertEquals("-oak\n+brass", row.inlineDiff)
        assertTrue(row.failed)
        assertEquals(25000L, row.toolOutput!!.bytes)
        val restored = checkNotNull(cachedSnapshot(ChatSnapshot(thread, "rt", listOf(row)).cache())).rows.single()
        assertEquals(row.toolOutput, restored.toolOutput)
        assertEquals(row.inlineDiff, restored.inlineDiff)
        assertTrue(restored.failed)
        val secret = tool().put("display_metadata", obj("model_only" to true).toString())
        assertNull(Bubble.parse(secret, 0))
    }

    @Test fun pathsAndResponseOwnersCannotLeaveTheSourceChat() {
        val ref = checkNotNull(ToolOutputRef.parse(tool()))
        val base = "/api/plugins/hermes-hq-performance/sessions/gallery/messages/15/content"
        assertEquals(base, ref.path(thread, HistoryFeatures.standard, null))
        assertEquals("$base/preview?offset=20000&max_chars=20000", ref.path(thread, HistoryFeatures.standard, 20000))
        assertThrows(GatewayError::class.java) { ref.path(thread.copy(profile = "herald"), HistoryFeatures.standard, null) }
        assertThrows(GatewayError::class.java) { ref.path(thread.copy(sid = "other"), HistoryFeatures.standard, 0) }
        assertThrows(GatewayError::class.java) { ref.verify(obj("row_id" to 2)) }
        assertThrows(GatewayError::class.java) { ref.verify(obj("profile" to "other")) }
        assertThrows(GatewayError::class.java) { ref.verify(obj("session_id" to "other")) }
        assertThrows(GatewayError::class.java) { ref.verify(obj("model_only" to true)) }
    }

    @Test fun malformedToolReferencesNeverProduceARequestPath() {
        for ((key, invalid) in listOf("session_id" to ".", "session_id" to "..", "session_id" to "a/b",
            "session_id" to "x%2Fy", "session_id" to "x?profile=ivy", "session_id" to "x#sort",
            "profile" to "ivy/x", "row_id" to 0, "row_id" to 16, "row_id" to 15.5, "row_id" to "15",
            "bytes" to -5, "bytes" to 5.25, "schema" to "tool.content.v2")) {
            val data = tool()
            data.child("display_payload_ref").put(key, invalid)
            assertNull(ToolOutputRef.parse(data))
        }
    }

    @Test fun pagesHonorUnicodeScalarOffsetsAndRefuseOverlapGapsOrEarlyTruncation() {
        val text = "💎".repeat(20001)
        val first = ToolSlice.local(text, 0)
        assertEquals(20_000, first.next)
        assertEquals(40_000, first.text.length)
        assertEquals("💎", ToolSlice.local(text, first.next!!).text)
        val data = obj("schema" to "tool.preview.v1", "content" to "💎", "offset" to 8,
            "total_chars" to 10, "next_offset" to 9)
        assertEquals(ToolSlice("💎", 8, 10, 9), ToolSlice.parse(data, 8))
        for ((key, bad) in listOf("offset" to 0, "content" to text, "content" to "", "next_offset" to 8,
            "next_offset" to 11, "total_chars" to 6, "next_offset" to JSONObject.NULL, "schema" to "other")) {
            assertThrows(GatewayError::class.java) { ToolSlice.parse(data.copyObject().put(key, bad), 8) }
        }
    }

    @Test fun completeValuesStayIntactOrFailExplicitly() {
        val large = "Report line 🎯\n".repeat(15000)
        assertEquals(large, toolContents(obj("content" to large)))
        assertEquals("brass", JSONArray(toolContents(obj("content" to JSONArray().put("brass")))).getString(0))
        assertThrows(GatewayError::class.java) { toolContents(JSONObject()) }
        val issue = assertThrows(GatewayError::class.java) { toolContents(obj("content" to "a".repeat(TOOL_COPY_MAX + 1))) }
        assertEquals(413, issue.code)
        assertTrue(issue.outputFailure().contains("too large"))
        assertTrue(statusError(404).outputFailure().contains("no longer stored"))
    }

    @Test fun copyStepSummariesCoversOnlyTheChosenRunInOrder() {
        val a = Bubble("a", "tool", "Oak\nLarge result", label = "Browse")
        val b = Bubble("b", "tool", "No changes", label = "Read")
        val c = Bubble("c", "tool", "No details", label = "Inspect")
        val chat = ChatSnapshot(thread, "live", listOf(Bubble("q", "user", "One"), a,
            Bubble("1", "assistant", "Continuing"), b, Bubble("q2", "user", "Two"), c))
        assertEquals(listOf(a, b), chat.stepsFor(b))
        assertEquals(listOf(c), chat.stepsFor(c))
        assertEquals("Browse · Completed — Oak\nRead · Completed — No changes", stepSummary(chat.stepsFor(a)))
    }
}
