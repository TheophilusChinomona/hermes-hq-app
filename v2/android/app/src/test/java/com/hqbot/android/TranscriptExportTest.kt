package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

class TranscriptExportTest {
    @Test fun slashSyntaxAndNoRemotePathsOrMisleadingExtensions() {
        assertEquals(TranscriptFormat.JSON, ExportOptions.parse("snapshot")!!.format)
        assertEquals("weekly.md", ExportOptions.parse("redact ../weekly.exe markdown")!!.filename("server.json"))
        assertEquals("weekly.json", ExportOptions.parse("--redact")!!.filename("C:\\tmp\\weekly.json"))
        assertTrue(ExportOptions.parse("redact")!!.redact)
        assertFalse(ExportOptions.parse("")!!.redact)
        assertNull(ExportOptions.parse("--other"))
        assertNull(ExportOptions.parse("md html"))
        assertNull(ExportOptions.parse("one two"))
        val title = ExportOptions(name = "⚡".repeat(200)).filename("fallback")
        assertTrue(title.toByteArray().size <= 240)
        assertTrue(title.endsWith(".json"))
    }

    @Test fun localTranscriptContainsOnlyCompletedMessages() = runTest {
        val gateway = DemoGateway("ivy", SampleWorkspace(), this) {}
        val chat = ChatSnapshot(ThreadRef("ivy", "test", "Demo"), "test", listOf(
            Bubble("a", "user", "<b>Review me</b>\npassword: fictional-sample"),
            Bubble("b", "tool", "Internal tool output"), Bubble("c", "assistant", "Streaming", partial = true)
        ))
        for (format in TranscriptFormat.entries) {
            val file = exportTranscript(gateway, "Ivy", ExportRequest(chat, ExportOptions(format), null))
            assertFalse(file.content.contains("fictional-sample"))
            assertFalse(file.content.contains("Internal tool output"))
            assertFalse(file.content.contains("Streaming"))
            assertTrue(file.content.contains("Review me"))
            if (format == TranscriptFormat.HTML) assertFalse(file.content.contains("<b>"))
            assertEquals(chat.thread.key, file.chatKey)
        }
    }
}
