package com.hqbot.android.services

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ConnectorLogTest {
    private fun parse(vararg rows: String, stdio: Boolean = true) = ConnectorLog.parse(
        JSONObject().put("lines", JSONArray(rows.toList())), "paper.one", stdio,
    )
    private val start = "=== starting MCP server 'paper.one' ==="
    private val other = "=== starting MCP server 'paper.two' ==="

    @Test fun onlyNewestMatchingBlockIsShownNewestFirst() {
        val result = parse(start, "old", other, "other", " $start ",
            "[09:00:02] ready", "2026-01-01T09:03:01Z ERROR timeout", other, "unrelated")
        assertEquals(listOf(
            ConnectorEvent("2026-01-01T09:03:01Z", "Connection timed out", "Error"),
            ConnectorEvent("09:00:02", "Connection ready", "")), result)
    }

    @Test fun missingServerFallsBackButAnEmptyBlockDoesNot() {
        assertNull(parse(other, "unrelated"))
        assertEquals(emptyList<ConnectorEvent>(), parse(start, other, "ready"))
    }

    @Test fun agentFilterHonorsNameBoundariesAndEscapesDots() {
        val result = parse("paper.one-more connected", "paperXone ready", "other/paper.one permission denied",
            "[paper.one] WARN retrying", "paper.one: Authentication failed", stdio = false)
        assertEquals(listOf("Sign-in required", "Connector warning"), result!!.map { it.diagnosis })
    }

    @Test fun payloadsNeverAppearInTheDisplayModel() {
        val result = parse(start, "Authorization: Bearer example.private", "fictional_secret",
            "09:00:00 [ERROR] https://sample.invalid/?name=paper-press", "unrecognized client details")
        assertEquals(4, result!!.size)
        assertFalse(Regex("example|private|fictional|invalid|paper|client|bearer", RegexOption.IGNORE_CASE)
            .containsMatchIn(result.toString()))
    }

    @Test fun largeLogReadsAreBoundedAndEmbeddedLineBreaksEndTheBlock() {
        assertNull(parse(start, *Array(500) { "later" }))
        assertEquals(300, parse(*Array(502) { "paper.one ready" }, stdio = false)!!.size)
        assertEquals(1, parse(start, "ready\r\n", "broken\n$other", "other")!!.size)
    }

    @Test fun failedAndMissingStatusAreSeparateFromDisabledConnectors() {
        val row = McpServer("paper.one", true, "config", "http", "", "", "", null, "", true, null, "r1")
        val failed = row.copy(status = "failed")
        val healthy = row.copy(status = "connected")
        val disabled = failed.copy(enabled = false, status = "")
        val bot = BotHealth("ivy", listOf(failed, healthy, disabled))
        assertFalse(bot.partial)
        assertEquals(listOf(failed), bot.issues)
        assertTrue(BotHealth("maple", listOf(row)).partial)
        assertTrue(BotHealth("maple", null).partial)
        assertFalse(BotHealth("maple", emptyList()).partial)
    }
}
