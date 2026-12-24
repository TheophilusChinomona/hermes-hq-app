package com.hqbot.android.billing

import com.hqbot.android.HqApi
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

private class BillingStub : HqApi {
    override var accountId = "fixture"
    override var profile = "ivy"
    override var profiles = listOf("default", "ivy", "herald", "wren", "juno")
    override var demo = false
    val calls = mutableListOf<String>()
    var respond: suspend (String) -> JSONObject = { throw AssertionError("Unexpected request $it") }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        assertEquals("GET", method)
        assertEquals(this.profile, profile)
        assertNull(body)
        assertTrue(path in setOf("/api/cloud/machines", "/api/cloud/agents", "/api/model/options?explicit_only=1"))
        calls.add(path)
        return respond(path)
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        assertEquals(profile, params.opt("profile"))
        val keys = params.keys().asSequence().toSet()
        if (method == "model.options") {
            assertEquals(setOf("profile", "include_unconfigured", "picker_usage"), keys)
            assertEquals(false, params.opt("include_unconfigured"))
        } else {
            assertTrue(method in setOf("billing.state", "subscription.state", "usage.bars"))
            assertEquals(setOf("profile"), keys)
        }
        calls.add(if (params.opt("picker_usage") == true) "$method (explicit)" else method)
        return respond(method)
    }

    override suspend fun download(path: String, profile: String): ByteArray = throw AssertionError("Download")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("Upload")
}

class BillingGatewayTest {
    @Test fun selectedProfileUsesTheFourVerifiedReadsAndSkipsUnneededRequests() = runBlocking {
        val api = BillingStub()
        val service = BillingGateway({ api })
        api.respond = { name ->
            when (name) {
                "billing.state" -> fixture("logged_in" to true, "balance_display" to "$20",
                    "usage" to fixture("available" to true, "total_spendable_display" to "$30"))
                "subscription.state" -> fixture("logged_in" to true, "paid_plan" to false)
                "model.options" -> fixture("providers" to JSONArray())
                "/api/cloud/machines" -> fixture("loggedIn" to true, "machines" to JSONArray())
                else -> throw AssertionError(name)
            }
        }
        assertEquals(false, service.account().value!!.paid)
        assertTrue(service.providers(false).value!!.entries.isEmpty())
        assertEquals(true, service.cloud().value!!.signedIn)
        assertTrue(service.providers(true).value!!.entries.isEmpty())
        assertEquals(listOf("billing.state", "subscription.state", "model.options", "/api/cloud/machines",
            "model.options"), api.calls)
    }

    @Test fun explicitRefreshKeepsOtherProvidersAndOnlyMergesTheEligibleLogin() = runBlocking {
        val api = BillingStub()
        val service = BillingGateway({ api })
        api.respond = {
            if (api.calls.last() == "model.options (explicit)") {
                JSONObject("""{"providers":[{"slug":"ready","usage":{"windows":[
                    {"label":"Week","used_percent":30}]}}]}""")
            } else {
                JSONObject("""{"providers":[
                  {"name":"Studio","slug":"ready","usage":{"on_demand":true,"precision":1,"summary_label":"Shared"}},
                  {"name":"Workshop","slug":"two","usage":{"accounts":[{"label":"Team","state":"unknown"}]}}
                ]}""")
            }
        }
        assertNull(service.providers(false).value!!.entries.first().primary)
        assertEquals(1, api.calls.size)
        val updated = service.providers(true).value!!.entries
        assertEquals(listOf("model.options", "model.options", "model.options (explicit)"), api.calls)
        assertEquals(2, updated.size)
        assertEquals("Shared", updated.first().primary!!.title)
        assertEquals(0.7, updated.first().primary!!.left, 0.0001)
        assertEquals(1, updated.first().precision)
        assertTrue(updated.first().onDemand)
        assertEquals("Team", updated.last().account)
    }

    @Test fun olderGatewaysFallBackOnlyToTheVerifiedReadOnlyEndpoints() = runBlocking {
        val api = BillingStub()
        val service = BillingGateway({ api })
        api.respond = { name ->
            when (name) {
                "usage.bars" -> fixture("available" to true, "plan_name" to "Studio", "topup_remaining_display" to "$4")
                "/api/model/options?explicit_only=1" -> fixture("providers" to JSONArray())
                "/api/cloud/agents" -> JSONObject("""{"agents":[{"agent_id":"one","name":"Desk","state":"sleeping"}]}""")
                else -> fixture("error" to fixture("code" to -32601))
            }
        }
        val info = service.account().value!!
        assertEquals(NousState.CreditsOnly, info.state)
        assertNull(info.balance)
        assertNull(info.paid)
        assertEquals("Studio", info.planName)
        assertTrue(service.providers(false).value!!.entries.isEmpty())
        assertEquals("Sleeping", service.cloud().value!!.machines.single().status)
        assertEquals(listOf("billing.state", "subscription.state", "usage.bars", "model.options",
            "/api/model/options?explicit_only=1", "/api/cloud/machines", "/api/cloud/agents"), api.calls)
    }

    @Test fun noLiveReadsForDemoOrAnInvalidSelection() = runBlocking {
        for (invalid in listOf<(BillingStub) -> Unit>(
            { it.accountId = "" }, { it.profile = "all" }, { it.profile = "outside" },
            { it.profile = "../other"; it.profiles = listOf(it.profile) },
        )) {
            val api = BillingStub().also(invalid)
            val service = BillingGateway({ api })
            assertEquals(BillingIssue.NoGateway, service.account().issue)
            assertEquals(BillingIssue.NoGateway, service.cloud().issue)
            assertEquals(BillingIssue.NoGateway, service.providers(false).issue)
            assertTrue(api.calls.isEmpty())
        }
        val api = BillingStub().apply { demo = true }
        assertNull(BillingGateway({ api }).account().value)
        for (bot in BillingBot.entries) {
            assertEquals(bot, BillingBot.forProfile(bot.handle))
            val gateway = BillingGateway({ api }, BillingExample(bot, TEST_NOW, 0))
            val info = gateway.account()
            val limits = gateway.providers(false)
            val cloud = gateway.cloud()
            when (bot) {
                BillingBot.Otto -> {
                    assertEquals("Fieldwork Studio", info.value!!.organization)
                    assertEquals(2, cloud.value!!.machines.size)
                    assertEquals(2, limits.value!!.entries.count { it.account != null })
                    val updated = BillingGateway({ api }, BillingExample(bot, TEST_NOW, 1)).account()
                    assertNotEquals(info.value!!.credits?.available, updated.value!!.credits?.available)
                }
                BillingBot.Ivy -> {
                    assertEquals("Standard", info.value!!.subscription!!.nextTier)
                    assertTrue(cloud.value!!.stale)
                    assertEquals(1, visibleLimits(limits.value, info.value!!.plan, TEST_NOW).count { it.builtInNous })
                }
                BillingBot.Herald -> {
                    assertEquals(NousState.FreeTier, info.value!!.state)
                    assertEquals(false, cloud.value!!.signedIn)
                }
                BillingBot.Wren -> {
                    assertEquals(NousState.SignedOut, info.value!!.state)
                    assertEquals(BillingIssue.Unsupported, cloud.issue)
                }
                BillingBot.Juno -> {
                    assertEquals(BillingIssue.Offline, info.issue)
                    assertEquals(BillingIssue.Offline, cloud.issue)
                    assertEquals(BillingIssue.Offline, limits.issue)
                    val recovered = BillingGateway({ api }, BillingExample(bot, TEST_NOW, 1))
                    assertTrue(recovered.account().value!!.subscription!!.cancelling)
                    assertTrue(recovered.cloud().value!!.machines.isEmpty())
                }
            }
        }
        assertTrue(api.calls.isEmpty())
    }

    @Test fun signOutFreeTierAndAuthenticationFailuresPreventFurtherAccountReads() = runBlocking {
        val api = BillingStub()
        val gateway = BillingGateway({ api })
        api.respond = { fixture("logged_in" to false, "ok" to false) }
        assertEquals(NousState.SignedOut, gateway.account().value?.state)
        api.respond = { fixture("free_tier_account" to true, "ok" to false) }
        assertEquals(NousState.FreeTier, gateway.account().value?.state)
        api.respond = { fixture("ok" to false, "error" to "session_revoked") }
        assertEquals(BillingIssue.Unauthorized, gateway.account().issue)
        assertEquals(List(3) { "billing.state" }, api.calls)
    }

    @Test fun refusingAccessDoesNotTriggerAnotherPathOrRevealServerMessages() = runBlocking {
        val api = BillingStub()
        val gateway = BillingGateway({ api })
        api.respond = { fixture("error" to fixture("code" to 403, "message" to "omit-this")) }
        assertEquals(BillingIssue.Denied, gateway.cloud().issue)
        assertEquals(BillingIssue.Denied, gateway.providers(false).issue)
        val account = gateway.account()
        assertEquals(BillingIssue.Denied, account.issue)
        assertFalse(account.toString().contains("omit-this"))
        assertFalse(api.calls.contains("usage.bars"))
        assertFalse(api.calls.contains("/api/cloud/agents"))
        assertFalse(api.calls.contains("/api/model/options?explicit_only=1"))
    }

    @Test fun unscopedFallbacksAndLateAnswersCannotOutliveTheOriginatingAccount() = runBlocking {
        for (change in listOf<(BillingStub) -> Unit>(
            { it.profile = "default" }, { it.accountId = "elsewhere" }, { it.demo = true },
            { it.profiles = listOf("default") }, { it.profiles = emptyList() },
        )) {
            val api = BillingStub()
            val service = BillingGateway({ api })
            val sent = CompletableDeferred<Unit>()
            val proceed = CompletableDeferred<Unit>()
            api.respond = {
                sent.complete(Unit)
                proceed.await()
                fixture("logged_in" to true, "org_name" to "Old data")
            }
            val pending = async { service.account() }
            sent.await()
            change(api)
            proceed.complete(Unit)
            assertEquals(BillingIssue.Changed, pending.await().issue)
            assertEquals(BillingIssue.Changed, service.cloud().issue)
            assertEquals(1, api.calls.size)
        }
        val api = BillingStub()
        api.respond = { fixture("profile" to "herald", "logged_in" to true) }
        assertEquals(BillingIssue.Changed, BillingGateway({ api }).account().issue)
        assertEquals(listOf("billing.state"), api.calls)
    }

    @Test fun temporaryOutageKeepsOnlyThePreviousInMemoryReadingAndRevocationErasesIt() {
        val previous = BillingPanel<BillingAccount>().receive(BillingRead(BillingAccount(NousState.Connected)), 0, TEST_NOW)
        val stale = previous.receive(BillingRead(issue = BillingIssue.Offline), 1, TEST_NOW + 1000)
        assertEquals(TEST_NOW, stale.readAt)
        assertEquals(previous.data, stale.data)
        assertEquals(BillingIssue.Offline, stale.issue)
        for (issue in listOf(BillingIssue.Changed, BillingIssue.NoGateway, BillingIssue.Denied,
            BillingIssue.Unauthorized, BillingIssue.Unsupported, BillingIssue.Incomplete)) {
            val cleared = stale.receive(BillingRead(issue = issue), 2, TEST_NOW + 2000)
            assertNull(cleared.data)
            assertNull(cleared.readAt)
        }
    }

    @Test fun cancellationPropagatesAndErrorsStayGeneric() = runBlocking {
        val api = BillingStub()
        val service = BillingGateway({ api })
        api.respond = { throw IOException("omit-this") }
        val failed = service.account()
        assertEquals(BillingIssue.Offline, failed.issue)
        assertFalse(failed.toString().contains("omit-this"))
        api.respond = { throw CancellationException() }
        try {
            service.cloud()
            fail("Cancellation must propagate")
        } catch (_: CancellationException) {
            assertEquals(2, api.calls.size)
        }
    }
}
