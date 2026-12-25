package com.hqbot.android.quota

import java.time.Instant
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class QuotaCatalogTest {
    private val now = 1_800_000_000_000L
    private fun iso(minutes: Int): String = Instant.ofEpochMilli(now + minutes * MINUTE).toString()
    private fun catalog(rows: String, provider: String = ""): QuotaCatalog =
        requireNotNull(parseCatalog(JSONObject("""{"provider":"$provider","providers":[$rows]}""")))
    private fun QuotaCatalog.view(time: Long = now, route: String = "", extras: Supplements = Supplements()) =
        QuotaSnapshot(this, extras, updatedAt = now).project(route, time)

    @Test fun loginRowsNeverUseGlobalWindowsSharesOrCredentialLabels() {
        val catalog = catalog(
            """
            {"slug":"studio","usage":{"windows":[{"label":"Session","used_percent":1}]}},
            {"slug":"anthropic","aliases":["claude"],"usage":{
              "windows":[{"label":"Invalid pool average","used_percent":3}],
              "model_shares":[{"model_id":"Pooled","percent":100}],
              "accounts":[
                {"id":"first-id","label":"Work","state":"ready","windows":[{"label":"Session","used_percent":0}]},
                {"id":"second-id","label":"sk-fictional","state":"limited","windows":[{"label":"Weekly","used_percent":75}]},
                {"id":"third-id","label":"Unknown","state":"unknown","windows":[{"label":"Weekly","used_percent":13}]},
                {"id":"fourth-id","state":"unavailable","windows":[{"label":"Weekly","used_percent":11}]},
                {"id":"fifth-id","label":"fifth-id","state":"limited","resets_at":"${iso(7)}"}
              ]}},
            {"slug":"offline","authenticated":false,"usage":{"windows":[{"label":"Gone","used_percent":5}]}}
            """, "studio",
        )
        val frame = catalog.view(route = "CLAUDE")
        assertEquals(listOf("Claude · Work", "Claude · Account 2", "Claude · Account 5", "Studio"),
            frame.blocks.map { it.name })
        assertEquals(listOf("100%", "25%", "99%"), frame.blocks.flatMap { it.gauges }.map { it.remaining })
        assertEquals(3, frame.blocks.count { it.current })
        assertEquals(3, frame.blocks.take(3).map { it.id }.distinct().size)
        assertTrue(frame.blocks.all { it.shares.isEmpty() })
        assertFalse(frame.toString().contains("first-id"))
        assertFalse(frame.toString().contains("sk-fictional"))
        assertEquals(listOf("Used up · resets in 7m"), frame.blocks[2].notes)
        assertEquals(now + 7 * MINUTE, frame.deadline)
        assertEquals(3, catalog.view(time = now + 7 * MINUTE).blocks.size)
    }

    @Test fun aRowWithoutANumberSaysWhy() {
        val rows = """
            {"slug":"openrouter","models":["demo"],"usage_note":"rejected"},
            {"slug":"anthropic","models":["demo"],"usage_note":"after_reply","usage":{"windows":[]}},
            {"slug":"zai","models":["demo"],"usage_note":"unsupported"},
            {"slug":"meadow","models":["demo"],"usage_note":"something new"},
            {"slug":"orchard","usage_note":"failed","usage":{"windows":[{"label":"Week","used_percent":40}]}}
            """
        val frame = catalog(rows).view()
        assertEquals(listOf(listOf("Key or sign-in rejected"), listOf("Shows after the next reply"), emptyList()),
            frame.blocks.map { it.notes })
        assertEquals(listOf("60%"), frame.blocks.flatMap { it.gauges }.map { it.remaining })
        assertEquals(listOf("Doesn’t report limits"), catalog(rows).view(route = "zai").blocks.first().notes)
        assertFalse(catalog("""{"slug":"openrouter","models":["demo"],"usage_note":"rejected"}""").cold)
        assertTrue(catalog("""{"slug":"openrouter","models":["demo"]}""").cold)
    }

    @Test fun datedReadingsSayHowOldTheyAre() {
        fun dated(used: Int) = """{"as_of":"${iso(-120)}","expires_at":"${iso(60)}","windows":[{"label":"Week","used_percent":$used}]}"""
        val single = catalog("""{"slug":"anthropic","usage_note":"after_reply","usage":{"windows":[],"last_known":${dated(40)}}}""")
        assertEquals(listOf("Last read 2h ago · updates with the next reply"), single.view().blocks.single().notes)
        val pool = catalog("""{"slug":"anthropic","usage_seen":{"one":${dated(30)},"three":7},"usage":{"accounts":[
            {"id":"one","label":"Work","state":"unknown"},{"id":"two","label":"Home","state":"unknown"}]}}""")
        val block = pool.view().blocks.single()
        assertEquals("Claude · Work", block.name)
        assertEquals("70%", block.gauges.single().remaining)
        assertEquals(listOf("Last read 2h ago"), block.notes)
        assertTrue(pool.view(time = now + 60 * MINUTE).blocks.isEmpty())
    }

    @Test fun namesSummariesAndModelSharesAreStrictlyDisplayOnly() {
        val report = catalog(
            """
            {"slug":"orchard","name":"Studio DirectSDK (Experimental)","usage":{
              "display_mode":"persistent","warn_used_percent":45,"danger_used_percent":80,
              "summary_label":"Shared","windows":[
                {"label":"Session","used_percent":53.6},
                {"label":"Cedar","scope":"model","used_percent":80},
                {"label":"Bad value","used_percent":"97"},
                {"label":"Old","used_percent":22,"resets_at":"not a date"}],
              "model_shares":[
                {"model_id":"demo/cedar-v2","percent":60.25},{"model_id":"https://sample.invalid","percent":10},
                {"model_id":"bearer example","percent":10},{"model_id":{"nested":true},"percent":5},
                {"model_id":"Maple","percent":0},{"model_id":"Crane","percent":103},
                {"model_id":"person@example.invalid","percent":12}]}},
            {"slug":"meadow","name":"example.invalid","usage":{
              "warn_used_percent":91,"danger_used_percent":21,
              "windows":[{"label":"https://sample.invalid","used_percent":0}],
              "model_shares":[{"model_id":"Rowan","percent":100}]}}
            """,
        ).view()
        val first = report.blocks.first()
        assertEquals("Studio", first.name)
        assertEquals(listOf("Shared", "Cedar · Model limit"), first.gauges.map { it.label })
        assertEquals(listOf("46.4%", "20.0%"), first.gauges.map { it.remaining })
        assertEquals(listOf(Level.Warning, Level.Low), first.gauges.map { it.level })
        assertEquals(listOf(ModelShare("demo/cedar-v2", 60.25)), first.shares)
        assertEquals("Meadow", report.blocks.last().name)
        assertEquals("Allowance", report.blocks.last().gauges.single().label)
        assertEquals(MeterStyle(), report.blocks.last().gauges.single().style)
        assertTrue(report.blocks.last().shares.isEmpty())
        assertFalse(report.toString().contains("example.invalid"))
    }

    @Test fun plansOverrideLegacyGaugesAndDiscardOnlyElapsedWindows() {
        val rows = catalog(
            """
            {"slug":"nous","plan_usage":{"plan":"Garden","gauges":[
              {"label":"day","left_fraction":0.9,"resets_at_ms":$now},
              {"label":"week","left_fraction":0.27,"resets_at_ms":${now + MINUTE}},
              {"label":"month","left_fraction":0.66,"resets_at_ms":${now + 3 * MINUTE}},
              {"label":"top_tier","left_fraction":0.02,"resets_at_ms":${now + 2 * MINUTE}}]},
              "usage":{"windows":[{"label":"Duplicate","used_percent":99}]}},
            {"slug":"spruce","plan_usage":{"paused_reason":"sensitive upstream details"}}
            """,
        )
        val frame = rows.view()
        assertEquals(now + MINUTE, frame.deadline)
        assertEquals(listOf("This Week", "This Month", "Large Models · Model limit"),
            frame.blocks.first().gauges.map { it.label })
        assertEquals("Nous · Garden", frame.blocks.first().name)
        assertEquals(.27, frame.blocks.first().lowest, .0001)
        assertEquals(listOf("Included usage paused"), frame.blocks.last().notes)
        assertFalse(frame.toString().contains("sensitive upstream details"))
        assertEquals(.66, rows.view(now + MINUTE).blocks.first().lowest, .0001)
        assertEquals("Spruce", rows.view(now + 3 * MINUTE).blocks.single().name)
        assertNull(rows.nousKey())
    }

    @Test fun lastKnownUsesTheEarlierExpiryAndNeverFabricatesFullAllowance() {
        val rows = catalog(
            """
            {"slug":"studio","usage":{"last_known":{
              "as_of":"${iso(-17)}","expires_at":"${iso(6)}","reason":"throttled","retry_at":"${iso(2)}",
              "windows":[{"label":"Session","used_percent":100,"resets_at":"${iso(1)}"},
                {"label":"Week","used_percent":38,"resets_at":"${iso(9)}"}]}}},
            {"slug":"other","usage":{"last_known":{
              "as_of":"${iso(-8)}","expires_at":"${iso(7)}","reason":"unsafe raw reason",
              "windows":[{"label":"Day","used_percent":50}]}}}
            """,
        )
        val frame = rows.view()
        assertEquals(now + MINUTE, frame.deadline)
        assertEquals("0%", frame.blocks.first().gauges.first().remaining)
        assertEquals("Last read 17m ago · refresh throttled · retry in 2m", frame.blocks.first().notes.single())
        assertEquals("Last read 8m ago · refresh failed", frame.blocks.last().notes.single())
        assertEquals("62%", rows.view(now + MINUTE).blocks.first().gauges.single().remaining)
        assertEquals(now + 6 * MINUTE, rows.view(now + MINUTE).deadline)
        assertFalse(rows.view(now + 2 * MINUTE).blocks.first().notes.single().contains("retry"))
        assertEquals("Other", rows.view(now + 6 * MINUTE).blocks.single().name)
        assertTrue(rows.view(now + 7 * MINUTE).blocks.isEmpty())
    }

    @Test fun quietUnavailableAndRateLimitedRowsHaveIndependentDeadlines() {
        val rows = catalog(
            """
            {"slug":"cloud","usage":{"unavailable":true,"windows":[{"label":"Day","used_percent":44}]}},
            {"slug":"quiet","usage":{"unavailable":true,"show_unavailable":false}},
            {"slug":"forest","usage":{"unavailable":true,"show_unavailable":false},
             "limit":{"scope":"account","resets_at":"${iso(4)}"}},
            {"slug":"flower","limit":{"scope":"models","models":{"old":"${iso(0)}","green":"${iso(2)}"}}}
            """,
        )
        val frame = rows.view()
        assertEquals(listOf("Usage temporarily unavailable", "Rate limited · back in 4m", "1 model rate limited"),
            frame.blocks.flatMap { it.notes })
        assertTrue(frame.blocks.all { it.gauges.isEmpty() })
        assertEquals(now + 2 * MINUTE, frame.deadline)
        assertEquals(2, rows.view(now + 2 * MINUTE).blocks.size)
        assertEquals(1, rows.view(now + 4 * MINUTE).blocks.size)
    }

    @Test fun demandReadsMustMatchAnUnambiguousBuiltInLoginAndRoute() {
        val base = catalog(
            """{"slug":"studio","name":"Studio","account_id":"blue","source":"local","usage":{
               "on_demand":true,"precision":1,"summary_label":"Shared"}}""",
        )
        fun row(extra: String = "", accounts: String = "") =
            """{"slug":"studio","name":"Studio",$extra"usage":{"account_id":"blue",$accounts
                "windows":[{"label":"Week","used_percent":18.5}],"model_shares":[{"model_id":"Maple","percent":30}]}}"""
        fun projected(input: String, time: Long = now): QuotaBlock {
            val entries = pickerReadings(base.demandKeys, catalog(input), now)
            return base.view(time, extras = Supplements(picker = entries)).blocks.single()
        }
        assertEquals(listOf("Refresh to check usage"), base.view().blocks.single().notes)
        val valid = projected(row())
        assertEquals("81.5%", valid.gauges.single().remaining)
        assertEquals("Shared", valid.gauges.single().title)
        assertEquals("Maple", valid.shares.single().model)
        assertTrue(projected(row(), now + SUPPLEMENT_LIFETIME).gauges.isEmpty())
        val invalid = listOf(
            row() + "," + row(), row(""""authenticated":false,"""), row(""""is_user_defined":true,"""),
            row(""""source":"different","""), row(""""account_id":"red","""),
            row(accounts = """"accounts":[{"id":"other","state":"unknown"}],"""),
            row().replace("Studio", "Another"), row().replace("studio", "unrelated"),
        )
        invalid.forEach {
            val block = projected(it)
            assertTrue(block.gauges.isEmpty())
            assertTrue(block.shares.isEmpty())
            assertEquals(listOf("Usage temporarily unavailable"), block.notes)
        }
        assertTrue(catalog("""{"slug":"studio","usage":{"on_demand":true}},
            {"slug":"studio","usage":{"on_demand":true}}""").demandKeys.isEmpty())
    }

    @Test fun stabilizationIsTemporaryAndRequiresTheSameLogin() {
        fun row(id: String, usage: String) =
            """{"slug":"studio","credential_id":"$id","models":["sprout"]$usage}"""
        val old = catalog(row("one", ""","usage":{"windows":[{"label":"Day","used_percent":80}]}"""))
        val matching = catalog(row("one", ""))
        assertTrue(matching.cold)
        assertEquals("20%", matching.provisional(old).view().blocks.single().gauges.single().remaining)
        assertTrue(matching.view().blocks.isEmpty())
        assertTrue(catalog(row("two", "")).provisional(old).view().blocks.isEmpty())
        assertNotEquals(old.providers.single().key, catalog(row("two", "")).providers.single().key)
        assertNotNull(old.providers.single().key.login)
    }

    @Test fun lastKnownBeatsUnavailableNousPortalAndClawErrorsStayVisible() {
        val mixed = catalog(
            """
            {"slug":"anthropic","usage":{
              "unavailable":true,"windows":[],
              "last_known":{"as_of":"${iso(-3)}","expires_at":"${iso(5)}","reason":"throttled",
                "windows":[{"label":"Session","used_percent":25}]}}},
            {"slug":"nous-portal","models":["demo"]}
            """,
            "nous-portal",
        )
        assertNotNull(mixed.nousKey())
        assertEquals("75%", mixed.view().blocks.single().gauges.single().remaining)
        assertEquals(listOf("Usage temporarily unavailable"), mixed.view(now + 5 * MINUTE).blocks.single().notes)

        assertEquals(
            listOf("$1,234.50 credits left", "$1,000.00 spent on this key • $12.34 today"),
            routerNotes(JSONObject("""{"nous_route":false,"lines":["Provider: openrouter","Credits balance: $1,234.50","API key usage: $1,000.00 total • $12.34 today"]}""")),
        )
        assertEquals(
            listOf("unlimited credits left"),
            routerNotes(JSONObject("""{"nous_route":false,"lines":["Provider: openrouter","Credits balance: unlimited"]}""")),
        )

        val claw = requireNotNull(parseClaw(JSONObject(
            """{"providers":[
              {"provider":"anthropic","display_name":"Claude","error":"private-err","windows":[]},
              {"provider":"openai-codex","display_name":"Codex","windows":[{"label":"Session","used_percent":40,"resets_at":"${iso(10)}"}]}
            ]}""",
        ), "anthropic", now))
        val frame = QuotaSnapshot(claw = claw).project("anthropic", now)
        assertEquals(2, frame.blocks.size)
        assertEquals(listOf("Some usage couldn’t be refreshed"), frame.blocks.first().notes)
        assertEquals("60%", frame.blocks.last().gauges.single().remaining)
    }
}
