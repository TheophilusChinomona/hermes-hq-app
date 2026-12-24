package com.hqbot.android.cloud

import java.io.ByteArrayInputStream
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CloudAuthTest {
    @Test fun registrationAndExchangeUseOneLoopbackPairAndNoBearerInTheBrowser() = runBlocking<Unit> {
        val portal = ScriptedPortal()
        assertNull(portal.portal.saved())
        assertEquals(0, portal.callback.opens)
        val login = portal.portal.signIn(null, other = true)
        assertTrue(portal.callback.closed)
        assertEquals(1, portal.callback.opens)
        assertTrue(portal.callback.other)
        val url = portal.callback.url!!.toHttpUrl()
        assertEquals("https", url.scheme)
        assertEquals("portal.nousresearch.com", url.host)
        assertEquals("/oauth/authorize", url.encodedPath)
        assertEquals("code", url.queryParameter("response_type"))
        assertEquals("fixture:public+id", url.queryParameter("client_id"))
        assertEquals(REDIRECT, url.queryParameter("redirect_uri"))
        assertEquals(SCOPE, url.queryParameter("scope"))
        assertEquals("S256", url.queryParameter("code_challenge_method"))
        assertEquals(RESOURCE, url.queryParameter("resource"))
        assertEquals(43, url.queryParameter("state")!!.length)
        assertEquals(43, url.queryParameter("code_challenge")!!.length)
        for (key in listOf("access_token", "refresh_token", "code_verifier", "code", "password", "client_secret"))
            assertNull(url.queryParameter(key))
        assertEquals(login, portal.portal.saved())
        assertEquals(1, portal.vault.saves)
        assertFalse(portal.vault.row!!.has("state"))
        assertFalse(portal.vault.row!!.has("code_verifier"))
        assertTrue(portal.methods.isEmpty())
        portal.portal.signOut(login.id)
        assertNull(portal.vault.row)
    }

    @Test fun failedSwitchPreservesPriorLoginAndClosesCallback() = runBlocking<Unit> {
        val sim = ScriptedPortal()
        sim.vault.seed()
        sim.callback.custom = "$REDIRECT?state=wrong&code=no"
        expectIssue(Issue.Callback) { sim.portal.signIn("first", true) }
        assertEquals("first", sim.portal.saved()?.id)
        assertEquals(0, sim.signed)
        assertTrue(sim.callback.closed)
        val bad = ScriptedPortal()
        bad.callback.redirectUri = "hq-fake://callback"
        expectIssue(Issue.Callback) { bad.portal.signIn(null, false) }
        assertEquals(0, bad.callback.opens)
        assertTrue(bad.callback.closed)
    }

    @Test fun redirectBoundariesStateIssuerAndSingleUseAreEnforced() = runBlocking<Unit> {
        for (bad in listOf(
            "https://127.0.0.1:43817/callback", "http://localhost:43817/callback",
            "http://127.0.0.1:43817/callback/", "http://127.0.0.1:43817/%63allback",
            "http://127.0.0.1:43817/callback#code=xx", "http://127.0.0.1:65536/callback",
            "http://127.0.0.1:443/callback", "http://127.0.0.1:43817/callback?existing=yes",
            "http://user@127.0.0.1:43817/callback", "http://127.0.0.1.example:43817/callback",
        )) expectIssue(Issue.Callback) { PortalAttempt(bad) }

        val attempt = PortalAttempt(REDIRECT)
        val state = attempt.link("public", false).url.toHttpUrl().queryParameter("state")!!
        val valid = "$REDIRECT?state=$state&code=A%2BB&iss=https%3A%2F%2Fportal.nousresearch.com"
        assertEquals("A+B", attempt.accept(valid))
        expectIssue(Issue.Callback) { attempt.accept(valid) }
        for (pattern in listOf(
            "$REDIRECT?state=other&code=one", "$REDIRECT?state=STATE&code=",
            "$REDIRECT?state=STATE&state=STATE&code=one", "$REDIRECT?state=STATE&code=one&code=two",
            "$REDIRECT?state=STATE&code=one&%63ode=two", "$REDIRECT?state=STATE&code=one#more",
            "$REDIRECT?state=STATE&code=one&error=bad", "$REDIRECT?state=STATE&code=one&access_token=sample",
            "$REDIRECT?state=STATE&code=%0D%0A", "$REDIRECT?state=STATE&code=one&iss=https://example.invalid",
            "http://127.0.0.1:43818/callback?state=STATE&code=one",
        )) {
            val next = PortalAttempt(REDIRECT)
            val current = next.link("public", false).url.toHttpUrl().queryParameter("state")!!
            assertNotEquals(state, current)
            expectIssue(Issue.Callback) { next.accept(pattern.replace("STATE", current)) }
        }
    }

    @Test fun callbackOnlyAcceptsExactGetAndMatchingHost() {
        val valid = "GET /callback?state=fake&code=sample HTTP/1.1\r\nHost: 127.0.0.1:43817\r\n\r\n"
        assertEquals("/callback?state=fake&code=sample", callbackPath(valid, 43817))
        for (bad in listOf(
            valid.replace("GET", "POST"), valid.replace("43817", "43818"),
            valid.replace("127.0.0.1", "localhost"), valid.replace("Host:", "Host: fake\r\nHost:"),
            valid.replace("/callback?", "/anything?"), valid.replace("code=", "other="),
            valid.replace("/callback?", "$REDIRECT?"), valid.replace("Host:", "Content-Length: 12\r\nHost:"),
            valid.replace("sample", "z".repeat(8192)),
        )) assertNull(callbackPath(bad, 43817))
    }

    @Test fun expiryRotationIsSingleFlightAndKeepsOrReplacesTheRefreshPair() = runBlocking<Unit> {
        val sim = ScriptedPortal()
        sim.vault.seed(sim.time + 60_000L)
        val auth = PortalAuth("fixture", sim.vault, sim, { true }) { sim.time }
        val rotated = listOf(async { auth.grant("first") }, async { auth.grant("first") }).awaitAll()
        assertEquals(1, sim.renewed)
        assertTrue(rotated.all { it.access == "fixture-replacement" && it.refresh == "fixture-refresh" })
        assertFalse(rotated.first().toString().contains("fixture"))
        sim.omitRefresh = false
        val next = auth.grant("first", "fixture-replacement")
        assertEquals("fixture-rotated", next.refresh)
        assertEquals("fixture-rotated", sim.vault.row!!.getString("refresh"))
        assertEquals(2, sim.renewed)
    }

    @Test fun lostOwnershipAndVaultRefusalCannotReviveOrAdoptCredentials() = runBlocking<Unit> {
        val old = ScriptedPortal()
        old.vault.seed(1)
        old.beforeRenewed = { old.portal.signOut("first") }
        expectIssue(Issue.Changed) { old.portal.read("first", null) }
        assertNull(old.vault.row)
        assertTrue(old.methods.isEmpty())
        val locked = ScriptedPortal()
        locked.vault.refuse = true
        expectIssue(Issue.Storage) { locked.portal.signIn(null, false) }
        assertNull(locked.vault.row)
        val changed = ScriptedPortal()
        changed.current = false
        expectIssue(Issue.Changed) { changed.portal.signIn(null, false) }
        assertEquals(0, changed.callback.opens)
    }

    @Test fun refreshOnlyOnceOnConfirmed401AndNeverOnAProxyWall() = runBlocking<Unit> {
        val sim = ScriptedPortal()
        sim.vault.seed()
        sim.alwaysUnauthorized = true
        expectIssue(Issue.Access) { sim.portal.read("first", null) }
        assertEquals(1, sim.renewed)
        assertEquals(2, sim.methods.size)
        val wall = ScriptedPortal()
        wall.vault.seed()
        wall.firstUnauthorized = true
        wall.proxy = true
        expectIssue(Issue.Offline) { wall.portal.read("first", null) }
        assertEquals(0, wall.renewed)
        assertEquals("first", wall.portal.saved()?.id)
    }

    @Test fun malformedGrantAndExcessScopeFailClosed() = runBlocking<Unit> {
        val auth = JSONObject().put("access_token", "fixture").put("scope", "$SCOPE unrelated")
        expectIssue(Issue.Denied) { PortalRecord.token("sample", auth, 100L) }
        auth.put("scope", SCOPE).put("access_token", "bad\nvalue")
        expectIssue(Issue.Invalid) { PortalRecord.token("sample", auth, 100L) }
        auth.put("access_token", "fixture").put("resource", "https://example.invalid")
        expectIssue(Issue.Denied) { PortalRecord.token("sample", auth, 100L) }
    }

    @Test fun matchingRpcRepliesOnlyWithBoundedMultilineEvents() = runBlocking<Unit> {
        val stream = ": ping\r\n\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{}}\r\n\r\n" +
            "event: message\r\ndata: {\"jsonrpc\":\"2.0\",\r\ndata: \"id\":7,\"result\":{\"ok\":true}}\r\n\r\n"
        val decoded = readCloudBody(stream.byteInputStream(), 4096, 7)
        assertTrue(JSONObject(decoded).getJSONObject("result").getBoolean("ok"))
        expectIssue(Issue.Invalid) { readCloudBody(stream.byteInputStream(), 4096, 8) }
        expectIssue(Issue.Invalid) { readCloudBody(stream.byteInputStream(), 8, 7) }
        expectIssue(Issue.Invalid) { readCloudBody(ByteArrayInputStream(ByteArray(50)), 49, null) }
        assertNull(cloudJson("[] trailing"))
        assertNull(cloudJson("[".repeat(41) + "]".repeat(41)))
        assertNull(cloudJson("{bad json"))
        val wrong = ScriptedPortal()
        wrong.vault.seed()
        wrong.wrongId = true
        expectIssue(Issue.Invalid) { wrong.portal.read("first", null) }
        assertTrue(wrong.actions.isEmpty())
    }
}
