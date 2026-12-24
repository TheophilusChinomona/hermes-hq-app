package com.hqbot.android.quota

import com.hqbot.android.GatewayError
import com.hqbot.android.HqApi
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class QuotaReaderTest {
    private val now = 1_800_000_000_000L

    private class SampleApi(
        override val demo: Boolean = false,
        val answer: suspend (String, JSONObject) -> JSONObject,
    ) : HqApi {
        override val accountId = "fictional-garden"
        override var profile = "maple"
        override var profiles = listOf("maple", "oak")
        override val readOnly = true
        val calls = CopyOnWriteArrayList<Pair<String, JSONObject>>()
        override suspend fun rpc(method: String, params: JSONObject): JSONObject {
            calls.add(method to params)
            return answer(method, params)
        }
        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
            throw AssertionError("Unexpected HTTP request")
        override suspend fun download(path: String, profile: String): ByteArray =
            throw AssertionError("Unexpected download")
        override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
            throw AssertionError("Unexpected upload")
    }

    private fun SampleApi.connection(claw: Boolean = false, provider: String = "studio", session: String = "") =
        QuotaConnection(this, claw, provider, session)

    private fun reader(
        connection: QuotaConnection,
        current: () -> Boolean = { true },
        pause: suspend (Long) -> Unit = {},
    ) = QuotaReader(connection, current, { now }, pause)

    private suspend fun QuotaReader.result(manual: Boolean = false, previous: QuotaSnapshot = QuotaSnapshot()): QuotaSnapshot {
        var result: QuotaSnapshot? = null
        load(previous, manual) { result = it }
        return requireNotNull(result)
    }

    private fun catalog(rows: String) = JSONObject("""{"provider":"studio","providers":[$rows]}""")
    private fun demand(login: String) =
        """{"slug":"studio","login_id":"$login","models":["Birch"],"usage":{"on_demand":true}}"""

    @Test fun pickerRequiresManualRefreshAndNeverOpensASession() = runBlocking {
        val api = SampleApi { method, params ->
            assertEquals("model.options", method)
            assertEquals("maple", params.opt("profile"))
            assertEquals(true, params.opt("explicit_only"))
            assertEquals(false, params.opt("include_unconfigured"))
            assertEquals(4, params.length())
            assertFalse(params.has("session_id"))
            assertFalse(params.has("refresh"))
            if (params.opt("picker_usage") == true) {
                catalog("""{"slug":"studio","login_id":"one","usage":{"windows":[{"label":"Day","used_percent":23}]}},
                    {"slug":"unrequested","usage":{"windows":[{"label":"Month","used_percent":15}]}}""")
            } else catalog(demand("one"))
        }
        val reader = reader(api.connection(session = "demo-chat"))
        val first = reader.result()
        assertEquals(1, api.calls.size)
        assertTrue(first.project("studio", now).blocks.single().gauges.isEmpty())
        val manual = reader.result(manual = true, previous = first)
        assertEquals("77%", manual.project("studio", now).blocks.single().gauges.single().remaining)
        val automatic = reader.result(previous = manual)
        assertEquals(listOf(false, false, true, false), api.calls.map { it.second.opt("picker_usage") })
        assertEquals("77%", automatic.project("studio", now).blocks.single().gauges.single().remaining)
        assertTrue(automatic.project("studio", now + SUPPLEMENT_LIFETIME).blocks.single().gauges.isEmpty())
    }

    @Test fun coldCatalogRetriesAtOneAndFourSecondsAndRetainsOnlyTheReportedLogin() = runBlocking {
        val counter = AtomicInteger()
        val api = SampleApi { _, _ ->
            when (counter.incrementAndGet()) {
                1 -> catalog("""{"slug":"studio","models":["Birch"]}""")
                2 -> throw IOException("fictional transport message")
                else -> catalog("""{"slug":"studio","usage":{"windows":[{"label":"Week","used_percent":12}]}}""")
            }
        }
        val waits = mutableListOf<Long>()
        val result = reader(api.connection(), pause = { waits += it }).result()
        assertEquals(listOf(1_000L, 3_000L), waits)
        assertEquals(3, api.calls.size)
        assertTrue(api.calls.all { it.second.opt("picker_usage") == false })
        assertEquals("88%", result.project("studio", now).blocks.single().gauges.single().remaining)
    }

    @Test fun coldReadbackReplacesLoginAndCancelsItsSlowPickerWithoutReplay() = runBlocking {
        val entered = CompletableDeferred<Unit>()
        val cancelled = CompletableDeferred<Unit>()
        val catalogs = AtomicInteger()
        val api = SampleApi { _, params ->
            if (params.opt("picker_usage") == true) {
                entered.complete(Unit)
                try {
                    awaitCancellation()
                } finally {
                    cancelled.complete(Unit)
                }
            }
            if (catalogs.incrementAndGet() == 1) {
                catalog(demand("old") + """,{"slug":"cold","models":["Cedar"]}""")
            } else catalog(demand("new"))
        }
        val result = withTimeout(5_000) {
            reader(api.connection(), pause = { entered.await() }).result(manual = true)
        }
        assertTrue(cancelled.isCompleted)
        assertEquals(1, api.calls.count { it.second.opt("picker_usage") == true })
        assertTrue(result.extras.picker.isEmpty())
        assertTrue(result.project("studio", now).blocks.single().gauges.isEmpty())
    }

    @Test fun supplementsUseOnlyTheScopedReadOnlyMethodsOncePerGeneration() = runBlocking {
        val api = SampleApi { method, params ->
            assertEquals("maple", params.opt("profile"))
            when (method) {
                "model.options" -> catalog("""{"slug":"openrouter"},{"slug":"nous"},{"slug":"cold","models":["Elm"]}""")
                "session.account_usage" -> {
                    assertEquals("demo-chat", params.opt("session_id"))
                    assertEquals(2, params.length())
                    JSONObject("""{"nous_route":false,"lines":["Provider: openrouter","Credits balance: $2.00"]}""")
                }
                "usage.bars" -> {
                    assertEquals(1, params.length())
                    JSONObject("""{"available":true,"plan_bar":{"fill_fraction":0.8}}""")
                }
                else -> throw AssertionError("Unexpected operation")
            }
        }
        val snapshot = reader(api.connection(provider = "openrouter", session = "demo-chat")).result(manual = true)
        assertEquals(1, api.calls.count { it.first == "session.account_usage" })
        assertEquals(1, api.calls.count { it.first == "usage.bars" })
        assertEquals(3, api.calls.count { it.first == "model.options" })
        val blocks = snapshot.project("openrouter", now).blocks
        assertEquals(listOf("$2.00 credits left"), blocks.first().notes)
        assertEquals("80%", blocks.last().gauges.single().remaining)
        assertEquals(now + SUPPLEMENT_LIFETIME, snapshot.project("openrouter", now).deadline)
    }

    @Test fun automaticRefreshNeverSubstitutesCreditQueriesForAnOnDemandRead() = runBlocking {
        val api = SampleApi { method, params ->
            assertEquals("model.options", method)
            assertEquals(false, params.opt("picker_usage"))
            catalog(
                """{"slug":"nous","fetch_mode":"on_demand","models":["Cedar"]},
                   {"slug":"openrouter","usage":{"on_demand":true},"models":["Elm"]},
                   {"slug":"signed-out","authenticated":false,"models":["Bud"]},
                   {"slug":"private-example","is_user_defined":true,"models":["Sample"]}""",
            )
        }
        val source = api.connection(provider = "openrouter", session = "demo-chat")
        val result = reader(source).result()
        assertEquals(1, api.calls.size)
        assertEquals(2, result.project("openrouter", now).blocks.size)
        assertTrue(result.extras.picker.isEmpty())
    }

    @Test fun latePickerKeepsTheNewCatalogAndOnlyItsUnchangedLogins() = runBlocking {
        val entered = CompletableDeferred<Unit>()
        val afterCatalog = CompletableDeferred<Unit>()
        val count = AtomicInteger()
        val second = demand("garden").replace("studio", "orchard")
        val api = SampleApi { _, params ->
            if (params.opt("picker_usage") == true) {
                entered.complete(Unit)
                afterCatalog.await()
                catalog(
                    """{"slug":"studio","login_id":"old","usage":{"windows":[{"label":"Day","used_percent":90}]}},
                       {"slug":"orchard","login_id":"garden","usage":{"windows":[{"label":"Day","used_percent":41}]}}""",
                )
            } else if (count.incrementAndGet() == 1) {
                catalog(demand("old") + "," + second + """,{"slug":"oak","models":["Elm"]}""")
            } else {
                catalog(second + "," + demand("new") +
                    """,{"slug":"oak","usage":{"windows":[{"label":"Week","used_percent":31}]}}""")
            }
        }
        var latest = QuotaSnapshot()
        withTimeout(5_000) {
            reader(api.connection(), pause = { entered.await() }).load(QuotaSnapshot(), true) { next ->
                latest = next
                if (next.checkedAt != null) afterCatalog.complete(Unit)
            }
        }
        val groups = latest.project("studio", now).blocks
        assertTrue(groups.first().gauges.isEmpty())
        assertEquals(listOf("59%", "69%"), groups.flatMap { it.gauges }.map { it.remaining })
        assertEquals(listOf("orchard"), latest.extras.picker.keys.map { it.slug })
        assertEquals(1, api.calls.count { it.second.opt("picker_usage") == true })
    }

    @Test fun openClawNeverUsesHermesAndOnlyRetriesWhileRefreshing() = runBlocking {
        val count = AtomicInteger()
        val api = SampleApi { method, params ->
            assertEquals("usage.status", method)
            assertEquals(0, params.length())
            when (count.incrementAndGet()) {
                1, 2 -> JSONObject("""{"providers":[],"refreshing":true}""")
                else -> JSONObject("""{"providers":[{"provider":"openai","windows":[{"usedPercent":34}]}]}""")
            }
        }
        val waits = mutableListOf<Long>()
        val observed = mutableListOf<QuotaSnapshot>()
        reader(api.connection(claw = true), pause = { waits.add(it) }).load(QuotaSnapshot(), false) { observed.add(it) }
        assertEquals(listOf(1_000L, 2_000L), waits)
        assertEquals(3, api.calls.size)
        assertEquals("66%", observed.single().project("", now).blocks.single().gauges.single().remaining)

        val pending = SampleApi { _, _ -> JSONObject("""{"refreshing":true}""") }
        waits.clear()
        val final = reader(pending.connection(claw = true), pause = { waits += it }).result()
        assertEquals(listOf(1_000L, 2_000L, 4_000L, 6_000L), waits)
        assertEquals(5, pending.calls.size)
        assertTrue(final.project("", now).blocks.isEmpty())
    }

    @Test fun lostPermissionAndRetiredConnectionsCannotReadOrPublish() = runBlocking {
        val allowed = AtomicBoolean(false)
        val api = SampleApi { _, _ ->
            allowed.set(false)
            JSONObject("""{"providers":[{"provider":"anthropic","windows":[{"usedPercent":23}]}]}""")
        }
        val source = api.connection(claw = true)
        val reader = reader(source, allowed::get)
        suspend fun expectCancellation() {
            try {
                reader.load(QuotaSnapshot(), false) { fail("Retired reply published") }
                fail("Expected cancellation")
            } catch (_: CancellationException) {
                // Expected.
            }
        }
        expectCancellation()
        assertTrue(api.calls.isEmpty())
        allowed.set(true)
        expectCancellation()
        assertEquals(1, api.calls.size)
        allowed.set(true)
        api.profiles = emptyList()
        expectCancellation()
        assertEquals(1, api.calls.size)
        val other = SampleApi { _, _ -> throw AssertionError() }
        assertNotEquals(source, other.connection(claw = true))
        assertNotEquals(other.connection(), other.connection(provider = "another"))
        assertNotEquals(other.connection(), other.connection(session = "another-chat"))
        val before = other.connection()
        other.profile = "oak"
        assertFalse(before.matches())
        assertFalse(QuotaConnection(null, false, "", "").valid)
    }

    @Test fun pauseDuringBackoffStopsOpenClawBeforeTheNextCall() = runBlocking {
        var active = true
        val api = SampleApi { _, _ -> JSONObject("""{"refreshing":true}""") }
        try {
            reader(api.connection(claw = true), { active }, { active = false }).load(QuotaSnapshot(), true) {
                fail("Empty provisional status published")
            }
            fail("Expected cancellation")
        } catch (_: CancellationException) {
            assertEquals(1, api.calls.size)
        }
    }

    @Test fun failedReadIsImmediatelyRetryableAndWrongScopeClearsOldReadings() = runBlocking {
        val count = AtomicInteger()
        val api = SampleApi { _, _ ->
            when (count.incrementAndGet()) {
                1 -> catalog("""{"slug":"studio","usage":{"windows":[{"label":"Day","used_percent":12}]}}""")
                2 -> throw IOException("untrusted raw message")
                else -> catalog("""{"slug":"studio"}""").put("profile", "oak")
            }
        }
        val reader = reader(api.connection())
        val initial = reader.result()
        val failed = reader.result(previous = initial)
        assertNull(failed.checkedAt)
        assertEquals(initial.updatedAt, failed.updatedAt)
        assertFalse(failed.issue.orEmpty().contains("untrusted"))
        assertTrue(failed.project("", now).blocks.isNotEmpty())
        val changed = reader.result(previous = failed)
        assertNull(changed.catalog)
        assertNull(changed.updatedAt)
        assertTrue(changed.project("", now).blocks.isEmpty())
    }

    @Test fun deniedSupplementClearsTheCatalogAndStopsColdReadbacks() = runBlocking {
        val api = SampleApi { method, _ ->
            when (method) {
                "model.options" -> catalog(
                    """{"slug":"studio","usage":{"windows":[{"label":"Week","used_percent":52}]}},
                       {"slug":"nous"},{"slug":"cold","models":["Elm"]}""",
                )
                "usage.bars" -> throw GatewayError("untrusted server details", 403)
                else -> throw AssertionError("Unexpected operation")
            }
        }
        val seen = mutableListOf<QuotaSnapshot>()
        withTimeout(5_000) {
            reader(api.connection(), pause = { awaitCancellation() }).load(QuotaSnapshot(), false) { seen.add(it) }
        }
        assertEquals(listOf("model.options", "usage.bars"), api.calls.map { it.first })
        assertEquals("48%", seen.first().project("studio", now).blocks.single().gauges.single().remaining)
        val denied = seen.last()
        assertNull(denied.catalog)
        assertNull(denied.updatedAt)
        assertTrue(denied.project("studio", now).blocks.isEmpty())
        assertEquals("Usage isn’t available for this account.", denied.issue)
    }

    @Test fun demoRefreshChangesFictionalReadingsWithoutCallingTheApi() = runBlocking {
        val api = SampleApi(demo = true) { _, _ -> throw AssertionError("Demo performed a real read") }
        for (claw in listOf(false, true)) {
            val reader = reader(api.connection(claw = claw, provider = "openai"))
            val first = reader.result()
            val next = reader.result(manual = true, previous = first)
            val before = first.project("openai", now).blocks
            val after = next.project("openai", now).blocks
            assertTrue(before.size >= 3)
            assertEquals(before.map { it.id }, after.map { it.id })
            assertNotEquals(before.first().gauges, after.first().gauges)
        }
        assertTrue(api.calls.isEmpty())
    }
}
