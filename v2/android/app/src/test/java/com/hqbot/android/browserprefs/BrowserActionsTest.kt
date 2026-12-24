package com.hqbot.android.browserprefs

import com.hqbot.android.obj
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BrowserActionsTest {
    private val scope = BrowserScope("studio", "ivy", listOf("default", "ivy", "herald"), false)
    private var live = scope
    private var policy = obj()
    private var health = obj("installed" to true, "protocol" to 3,
        "features" to obj("control" to true, "choice" to true, "cloud" to true, "cloud_all" to true))
    private var cloud = obj("schema" to "hermes-hq-browser.cloud.v1", "key_set" to true, "all" to false)
    private var current = obj("schema" to "hermes-hq-browser.choice.v1", "profile" to "ivy",
        "mode" to "own", "changeable" to true, "window" to "hidden")
    private var writes = 0
    private var produced: JSONObject? = null
    private var reply: (JSONObject) -> JSONObject = { error("Unexpected submission") }
    private val gateway = BrowserGateway(scope, { live }) { route, verb, payload, owner ->
        if (verb == "GET") when (route.substringAfterLast('/')) {
            "health" -> health
            "config" -> obj("browser" to policy)
            "choice" -> current
            "cloud" -> cloud
            "schema", "status" -> obj()
            else -> error("Unexpected read")
        } else {
            assertEquals("POST", verb)
            assertEquals(if (route.endsWith("/cloud")) "default" else "ivy", owner)
            writes++
            produced = payload
            reply(checkNotNull(payload))
        }
    }

    @Test fun replacingAnAddressBetweenReviewAndWriteInvalidatesTheChoiceWithoutLoggingIt() = runBlocking {
        policy.put("cdp_url", "https://example.invalid/studio-a")
        val before = gateway.read("ivy")
        assertFalse(before.toString().contains("studio-a"))
        assertEquals(before, gateway.read("ivy"))
        policy.put("cdp_url", "https://example.invalid/studio-b")
        assertEquals(SaveStatus.CHANGED, gateway.applyBrowserAction(before, BrowserAction.WINDOW).status)
        assertEquals(0, writes)
    }

    @Test fun nonStringOrTruncatedExceptionListsDoNotCountAsVerified() = runBlocking {
        val complete = JSONArray().put("ivy").put("herald")
        assertTrue(obj("skipped" to complete).completeBrowserExceptions())
        assertFalse(obj("skipped" to complete, "truncated" to true).completeBrowserExceptions())
        assertFalse(obj("skipped" to complete.put("ivy")).completeBrowserExceptions())
        val before = gateway.read("ivy")
        reply = {
            cloud.put("all", true)
            JSONObject(cloud.toString()).put("skipped", JSONArray().put("ivy").put(2))
        }
        val changed = gateway.applyBrowserAction(before, BrowserAction.ALL_ON)
        assertEquals(SaveStatus.UNVERIFIED, changed.status)
        assertNull(changed.receipt)
        assertEquals(1, writes)
    }

    @Test fun wrongBotInReceiptCannotBeConfirmedFromReadbackAlone() = runBlocking {
        val before = gateway.read("ivy")
        reply = {
            current.put("window", "normal")
            JSONObject(current.toString()).put("profile_id", "herald")
        }
        assertEquals(SaveStatus.UNVERIFIED, gateway.applyBrowserAction(before, BrowserAction.WINDOW).status)
        assertEquals(1, writes)
    }

    @Test fun retiredReviewCannotChangeAReplacementGateway() = runBlocking {
        val before = gateway.read("ivy")
        live = scope.copy(account = "other")
        assertEquals(SaveStatus.UNAVAILABLE, gateway.applyBrowserAction(before, BrowserAction.WINDOW).status)
        assertEquals(0, writes)
    }

    @Test fun changingTheWindowRequiresTheIdenticalBotAndReadback() = runBlocking {
        val before = gateway.read("ivy")
        reply = {
            assertEquals(setOf("profile", "window"), it.keys().asSequence().toSet())
            assertEquals("normal", it.getString("window"))
            current.put("window", "normal")
            JSONObject(current.toString()).put("profile", "default")
        }
        assertEquals(SaveStatus.UNVERIFIED, gateway.applyBrowserAction(before, BrowserAction.WINDOW).status)
        assertEquals(1, writes)
    }

    @Test fun failedAcknowledgementDoesNotRepeatTheCloudOperation() = runBlocking {
        reply = { cloud.put("all", true); error("Lost response") }
        val result = gateway.applyBrowserAction(gateway.read("ivy"), BrowserAction.ALL_ON)
        assertEquals(SaveStatus.UNVERIFIED, result.status)
        assertEquals(true, result.report?.cloud?.all)
        assertEquals(1, writes)
    }

    @Test fun cloudAllNeedsTheSkipListAndItsOwnScope() = runBlocking {
        reply = {
            assertEquals(setOf("all"), it.keys().asSequence().toSet())
            cloud.put("all", true)
            JSONObject(cloud.toString()).put("skipped", JSONArray().put("herald").put("outside-roster"))
        }
        val result = gateway.applyBrowserAction(gateway.read("ivy"), BrowserAction.ALL_ON)
        assertEquals(SaveStatus.VERIFIED, result.status)
        assertEquals(CloudReport(true, true, listOf("herald"), 1), result.receipt)
        assertNull(result.report?.cloud?.skipped)
        assertFalse(result.toString().contains("outside-roster"))
        reply = { cloud.put("all", false) }
        assertEquals(SaveStatus.UNVERIFIED, gateway.applyBrowserAction(result.report!!, BrowserAction.ALL_OFF).status)
        assertEquals(2, writes)
    }

    @Test fun setupRequiresAnEmptyAccountAndKeepsNoInputAfterDispatch() = runBlocking {
        val sample = "fictional-ivy-field"
        assertEquals(SaveStatus.UNAVAILABLE, gateway.applyBrowserAction(gateway.read("ivy"), BrowserAction.SET_UP, sample).status)
        cloud.put("key_set", false)
        val report = gateway.read("ivy")
        for (input in listOf("", "bad input", "x".repeat(4097))) {
            assertEquals(SaveStatus.UNAVAILABLE, gateway.applyBrowserAction(report, BrowserAction.SET_UP, input).status)
        }
        reply = {
            assertEquals(setOf("key"), it.keys().asSequence().toSet())
            assertEquals(sample, it.getString("key"))
            cloud.put("key_set", true)
        }
        val result = gateway.applyBrowserAction(report, BrowserAction.SET_UP, sample)
        assertEquals(SaveStatus.VERIFIED, result.status)
        assertFalse(result.toString().contains(sample))
        assertFalse(checkNotNull(produced).has("key"))
        assertEquals(1, writes)
    }

    @Test fun managementIsNeverOfferedToARemoteHostedOrUnverifiedBrowser() = runBlocking {
        current.put("changeable", false).put("can_take_over", true)
        for (reason in listOf("remote", "hosted", "starting", "unknown", "no_browser")) {
            current.put("blocked", reason)
            val report = gateway.read("ivy")
            assertFalse(report.allows(BrowserAction.MANAGE))
            assertNull(report.review(BrowserAction.MANAGE, false))
        }
        current.put("blocked", "external")
        val report = gateway.read("ivy")
        assertNotNull(report.review(BrowserAction.MANAGE, false))
        assertNull(report.review(BrowserAction.MANAGE, true))
        current.put("can_take_over", false)
        assertEquals(SaveStatus.CHANGED, gateway.applyBrowserAction(report, BrowserAction.MANAGE).status)
        assertEquals(0, writes)
    }

    @Test fun managementTransferRequiresExplicitAuthorizationAndAnOwnedBrowserAfterward() = runBlocking {
        current.put("changeable", false).put("can_take_over", true).put("blocked", "external")
        reply = {
            assertEquals(setOf("profile", "take_over"), it.keys().asSequence().toSet())
            assertTrue(it.getBoolean("take_over"))
            current.remove("blocked")
            current.put("changeable", true).put("can_take_over", false)
        }
        val result = gateway.applyBrowserAction(gateway.read("ivy"), BrowserAction.MANAGE)
        assertEquals(SaveStatus.VERIFIED, result.status)
        assertEquals(BrowserKind.OWN, result.report?.choice?.kind)
        assertEquals(1, writes)
    }

    @Test fun oldOrLockedContractsStayReadOnly() = runBlocking {
        val report = gateway.read("ivy")
        assertTrue(report.allows(BrowserAction.WINDOW))
        for (record in listOf(health, current, cloud, policy)) {
            record.put("managed", true)
            assertTrue(BrowserAction.entries.none { gateway.read("ivy").allows(it) })
            record.remove("managed")
        }
        health.put("protocol", 2)
        assertTrue(gateway.read("ivy").sections(false).flatMap { it.rows }.none { it.edit is BrowserAction })
        assertEquals(SaveStatus.CHANGED, gateway.applyBrowserAction(report, BrowserAction.WINDOW).status)
        assertEquals(0, writes)
    }

    @Test fun credentialsStayConnectedUntilGlobalAndCurrentBotSelectionsAreOff() = runBlocking {
        cloud.put("all", true)
        assertFalse(gateway.read("ivy").allows(BrowserAction.FORGET))
        cloud.put("all", false)
        current.put("blocked", "cloud").put("changeable", false)
        assertFalse(gateway.read("ivy").allows(BrowserAction.FORGET))
        current.remove("blocked")
        current.put("changeable", true)
        reply = {
            assertEquals(setOf("key"), it.keys().asSequence().toSet())
            assertEquals("", it.getString("key"))
            cloud.put("key_set", false)
        }
        assertEquals(SaveStatus.VERIFIED, gateway.applyBrowserAction(gateway.read("ivy"), BrowserAction.FORGET).status)
        assertEquals(1, writes)
    }
}
