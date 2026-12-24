package com.hqbot.android.quota

import java.time.Instant
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class QuotaSupplementsTest {
    private val now = 1_800_000_000_000L
    private val soon = Instant.ofEpochMilli(now + MINUTE).toString()
    private fun catalog(rows: String, active: String = "nous") =
        requireNotNull(parseCatalog(JSONObject("""{"providers":[$rows],"provider":"$active"}""")))

    @Test fun nousRequiresAnEligibleProfileAndNeverTurnsATopUpIntoAPercentage() {
        val catalog = catalog("""{"slug":"nous"}""")
        val owner = requireNotNull(catalog.nousKey())
        val bars = requireNotNull(nousBars(JSONObject(
            """
            {"available":true,"plan_name":"Oak","renews_at":"$soon",
             "plan_bar":{"fill_fraction":0.72,"remaining_display":"$18.00"},
             "topup_bar":{"remaining_display":"$5.00","fill_fraction":1}}
            """,
        ), owner, now))
        val snapshot = QuotaSnapshot(catalog, Supplements(bars = bars))
        val frame = snapshot.project("nous", now)
        val group = frame.blocks.single()
        assertEquals("Oak", group.gauges.single().title)
        assertEquals("72%", group.gauges.single().remaining)
        assertTrue(group.current)
        assertEquals(listOf("$5.00 top-up credits left"), group.notes)
        assertEquals(now + MINUTE, frame.deadline)
        assertTrue(snapshot.project("nous", now + MINUTE).blocks.isEmpty())
        val expired = JSONObject(
            """{"available":true,"renews_at":"$soon","subscription_remaining_display":"$3.00",
               "topup_remaining_display":"$1.75","total_spendable_display":"$4.75"}""",
        )
        assertEquals(listOf("$1.75 top-up credits left"), nousBars(expired, owner, now + MINUTE)?.value?.notes)
        val text = JSONObject("""{"available":true,"total_spendable_display":"$9.10"}""")
        val only = requireNotNull(nousBars(text, owner, now))
        assertEquals(listOf("$9.10 available"), only.value.notes)
        assertTrue(only.value.gauges.isEmpty())
        assertEquals(now + SUPPLEMENT_LIFETIME, only.expiresAt)
        assertNull(nousBars(text.put("ok", false), owner, now))
        assertNull(nousBars(JSONObject("""{"available":true,"plan_bar":{"remaining_display":"raw message"}}"""), owner, now))
    }

    @Test fun neverSupplementPoolsCustomEndpointsOrSignedOutRows() {
        for (slug in listOf("nous", "openrouter")) {
            val rows = listOf(
                """{"slug":"$slug","usage":{"accounts":[{"id":"one"}]}}""",
                """{"slug":"$slug","authenticated":false}""",
                """{"slug":"$slug","is_user_defined":true}""",
                """{"slug":"$slug"},{"slug":"$slug"}""",
            )
            for (row in rows) {
                val cat = catalog(row, slug)
                assertNull(cat.nousKey())
                assertNull(cat.routerKey(slug, "demo-chat"))
            }
        }
        val router = catalog("""{"slug":"openrouter","aliases":["router"]}""", "router")
        assertNotNull(router.routerKey("", "demo-chat"))
        assertNull(router.routerKey("router", ""))
        assertNull(router.routerKey("router", "https://sample.invalid"))
        assertNull(router.routerKey("different", "demo-chat"))
        assertNotNull(catalog("").nousKey())
        assertNull(catalog("", "different").nousKey())
        assertNull(catalog("""{"slug":"nous","plan_usage":{"paused_reason":"temporary"}}""").nousKey())
    }

    @Test fun routerUsesOnlyTwoExactNumericRowsWithOneMatchingRoute() {
        fun report(lines: String, nous: Boolean = false) = JSONObject("""{"nous_route":$nous,"lines":[$lines]}""")
        val valid = """
            "Provider: openrouter", "Credits balance: $7.50",
            "API key usage: $11.20 total • $0.15 today • $3.00 this week",
            "other private text"
        """.trimIndent()
        val notes = routerNotes(report(valid))
        assertEquals(listOf("$7.50 credits left", "$11.20 spent on this key • $0.15 today • $3.00 this week"), notes)
        assertTrue(routerNotes(report(valid, true)).isEmpty())
        assertTrue(routerNotes(report(valid.replace("openrouter", "other"))).isEmpty())
        assertTrue(routerNotes(report(valid + ", \"Provider: nous\"")).isEmpty())
        assertTrue(routerNotes(report(
            """ "Provider: openrouter","Credits balance: $3.00 extra","API key usage: $0.25 today" """,
        )).isEmpty())
        val base = catalog("""{"slug":"openrouter","login_id":"one"}""", "openrouter")
        val key = requireNotNull(base.routerKey("", "demo-chat"))
        val extras = Supplements(router = Supplement(key, notes, now + MINUTE))
        val snapshot = QuotaSnapshot(base, extras)
        assertEquals(notes, snapshot.project("openrouter", now).blocks.single().notes)
        assertTrue(snapshot.project("openrouter", now + MINUTE).blocks.isEmpty())
        val other = catalog("""{"slug":"openrouter","login_id":"two"}""", "openrouter")
        assertNull(extras.matching(other, "", "demo-chat", now).router)
        assertNull(extras.matching(base, "other", "demo-chat", now).router)
    }

    @Test fun routerWithACapShowsRemainingPercentBesideCreditsAndPrepaidShowsOnlyTheBalance() {
        val notes = listOf("$7.50 credits left", "$11.20 spent on this key")
        fun project(usage: String): QuotaBlock {
            val base = catalog("""{"slug":"openrouter","login_id":"one"$usage}""", "openrouter")
            val key = requireNotNull(base.routerKey("", "studio"))
            val snapshot = QuotaSnapshot(base, Supplements(router = Supplement(key, notes, now + MINUTE)))
            return snapshot.project("openrouter", now).blocks.single()
        }
        val capped = project(""","usage":{"windows":[{"label":"Month","used_percent":23}]}""")
        assertEquals(0.77, capped.gauges.single().left, 0.0001)
        assertEquals(notes, capped.notes)
        val prepaid = project("")
        assertTrue(prepaid.gauges.isEmpty())
        assertEquals(notes, prepaid.notes)
    }

    @Test fun clawTranslatesSecondsMillisecondsAndIsoDatesWithoutEchoingErrors() {
        val json = JSONObject(
            """
            {"updatedAt":${now + MINUTE},"providers":[
              {"provider":"spruce","windows":[{"label":"Week","usedPercent":31,"resetAt":"$soon"}]},
              {"provider":"openai-codex","displayName":"Codex","plan":"Demo",
               "error":"untrusted gateway details","windows":[
                {"label":"Session","usedPercent":95,"resetAt":${now / 1000 + 120}},
                {"label":"Week","usedPercent":34,"resetAt":${now + 4 * MINUTE}},
                {"label":"Missing","usedPercent":"3"}]},
              {"provider":"empty","error":"not sent to display"},
              {"provider":"late","windows":[{"usedPercent":60,"resetAt":${now / 1000}}]}
            ]}
            """,
        )
        val status = requireNotNull(parseClaw(json, "openai", now))
        val first = status.blocks.first()
        assertEquals(2, status.blocks.size)
        assertEquals(now, status.updatedAt)
        assertEquals("Codex · Demo", first.name)
        assertEquals(listOf("5%", "66%"), first.gauges.map { it.remaining })
        assertEquals(listOf(now + 2 * MINUTE, now + 4 * MINUTE), first.gauges.map { it.resetsAt })
        assertFalse(first.summary().contains("untrusted"))
        assertTrue(first.current)
        val snapshot = QuotaSnapshot(claw = status)
        assertEquals(now + MINUTE, snapshot.project("", now).deadline)
        assertEquals("66%", snapshot.project("", now + 2 * MINUTE).blocks.single().gauges.single().remaining)
        assertTrue(snapshot.project("", now + 4 * MINUTE).blocks.isEmpty())
    }
}
