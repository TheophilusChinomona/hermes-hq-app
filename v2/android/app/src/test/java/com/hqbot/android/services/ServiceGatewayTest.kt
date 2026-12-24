package com.hqbot.android.services

import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

internal class ServiceStub(
    override var accountId: String = "workshop",
    override var profile: String = "default",
    override var profiles: List<String> = listOf("default", "garden"),
    override var demo: Boolean = false,
    override var readOnly: Boolean = false,
) : HqApi {
    data class Call(val target: String, val operation: String, val method: String, val body: JSONObject?)
    val calls = mutableListOf<Call>()
    var reply: suspend (Call) -> JSONObject = { throw AssertionError("Unexpected live request to ${it.operation}") }
    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        val call = Call(profile, path, method, body)
        calls.add(call)
        return reply(call)
    }
    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        val call = Call(params.raw("profile"), method, "RPC", params)
        calls.add(call)
        return reply(call)
    }
    override suspend fun download(path: String, profile: String): ByteArray = throw AssertionError("Unexpected download")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject = throw AssertionError("Unexpected upload")
}
internal inline fun refused(block: () -> Unit) {
    try {
        block()
        fail("Expected the operation to stop")
    } catch (_: ServiceProblem) { }
}

class ServiceGatewayTest {
    @Test fun instructionChangesStopIfAccessChangesDuringReview() = runBlocking<Unit> {
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "garden")
        api.reply = {
            assertEquals("GET", it.method)
            api.readOnly = true
            JSONObject().put("content", "Paper").put("exists", true)
        }
        val before = InstructionsText("Paper", true, "", true, false)
        refused { service.replaceInstructions(before, "Ink") }
        refused { service.replaceInstructions(before, "Paint") }
        assertEquals(1, api.calls.size)
    }

    @Test fun routesCarryOneScopedProfileAndNoRevealOperation() = runBlocking {
        val api = ServiceStub()
        api.reply = { obj() }
        val service = ServiceGateway({ api }, "garden")
        service.request("/api/model/info")
        service.rpc("vault.sources")
        service.rpc("profiles.list", obj("include_sessions" to false))
        service.rpc("reload.mcp", obj("confirm" to true))
        assertEquals("garden", api.calls[0].target)
        assertEquals("garden", api.calls[1].body?.id("profile"))
        assertFalse(api.calls[2].body!!.has("profile"))
        assertFalse(api.calls[3].body!!.has("profile"))
        refused { service.request("/api/env/reveal", "POST") }
        refused { service.request("/api/config?profile=default") }
        refused { service.request("/api/../env") }
        refused { service.request("https://other.example.test/") }
        refused { service.request("/api/config", "PUT", obj("profile" to "default")) }
        refused { service.rpc("vault.preview.fill") }
        refused { service.rpc("vault.add") }
        refused { service.rpc("vault.update", obj("id" to "note", "label" to "Label", "secret" to obj())) }
        refused { service.rpc("profiles.configure", obj("name" to "default", "ui_meta" to obj("dispatch-composio" to obj()),
            "ui_meta_expected_revisions" to obj("other" to 4))) }
        refused { service.rpc("vault.list", obj("profile" to "default")) }
        refused { service.rpc("reload.mcp") }
        refused { service.rpc("profiles.list") }
        refused { service.rpc("profiles.configure", obj("name" to "garden")) }
        assertEquals(4, api.calls.size)
    }

    @Test fun changesToAccountOriginRosterAndModeInvalidateReviews() = runBlocking {
        for (change in listOf<(ServiceStub) -> Unit>(
            { it.profile = "garden" }, { it.accountId = "elsewhere" }, { it.profiles = listOf("default") }, { it.demo = true },
        )) {
            val api = ServiceStub()
            val service = ServiceGateway({ api }, "garden")
            api.reply = { change(api); obj("ok" to true) }
            refused { service.request("/api/env") }
            refused { service.rpc("vault.remove", obj("id" to "record")) }
            assertEquals(1, api.calls.size)
        }
        val api = ServiceStub()
        refused { ServiceGateway({ api }, "all").checkScope() }
        refused { ServiceGateway({ api }, "missing").checkScope() }
        api.accountId = ""
        refused { ServiceGateway({ api }, "default").checkScope() }
    }

    @Test fun backgroundActionsRequireTheirOwnSuccessfulScanAndExit() = runBlocking {
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "default")
        for (bad in listOf(
            obj("running" to false, "name" to "other", "exit_code" to 0),
            obj("running" to false, "exit_code" to 1),
            obj("running" to false, "exit_code" to 0, "lines" to listOf("Installation blocked")),
            obj("running" to false), obj(),
        )) {
            api.reply = { if (it.method == "POST") obj("name" to "garden notes") else bad }
            refused { service.action("/api/skills/hub/install", obj()) }
            assertEquals("/api/actions/garden%20notes/status?lines=200", api.calls.last().operation)
        }
        api.reply = { if (it.method == "POST") obj("name" to "workshop") else obj("running" to false, "exit_code" to 0) }
        service.action("/api/skills/hub/install", obj())
    }

    @Test fun allErrorPathsAreSanitizedAndCancellationIsPreserved() = runBlocking {
        val privateMarker = "private-fixture-marker"
        assertFalse(IllegalArgumentException(privateMarker).words().contains(privateMarker))
        assertFalse(publicText("password=$privateMarker").contains(privateMarker))
        assertFalse(publicText("https://example.test/next?code=$privateMarker").contains(privateMarker))
        assertNull(httpsLink("https://user@example.test/index"))
        assertNull(httpsLink("javascript:alert(1)"))
        assertNull(websiteOrigin("https://host.example.test./"))
        assertNull(websiteOrigin("https://*.example.test"))
        assertNull(websiteOrigin("https://example.test/subfolder"))
        assertEquals("https://host.example.test", websiteOrigin("https://HOST.example.test:443/"))
        assertEquals("field%20notes%2Fplan%2Bv2", segment("field notes/plan+v2"))
        assertFalse(envName("LD_PRELOAD"))
        assertFalse(envName("PATH"))
        assertTrue(envName("GARDEN_API_KEY"))
        try {
            optionalRead<Unit> { throw CancellationException("page left") }
            fail("Cancellation was swallowed")
        } catch (_: CancellationException) { }
    }

    @Test fun toolPermissionsRequireAMatchingEditableProviderAndToolset() = runBlocking {
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "garden")
        val row = obj("name" to "web", "enabled" to true)
        val provider = obj("name" to "lookout", "is_active" to true, "env_vars" to listOf(
            obj("key" to "LOOKOUT_KEY", "is_set" to false, "default" to "private-marker"),
            obj("key" to "PATH", "is_set" to false), obj("key" to "MANAGED_KEY", "is_set" to true, "read_only" to true)))
        val config = obj("name" to "web", "providers" to listOf(provider))
        api.reply = { call -> when (call.operation) {
            "/api/tools/toolsets" -> obj("toolsets" to listOf(row))
            "/api/tools/toolsets/web/config" -> config
            else -> throw AssertionError("Unreviewed tool request")
        } }
        val first = service.toolConfig("web")
        val entry = service.reviewTool("web", "lookout", first)
        assertEquals(listOf("LOOKOUT_KEY", "MANAGED_KEY"), entry.keys.map { it.name })
        assertTrue(entry.keys.first().editable)
        assertFalse(entry.keys.last().editable)
        assertFalse(entry.toString().contains("private-marker"))
        provider.put("is_active", false)
        refused { service.reviewTool("web", "lookout", first) }
        provider.put("is_active", true).put("managed", true)
        refused { service.reviewTool("web", "lookout", service.toolConfig("web")) }
        provider.put("managed", false)
        row.put("read_only", true)
        refused { service.reviewTool("web", "lookout", first) }
        config.put("name", "other")
        refused { service.toolConfig("web") }
        assertTrue(api.calls.all { it.target == "garden" && it.method == "GET" })
    }

    @Test fun emptyManagedCollectionsCannotAcceptNewEntries() = runBlocking {
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "garden")
        api.reply = { obj("read_only" to true, "endpoints" to emptyList<JSONObject>(), "providers" to emptyList<JSONObject>()) }
        refused { service.checkEndpoint(null, EndpointDraft("Studio", "https://studio.example.test", "garden-small")) }
        refused { service.checkPool("studio", emptyList()) }
        api.reply = { obj("providers" to listOf(obj("provider" to "studio", "managed" to true, "entries" to emptyList<JSONObject>()))) }
        refused { service.checkPool("studio", emptyList()) }
        assertTrue(api.calls.all { it.method == "GET" })
    }

    @Test fun protocolScopedWritesNeverAdvanceAfterAnUnverifiedRead() = runBlocking {
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "garden")
        api.reply = { obj("items" to emptyList<JSONObject>()) }
        refused { service.channels() }
        refused { service.hooks() }
        refused { service.vault() }
        refused { service.plugins() }
        refused { service.managedApps() }
        assertTrue(api.calls.all { it.method == "GET" || it.operation in listOf("vault.sources", "connectors.catalog", "plugins.manage") })
    }
}
