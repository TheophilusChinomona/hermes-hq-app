package com.hqbot.android.browserprefs

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BrowserGatewayTest {
    private data class Call(val path: String, val method: String, val body: JSONObject?, val profile: String)

    private class Fixture {
        val scope = BrowserScope("demo-account", "otto", listOf("otto", "ivy"), demo = false)
        var active = scope
        val calls = mutableListOf<Call>()
        val writes get() = calls.filter { it.method != "GET" }
        val settings = JSONObject().put("use_real_profile", true).put("allow_private_urls", true)
            .put("auto_local_for_private_urls", false).put("cloud_provider", "local").put("cdp_url", "")
        val schema = JSONObject().put("fields", JSONObject()
            .put("browser.use_real_profile", JSONObject().put("type", "boolean"))
            .put("browser.allow_private_urls", JSONObject().put("type", "boolean")))
        val health = JSONObject().put("installed", true).put("protocol", 3)
            .put("features", JSONObject().put("control", true).put("choice", true).put("cloud", true)
                .put("cloud_all", true))
        val choice = JSONObject().put("schema", "hermes-hq-browser.choice.v1").put("profile", "ivy")
            .put("mode", "own").put("changeable", true).put("window", "normal")
        val cloud = JSONObject().put("schema", "hermes-hq-browser.cloud.v1")
            .put("key_set", true).put("all", false)
        var accept = true
        var applyPatch = true
        var fail: String? = null
        var changeAccountOn: String? = null
        val service = BrowserGateway(scope, { active }) { path, method, body, profile ->
            calls.add(Call(path, method, body, profile))
            if (path == fail) error("Untrusted gateway response")
            if (path == changeAccountOn) active = scope.copy(account = "another-account")
            when (path) {
                "/api/config" -> if (method == "PUT") {
                    if (accept && applyPatch) {
                        val changes = checkNotNull(body).getJSONObject("config").getJSONObject("browser")
                        for (key in changes.keys()) settings.put(key, changes.get(key))
                    }
                    JSONObject().put("ok", accept)
                } else JSONObject().put("browser", settings)
                "/api/config/schema" -> schema
                "/api/status" -> JSONObject()
                "/api/plugins/hermes-hq-browser/health" -> health
                "/api/plugins/hermes-hq-browser/choice" -> choice
                "/api/plugins/hermes-hq-browser/cloud" -> cloud
                else -> throw AssertionError("Unexpected route")
            }
        }
    }

    @Test fun readsScopeOneBotAndSeparateGatewayStatus() = runBlocking {
        val f = Fixture()
        val report = f.service.read("ivy")
        assertEquals(BrowserKind.OWN, report.choice?.kind)
        assertEquals(true, report.cloud?.configured)
        assertEquals(6, f.calls.size)
        for (call in f.calls) {
            val global = call.path.endsWith("/health") || call.path.endsWith("/cloud")
            assertEquals(if (global) "default" else "ivy", call.profile)
            assertEquals("GET", call.method)
            assertNull(call.body)
        }
    }

    @Test fun aWriteContainsOneFalseFieldWithFreshReadsOnBothSides() = runBlocking {
        for (change in Restriction.entries) {
            val f = Fixture()
            val report = f.service.read("ivy")
            f.calls.clear()
            val result = f.service.save(report, change)
            assertEquals(SaveStatus.VERIFIED, result.status)
            val put = f.writes.single()
            assertEquals("/api/config", put.path)
            assertEquals("PUT", put.method)
            assertEquals("ivy", put.profile)
            val body = checkNotNull(put.body)
            assertEquals(1, body.length())
            val config = body.getJSONObject("config")
            assertEquals(1, config.length())
            val browser = config.getJSONObject("browser")
            assertEquals(1, browser.length())
            assertEquals(false, browser.get(change.field))
            assertEquals(listOf("GET", "PUT", "GET"), f.calls.filter { it.path == "/api/config" }.map { it.method })
            assertEquals(false, result.report?.permits(change))
            assertEquals(true, result.report?.permits(Restriction.entries.single { it != change }))
        }
    }

    @Test fun staleChoicePolicyOrCapabilityNeverWrites() = runBlocking {
        for (alter in listOf<(Fixture) -> Unit>(
            { it.choice.put("mode", "copy") },
            { it.settings.put("auto_local_for_private_urls", true) },
            { it.schema.getJSONObject("fields").remove("browser.use_real_profile") },
            { it.cloud.put("all", true) },
        )) {
            val f = Fixture()
            val report = f.service.read("ivy")
            alter(f)
            val result = f.service.save(report, Restriction.STOP_REAL_PROFILE)
            assertEquals(SaveStatus.CHANGED, result.status)
            assertTrue(f.writes.isEmpty())
        }
    }

    @Test fun unverifiedAndRefusedWritesDoNotClaimSuccessOrRetry() = runBlocking {
        for (accepted in listOf(true, false)) {
            val f = Fixture()
            f.accept = accepted
            f.applyPatch = false
            val report = f.service.read("ivy")
            val result = f.service.save(report, Restriction.RESTRICT_PRIVATE_URLS)
            assertEquals(SaveStatus.UNVERIFIED, result.status)
            assertEquals(true, result.report?.policy?.privateUrls)
            assertEquals(1, f.writes.size)
        }
    }

    @Test fun wrongOwnerAndMissingSchemaAreReadOnly() = runBlocking {
        val f = Fixture()
        f.choice.put("profile", "otto")
        val wrong = f.service.read("ivy")
        assertTrue(wrong.wrongBot)
        assertNull(wrong.choice)
        assertNull(wrong.policy)
        assertFalse(wrong.permits(Restriction.RESTRICT_PRIVATE_URLS))
        f.choice.put("profile", "ivy")
        f.fail = "/api/config/schema"
        val unsupported = f.service.read("ivy")
        assertEquals(true, unsupported.policy?.realProfile)
        assertEquals(SaveStatus.UNAVAILABLE, f.service.save(unsupported, Restriction.STOP_REAL_PROFILE).status)
        assertTrue(f.writes.isEmpty())
    }

    @Test fun scopeChangesCancelAnUpdateBeforeAnyWrite() = runBlocking {
        for (change in listOf<(Fixture) -> Unit>(
            { it.active = it.scope.copy(current = "ivy") },
            { it.active = it.scope.copy(bots = listOf("otto")) },
            { it.active = it.scope.copy(demo = true) },
            { it.changeAccountOn = "/api/status" },
        )) {
            val f = Fixture()
            val report = f.service.read("ivy")
            change(f)
            val outcome = f.service.save(report, Restriction.STOP_REAL_PROFILE)
            assertEquals(SaveStatus.UNAVAILABLE, outcome.status)
            assertTrue(f.writes.isEmpty())
        }
    }

    @Test fun anInvalidOrUnlistedTargetMakesNoCalls() = runBlocking {
        val f = Fixture()
        for (id in listOf("", "all", "ALL", "../ivy", "otto/ivy", "juno", "ivy?", "x".repeat(129))) {
            assertTrue(runCatching { f.service.read(id) }.isFailure)
        }
        assertTrue(f.calls.isEmpty())
        assertEquals(listOf("otto", "ivy"), browserBots("otto", listOf("otto", "ivy", "ivy", "all", "  ")))
        assertEquals(listOf("ivy"), browserBots("ivy", emptyList()))
    }

    @Test fun oldOrUnavailableAddOnDoesNotTriggerFeatureCallsOrHideHermesPreferences() = runBlocking {
        val f = Fixture()
        f.health.put("protocol", 2)
        val report = f.service.read("ivy")
        assertEquals(AddOnState.UPDATE, report.addOn.state)
        assertNull(report.choice)
        assertNull(report.cloud)
        assertEquals(true, report.policy?.realProfile)
        f.fail = "/api/plugins/hermes-hq-browser/health"
        val unavailable = f.service.read("ivy")
        assertEquals(AddOnState.UNAVAILABLE, unavailable.addOn.state)
        assertFalse(unavailable.sections(false).toString().contains("Untrusted gateway response"))
        assertFalse(f.calls.any { it.path.endsWith("/cloud") || it.path.endsWith("/choice") })
    }

    @Test fun oneFailedServiceDoesNotEraseOtherResults() = runBlocking {
        val f = Fixture()
        f.fail = "/api/plugins/hermes-hq-browser/cloud"
        val report = f.service.read("ivy")
        assertNull(report.cloud)
        assertEquals(BrowserKind.OWN, report.choice?.kind)
        assertEquals(true, report.policy?.realProfile)
    }

    @Test fun aTotalOutageHasOneRetryStateAndCannotCommitAnEarlierReview() = runBlocking {
        val f = Fixture()
        val reviewed = f.service.read("ivy")
        val offline = BrowserGateway(f.scope, { f.scope }) { _, method, _, _ ->
            assertEquals("GET", method)
            error("Offline")
        }
        assertTrue(offline.read("ivy").unavailable)
        assertEquals(SaveStatus.UNAVAILABLE, offline.save(reviewed, Restriction.STOP_REAL_PROFILE).status)
    }

    @Test fun coroutineCancellationIsNeverMappedToAnOfflineState() = runBlocking {
        val thrown = runCatching { tryRead<Unit> { throw CancellationException() } }.exceptionOrNull()
        assertTrue(thrown is CancellationException)
    }
}
