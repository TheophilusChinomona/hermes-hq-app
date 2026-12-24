package com.hqbot.android.shoppingsetup

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ShoppingSessionTest {
    // A memory-only transport exercises the production dispatch boundary. The host API
    // is never instantiated, and opening a page just appends it to a private test list.
    private class RecordingGateway : ShoppingGateway {
        val fixture = FictionalShopping()
        val calls = mutableListOf<String>()
        var answer: suspend (String, JSONObject?) -> JSONObject? = { _, _ -> null }

        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
            assertEquals("default", profile)
            val key = "$method $path"
            calls += key
            return answer(key, body) ?: fixture.request(path, method, body, profile)
        }

        override suspend fun rpc(method: String, params: JSONObject): JSONObject {
            assertEquals("default", params.opt("profile"))
            calls += method
            return answer(method, params) ?: fixture.rpc(method, params)
        }
    }

    private class Rig(readOnly: Boolean = false, demo: Boolean = false) {
        val gateway = RecordingGateway()
        var active = true
        var resumed = true
        var time = 0L
        var launchFails = false
        val opened = mutableListOf<String>()
        val session = ShoppingSession(
            if (demo) gateway.fixture else gateway,
            ShoppingOwner("fictional", readOnly, demo),
            current = { active }, foreground = { resumed }, now = { time },
            onOpen = {
                if (launchFails) error("private browser exception")
                opened += it
            },
        )
        val state get() = session.view.value
        val pending get() = checkNotNull(state.waiting)

        suspend fun change(change: Change) {
            session.review(change)
            session.confirm(checkNotNull(state.review))
        }

        suspend fun linkReady() {
            session.refresh(Provider.Link)
            change(Change.Connect)
            assertEquals(Stage.Installing, pending.stage)
            session.check(pending)
            assertEquals(Stage.Configuring, pending.stage)
            session.check(pending)
            assertEquals(Stage.Authorize, pending.stage)
            assertEquals("garden bench", pending.phrase)
        }

        suspend fun shopReady() {
            session.refresh(Provider.Shop)
            change(Change.SignInAgain)
            assertEquals(Stage.Authorize, pending.stage)
        }
    }

    @Test fun readOnlyCanRefreshBothAccountsButNeverStartAChange() = runBlocking<Unit> {
        val rig = Rig(readOnly = true)
        Provider.entries.forEach { rig.session.refresh(it) }
        assertFalse((rig.state.link.connection as LinkStatus).signedIn)
        assertTrue((rig.state.shop.connection as ShopServer).verified)
        val before = rig.gateway.calls.toList()
        Change.entries.forEach { rig.session.review(it) }
        assertNull(rig.state.review)
        assertEquals(before, rig.gateway.calls)
        assertTrue(rig.opened.isEmpty())
    }

    @Test fun independentRefreshFailuresAreSanitizedAndNeverRetried() = runBlocking<Unit> {
        val rig = Rig()
        rig.gateway.answer = { call, _ ->
            if (call == "GET $LINK_ROOT") error("private gateway detail")
            null
        }
        Provider.entries.forEach { rig.session.refresh(it) }
        assertNull(rig.state.link.connection)
        assertTrue(rig.state.link.notice?.error == true)
        assertFalse(rig.state.toString().contains("private gateway detail"))
        assertTrue((rig.state.shop.connection as ShopServer).verified)
        assertEquals(1, rig.gateway.calls.count { it == "GET $LINK_ROOT" })
        rig.gateway.answer = { _, _ -> null }
        rig.session.refresh(Provider.Link)
        assertNotNull(rig.state.link.connection)
        assertNull(rig.state.link.notice)
    }

    @Test fun dismissedAndSupersededReviewsCannotWrite() = runBlocking<Unit> {
        val rig = Rig()
        rig.session.refresh(Provider.Link)
        rig.session.review(Change.Connect)
        val first = checkNotNull(rig.state.review)
        rig.session.dismissReview(first)
        rig.session.review(Change.Connect)
        rig.session.confirm(first)
        assertEquals(listOf("GET $LINK_ROOT"), rig.gateway.calls)
        val current = checkNotNull(rig.state.review)
        rig.gateway.answer = { _, _ ->
            JSONObject().put("supported", true).put("authenticated", true).put("cli_installed", true)
        }
        rig.session.confirm(current)
        assertEquals(listOf("GET $LINK_ROOT", "GET $LINK_ROOT"), rig.gateway.calls)
        assertNull(rig.state.review)
        assertTrue(rig.state.link.notice?.error == true)
        assertTrue((rig.state.link.connection as LinkStatus).signedIn)
    }

    @Test fun permissionLossBetweenPreflightAndWriteInvalidatesEverything() = runBlocking<Unit> {
        val rig = Rig()
        rig.session.refresh(Provider.Shop)
        rig.gateway.answer = { call, _ ->
            if (call == "mcp.servers.status") rig.active = false
            null
        }
        rig.change(Change.Remove)
        assertFalse("mcp.servers.remove" in rig.gateway.calls)
        assertNull(rig.state.shop.connection)
        assertNull(rig.state.review)
        assertTrue(rig.opened.isEmpty())
    }

    @Test fun backDuringPreflightInvalidatesConfirmationBeforeDispatch() = runBlocking<Unit> {
        val rig = Rig()
        rig.session.refresh(Provider.Link)
        rig.session.review(Change.Connect)
        val review = checkNotNull(rig.state.review)
        rig.gateway.answer = { _, _ ->
            rig.session.dismissReview(review)
            null
        }
        rig.session.confirm(review)
        assertNull(rig.state.review)
        assertNull(rig.state.waiting)
        assertEquals(listOf("GET $LINK_ROOT", "GET $LINK_ROOT"), rig.gateway.calls)
    }

    @Test fun dismissingDuringDestinationValidationSuppressesTheBrowser() = runBlocking<Unit> {
        val rig = Rig()
        rig.linkReady()
        val pending = rig.pending
        rig.gateway.answer = { key, _ ->
            if (key == "GET $LINK_ROOT") rig.session.displayProgress(pending, false)
            null
        }
        rig.session.open(pending)
        assertFalse(rig.state.showProgress)
        assertTrue(rig.opened.isEmpty())
        assertFalse(rig.pending.opened)
    }

    @Test fun aNewLinkSignInOnAnotherDeviceSupersedesTheReviewedHandoff() = runBlocking<Unit> {
        val rig = Rig()
        rig.linkReady()
        rig.gateway.answer = { key, _ ->
            if (key == "GET $LINK_ROOT") JSONObject().put("supported", true).put("authenticated", true)
            else null
        }
        rig.session.open(rig.pending)
        assertNull(rig.state.waiting)
        assertTrue(rig.opened.isEmpty())
        assertTrue(rig.state.link.notice?.error == true)
    }

    @Test fun staleAuthorityNeverStartsRequestsOrOpensBrowser() = runBlocking<Unit> {
        val inactive = Rig()
        inactive.active = false
        inactive.session.refresh(Provider.Shop)
        assertTrue(inactive.gateway.calls.isEmpty())

        val rig = Rig()
        rig.linkReady()
        val count = rig.gateway.calls.size
        rig.resumed = false
        rig.session.open(rig.pending)
        assertEquals(count, rig.gateway.calls.size)
        rig.resumed = true
        rig.gateway.answer = { _, _ -> rig.active = false; null }
        rig.session.open(rig.pending)
        assertTrue(rig.opened.isEmpty())
        assertNull(rig.state.waiting)
    }

    @Test fun aDoubleConfirmationCannotSubmitTwiceOrStartAnotherProvider() = runBlocking<Unit> {
        val rig = Rig()
        Provider.entries.forEach { rig.session.refresh(it) }
        rig.session.review(Change.Connect)
        val review = checkNotNull(rig.state.review)
        val release = CompletableDeferred<Unit>()
        rig.gateway.answer = { call, body ->
            if (call == "POST $LINK_ROOT/connect") {
                assertEquals("Hermes Agent", body?.opt("client_name"))
                assertEquals(1, body?.length())
                release.await()
            }
            null
        }
        val submit = launch(start = CoroutineStart.UNDISPATCHED) { rig.session.confirm(review) }
        try {
            assertTrue(rig.state.changing)
            rig.session.confirm(review)
            rig.session.review(Change.Remove)
            assertNull(rig.state.review)
        } finally {
            release.complete(Unit)
            submit.join()
        }
        assertEquals(1, rig.gateway.calls.count { it == "POST $LINK_ROOT/connect" })
        assertFalse("mcp.servers.remove" in rig.gateway.calls)
        assertNotNull(rig.state.waiting)
    }

    @Test fun linkRequiresADeliberateOpenAndAnIndependentStatusConfirmation() = runBlocking<Unit> {
        val rig = Rig()
        rig.linkReady()
        assertTrue(rig.opened.isEmpty())
        val ready = rig.pending
        rig.session.displayProgress(ready, false)
        rig.session.open(ready)
        assertTrue(rig.opened.isEmpty())
        rig.session.displayProgress(ready, true)
        rig.session.open(ready)
        rig.session.open(ready)
        rig.session.open(rig.pending)
        assertEquals(listOf("https://app.link.com/device/setup?code=demo"), rig.opened)
        assertFalse((rig.state.link.connection as LinkStatus).signedIn)
        rig.gateway.fixture.finishSignIn(Provider.Link, false)
        rig.session.check(rig.pending)
        assertNull(rig.state.waiting)
        assertTrue((rig.state.link.connection as LinkStatus).signedIn)
        assertEquals("GET $LINK_ROOT", rig.gateway.calls.last())
        rig.change(Change.Manage)
        assertEquals("https://app.link.com/settings/payment-methods", rig.opened.last())
        assertFalse(rig.gateway.calls.any { "add-card" in it })
        rig.change(Change.Disconnect)
        assertFalse((rig.state.link.connection as LinkStatus).signedIn)
        assertEquals(listOf("GET $LINK_ROOT", "DELETE $LINK_ROOT", "GET $LINK_ROOT"), rig.gateway.calls.takeLast(3))
    }

    @Test fun aChangedPhraseOrJobCannotLaunchThePreviouslyReviewedAddress() = runBlocking<Unit> {
        val rig = Rig()
        rig.linkReady()
        val before = rig.pending
        rig.gateway.answer = { _, _ ->
            JSONObject().put("job", "fictional-link").put("state", "authorize")
                .put("phrase", "green meadow").put("verification_url", "https://app.link.com/device?code=fresh")
        }
        rig.session.open(before)
        assertEquals("green meadow", rig.pending.phrase)
        assertTrue(rig.opened.isEmpty())
        rig.session.open(before)
        assertTrue(rig.opened.isEmpty())
        rig.gateway.answer = { _, _ -> JSONObject().put("job", "other").put("state", "done") }
        rig.session.open(rig.pending)
        assertTrue(rig.opened.isEmpty())
        assertTrue(rig.state.link.notice?.error == true)
        assertFalse(rig.state.toString().contains("code=fresh"))
    }

    @Test fun localLinkCancellationExpiryAndDisposalNeverWriteToTheGateway() = runBlocking<Unit> {
        val rig = Rig()
        rig.linkReady()
        val ready = rig.pending
        val count = rig.gateway.calls.size
        rig.session.cancel(ready)
        rig.session.open(ready)
        rig.session.check(ready)
        assertNull(rig.state.waiting)
        assertEquals(count, rig.gateway.calls.size)
        assertTrue(rig.opened.isEmpty())
        rig.linkReady()
        val old = rig.pending
        rig.time = old.expiresAt
        val before = rig.gateway.calls.size
        rig.session.open(old)
        assertEquals(before, rig.gateway.calls.size)
        assertNull(rig.state.waiting)
        assertTrue(rig.state.link.notice?.error == true)
        rig.session.close()
        rig.session.refresh(Provider.Link)
        assertEquals(before, rig.gateway.calls.size)
    }

    @Test fun terminalJobAloneDoesNotProveSignInOrSuccessOnDisconnect() = runBlocking<Unit> {
        val rig = Rig()
        rig.linkReady()
        rig.gateway.answer = { call, _ ->
            if (call.endsWith("/fictional-link")) JSONObject().put("job", "fictional-link").put("state", "done")
            else null
        }
        rig.session.check(rig.pending)
        assertNull(rig.state.waiting)
        assertFalse((rig.state.link.connection as LinkStatus).signedIn)
        assertTrue(rig.state.link.notice?.error == true)
        rig.gateway.answer = { call, _ ->
            if (call == "GET $LINK_ROOT") JSONObject().put("supported", true).put("authenticated", true)
            else JSONObject().put("ok", true)
        }
        rig.session.refresh(Provider.Link)
        rig.change(Change.Disconnect)
        assertTrue(rig.state.link.notice?.error == true)
        assertTrue((rig.state.link.connection as LinkStatus).signedIn)
    }

    @Test fun shopInstallToggleAndRemoveAreSeparateReviewedOperations() = runBlocking<Unit> {
        val rig = Rig()
        rig.session.refresh(Provider.Shop)
        rig.change(Change.Disable)
        assertFalse((rig.state.shop.connection as ShopServer).enabled)
        rig.change(Change.Enable)
        assertTrue((rig.state.shop.connection as ShopServer).verified)
        rig.change(Change.Remove)
        assertEquals(ShopMissing, rig.state.shop.connection)
        rig.change(Change.Install)
        assertFalse((rig.state.shop.connection as ShopServer).signedIn)
        assertTrue(rig.opened.isEmpty())
        assertEquals(
            listOf("PUT /api/mcp/servers/shop/enabled", "PUT /api/mcp/servers/shop/enabled",
                "mcp.servers.remove", "mcp.servers.add"),
            rig.gateway.calls.filterNot { it == "mcp.servers.list" || it == "mcp.servers.status" },
        )
    }

    @Test fun shopSignInRequiresOneExactFlowAndCanBeExplicitlyCancelled() = runBlocking<Unit> {
        val rig = Rig()
        rig.shopReady()
        assertTrue(rig.opened.isEmpty())
        val pending = rig.pending
        rig.session.cancel(pending)
        rig.session.cancel(pending)
        assertEquals(1, rig.gateway.calls.count { it == "DELETE ${SHOP_FLOWS}fictional-shop" })
        assertNull(rig.state.waiting)
        assertTrue((rig.state.shop.connection as ShopServer).verified)
        rig.shopReady()
        rig.gateway.answer = { call, _ ->
            if (call.startsWith("GET $SHOP_FLOWS")) JSONObject().put("id", "other").put("status", "pending")
            else null
        }
        rig.session.open(rig.pending)
        rig.session.cancel(rig.pending)
        assertTrue(rig.opened.isEmpty())
        assertTrue(rig.state.shop.notice?.error == true)
        assertEquals(1, rig.gateway.calls.count { it.startsWith("DELETE ") })
        rig.session.stopHere(rig.pending)
        assertNull(rig.state.waiting)
    }

    @Test fun shopRequiresTheProviderAndGatewayToAgreeBeforeReportingSignIn() = runBlocking<Unit> {
        val rig = Rig()
        rig.session.refresh(Provider.Shop)
        rig.change(Change.Remove)
        rig.change(Change.Install)
        rig.change(Change.SignIn)
        rig.session.open(rig.pending)
        assertEquals(1, rig.opened.size)
        assertTrue(rig.opened.single().startsWith(SHOP_ROOT))
        assertFalse((rig.state.shop.connection as ShopServer).signedIn)
        rig.gateway.answer = { call, _ ->
            if (call == "GET ${SHOP_FLOWS}fictional-shop") {
                JSONObject().put("flow_id", "fictional-shop").put("status", "completed")
            } else null
        }
        rig.session.check(rig.pending)
        assertNull(rig.state.waiting)
        assertTrue(rig.state.shop.notice?.error == true)
        assertFalse((rig.state.shop.connection as ShopServer).verified)
    }

    @Test fun cancellationRequiresTheCorrectAcknowledgementAndHasALocalExit() = runBlocking<Unit> {
        val rig = Rig()
        rig.shopReady()
        rig.gateway.answer = { call, _ ->
            if (call.startsWith("DELETE ")) {
                JSONObject().put("ok", true).put("status", "cancelled").put("flow_id", "different")
            } else null
        }
        rig.session.cancel(rig.pending)
        assertTrue(rig.state.shop.notice?.error == true)
        assertNotNull(rig.state.waiting)
        rig.session.stopHere(rig.pending)
        assertNull(rig.state.waiting)
        assertNull(rig.state.shop.connection)
        assertEquals(1, rig.gateway.calls.count { it.startsWith("DELETE ") })
    }

    @Test fun unverifiedShopSignInCanBeCancelledButCannotOpen() = runBlocking<Unit> {
        val rig = Rig()
        rig.gateway.answer = { call, _ ->
            if (call.endsWith("/auth") || call.startsWith("GET $SHOP_FLOWS")) {
                JSONObject().put("flow_id", "fictional-shop").put("status", "authorization_required")
                    .put("authorization_url", "https://unknown.example.test/start?state=private")
            } else null
        }
        rig.session.refresh(Provider.Shop)
        rig.change(Change.SignInAgain)
        assertEquals(Stage.Blocked, rig.pending.stage)
        assertNull(rig.pending.host)
        rig.session.open(rig.pending)
        assertTrue(rig.opened.isEmpty())
        assertFalse(rig.state.toString().contains("private"))
        rig.session.cancel(rig.pending)
        assertEquals("DELETE ${SHOP_FLOWS}fictional-shop", rig.gateway.calls.last())
    }

    @Test fun aChangedConnectorCannotBeRemovedOrUsedForBrowserSignIn() = runBlocking<Unit> {
        val rig = Rig()
        rig.shopReady()
        val collision = JSONObject().put("servers", JSONArray().put(
            JSONObject().put("name", "shop").put("url", "https://other.example.test/"),
        ))
        rig.gateway.answer = { call, _ -> if (call == "mcp.servers.list") collision else null }
        rig.session.open(rig.pending)
        assertEquals(ShopConflict, rig.state.shop.connection)
        assertNull(rig.state.waiting)
        assertTrue(rig.opened.isEmpty())
        rig.session.review(Change.Remove)
        assertNull(rig.state.review)
        assertFalse("mcp.servers.remove" in rig.gateway.calls)
    }

    @Test fun ambiguousWritesAndBrowserErrorsNeverExposeExceptionsOrRepeat() = runBlocking<Unit> {
        val rig = Rig()
        rig.session.refresh(Provider.Shop)
        rig.gateway.answer = { call, _ ->
            if (call == "mcp.servers.remove") error("private exception from gateway")
            null
        }
        rig.change(Change.Remove)
        rig.session.review(Change.Remove)
        assertNull(rig.state.review)
        assertNull(rig.state.shop.connection)
        assertFalse(rig.state.toString().contains("private exception"))
        assertEquals(1, rig.gateway.calls.count { it == "mcp.servers.remove" })
        rig.linkReady()
        rig.launchFails = true
        rig.session.open(rig.pending)
        assertTrue(rig.state.link.notice?.error == true)
        assertFalse(rig.state.toString().contains("private browser"))
        assertFalse(rig.pending.opened)
    }

    @Test fun demoRunsSuccessFailureRecoveryAndCancelWithoutAnExternalCall() = runBlocking<Unit> {
        val rig = Rig(demo = true)
        rig.linkReady()
        rig.session.cancel(rig.pending)
        assertNull(rig.state.waiting)
        rig.linkReady()
        rig.session.open(rig.pending, simulateError = true)
        rig.session.check(rig.pending)
        assertTrue(rig.state.link.notice?.error == true)
        assertFalse((rig.state.link.connection as LinkStatus).signedIn)
        rig.linkReady()
        rig.session.open(rig.pending)
        rig.session.check(rig.pending)
        assertTrue((rig.state.link.connection as LinkStatus).signedIn)
        rig.change(Change.Manage)
        rig.change(Change.Reconnect)
        rig.session.cancel(rig.pending)
        rig.shopReady()
        rig.session.cancel(rig.pending)
        rig.change(Change.Remove)
        rig.change(Change.Install)
        rig.change(Change.SignIn)
        rig.session.open(rig.pending, simulateError = true)
        rig.session.check(rig.pending)
        assertTrue(rig.state.shop.notice?.error == true)
        assertFalse((rig.state.shop.connection as ShopServer).signedIn)
        rig.change(Change.SignIn)
        rig.session.open(rig.pending)
        rig.session.check(rig.pending)
        assertTrue((rig.state.shop.connection as ShopServer).verified)
        assertTrue(rig.opened.isEmpty())
        assertTrue(rig.gateway.calls.isEmpty())
    }
}
