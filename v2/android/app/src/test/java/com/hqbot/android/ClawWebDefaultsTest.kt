package com.hqbot.android

import com.hqbot.android.claw.ClawFixture
import com.hqbot.android.claw.expectClaw
import com.hqbot.android.claw.hello
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ClawWebDefaultsTest {
    private fun status() = obj("agentId" to "ivy", "provider" to "studio", "enabled" to true,
        "testProvider" to obj("id" to "studio"), "providers" to JSONArray()
            .put(obj("id" to "studio", "installed" to true))
            .put(obj("id" to "archived", "installed" to false))
            .put(obj("id" to "catalog", "installed" to true)))
    private fun config() = JSONObject("""{"valid":true,"hash":"before",
        "sourceConfig":{"tools":{"web":{"search":{"provider":"studio","maxResults":8,
        "other":"not for writeback","enabled":true}}}},"config":{"tools":{"web":{"search":{"maxResults":13}}}}}""")
    private val state get() = SearchSnapshot.read("ivy", status(), config())
    private val next get() = state.defaults!!.copy(results = "5")
    private val patch get() = SearchChoice.Change(next)
    private val query get() = SearchChoice.Test("  studio hours  ")
    private inline fun rejects(block: () -> Unit) {
        try { block(); fail("An unconfirmed action should be refused") } catch (_: GatewayError) { }
    }

    @Test fun theEditableSourceWinsAndUnknownFieldsStayOutOfTheRequest() {
        assertEquals(setOf("studio", "catalog"), state.installed)
        assertEquals(SearchDefaults(true, "studio", "8", "", ""), state.defaults)
        val change = ReviewedSearch.build(state, patch)
        assertEquals("config.patch", change.method)
        val wire = change.consume()
        assertEquals("before", wire.getString("baseHash"))
        assertEquals(3, wire.length())
        assertEquals("""{"tools":{"web":{"search":{"maxResults":5}}}}""", wire.getString("raw"))
        rejects { change.consume() }
    }

    @Test fun onlyExplicitlyResetValuesUseNullAndZeroCacheIsValid() {
        val initial = state.defaults!!.copy(timeout = "30")
        val edit = initial.copy(provider = null, timeout = "", cache = "0", enabled = false)
        val fields = edit.changes(initial, state.installed).getJSONObject("tools")
            .getJSONObject("web").getJSONObject("search")
        assertEquals(4, fields.length())
        for (field in listOf("provider", "timeoutSeconds")) {
            assertTrue(fields.has(field))
            assertTrue(fields.isNull(field))
        }
        assertEquals(false, fields.get("enabled"))
        assertEquals(0, fields.get("cacheTtlMinutes"))
        assertFalse(fields.has("maxResults"))
    }

    @Test fun refusesStaleProviderEmptyPatchesAndNumbersThatWouldBeCoerced() {
        for (bad in listOf(state.defaults!!, next.copy(provider = "archived"), next.copy(provider = "bad/name"),
            next.copy(cache = "-1"), next.copy(cache = "4294967297"), next.copy(results = "003"),
            next.copy(results = "101"), next.copy(results = "0"), next.copy(timeout = "601"),
            next.copy(timeout = "0"), next.copy(timeout = "1.5"))) {
            rejects { ReviewedSearch.build(state, SearchChoice.Change(bad)) }
        }
    }

    @Test fun aBadOrIncompleteSnapshotCannotBeOverwritten() {
        for (bad in listOf(null, config().put("hash", " "), config().put("valid", false),
            config().put("sourceConfig", "unexpected"), config().put("sourceConfig",
                obj("tools" to obj("web" to obj("search" to obj("enabled" to "false"))))))) {
            val value = SearchSnapshot.read("ivy", status(), bad)
            assertNull(value.defaults)
            rejects { ReviewedSearch.build(value, patch) }
        }
        rejects { SearchSnapshot.read("ivy", status().put("agentId", "otto"), config()) }
    }

    @Test fun explicitAndManagedSearchUseDifferentWireShapes() {
        val request = ReviewedSearch.build(state, query)
        assertEquals("webSearch.test", request.method)
        assertEquals("ivy", request.profile)
        val params = request.consume()
        assertEquals("studio hours", params.getString("query"))
        assertEquals("ivy", params.getString("agentId"))
        assertEquals("studio", params.getString("providerId"))
        val managed = SearchSnapshot.read("ivy", status().put("route",
            obj("kind" to "managed", "testable" to true)), null)
        assertFalse(ReviewedSearch.build(managed, query).consume().has("providerId"))
        rejects { ReviewedSearch.build(state.copy(testProvider = null), query) }
        for (q in listOf("", "a".repeat(501), "a\nb")) rejects { ReviewedSearch.build(state, SearchChoice.Test(q)) }
        assertFalse(query.toString().contains("studio"))
    }

    @Test fun evenConfidentAcknowledgementsRequireANewMatchingRevision() = runBlocking<Unit> {
        for (bad in listOf(state, state.copy(hash = "after"), state.copy(profile = "otto", hash = "after", defaults = next))) {
            var sent = false
            rejects { SearchReview(state, patch).submit({ true }, { true }, { if (sent) bad else state }) {
                sent = true
                obj("ok" to true)
            } }
            assertTrue(sent)
        }
        var calls = 0
        val result = SearchReview(state, patch).submit({ true }, { true }, {
            if (calls == 0) state else state.copy(hash = "after", defaults = next)
        }) { calls++; obj("ok" to true) }
        assertEquals(1, calls)
        assertTrue(result.contains("updated"))
    }

    @Test fun changesInOwnerClockScopeOrRevisionStopDispatch() = runBlocking<Unit> {
        for (reason in listOf("owner", "clock", "scope", "hash", "route")) {
            var second = false
            var calls = 0
            val review = SearchReview(state, query) { if (second && reason == "clock") 121_000_000_000L else 0L }
            rejects { review.submit({ !second || reason != "scope" }, { !second || reason != "owner" }, {
                second = true
                when (reason) {
                    "hash" -> state.copy(hash = "changed")
                    "route" -> state.copy(testProvider = "other")
                    else -> state
                }
            }) { calls++; obj("ok" to true) } }
            assertEquals(0, calls)
        }
    }

    @Test fun aSearchCannotBeResentOrMistakenForAnotherBotsResults() = runBlocking<Unit> {
        val review = SearchReview(state, query)
        val notice = review.submit({ true }, { true }, { state }) {
            obj("citations" to JSONArray().put("private example"), "results" to JSONArray().put(obj()))
        }
        assertTrue(notice.contains("2 results"))
        assertFalse(notice.contains("private"))
        rejects { review.submit({ true }, { true }, { state }) { error("duplicate send") } }
        for (bad in listOf(obj("agentId" to "otto", "ok" to true), obj("provider" to "other", "ok" to true),
            JSONObject(), obj("ok" to false))) {
            rejects { SearchReview(state, query).submit({ true }, { true }, { state }) { bad } }
        }
    }

    @Test fun genericRpcIsBlockedEvenWithAnAdministratorGrant() = runBlocking<Unit> {
        val methods = listOf("config.patch", "config.get", "webSearch.status", "webSearch.test")
        ClawFixture().use { gateway ->
            val client = gateway.client()
            gateway.open(client, hello(scopes = listOf("operator.admin"), methods = methods))
            assertTrue(client.can("config.patch"))
            assertFalse(gateway.saved.single().toString().contains("operator.admin"))
            for (method in listOf("config.patch", "webSearch.test")) expectClaw("FORBIDDEN") { client.rpc(method) }
            assertEquals(listOf("connect"), gateway.methods.toList())
            val pending = async { client.submitSearch(ReviewedSearch.build(state, patch)) { true } }
            val call = gateway.next("config.patch")
            assertEquals("before", call.params.getString("baseHash"))
            call.ok(obj("ok" to true))
            assertTrue(pending.await().getBoolean("ok"))
        }
        ClawFixture().use { gateway ->
            val client = gateway.client()
            gateway.open(client, hello(methods = methods))
            assertFalse(client.can("config.patch"))
            assertTrue(client.can("webSearch.test"))
            expectClaw("FORBIDDEN") { client.submitSearch(ReviewedSearch.build(state, query)) { false } }
            assertEquals(listOf("connect"), gateway.methods.toList())
        }
    }
}
