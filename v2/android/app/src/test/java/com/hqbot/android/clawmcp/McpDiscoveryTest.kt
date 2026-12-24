package com.hqbot.android.clawmcp

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class McpDiscoveryTest {
    private val owner = McpOwner("sample", "wren", listOf("wren", "ivy"), false, false,
        mcpReadScopes.keys + mcpWriteScopes.keys)
    private val main = McpChat("agent:wren:home", "Main conversation")
    private val agents = JSONObject("""{"mainKey":"home","agents":[{"id":"wren"},{"id":"ivy"}]}""")
    private val sessions = JSONObject("""{"sessions":[
        {"key":"agent:wren:home","agentId":"wren"},
        {"sessionKey":"agent:wren:notes","customName":"Studio plans"},
        {"key":"agent:ivy:main"},
        {"key":"agent:wren:other","agentId":"ivy"},
        {"key":"agent:wren:cron:day"},
        {"key":"agent:wren:subagent:a"},
        {"key":"agent:wren:other-thread","source":"oneshot"},
        {"key":"agent:wren:automation","hasAutomation":true},
        {"key":"agent:wren:private","isHidden":true},
        {"key":"agent:wren:removed","archived":true},
        {"key":"agent:wren:conflict","sessionKey":"agent:ivy:other"}
    ]}""")
    private val grouped = """{"servers":[{"serverName":"studio","settings":{},"entrypoints":[
        {"toolName":"paint","title":"Color chart","entrypoint":{"type":"global","quickAction":{"target":{}}}},
        {"toolName":"paint","title":"File colors","entrypoint":{"type":"file","quickAction":true}},
        {"toolName":"notes","title":"Thread notes","entrypoint":{"type":"thread"}},
        {"toolName":"private-tool","title":"Unlisted","hidden":true}
    ]}],"onboarding":[{"pluginId":"sketch","title":"Sketchbook"}]}"""

    @Test fun canonicalSessionHonorsTheSelectedProfileAndExcludesBackgroundRuns() {
        val choices = mcpChats(owner, agents, sessions)
        assertEquals(listOf(main.key, "agent:wren:notes"), choices.map { it.key })
        assertEquals(listOf("Main conversation", "Studio plans"), choices.map { it.label })
        assertFalse(choices.toString().contains("agent:"))
        assertEquals("agent:wren:main", mcpMainKey(owner, null, null))
        assertEquals(main.key, mcpMainKey(owner, JSONObject().put("mainKey", main.key), null))
        for (key in listOf("agent:ivy:home", "agent:wren:", "cron:run", "agent:wren:subagent:x",
            "agent:wren:home\n", "a".repeat(524))) {
            assertTrue(runCatching { mcpChats(owner, JSONObject().put("mainKey", key), null) }.isFailure)
        }
        assertTrue(runCatching { mcpChats(owner, agents, JSONObject().put("mainKey", "other")) }.isFailure)
        assertTrue(runCatching { mcpChats(owner, JSONObject("""{"agents":[{"id":"ivy"}]}"""), null) }.isFailure)
    }

    @Test fun groupedAppsPreserveKindsAndNeverExposeTargetsOrOperations() {
        val apps = JSONObject(grouped).put("sessionKey", main.key).mcpCatalog(owner, main)
        assertTrue(apps.omitted)
        assertEquals(listOf("Sketchbook"), apps.offers)
        val group = apps.groups.single()
        assertTrue(group.settings)
        assertEquals("studio", group.name)
        assertEquals(listOf(McpEntryKind.Global, McpEntryKind.File, McpEntryKind.Thread), group.entries.map { it.kind })
        assertEquals(listOf(true, false, false), group.entries.map { it.quick })
        assertFalse(group.entries.toString().contains("Unlisted"))
        val mismatch = JSONObject(grouped).put("sessionKey", "agent:ivy:home")
        assertTrue(runCatching { mismatch.mcpCatalog(owner, main) }.exceptionOrNull() is McpAccessChanged)
        val nested = JSONObject(grouped)
        nested.getJSONArray("servers").getJSONObject(0).put("profile", "ivy")
        assertTrue(runCatching { nested.mcpCatalog(owner, main) }.exceptionOrNull() is McpAccessChanged)
        assertTrue(runCatching { JSONObject().mcpCatalog(owner, main) }.isFailure)
    }

    @Test fun flatFixtureShapesAndReadOnlySummariesDiscardArbitraryPayloads() {
        val flat = JSONObject("""{"apps":[
            {"id":"studio:chart","serverName":"studio","name":"Chart","enabled":true,
             "resourceUri":"ui://studio/chart","description":"Unlisted"},
            {"serverName":"studio","title":"Swatch","enabled":false},
            {"serverName":"studio","title":"Unlisted","sensitive":true}
        ]}""").mcpCatalog(owner, main)
        val group = flat.groups.single()
        assertFalse(group.grouped)
        assertEquals(listOf("Chart", "Swatch"), group.entries.map { it.title })
        assertEquals(listOf(true, false), group.entries.map { it.enabled })
        assertFalse(group.entries.toString().contains("Unlisted"))
        val app = JSONObject(grouped).mcpCatalog(owner, main).groups.single()
        val settings = JSONObject("""{"enabled":true,"apps":{"chart":{}},"raw":"Unlisted"}""")
        assertEquals(McpAppSettings(true, 1), settings.mcpAppSettings(owner, main, app))
        val resources = JSONObject("""{"resources":[{"name":"Calendar","uri":"ui://studio/item"},
            {"uri":"ui://studio/hidden"},{"name":"Unlisted","private":true},{"name":"https://example.com"}]}""")
        assertEquals(McpResources(listOf("Calendar"), true), resources.mcpResources(owner, main, app))
        resources.put("serverName", "archive")
        assertTrue(runCatching { resources.mcpResources(owner, main, app) }.exceptionOrNull() is McpAccessChanged)
    }

    @Test fun discoveryAndExplicitQueriesUseOnlyTheSelectedConversationAndServer() = runBlocking {
        val calls = mutableListOf<McpRead>()
        val link = McpLink(owner, { true }, read = { method, params ->
            calls.add(method)
            when (method) {
                McpRead.Config -> JSONObject("""{"hash":"r1","config":{"mcp":{"apps":{"enabled":true}}}}""")
                McpRead.Agents -> { assertEquals(0, params.length()); agents }
                McpRead.Sessions -> {
                    assertEquals(4, params.length())
                    assertEquals("wren", params.getString("agentId"))
                    assertEquals("compact", params.getString("rowMode"))
                    assertTrue(params.getBoolean("includeDerivedTitles"))
                    assertEquals(40, params.getInt("limit"))
                    sessions
                }
                McpRead.Discover -> {
                    assertEquals(1, params.length())
                    assertEquals(if (calls.count { it == method } == 1) main.key else "agent:wren:notes",
                        params.getString("sessionKey"))
                    JSONObject(grouped)
                }
                McpRead.Settings, McpRead.Mentions -> {
                    assertEquals("studio", params.getString("serverName"))
                    assertEquals("agent:wren:notes", params.getString("sessionKey"))
                    assertEquals(3, params.length())
                    if (method == McpRead.Settings) {
                        assertEquals("read", params.getString("action"))
                        JSONObject("""{"enabled":true}""")
                    } else {
                        assertEquals("swatch", params.getString("query"))
                        JSONObject("""{"resources":[{"name":"Studio swatch"}]}""")
                    }
                }
            }
        }, submit = { error("Unexpected write") })
        val session = ReviewedMcp.Session(link)
        session.resume()
        session.refresh()
        assertEquals(listOf(McpRead.Config), calls)
        session.select(session.state.value, McpTarget.Apps)
        val first = session.state.value
        val second = first.browser!!.chats.last()
        session.browse(first, McpChat(second.key, "Unlisted"))
        assertEquals(1, calls.count { it == McpRead.Discover })
        session.browse(first, second)
        val next = session.state.value
        session.group(next, first.browser!!.catalog!!.groups.single())
        assertNull(session.state.value.browser!!.group)
        session.group(next, next.browser!!.catalog!!.groups.single())
        assertEquals(2, calls.count { it == McpRead.Discover })
        assertFalse(McpRead.Mentions in calls)
        session.appSettings(session.state.value)
        assertEquals(McpAppSettings(true, null), session.state.value.browser!!.settings)
        session.findResources(session.state.value, "https://example.com")
        session.findResources(session.state.value, "   ")
        assertFalse(McpRead.Mentions in calls)
        session.findResources(session.state.value, "swatch")
        assertEquals(listOf("Studio swatch"), session.state.value.browser!!.resources!!.names)
        assertTrue(session.back())
        assertSame(second, session.state.value.browser!!.chat)
        assertNull(session.state.value.browser!!.resources)
        assertTrue(session.back())
        assertNull(session.state.value.target)
        assertFalse(session.back())
    }

    @Test fun discoveryFailureKeepsTheChooserButForeignResultsClearIt() = runBlocking {
        var otherProfile = false
        val viewer = owner.copy(grants = setOf("sessions.list", "agents.list", "mcp.app.discover"))
        val session = ReviewedMcp.Session(McpLink(viewer, { true }, { method, params ->
            when (method) {
                McpRead.Agents -> agents
                McpRead.Sessions -> sessions
                McpRead.Discover -> when {
                    otherProfile -> JSONObject(grouped).put("sessionKey", "agent:ivy:home")
                    params.getString("sessionKey") == main.key -> error("Unlisted gateway detail")
                    else -> JSONObject(grouped)
                }
                else -> error("Unexpected read")
            }
        }, { error("Unexpected write") }))
        session.resume()
        session.refresh()
        session.select(session.state.value, McpTarget.Apps)
        val failed = session.state.value
        assertEquals(McpNotice.Discovery, failed.notice)
        assertNull(failed.browser!!.catalog)
        session.browse(failed, failed.browser!!.chats.last())
        assertNotNull(session.state.value.browser!!.catalog)
        otherProfile = true
        session.refresh()
        assertEquals(McpNotice.Access, session.state.value.notice)
        assertNull(session.state.value.browser)
        assertNull(session.state.value.target)
    }

    @Test fun hiddenMainAndReusedSessionKeysWaitForExplicitSelection() = runBlocking {
        var instance = "first"
        var discoveries = 0
        val viewer = owner.copy(grants = setOf("sessions.list", "mcp.app.discover"), readOnly = true)
        val session = ReviewedMcp.Session(McpLink(viewer, { true }, { method, params ->
            when (method) {
                McpRead.Sessions -> JSONObject("""{"sessions":[
                    {"key":"agent:wren:main","hidden":true},
                    {"key":"agent:wren:studio","sessionId":"$instance","label":"Studio plans"}
                ]}""")
                McpRead.Discover -> {
                    discoveries++
                    assertEquals("agent:wren:studio", params.getString("sessionKey"))
                    JSONObject(grouped)
                }
                else -> error("Unexpected read")
            }
        }, { error("Unexpected write") }))
        session.resume()
        session.refresh()
        session.select(session.state.value, McpTarget.Apps)
        val hidden = session.state.value
        assertNull(hidden.browser!!.chat)
        assertEquals(0, discoveries)
        session.browse(hidden, hidden.browser!!.chats.single())
        assertEquals(1, discoveries)
        session.refresh()
        assertEquals(2, discoveries)
        assertEquals("Studio plans", session.state.value.browser!!.chat!!.label)
        instance = "replacement"
        session.refresh()
        assertEquals(2, discoveries)
        assertNull(session.state.value.browser!!.chat)
        assertNull(session.state.value.browser!!.catalog)
    }

    @Test fun discoveryOnlyAndDisabledConnectionsNeverInventPrivileges() = runBlocking {
        for (permitted in listOf(true, false)) {
            val read = if (permitted) setOf("mcp.app.discover") else setOf("config.get", "mcp.app.discover")
            val restricted = owner.copy(readOnly = true, grants = read)
            val calls = mutableListOf<McpRead>()
            val session = ReviewedMcp.Session(McpLink(restricted, { true }, { method, params ->
                calls.add(method)
                if (method == McpRead.Discover) {
                    assertEquals("agent:wren:main", params.getString("sessionKey"))
                    JSONObject(grouped)
                } else JSONObject("""{"hash":"r1","config":{"mcp":{"apps":{"enabled":false}}}}""")
            }, { error("Unexpected write") }))
            session.resume()
            session.refresh()
            session.select(session.state.value, McpTarget.Apps)
            assertEquals(listOf(if (permitted) McpRead.Discover else McpRead.Config), calls)
            assertNull(session.state.value.offer(restricted, McpEdit.AppsState))
            if (permitted) {
                session.group(session.state.value, session.state.value.browser!!.catalog!!.groups.single())
                session.appSettings(session.state.value)
                session.findResources(session.state.value, "swatch")
                assertEquals(1, calls.size)
            }
        }
    }

    @Test fun localSampleExercisesRealReviewAndResetsWithoutCallingTheHost() = runBlocking {
        val sample = owner.copy(demo = true, readOnly = true, grants = emptySet())
        val link = McpLink(sample, { true }, { _, _ -> error("Unexpected host read") }, { error("Unexpected submit") })
        val session = ReviewedMcp.Session(link)
        session.resume()
        session.refresh()
        session.select(session.state.value, McpTarget.Server("field-notes"))
        for (edit in listOf(McpEdit.ServerState, McpEdit.Transport)) {
            session.review(session.state.value, edit)
            val review = requireNotNull(session.state.value.review)
            session.acknowledge(review, true)
            session.confirm(review)
            assertEquals(McpNotice.Sample, session.state.value.notice)
        }
        val changed = session.state.value.config!!.server("field-notes")!!
        assertTrue(changed.enabled)
        assertEquals(McpTransport.Stream, changed.transport)
        session.select(session.state.value, McpTarget.Apps)
        val apps = session.state.value.browser!!
        assertEquals(2, apps.chats.size)
        assertTrue(apps.catalog!!.groups.any { it.name == "field-notes" })
        for (enabled in listOf(false, true)) {
            session.review(session.state.value, McpEdit.AppsState)
            val review = requireNotNull(session.state.value.review)
            session.acknowledge(review, true)
            session.confirm(review)
            assertEquals(enabled, session.state.value.config!!.appsEnabled)
            assertEquals(enabled, session.state.value.browser != null)
        }
        session.close()
        val reopened = ReviewedMcp.Session(link)
        reopened.resume()
        reopened.refresh()
        assertFalse(reopened.state.value.config!!.server("field-notes")!!.enabled)
    }
}
