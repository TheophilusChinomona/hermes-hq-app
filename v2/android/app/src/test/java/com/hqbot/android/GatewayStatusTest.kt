package com.hqbot.android

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class GatewayStatusTest {
    @Test fun countsReportedChannelsWithoutExposingFailuresOrInvalidNames() {
        val stats = gatewayConnections(obj("gateway_platforms" to obj(
            "Paper" to "running", "Archive" to obj("state" to "OK"),
            "Studio" to obj("state" to "active", "error_message" to "hidden diagnosis"),
            "Office" to "starting", "Sky" to "unauthorized reason", "https://invalid.example" to "ok"
        )))
        assertEquals("2 of 5 connected · 1 with errors", stats.summary)
        assertEquals(listOf("Archive", "Office", "Paper", "Sky", "Studio"), stats.channels.map { it.name })
        assertEquals("Status unavailable", stats.channels[3].status)
        assertFalse(stats.toString().contains("diagnosis"))
        assertEquals("1 of 1 connected", gatewayConnections(obj("platforms" to obj("A" to "ready"))).summary)
    }

    @Test fun levelFilterUsesTheAgentLogOnly() {
        assertEquals("/api/logs?file=agent&lines=200", LogFilter.ALL.path)
        assertEquals("/api/logs?file=agent&lines=200&level=WARNING", LogFilter.WARNINGS.path)
        assertEquals("/api/logs?file=agent&lines=200&level=ERROR", LogFilter.ERRORS.path)
    }

    private fun log(vararg entries: Any) =
        gatewayLog(obj("file" to "agent", "lines" to JSONArray(entries.toList())), LogFilter.ALL)

    @Test fun latestFirstAndChronologicalExportUseOnlyDisplayedLines() {
        val lines = (1..211).map { "INFO Entry $it" }
        val logs = log(*lines.toTypedArray())
        assertEquals(200, logs.lines.size)
        assertEquals("INFO Entry 211", logs.lines.first())
        assertEquals("INFO Entry 12", logs.lines.last())
        assertEquals(lines.takeLast(200).joinToString("\n", postfix = "\n"), logs.export())
    }

    @Test fun screenAndExportDropSecretsAndPersonalAddresses() {
        val logs = log("INFO started", "DEBUG cookie: fictional-cookie; More data",
            "WARN authorization=fictional-auth", "INFO {\"api_key\":\"fictional-key\"}",
            "INFO session_id: fictional-session", "INFO Bearer fictional-bearer",
            "ERROR https://fictional.example/path", "INFO /Users/fixture/fictional-report",
            "INFO sample@fictional.example", "DEBUG token = fictional-ticket", "INFO ended")
        assertFalse(logs.lines.toString().contains("fictional"))
        assertFalse(logs.export().contains("fictional"))
        assertTrue(logs.export().startsWith("INFO started\n"))
        assertTrue(logs.export().endsWith("INFO ended\n"))
    }

    @Test fun keyBlocksAreRemovedEvenAcrossTheLineWindow() {
        val sample = listOf("-----BEGIN OPENSSH PRIVATE KEY-----") + // leak-check: ok — header for a synthetic log block.
            List(203) { "private block" } + listOf("-----END OPENSSH PRIVATE KEY-----", "INFO Finished")
        assertEquals("[hidden]\nINFO Finished\n", log(*sample.toTypedArray()).export())
        assertEquals("[hidden]\n", log("-----BEGIN PRIVATE KEY-----", "private block").export()) // leak-check: ok — truncated log fixture.
    }

    @Test fun malformedOrOversizedRepliesAreNotShownAsEmptyLogs() {
        for (data in listOf(obj(), obj("lines" to "Text"), obj("lines" to JSONArray(), "file" to "system"),
            obj("lines" to JSONArray(), "ok" to false), obj("lines" to JSONArray(), "error" to "info"),
            obj("lines" to JSONArray(List(2001) { "over limit" })),
            obj("lines" to JSONArray().put("x".repeat(2_000_001))))) {
            assertThrows(GatewayError::class.java) { gatewayLog(data, LogFilter.WARNINGS) }
        }
    }

    @Test fun controlCharactersAndNonStringPayloadsDoNotSurvive() {
        val shown = log("OK\u202eWorld", obj("id" to "private"), 7, " ", "ab ".repeat(1000))
        assertEquals(2, shown.lines.size)
        assertEquals("OK World", shown.lines.last())
        assertTrue(shown.lines.first().endsWith("…"))
        assertTrue(shown.lines.first().length <= 1537)
    }
}
