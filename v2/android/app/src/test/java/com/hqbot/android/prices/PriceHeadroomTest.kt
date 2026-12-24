package com.hqbot.android.prices

import java.time.Instant
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PriceHeadroomTest {
    private val now = Instant.parse("2032-02-05T12:00:00Z").toEpochMilli()
    private val soon = now + 3_600_000
    private val later = soon + 86_400_000

    @Test fun preferPlanGaugesAndNeverPromoteModelOnlyCaps() {
        val plan = readHeadroom(JSONObject("""{
          "plan_usage":{"plan":"Studio","credits_pay":true,"gauges":[
            {"label":"day","left_fraction":0.8,"resets_at_ms":$later},
            {"label":"week","left_fraction":0.14,"resets_at_ms":$soon},
            {"label":"top_tier","left_fraction":0},
            {"label":"other","title":"Summit","scope":"top_tier","left_fraction":0.05}]},
          "usage":{"windows":[{"label":"Legacy","used_percent":99}]}}"""))
        assertEquals("Studio", plan.name)
        assertEquals(4, plan.visible(now).size)
        assertEquals("This week · 14% left", plan.shortSummary(now))
        assertEquals("Today · 80% left", plan.shortSummary(soon))
        assertNull(plan.primary(later))
        assertEquals("Model limits only", plan.shortSummary(later))
        assertTrue(plan.creditsPay)
        assertEquals("0% left", plan.visible(now)[2].remaining)
        assertEquals("Resets in 1h 0m", resetIn(soon, now))
        assertEquals("Reset passed", resetIn(soon, soon))
    }

    @Test fun malformedExpiredAndMissingReadingsDoNotProduceFalseZeroOrFullAllowances() {
        val plan = readHeadroom(JSONObject("""{"plan_usage":{"gauges":[
            {"label":"day","left_fraction":-1},
            {"label":"day","left_fraction":1.5},
            {"label":"day","left_fraction":"0"},
            {"label":"day","left_fraction":false},
            {"label":"day","left_fraction":0.5,"scope":"unknown"},
            {"label":"day","left_fraction":0.5,"resets_at_ms":"tomorrow"},
            {"label":"day","left_fraction":0,"resets_at_ms":$now}]},
            "usage":{"windows":[{"label":"Fallback","used_percent":12}]}}"""))
        assertTrue(plan.partial)
        assertNull(plan.primary(now))
        assertTrue(plan.visible(now).isEmpty())

        val legacy = readHeadroom(JSONObject("""{"usage":{"windows":[
            {"label":"Session","used_percent":100.01},
            {"label":"Session","used_percent":-10},
            {"label":"Session","used_percent":"0"},
            {"label":"Session","used_percent":20,"resets_at":"2032-02-05"},
            {"label":"Session","used_percent":20,"resets_at":"2032-02-05T18:00:00"},
            {"label":"Session","used_percent":20,"resets_at":"2032-02-04T00:00:00Z"}]}}"""))
        assertTrue(legacy.visible(now).isEmpty())
        assertNull(legacy.primary(now))
        assertNull(readHeadroom(JSONObject()).shortSummary(now))
    }

    @Test fun percentagesHaveDirectionAndFinePrecisionWithoutRoundingToExtremes() {
        val plan = readHeadroom(JSONObject("""{"usage":{"windows":[
            {"label":"Session","used_percent":0},
            {"label":"Weekly","used_percent":99.99,"resets_at":"2032-02-05T08:00:00.000000-05:00"},
            {"label":"Monthly","used_percent":0.01},
            {"label":"Rare","scope":"model","used_percent":100}]}}"""))
        assertEquals(listOf("100% left", "<0.1% left", ">99.9% left", "0% left"),
            plan.windows.map { it.remaining })
        assertEquals(soon, plan.primary(now)?.resetsAt)
        assertEquals("Monthly", plan.primary(soon)?.title)
        assertTrue(plan.deadlines().contains(soon))
    }

    @Test fun splitLoginsDoNotLeakIdsOrInheritProviderWindows() {
        val plan = readHeadroom(JSONObject("""{"usage":{
            "windows":[{"label":"Total","used_percent":40}],
            "accounts":[
                {"id":"hidden-1","label":"Desk","state":"ready","windows":[{"label":"Week","used_percent":45}]},
                {"id":"hidden-2","label":"sk-fiction","state":"limited","resets_at":"2032-02-05T13:00:00Z",
                    "windows":[{"label":"Session","used_percent":100}]},
                {"id":"hidden-3","state":"unavailable","windows":[{"label":"Week","used_percent":8}]},
                {"id":"hidden-4","state":"unknown","windows":[{"label":"Week","used_percent":8}]}
            ]}}"""))
        assertNull(plan.primary(now))
        assertTrue(plan.windows.isEmpty())
        assertEquals("4 separate logins", plan.shortSummary(now))
        assertEquals(listOf("Desk", "Login 2", "Login 3", "Login 4"), plan.logins.map { it.name })
        assertEquals("55% left", plan.logins[0].windows.single().remaining)
        assertTrue(plan.logins[1].limit!!.active(now))
        assertFalse(plan.logins[1].limit!!.active(soon))
        assertTrue(plan.logins[2].signedOut)
        assertTrue(plan.logins.drop(2).all { it.windows.isEmpty() })
        assertFalse(plan.toString().contains("hidden"))
        assertFalse(plan.toString().contains("sk-fiction"))
    }

    @Test fun pausesAndRateLimitsDoNotInventExhaustionOrDiscloseReasons() {
        val pause = readHeadroom(JSONObject("""{"plan_usage":{"paused_reason":"private reason",
            "gauges":[{"label":"day","left_fraction":1}]},"usage":{"windows":[{"used_percent":10}]}}"""))
        assertEquals("Plan paused", pause.shortSummary(now))
        assertTrue(pause.visible(now).isEmpty())
        assertFalse(pause.toString().contains("private reason"))
        val limited = readHeadroom(JSONObject("""{"limit":{"scope":"account","resets_at":"2032-02-05T13:00:00Z"},
            "usage":{"windows":[{"used_percent":20,"label":"Session"}]}}"""))
        assertNull(limited.primary(now))
        assertEquals("Provider rate limited", limited.shortSummary(now))
        assertEquals("Session · 80% left", limited.shortSummary(soon))
    }

    @Test fun onlyEligibleDemandUsageIsMergedAndItExpiresWithoutChangingPrices() {
        val base = requireNotNull(parsePrices(JSONObject("""{"providers":[
            {"slug":"orchard","models":["sprout"],"pricing":{"sprout":{"input":"1","output":"2"}},
                "usage":{"on_demand":true,"summary_label":"Team"}},
            {"slug":"quarry","models":["pebble"],"is_user_defined":true,"usage":{"on_demand":true}},
            {"slug":"meadow","models":["leaf"],"usage":{"on_demand":true,"accounts":[{"state":"ready"}]}}
        ]}"""), now))
        assertEquals(listOf(Demand.Ask, Demand.None, Demand.None), base.providers.map { it.plan.demand })
        val updated = base.withDemand(JSONObject("""{"providers":[
            {"slug":"orchard","models":["changed"],"pricing":{"sprout":{"free":true}},
                "usage":{"windows":[{"label":"Daily","used_percent":25.4}]}},
            {"slug":"quarry","usage":{"windows":[{"label":"Week","used_percent":0}]}},
            {"slug":"meadow","usage":{"windows":[{"label":"Total","used_percent":100}]}}
        ]}"""), now)
        val plan = updated.providers.first().plan
        assertEquals("Team · 74.6% left", plan.shortSummary(now))
        assertNull(plan.primary(now + USAGE_FRESH_MS))
        assertEquals(base.providers[0].models, updated.providers[0].models)
        assertEquals(base.providers.drop(1), updated.providers.drop(1))
        val missing = updated.withDemand(JSONObject("""{"providers":[]}"""), now)
        assertEquals(Demand.Missing, missing.providers.first().plan.demand)
        assertTrue(missing.providers.first().plan.windows.isEmpty())
        val signedOut = updated.withDemand(JSONObject("""{"providers":[
            {"slug":"orchard","authenticated":false,"usage":{"windows":[{"used_percent":0}]}}
        ]}"""), now)
        assertTrue(signedOut.partial)
        assertEquals(base.providers.drop(1), signedOut.providers)
        assertTrue(ComparedModels().toggle(PriceKey("sprout", "orchard")).reconcile(signedOut).keys.isEmpty())
    }
}
