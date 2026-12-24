package com.hqbot.android

import com.hqbot.android.services.ServiceGateway
import com.hqbot.android.services.ServiceStub
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

class ProfileToolsTest {
    @Test fun servicesUseTargetSocketEvenWhenTheWireHasNoProfile() = runTest {
        val main = ServiceStub()
        val garden = ServiceStub(profile = "garden")
        garden.reply = { obj("ok" to true) }
        val tools = ProfileTools(main) { if (it == "garden") garden else main }
        val service = ServiceGateway({ tools }, "garden")
        service.rpc("reload.mcp", obj("confirm" to true))
        service.rpc("vault.sources")
        assertTrue(main.calls.isEmpty())
        assertFalse(garden.calls.first().body!!.has("profile"))
        assertEquals("garden", garden.calls.last().body!!.text("profile"))
        val reload = scopedParams("garden", "reload.mcp", garden.calls.first().body!!)
        assertEquals(1, reload.length())
    }

    @Test fun groupDoesNotRunOnAForeignOrReplacedConnection() = runTest {
        val main = ServiceStub()
        val other = ServiceStub(profile = "garden", accountId = "other")
        val params = obj("profile" to "garden")
        val first = ProfileTools(main) { other }
        assertTrue(runCatching { first.rpc("groups.list", params) }.exceptionOrNull() is GatewayError)
        assertTrue(main.calls.isEmpty() && other.calls.isEmpty())
        val valid = ServiceStub(profile = "garden")
        var current = valid
        valid.reply = { current = other; obj("ok" to true) }
        val second = ProfileTools(main) { current }
        assertTrue(runCatching { second.rpc("groups.list", params) }.exceptionOrNull() is GatewayError)
        assertEquals(1, valid.calls.size)
        assertTrue(other.calls.isEmpty())
        assertTrue(runCatching { second.rpcAs("default", "groups.list", params) }.exceptionOrNull() is GatewayError)
    }
}
