package com.hqbot.android.prices

import com.hqbot.android.HqApi
import java.io.IOException
import java.net.SocketTimeoutException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

private class PricesApi : HqApi {
    override var accountId = "orchard-demo"
    override var profile = "ivy"
    override var profiles = listOf("default", "ivy", "herald", "wren", "juno")
    override var demo = false
    val requests = mutableListOf<Boolean>()
    var reply: suspend (JSONObject) -> JSONObject = { throw AssertionError("Unexpected gateway read") }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        assertFalse(demo)
        assertEquals("model.options", method)
        assertEquals(setOf("profile", "include_unconfigured", "explicit_only", "picker_usage"),
            params.keys().asSequence().toSet())
        assertEquals(profile, params.opt("profile"))
        assertEquals(false, params.opt("include_unconfigured"))
        assertEquals(true, params.opt("explicit_only"))
        requests.add(params.getBoolean("picker_usage"))
        return reply(params)
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        throw AssertionError("Unexpected HTTP request")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("Unexpected upload")
    override suspend fun download(path: String, profile: String): ByteArray =
        throw AssertionError("Unexpected download")
}

class PriceGatewayTest {
    @Test fun initialReadIsConfiguredOnlyAndExplicitUsageCannotReplaceTheCatalog() = runBlocking {
        val api = PricesApi()
        val scope = PriceConnection(api)
        api.reply = { params ->
            if (params.getBoolean("picker_usage"))
                JSONObject("""{"providers":[{"slug":"quarry","models":[],"usage":{
                    "windows":[{"label":"Monthly","used_percent":80}]}}]}""")
            else JSONObject("""{"providers":[{"slug":"quarry","models":["pebble"],"usage":{"on_demand":true}},
                {"slug":"orchard","models":["sprout"]}]}""")
        }
        val read = scope.read({ api }) as PriceRead.Ready
        assertEquals(listOf(false), api.requests)
        assertEquals(Demand.Ask, read.catalog.providers.first().plan.demand)
        val usage = scope.read({ api }, usageFor = read.catalog, now = { 1000 }) as PriceRead.Ready
        assertEquals(listOf(false, true), api.requests)
        assertEquals("Monthly · 20% left", usage.catalog.providers.first().plan.shortSummary(1001))
        assertEquals(listOf("pebble", "sprout"), usage.catalog.providers.flatMap { it.models.map { row -> row.key.model } })
    }

    @Test fun unsupportedSupplementDropsOldUsageButOnlyInTheOriginalScope() = runBlocking {
        val api = PricesApi()
        val scope = PriceConnection(api)
        api.reply = { JSONObject("""{"providers":[{"slug":"quarry","models":["pebble"],
            "usage":{"on_demand":true},"pricing":{"pebble":{"input":"1","output":"2"}}}]}""") }
        val base = (scope.read({ api }) as PriceRead.Ready).catalog
        val prior = base.withDemand(JSONObject("""{"providers":[{"slug":"quarry",
            "usage":{"windows":[{"label":"Weekly","used_percent":18}]}}]}"""), 100)
        api.reply = { JSONObject("""{"error":{"code":-32601}}""") }
        val partial = (scope.read({ api }, prior) as PriceRead.Ready).catalog.providers.single()
        assertEquals("$1.00 in · $2.00 out", partial.models.single().price.summary)
        assertTrue(partial.plan.windows.isEmpty())
        assertEquals(Demand.Missing, partial.plan.demand)
        api.reply = { JSONObject("""{"error":{"code":403}}""") }
        assertEquals(PriceRead.Failed(PriceIssue.Failure), scope.read({ api }, prior))
        api.reply = { JSONObject("""{"profile":"wren","error":{"code":-32601}}""") }
        assertEquals(PriceRead.Failed(PriceIssue.Changed), scope.read({ api }, prior))
    }

    @Test fun invalidTargetsAndMismatchedResponsesAreNeverDisplayed() = runBlocking {
        val api = PricesApi()
        for (invalid in listOf("", "all", "sibling", "../ivy")) {
            api.profile = invalid
            assertEquals(PriceRead.Failed(PriceIssue.NoProfile), PriceConnection(api).read({ api }))
        }
        assertTrue(api.requests.isEmpty())
        api.profile = "ivy"
        val scope = PriceConnection(api)
        api.reply = { JSONObject("""{"profile":"wren","providers":[]}""") }
        assertEquals(PriceRead.Failed(PriceIssue.Changed), scope.read({ api }))
        api.reply = { JSONObject("""{"account_id":"another","providers":[]}""") }
        assertEquals(PriceRead.Failed(PriceIssue.Changed), scope.read({ api }))
        api.reply = { JSONObject("""{"error":{"code":-32601,"message":"private detail"},"providers":[]}""") }
        assertEquals(PriceRead.Failed(PriceIssue.Unsupported), scope.read({ api }))
        api.reply = { JSONObject("""{"providers":{}}""") }
        assertEquals(PriceRead.Failed(PriceIssue.Invalid), scope.read({ api }))
        api.reply = { throw IOException("private detail") }
        assertEquals(PriceRead.Failed(PriceIssue.Offline), scope.read({ api }))
        api.reply = { throw SocketTimeoutException() }
        assertEquals(PriceRead.Failed(PriceIssue.TimedOut), scope.read({ api }))
    }

    @Test fun delayedRepliesAreRejectedAfterProfileRosterAccountOrConnectionChanges() = runBlocking {
        withTimeout(5_000) {
            repeat(5) { change ->
                var api = PricesApi()
                val connection = PriceConnection(api)
                val sent = CompletableDeferred<Unit>()
                val result = CompletableDeferred<JSONObject>()
                api.reply = { sent.complete(Unit); result.await() }
                val pending = async { connection.read({ api }) }
                sent.await()
                when (change) {
                    0 -> api.profile = "herald"
                    1 -> api.profiles = emptyList()
                    2 -> api.accountId = "other"
                    3 -> api = PricesApi() // identical strings, new connection
                    else -> api.demo = true
                }
                result.complete(JSONObject("""{"providers":[{"slug":"orchard","models":["sprout"]}]}"""))
                assertEquals(PriceRead.Failed(PriceIssue.Changed), pending.await())
                assertFalse(connection.matches(api))
                assertNotEquals(connection, PriceConnection(api))
            }
        }
    }

    @Test fun cancellationStopsTheOnlyInFlightReadAndDoesNotRetry() = runBlocking {
        withTimeout(5_000) {
            val api = PricesApi()
            val started = CompletableDeferred<Unit>()
            val finished = CompletableDeferred<Unit>()
            api.reply = {
                started.complete(Unit)
                try { awaitCancellation() } finally { finished.complete(Unit) }
            }
            val read = async { PriceConnection(api).read({ api }) }
            started.await()
            read.cancelAndJoin()
            assertTrue(read.isCancelled)
            assertTrue(finished.isCompleted)
            assertEquals(listOf(false), api.requests)
        }
    }

    @Test fun everyDemoBotComparesOfflineAndRefreshesLocally() = runBlocking {
        val api = PricesApi().apply { demo = true }
        val connection = PriceConnection(api)
        assertEquals(PriceBot.Otto, PriceBot.forProfile("default"))
        for (bot in PriceBot.entries) {
            val read = connection.read({ api }, sample = bot, now = { 10_000 }) as PriceRead.Ready
            val rows = read.catalog.providers
            assertTrue(rows.size >= 2)
            val orchard = rows.single { it.slug == "orchard" }
            val quarry = rows.single { it.slug == "quarry" }
            val meadow = rows.single { it.slug == "meadow" }
            assertEquals(PriceKind.Free, meadow.models.first().price.kind)
            assertEquals(PriceKind.Unknown, meadow.models[2].price.kind)
            when (bot) {
                PriceBot.Otto -> assertEquals("This week · 47% left", orchard.plan.shortSummary(10_000))
                PriceBot.Ivy -> assertTrue(orchard.plan.windows.any { it.modelOnly && it.left == 0.0 })
                PriceBot.Herald -> assertEquals(3, quarry.plan.logins.size)
                PriceBot.Wren -> {
                    val fresh = connection.read({ api }, sample = bot, revision = 1) as PriceRead.Ready
                    val key = PriceKey("sail", "harbor")
                    assertEquals(PriceKind.Pending, read.catalog.entry(key)!!.model.price.kind)
                    assertEquals("$0.00 in · $0.00 out", fresh.catalog.entry(key)!!.model.price.summary)
                }
                PriceBot.Juno -> {
                    assertTrue(orchard.plan.paused)
                    assertEquals(Demand.Ask, quarry.plan.demand)
                    val extra = connection.read({ api }, read.catalog, sample = bot, now = { 20_000 }) as PriceRead.Ready
                    assertEquals("Monthly · 74.6% left", extra.catalog.providers.first().plan.shortSummary(20_000))
                }
            }
        }
        assertEquals(PriceRead.Failed(PriceIssue.Changed), connection.read({ api }))
        assertTrue(api.requests.isEmpty())
    }
}
