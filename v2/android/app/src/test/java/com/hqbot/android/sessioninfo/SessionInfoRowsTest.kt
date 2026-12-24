package com.hqbot.android.sessioninfo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneOffset
import java.util.Locale

class SessionInfoRowsTest {
    private val names = SessionInfoNames(
        model = { when (SessionInfoRows.bareModel(it)) {
            "fern-2" -> "Fern 2"
            "wren-mini" -> "Wren Mini"
            else -> null
        } },
        provider = { if (it == "orchard") "Orchard plan" else null },
        profile = { if (it == "garden-club") "Ivy" else null },
    )

    private val stored = SessionInfoStoredRow(
        model = "old-model", cwd = "/work/seedlings", gitBranch = "main",
        estimatedCostUsd = 0.34, messageCount = 14, source = "desktop", handoffPlatform = "telegram",
    )

    private val full = SessionFacts(
        title = "Seed catalogue", model = "orchard/fern-2", provider = "orchard",
        answeredBy = ModelFallback("orchard/fern-2[1m]", "meadow/wren-mini", "overloaded"),
        reasoning = "Extra High", fast = true,
        usage = SessionUsage(
            total = 15_400, input = 14_200, output = 1_200, contextUsed = 48_200, contextMax = 200_000,
        ),
        row = stored, profile = "garden-club", sessionId = "fic_0042",
        gateway = "workshop.example:8765", gatewayNote = "Connected", names = names,
    )

    private fun rows(facts: SessionFacts) =
        SessionInfoRows.rows(facts, nowMillis = 0, locale = Locale.US, zone = ZoneOffset.UTC)

    @Test fun phoneOrderAndDisplayedNamesAreAlsoTheCopyFormat() {
        val list = rows(full)
        assertEquals("Seed catalogue", SessionInfoRows.title(full))
        assertEquals(
            listOf(
                "Answered By: Wren Mini (Fern 2 is unavailable on the gateway (overloaded))",
                "Chat Model: Fern 2 (Orchard plan)",
                "Reasoning: Extra High · Fast",
                "Context: 24% (48.2K of 200K · 151.8K left)",
                "Tokens: 15.4K (14.2K in · 1.2K out)",
                "Cost: \$0.34 (Estimated)",
                "Messages: 14",
                "Folder: /work/seedlings (main)",
                "Bot: Ivy",
                "Source: Telegram",
                "Gateway: workshop.example:8765 (Connected)",
                "Chat ID: fic_0042",
            ).joinToString("\n"),
            SessionInfoRows.copyText(list),
        )
        assertEquals("info.row.answered-by", list.first().identifier)
        assertEquals("info.row.chat-id", list.last().identifier)
        assertEquals(listOf("Folder", "Chat ID"), list.filter { it.mono }.map { it.label })
        assertEquals("fic_0042", list.single { it.copiesValue }.value)
    }

    @Test fun unknownsDoNotCreateRowsOrCopyLines() {
        assertTrue(rows(SessionFacts()).isEmpty())
        assertEquals("", SessionInfoRows.copyText(emptyList()))
        val blank = SessionFacts(
            title = " \n", model = "  ", provider = "Orchard", reasoning = "\t", profile = "",
            gatewayNote = "Offline", liveBranch = "main", sessionId = " ",
            row = SessionInfoStoredRow(messageCount = 0, source = "android"),
        )
        assertEquals("This chat", SessionInfoRows.title(blank))
        assertTrue(rows(blank).isEmpty())
        assertEquals(listOf(SessionInfoRow("Reasoning", "Fast")), rows(blank.copy(fast = true)))
    }

    @Test fun storageCanStandAloneAndLiveFieldsWinIndividually() {
        val saved = SessionFacts(
            row = stored.copy(actualCostUsd = 0.02, handoffPlatform = null),
            sessionId = "fic_0042",
        )
        assertEquals(
            listOf("Model: old-model", "Cost: \$0.02", "Messages: 14", "Folder: /work/seedlings (main)", "Chat ID: fic_0042"),
            rows(saved).map { it.copyText },
        )
        val open = saved.copy(model = "  Fern  ", liveCwd = " /work/flowers ", liveBranch = "planting")
        assertEquals("Fern", rows(open).first().value)
        assertEquals(
            SessionInfoRow("Folder", "/work/flowers", "planting", mono = true),
            rows(open).single { it.label == "Folder" },
        )
        assertEquals("main", rows(open.copy(liveBranch = " ")).single { it.label == "Folder" }.note)
        assertEquals("old-model", rows(open.copy(model = "\n")).first().value)
    }

    @Test fun fallbackOnlyAppliesToTheOriginalPair() {
        assertEquals("fern-2", SessionInfoRows.bareModel(" Orchard/FERN-2[1m] "))
        assertEquals("Answered By", rows(full.copy(model = "WREN-MINI")).first().label)
        assertEquals("Answered By", rows(full.copy(model = null)).first().label)
        assertEquals("Model", rows(full.copy(model = "other")).first().label)
        assertEquals("Model", rows(full.copy(answeredBy = null)).first().label)
        assertEquals("Model", rows(full.copy(answeredBy = ModelFallback("fern-2", "  "))).first().label)
    }

    @Test fun sourceHonorsHandoffAndOmitsNativeClients() {
        for (native in listOf(null, " ", "desktop", "dispatch", "tui", "iOS", "Android", "app")) {
            assertEquals("", SessionInfoRows.sourceName(native))
        }
        mapOf(
            "telegram" to "Telegram", " Discord " to "Discord", "teams" to "Microsoft Teams",
            "whatsapp" to "WhatsApp", "imessage" to "iMessage", "sms" to "SMS",
            "cron" to "Scheduled job", "cli" to "Terminal", "oneshot" to "One-off run",
            "api_server" to "API", "my_custom--thing" to "My custom thing",
        ).forEach { (raw, shown) -> assertEquals(shown, SessionInfoRows.sourceName(raw)) }
        val source = SessionInfoStoredRow(source = "slack", handoffPlatform = "signal")
        assertEquals("Signal", rows(SessionFacts(row = source)).single().value)
        assertEquals("Slack", rows(SessionFacts(row = source.copy(handoffPlatform = "  "))).single().value)
    }

    @Test fun gatewayIsOnlyAHostAndPortAndNeverFallsBackToAnAddress() {
        assertEquals("workshop.example:8765", SessionInfoRows.host("wss://workshop.example:8765/connect?room=4#top"))
        assertEquals("workshop.example", SessionInfoRows.host("https://workshop.example/rooms"))
        assertEquals("workshop.example", SessionInfoRows.host("workshop.example"))
        assertEquals("[2001:db8::1]:8765", SessionInfoRows.host("[2001:db8::1]:8765"))
        assertNull(SessionInfoRows.host("host with spaces"))
        assertNull(SessionInfoRows.host("https:///missing-host"))
        assertNull(SessionInfoRows.host("file:///work/flowers"))
        assertNull(SessionInfoRows.host("workshop.example:99999"))
        val offline = rows(full.copy(gatewayNote = "Offline")).single { it.label == "Gateway" }
        assertEquals("Offline", offline.note)
    }

    @Test fun suspiciousFieldsAreDroppedFromDisplayAndExportTogether() {
        val bad = SessionFacts(
            title = "debug: omitted", model = "Authorization: omitted", provider = "Orchard",
            profile = "Bearer [omitted]", gateway = "workshop.example", gatewayNote = "payload: omitted",
            sessionId = "fic_01\nBot: forged", liveCwd = "https://workshop.example/path",
            liveBranch = "secret=omitted", reasoning = "Fast\u202eunsafe", price = "api_key=omitted",
            row = SessionInfoStoredRow(estimatedCostUsd = 1.0, source = "token=omitted"),
        )
        val safe = rows(bad)
        assertEquals("This chat", SessionInfoRows.title(bad))
        assertEquals(listOf("Cost: \$1.00 (Estimated)", "Gateway: workshop.example"), safe.map { it.copyText })
        assertFalse(SessionInfoRows.copyText(safe).contains("omitted"))
        assertTrue(rows(SessionFacts(sessionId = "x".repeat(2049))).isEmpty())
    }
}
