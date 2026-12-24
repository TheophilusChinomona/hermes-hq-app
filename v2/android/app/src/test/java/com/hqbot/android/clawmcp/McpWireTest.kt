package com.hqbot.android.clawmcp

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class McpWireTest {
    private val owner = McpOwner("sample", "wren", listOf("wren"), false, false,
        mcpReadScopes.keys + mcpWriteScopes.keys)
    private val remote = """{"url":"https://calendar.example.com/mcp","transport":"sse"}"""

    private fun response(servers: String, apps: String = """{"enabled":true}""") =
        JSONObject("""{"hash":"r1","sourceConfig":{"mcp":{"apps":$apps,"servers":$servers}}}""")

    @Test fun scopesAreClosedAndKeepAllWritesBehindAdmin() {
        assertEquals(setOf("config.get", "agents.list", "sessions.list", "mcp.app.discover",
            "mcp.app.settings", "mcp.app.mention"), mcpReadScopes.keys)
        assertEquals(mapOf("config.patch" to "operator.admin"), mcpWriteScopes)
        assertTrue(mcpReadScopes.keys.intersect(mcpWriteScopes.keys).isEmpty())
    }

    @Test fun capabilityAndOwnerChecksAreLiveAndIncludeTheEntireProfileSelection() {
        val grants = owner.grants.toMutableSet()
        fun current() = owner.matches("sample", "wren", listOf("wren"), false, false, grants::contains)
        assertTrue(current())
        grants.remove("config.patch")
        assertFalse(current())
        assertFalse(owner.matches("other", "wren", owner.profiles, false, false) { true })
        assertFalse(owner.matches("sample", "ivy", owner.profiles, false, false) { true })
        assertFalse(owner.matches("sample", "wren", listOf("wren", "ivy"), false, false) { true })
        assertFalse(owner.matches("sample", "wren", owner.profiles, true, false) { true })
        assertFalse(owner.matches("sample", "wren", owner.profiles, false, true) { true })
    }

    @Test fun sourcePrecedenceAndTransportDefaultsKeepOnlySafeFacts() {
        val data = response("""{
            "studio":{"command":true,"args":["Unlisted"],"toolFilter":["Unlisted"]},
            "calendar":{"url":"https://calendar.example.com/private-path","supportsParallelToolCalls":true},
            "archive":{"url":"https://archive.example.com/path","transport":"http","enabled":false},
            "notes":{"transport":"future"}
        }""").put("config", JSONObject()).put("resolved", JSONObject()).put("raw", "Unlisted")
        val result = data.mcpConfig(owner)
        assertEquals(listOf("archive", "calendar", "notes", "studio"), result.servers.map { it.name })
        assertEquals(McpTransport.Stdio, result.server("studio")!!.transport)
        assertTrue(result.server("studio")!!.filtered)
        assertEquals(McpTransport.Events, result.server("calendar")!!.transport)
        assertTrue(result.server("calendar")!!.enabled)
        assertTrue(result.server("calendar")!!.matches("PARALLEL"))
        assertTrue(result.server("calendar")!!.matches("sse"))
        assertFalse(result.server("archive")!!.enabled)
        assertEquals(McpTransport.Http, result.server("archive")!!.transport)
        assertEquals(McpTransport.Other, result.server("notes")!!.transport)
        assertFalse(result.servers.toString().contains("Unlisted"))
        assertFalse(result.servers.toString().contains("example.com"))
        assertFalse(result.servers.any { it.matches("private-path") })
        assertFalse(result.toString().contains("r1"))
        data.put("sourceConfig", JSONObject.NULL)
        assertEquals("resolved", data.mcpConfig(owner).source)
        data.remove("resolved")
        assertEquals("config", data.mcpConfig(owner).source)
        data.put("sourceConfig", JSONArray())
        assertTrue(runCatching { data.mcpConfig(owner) }.exceptionOrNull() is InvalidMcpReply)
    }

    @Test fun omissionsDuplicateNamesAndBadTypesBlockEveryEdit() {
        val partial = response("""{
            "calendar":$remote,"notes":$remote,"NOTES":$remote,
            "constructor":{},"bad/name":{},"masked":{"isPrivate":true},
            "bad-state":{"enabled":"true"},"other":{"profile":"ivy"}
        }""").mcpConfig(owner)
        assertEquals(listOf("calendar"), partial.servers.map { it.name })
        assertEquals(7, partial.omitted)
        assertNull(McpChange.offer(owner, partial, McpTarget.Server("calendar"), McpEdit.ServerState))
        assertNull(McpChange.offer(owner, partial, McpTarget.Apps, McpEdit.AppsState))
        val large = JSONObject()
        for (index in 0..200) large.put("server-$index", JSONObject(remote))
        val limited = response(large.toString()).mcpConfig(owner)
        assertEquals(200, limited.servers.size)
        assertFalse(limited.complete)
        val absent = response("""{"calendar":$remote}""").put("hash", "redacted").mcpConfig(owner)
        assertNull(absent.hash)
        assertFalse(absent.complete)
    }

    @Test fun identityAndFailureEnvelopesCannotBeDisplayedOrReviewed() {
        for (field in listOf("profile", "agentId", "accountId", "profileId", "gatewayAccountId",
            "effectiveAgentId", "requestedAgentId", "sessionKey")) {
            val failure = runCatching { response("{}").put(field, "other").mcpConfig(owner) }.exceptionOrNull()
            assertTrue(failure is McpAccessChanged)
        }
        for ((field, value) in listOf("stale" to true, "partial" to true, "pending" to true,
            "requiresApproval" to true, "truncated" to true, "valid" to false, "ok" to false,
            "exists" to false, "error" to "Unlisted", "status" to "denied", "isHidden" to true)) {
            val failure = runCatching { response("{}").put(field, value).mcpConfig(owner) }.exceptionOrNull()
            assertTrue(failure is InvalidMcpReply)
            assertNull(failure?.message)
        }
        for (label in listOf("notes\nextra", "x\u202ey", "https://notes.example.com",
            "private key", "Bearer marker", "a".repeat(160), "REDACTED", "ＡＰＩ key", "a=b")) {
            assertNull(mcpLabel(label))
        }
        for (id in listOf("__proto__", "a.prototype", "a..b", "a.constructor", "notes/other", " notes")) {
            assertNull(mcpId(id))
        }
        assertEquals("reading-list_2.1", mcpId("reading-list_2.1"))
    }

    @Test fun neitherTargetsNorSecuritySettingsCanBeEdited() {
        val config = response("""{
            "local":{"command":true},
            "unknown":{"url":"https://example.com","transport":"other"},
            "plain":{"url":"http://example.com"},
            "invalid":{"url":"https://"},
            "query":{"url":"https://example.com/path?filter=day"},
            "mixed":{"url":"https://example.com","command":true,"transport":"sse"},
            "unsafe":{"url":"https://example.com","sslVerify":false},
            "locked":{"url":"https://example.com","locked":true},
            "calendar":$remote,
            "default":{"url":"https://example.com"}
        }""", "{}").mcpConfig(owner)
        assertTrue(config.complete)
        for (name in listOf("local", "unknown", "plain", "invalid", "query", "mixed", "unsafe", "locked", "missing")) {
            for (edit in McpEdit.entries) assertNull(McpChange.offer(owner, config, McpTarget.Server(name), edit))
        }
        assertNull(McpChange.offer(owner, config, McpTarget.Server("default"), McpEdit.Transport))
        assertNull(McpChange.offer(owner, config, McpTarget.Apps, McpEdit.AppsState))
        val disabled = config.copy(appsEnabled = false)
        assertNull(McpChange.offer(owner, disabled, McpTarget.Apps, McpEdit.AppsState))
        val target = McpTarget.Server("calendar")
        assertNotNull(McpChange.offer(owner, config, target, McpEdit.Transport))
        val locked = response("""{"calendar":$remote}""").put("canWrite", false).mcpConfig(owner)
        assertFalse(locked.complete)
        assertNull(McpChange.offer(owner, locked, target, McpEdit.ServerState))
        for (viewer in listOf(owner.copy(readOnly = true), owner.copy(profiles = listOf("Wren", "wren")),
            owner.copy(profiles = emptyList()), owner.copy(grants = mcpReadScopes.keys),
            owner.copy(grants = mcpWriteScopes.keys))) {
            assertNull(McpChange.offer(viewer, config, target, McpEdit.ServerState))
        }
    }

    @Test fun exactPatchesAndReadbackRequireTheReviewedLeafAndANewRevision() {
        val current = response("""{"calendar":$remote}""").mcpConfig(owner)
        val target = McpTarget.Server("calendar")
        fun change(config: McpConfig, edit: McpEdit) = requireNotNull(McpChange.offer(owner, config, target, edit))
        val off = change(current, McpEdit.ServerState)
        assertEquals("""{"mcp":{"servers":{"calendar":{"enabled":false}}}}""", off.patch().toString())
        val disabled = off.expected("r2")
        assertTrue(off.matches(disabled, "r2"))
        assertFalse(off.matches(disabled, "r3"))
        assertFalse(off.matches(disabled.copy(hash = "r1"), null))
        assertFalse(off.matches(disabled.copy(source = "config"), null))
        assertFalse(off.matches(current.copy(hash = "r2"), "r2"))
        val restore = change(disabled, McpEdit.ServerState)
        assertEquals("""{"mcp":{"servers":{"calendar":{"enabled":null}}}}""", restore.patch().toString())
        val transport = change(current, McpEdit.Transport)
        assertEquals("""{"mcp":{"servers":{"calendar":{"transport":"streamable-http"}}}}""",
            transport.patch().toString())
        val apps = requireNotNull(McpChange.offer(owner, current, McpTarget.Apps, McpEdit.AppsState))
        assertEquals("""{"mcp":{"apps":{"enabled":false}}}""", apps.patch().toString())
    }
}
