package com.hqbot.android.cloud

import okhttp3.Headers
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*

internal const val REDIRECT = "http://127.0.0.1:43817/callback"
internal const val ATLAS = "https://hq-fictional-atlas.agents.nousresearch.com"

internal suspend fun expectIssue(issue: Issue, run: suspend () -> Unit) {
    try {
        run()
        throw AssertionError("Expected $issue")
    } catch (error: CloudFailure) {
        assertEquals(issue, error.issue)
        assertEquals(issue.words, error.message)
        assertNull(error.cause)
    }
}

internal class MemoryCloudVault : CloudVault {
    var row: JSONObject? = null
    var reads = 0
    var saves = 0
    var refuse = false
    override suspend fun read(owner: String): JSONObject? {
        assertEquals("fixture", owner)
        reads++
        return row?.let { JSONObject(it.toString()) }
    }

    override suspend fun replace(owner: String, expectedRevision: String?, record: JSONObject?): Boolean {
        assertEquals("fixture", owner)
        if (refuse) throw IllegalStateException("fixture-only storage error")
        if (row?.opt("revision") != expectedRevision) return false
        row = record?.let { JSONObject(it.toString()) }
        saves++
        return true
    }

    fun seed(expires: Long = 0L) {
        row = PortalRecord(Login("first"), "client", "fixture-access", "fixture-refresh", expires).json()
    }
}

internal class SimulatedCallback : CloudCallback {
    override var redirectUri: String = REDIRECT
    var closed = false
    var url: String? = null
    var custom: String? = null
    var other = false
    var opens = 0
    fun launch(link: CloudLink): Boolean {
        assertEquals(CloudLink.Kind.SignIn, link.kind)
        url = link.url
        other = link.chooseAccount
        opens++
        return true
    }

    override suspend fun awaitRedirect(): String {
        val state = url!!.toHttpUrl().queryParameter("state")
        return custom ?: "$redirectUri?code=sample%2Bcode&state=$state"
    }
    override fun close() { closed = true }
}

internal fun Request.textBody(): String = Buffer().also { body!!.writeTo(it) }.readUtf8()

/** In-memory request boundary only. There is no HTTP client, socket, network listener or browser. */
internal class ScriptedPortal : CloudWire {
    val owner = CloudOwner("fixture", allowChanges = true)
    val vault = MemoryCloudVault()
    val callback = SimulatedCallback()
    var current = true
    var time = 1_700_000_000_000L
    val portal = CloudPortal(owner, vault, { current }, { callback }, callback::launch, this) { time }
    val methods = mutableListOf<String>()
    val actions = mutableListOf<String>()
    val writes = mutableListOf<JSONObject>()
    var signed = 0
    var renewed = 0
    var statusRequests = 0
    var firstUnauthorized = false
    var alwaysUnauthorized = false
    var proxy = false
    var wrongId = false
    var replyLost = false
    var replyDeclined = false
    var failOnReadback = false
    var sessionLost = false
    var useText = false
    var omitRefresh = true
    var beforeList: suspend () -> Unit = {}
    var beforeRenewed: suspend () -> Unit = {}
    var onWrite: (JSONObject) -> Unit = {}
    var status = JSONObject().put("webapp_state", "ready").put("webapp_url", "$ATLAS/workspace")
    var statusCode = 200
    var directory = JSONObject().put("org_name", "Juniper").put("balance_usd", "21.25")
        .put("agents", JSONArray().put(JSONObject().put("id", "atlas").put("name", "Atlas")
            .put("dashboardUrl", ATLAS).put("status", "running").put("health", "healthy")
            .put("size", "standard").put("diskGb", 25).put("diskOptions", JSONArray("[25,50,75]"))))
    var spend = JSONObject().put("projected_monthly_usd", "18.00")
    var schema = JSONObject("""
        {"tools":[
          {"name":"agents","inputSchema":{"properties":{"action":{"enum":["list","cost_estimate"]},"agent_id":{"type":"string"}}}},
          {"name":"agent","inputSchema":{"properties":{
            "action":{"enum":["create","start","stop","destroy","resize","grow_disk","rename","update_env","unknown"]},
            "agent_id":{"type":"string"},"name":{"type":"string","maxLength":24},
            "size":{"type":"string","enum":["standard","pro"],"default":"standard"},
            "disk_gb":{"type":"integer"},"env":{"type":"object"},"deleted_keys":{"type":"array"}
          },"required":["action"]}}
        ]}
    """)

    override suspend fun send(request: Request, timeoutSeconds: Int, limit: Int, replyId: Int?): CloudReply {
        assertEquals("https", request.url.scheme)
        assertNull(request.url.query)
        assertNull(request.header("Cookie"))
        if (request.method == "GET") {
            assertEquals("$ATLAS/api/status", request.url.toString())
            assertNull(request.header("Authorization"))
            assertNull(request.header("Mcp-Session-Id"))
            assertEquals(8, timeoutSeconds)
            statusRequests++
            return CloudReply(statusCode, status.toString())
        }
        assertEquals("POST", request.method)
        assertTrue(request.body!!.isOneShot())
        assertEquals("portal.nousresearch.com", request.url.host)
        val path = request.url.encodedPath
        if (path != "/mcp") {
            assertNull(request.header("Authorization"))
            assertEquals(SMALL_REPLY, limit)
            assertEquals(30, timeoutSeconds)
            when (path) {
                "/api/oauth/register" -> {
                    val input = JSONObject(request.textBody())
                    assertEquals("none", input.getString("token_endpoint_auth_method"))
                    assertEquals(SCOPE, input.getString("scope"))
                    assertEquals(REDIRECT, input.getJSONArray("redirect_uris").getString(0))
                    assertFalse(input.has("client_secret"))
                    return CloudReply(201, """{"client_id":"fixture:public+id"}""")
                }
                "/api/oauth/token" -> {
                    val fields = request.textBody()
                    assertTrue(fields.contains("resource=https%3A%2F%2Fportal.nousresearch.com%2Fmcp"))
                    if ("grant_type=refresh_token" in fields) {
                        assertTrue("refresh_token=fixture-refresh" in fields)
                        renewed++
                        beforeRenewed()
                        val token = JSONObject().put("access_token", "fixture-replacement").put("expires_in", 7200)
                        if (!omitRefresh) token.put("refresh_token", "fixture-rotated")
                        return CloudReply(200, token.toString())
                    }
                    assertTrue("grant_type=authorization_code" in fields)
                    assertTrue("code=sample%2Bcode" in fields)
                    val verifier = fields.substringAfter("code_verifier=").substringBefore('&')
                    val link = callback.url!!.toHttpUrl()
                    assertEquals(challenge(verifier), link.queryParameter("code_challenge"))
                    assertEquals(86, verifier.length)
                    assertFalse(verifier in callback.url!!)
                    assertTrue("redirect_uri=http%3A%2F%2F127.0.0.1%3A43817%2Fcallback" in fields)
                    signed++
                    return CloudReply(200, """{"access_token":"fixture-access","refresh_token":"fixture-refresh","expires_in":3600}""")
                }
                else -> throw AssertionError("Unexpected destination")
            }
        }
        assertEquals(RPC_REPLY, limit)
        assertEquals(PROTOCOL, request.header("MCP-Protocol-Version"))
        assertEquals("application/json, text/event-stream", request.header("Accept"))
        assertEquals(if (renewed > 0) "Bearer fixture-replacement" else "Bearer fixture-access",
            request.header("Authorization"))
        val envelope = JSONObject(request.textBody())
        val method = envelope.getString("method")
        assertEquals("2.0", envelope.get("jsonrpc"))
        methods += method
        if (firstUnauthorized || alwaysUnauthorized) {
            firstUnauthorized = false
            return CloudReply(401, if (proxy) "<!doctype html>sample" else """{"error":"unauthorized"}""")
        }
        if (method != "initialize") assertEquals("sample-session", request.header("Mcp-Session-Id"))
        if (method == "notifications/initialized") {
            assertFalse(envelope.has("id"))
            assertNull(replyId)
            return CloudReply(202, "")
        }
        val id = envelope.getInt("id")
        assertEquals(replyId, id)
        fun result(payload: JSONObject): CloudReply {
            val answer = JSONObject().put("jsonrpc", "2.0").put("id", if (wrongId) id + 1 else id).put("result", payload)
            return CloudReply(200, answer.toString(), Headers.Builder().add("Mcp-Session-Id", "sample-session").build())
        }
        if (method == "initialize") {
            assertNull(request.header("Mcp-Session-Id"))
            assertEquals(PROTOCOL, envelope.getJSONObject("params").getString("protocolVersion"))
            return result(JSONObject().put("protocolVersion", PROTOCOL))
        }
        if (sessionLost) {
            sessionLost = false
            return CloudReply(404, "")
        }
        if (method == "tools/list") return result(schema)
        assertEquals("tools/call", method)
        val params = envelope.getJSONObject("params")
        val args = params.getJSONObject("arguments")
        val tool = params.getString("name")
        val action = args.getString("action")
        actions += "$tool/$action"
        val content = when (tool) {
            "agents" -> when (action) {
                "list" -> {
                    beforeList()
                    if (failOnReadback && writes.isNotEmpty()) fail(Issue.Offline)
                    directory
                }
                "cost_estimate" -> {
                    assertTrue(args.has("agent_id"))
                    spend
                }
                else -> throw AssertionError("Unadvertised read")
            }
            "agent" -> {
                assertEquals(330, timeoutSeconds)
                writes += args
                onWrite(args)
                if (replyLost) fail(Issue.Offline)
                if (replyDeclined) return result(JSONObject().put("isError", true).put("message", "fixture-private-detail"))
                JSONObject().put("ok", true)
            }
            else -> throw AssertionError("Unadvertised tool")
        }
        val answer = if (useText) JSONObject().put("content", JSONArray().put(
            JSONObject().put("type", "text").put("text", content.toString())))
        else JSONObject().put("structuredContent", content)
        return result(answer)
    }
}
