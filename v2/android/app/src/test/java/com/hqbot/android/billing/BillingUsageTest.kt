package com.hqbot.android.billing

import java.math.BigDecimal
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BillingUsageTest {
    @Test fun currentAliasWinsAndPooledLoginsNeverShareUsage() {
        val json = JSONObject("""{"provider":"claude","providers":[
            {"slug":"inactive","name":"Ignored","authenticated":false,"is_current":true},
            {"slug":"second","name":"Other","authenticated":true,"is_current":true},
            {"slug":"anthropic","name":"Claude","aliases":["claude"],"usage":{
                "windows":[{"label":"Combined","used_percent":90}],
                "model_shares":[{"model_id":"Combined","percent":100}],
                "accounts":[
                    {"id":"omit-one","label":"Work","state":"ready","windows":[
                        {"label":"Session","used_percent":25,"resets_at":"${future()}"},
                        {"label":"Opus","used_percent":100,"scope":"model"}]},
                    {"id":"omit-two","label":"sk-sample","state":"limited","resets_at":"${future()}"},
                    {"id":"omit-three","state":"unavailable","windows":[{"label":"Bad","used_percent":10}]},
                    {"id":"omit-four","state":"unknown","windows":[{"label":"Bad","used_percent":20}]}
                ]}}
        ]}""")
        val groups = visibleLimits(parseCatalog(json), null, TEST_NOW)
        assertEquals(5, groups.size)
        assertTrue(groups.take(4).all { it.current && it.shares.isEmpty() })
        assertEquals(listOf("Work", "Account 2", "Account 3", "Account 4"), groups.take(4).map { it.account })
        assertEquals(2, groups[0].windows.size)
        assertEquals("Session", groups[0].primary?.title)
        assertEquals(0.75, groups[0].primary!!.left, 0.0001)
        assertTrue(groups[0].windows.last().modelOnly)
        assertTrue(groups.drop(1).all { it.windows.isEmpty() })
        assertEquals(LimitNotice("Rate limited", TEST_NOW + DAY_MS), groups[1].notices.single())
        assertEquals("Signed out", groups[2].notices.single().message)
        assertEquals("Not reported yet", groups[3].notices.single().message)
        assertEquals("Other", groups.last().name)
        assertTrue(groups.last().quiet)
        for (unsafe in listOf("omit-", "sk-sample", "Combined", "Bad", "Ignored")) {
            assertFalse(groups.toString().contains(unsafe))
        }
    }

    @Test fun richerPlanSupersedesDuplicateWindowsAndHidesExpiredOrPausedValues() {
        val source = JSONObject("""{"providers":[{"slug":"nous","name":"Nous",
            "usage":{"windows":[{"label":"Duplicate","used_percent":9}]},
            "plan_usage":{"kind":"usage_window","credits_pay":true,"gauges":[
              {"label":"day","left_fraction":0.15,"resets_at_ms":$TEST_NOW},
              {"label":"week","left_fraction":0.33,"resets_at_ms":${TEST_NOW + DAY_MS}},
              {"label":"top_tier","left_fraction":0},
              {"title":"Invalid","left_fraction":"0.2"},
              {"title":"Invalid","left_fraction":0.1,"resets_at_ms":"bad"}]}}]}""")
        val catalog = parseCatalog(source)!!
        val row = visibleLimits(catalog, null, TEST_NOW).single()
        assertEquals(listOf("This week", "Large models"), row.windows.map { it.title })
        assertEquals(true, row.creditsPay)
        assertEquals("This week", row.primary?.title)
        assertEquals("Large models", visibleLimits(catalog, null, TEST_NOW + DAY_MS).single().primary?.title)
        source.getJSONArray("providers").getJSONObject(0).getJSONObject("plan_usage")
            .put("paused_reason", "omit-this-detail")
        val paused = visibleLimits(parseCatalog(source), null, TEST_NOW).single()
        assertTrue(paused.windows.isEmpty())
        assertEquals("Included usage paused", paused.notices.single().message)
        assertFalse(paused.toString().contains("omit-this-detail"))
    }

    @Test fun flagsKeepAccountLimitsSeparateFromModelLimitsAndShares() {
        val json = JSONObject("""{"providers":[
            {"slug":"studio","name":"Studio","usage":{"precision":1,"warn_used_percent":60,
                "danger_used_percent":85,"summary_label":"Shared","windows":[
                {"label":"Session","used_percent":34.2,"resets_at":"${future()}"},
                {"label":"Expired","used_percent":50,"resets_at":"${future(-10)}"},
                {"label":"Malformed","used_percent":"0"}],"model_shares":[
                {"model_id":"Maple","percent":40},{"model_id":"Bearer omit","percent":40},
                {"model_id":"Cedar","percent":110}]},"limit":{"scope":"models","models":{
                    "Old":"${future(-1)}","Oak":"${future()}","secret":"${future()}"}}},
            {"slug":"clay","name":"Clay","limit":{"scope":"account","resets_at":"${future()}"}}]}""")
        val catalog = parseCatalog(json)!!
        val rows = visibleLimits(catalog, null, TEST_NOW)
        assertEquals(2, rows.size)
        val first = rows.first()
        assertEquals("Shared", first.windows.single().title)
        assertEquals(0.658, first.primary!!.left, 0.0001)
        assertEquals(0.4, first.warnAt, 0.0001)
        assertEquals(0.15, first.lowAt, 0.0001)
        assertEquals(1, first.precision)
        assertEquals("Oak rate limited", first.notices.single().message)
        assertEquals("Rate limited", rows.last().notices.single().message)
        assertTrue(visibleLimits(catalog, null, TEST_NOW + DAY_MS).all {
            it.notices.isEmpty() && it.windows.isEmpty() && it.shares.isEmpty()
        })
    }

    @Test fun sharesAreProportionsOfActivityAndExpireWithOnDemandReadings() {
        val catalog = parseCatalog(JSONObject("""{"providers":[{"name":"Studio","slug":"studio",
            "usage":{"on_demand":true,"display_mode":"persistent","windows":[{"label":"Session","used_percent":26}],
            "model_shares":[{"model_id":"Maple","percent":26.1},{"model_id":"sk-omit","percent":60}]}}]}"""))!!
        val group = visibleLimits(catalog, null, TEST_NOW).single()
        assertEquals(listOf(UsageShare("Maple", 26.1)), group.shares)
        assertEquals(1, group.precision)
        val expired = visibleLimits(catalog, null, TEST_NOW, onDemandExpired = true).single()
        assertTrue(expired.windows.isEmpty())
        assertTrue(expired.shares.isEmpty())
        assertTrue(expired.notices.isNotEmpty())
    }

    @Test fun fallbackPlanNeverOverwritesAPoolOrUserDefinedRoute() {
        val plan = PlanWindows("Plus", false, false, listOf(Allowance("Today", 0.65)))
        val pool = parseCatalog(JSONObject("""{"providers":[{"slug":"nous","usage":{"accounts":[
            {"label":"One","state":"ready"},{"label":"Two","state":"unknown"}]}}]}"""))
        val groups = visibleLimits(pool, plan, TEST_NOW)
        assertEquals(2, groups.size)
        assertTrue(groups.all { it.windows.isEmpty() })
        val custom = parseCatalog(JSONObject("""{"providers":[{"slug":"nous","is_user_defined":true,"authenticated":true}]}"""))
        assertTrue(visibleLimits(custom, plan, TEST_NOW).single().windows.isEmpty())
        val disabled = parseCatalog(JSONObject("""{"providers":[{"slug":"nous","authenticated":false}]}"""))
        assertTrue(visibleLimits(disabled, plan, TEST_NOW).isEmpty())
        assertEquals(plan.gauges, visibleLimits(null, plan, TEST_NOW).single().windows)
    }

    @Test fun paceNeedsAKnownDurationAndSufficientElapsedTime() {
        val day = Allowance("Today", 0.2, TEST_NOW + DAY_MS / 2)
        assertTrue(day.pace(TEST_NOW)!!.contains("3h"))
        assertNull(day.copy(title = "API quota").pace(TEST_NOW))
        assertNull(day.copy(resetsAt = TEST_NOW + DAY_MS).pace(TEST_NOW))
        assertNull(day.copy(resetsAt = TEST_NOW).pace(TEST_NOW))
        assertEquals("On pace to last until reset", day.copy(left = 0.8).pace(TEST_NOW))
        assertEquals("Used up", day.copy(left = 0.0).pace(TEST_NOW))
        assertEquals("<1%", percentLeft(0.001, locale = Locale.US))
        assertEquals("0%", percentLeft(0.0, locale = Locale.US))
        assertEquals("99.7%", percentLeft(0.997, 1, Locale.US))
        assertEquals("1d 1h", timeLeft(DAY_MS + 3_600_000))
    }

    @Test fun cloudProjectsOnlyStatusAndResourcesFromTheConnectedAccount() {
        val source = JSONObject("""{"accountId":"omit-a","loggedIn":true,"stale":true,
            "organization":{"name":"Form Studio","balanceUsd":"4.50"},"machines":[
            {"id":"omit-id","name":"Workshop","account_id":"omit-a","status":"running","health":"healthy",
                "url":"https://omit.invalid","env":{"private":"omit-env"},"region":"West",
                "size":{"key":"Pro","memoryMb":4096,"cpus":4,"diskGb":32}},
            {"agent_id":"omit-other","accountId":"omit-b","name":"Unrelated","status":"running"},
            {"id":"omit-fallback","name":"person@example.invalid","state":"omit-state","tier":"Starter"}
        ]}""")
        val cloud = parseCloud(source)!!
        assertTrue(cloud.stale)
        assertTrue(cloud.partial)
        assertEquals(2, cloud.machines.size)
        assertEquals(BigDecimal("4.50"), cloud.balance)
        assertEquals("Form Studio", cloud.organization)
        assertEquals(CloudMachine("Workshop", "Running", "Pro", "Healthy", "West", 4, 4096, 32, null),
            cloud.machines.first())
        assertEquals("Machine 3", cloud.machines.last().name)
        assertEquals("Status unavailable", cloud.machines.last().status)
        for (hidden in listOf("omit-", "Unrelated", "example.invalid")) assertFalse(cloud.toString().contains(hidden))
        assertEquals(CloudSnapshot(false, stale = false), parseCloud(source.put("logged_in", false)))
        assertNull(parseCloud(JSONObject()))
        assertNull(parseCloud(fixture("agents" to JSONArray()))!!.signedIn)
    }

    @Test fun unscopedMixedCloudOwnersCannotBeCombined() {
        val reply = JSONObject("""{"loggedIn":true,"machines":[
            {"id":"one","account_id":"alpha","name":"Left"},
            {"id":"two","account_id":"beta","name":"Right"}]}""")
        assertNull(parseCloud(reply))
        reply.put("accountId", "alpha").put("balanceUsd", 4.5)
        val projected = parseCloud(reply)!!
        assertEquals("Left", projected.machines.single().name)
        assertEquals(BigDecimal("4.5"), projected.balance)
        assertTrue(projected.partial)
    }

    @Test fun catalogAndCloudWorkAreBounded() {
        val rows = JSONArray()
        repeat(120) { rows.put(fixture("slug" to "demo-$it", "id" to "id-$it", "authenticated" to true)) }
        val catalog = parseCatalog(fixture("providers" to rows))!!
        assertTrue(catalog.truncated)
        assertEquals(96, catalog.entries.size)
        val cloud = parseCloud(fixture("logged_in" to true, "agents" to rows))!!
        assertTrue(cloud.partial)
        assertEquals(64, cloud.machines.size)
    }
}
