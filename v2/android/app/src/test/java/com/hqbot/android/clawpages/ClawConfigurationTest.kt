package com.hqbot.android.clawpages

import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ClawConfigurationTest {
    @Test fun dreamingUsesOneBotAndDiaryMarkersWithoutAccessingConfig() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("doctor.memory.status", """{"agentId":"otto","dreaming":{"enabled":true,
            "phases":{"rem":{"enabled":false},"light":{"managedCronPresent":true},"deep":{"enabled":true}},
            "promotedToday":2,"shortTermEntries":[{"snippet":"Use short release notes.","recallCount":3}]}}""")
        val diary = """
            Unrelated content
            <!-- openclaw:dreaming:diary:start -->
            ---
            *Friday*
            <!-- internal -->
            A quiet day.
            ---
            ## Thursday
            Notes are ready.
            <!-- openclaw:dreaming:diary:end -->
            Trailing content
        """.trimIndent()
        gateway.reply("doctor.memory.dreamDiary", JSONObject().put("found", true).put("content", diary).toString())
        val root = gateway.open("dreaming")
        assertEquals(listOf("Scene", "Diary", "Advanced"), root.tabs.map { it.title })
        val scene = gateway.tab(root, "Scene")
        assertEquals("Active", scene.line("Light").badge)
        assertEquals("Off", scene.line("REM").badge)
        assertEquals("2", scene.metrics().single().value)
        val memories = gateway.open(requireNotNull(scene.line("Recent").next))
        assertEquals("Use short release notes.", memories.lines().single().label)
        val entries = gateway.tab(root, "Diary")
        assertEquals(listOf("Friday", "Thursday"), entries.lines().map { it.label })
        assertEquals("A quiet day.", entries.line("Friday").detail)
        assertTrue(gateway.calls.all { it.second.length() == 1 && it.second.getString("agentId") == "otto" })
        gateway.reply("doctor.memory.status", """{"agentId":"wren","dreaming":{"enabled":true}}""")
        expectFailure<IncompletePage> { gateway.tab(root, "Scene") }
    }

    @Test fun importReadsPlansAndOnlyPreviewsValidIntervals() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("migrations.memory.plan", """{"providers":[{"providerId":"export","label":"Export",
            "found":true,"items":[{"id":"note","status":"planned","details":{"relativePath":"notes/topic.md",
            "collectionLabel":"Work"}},{"id":"a","status":"conflict"}]}]}""")
        gateway.reply("memory.sessionBackfill.preview", """{"perDay":[{"day":"2026-01-02","candidateCount":2,
            "sample":["Sort the list"]}],"candidates":2,"days":1,"truncated":true}""")
        val root = gateway.open("memory-import")
        val sources = gateway.tab(root, "Import plan")
        assertEquals(1, gateway.calls.single().second.length())
        val files = gateway.open(requireNotNull(sources.line("Export").next))
        assertEquals("Planned", files.line("topic.md").badge)
        assertTrue(files.metrics().any { it.label == "Conflicts" && it.value == "1" })
        val form = requireNotNull(gateway.tab(root, "From past sessions").form)
        val first = LocalDate.parse("2026-01-01")
        val last = first.plusDays(5)
        expectFailure<IncompletePage> { gateway.open(form.open("", last, first, null)) }
        assertEquals(1, gateway.calls.size)
        val preview = gateway.open(form.open("", first, last, null))
        assertEquals("2 candidates", preview.line("2026-01-02").detail)
        val params = gateway.calls.last().second
        assertEquals(4, params.length())
        assertEquals(14, params.getInt("limitDays"))
        assertEquals("otto", params.getString("agentId"))
        assertEquals("2026-01-01", params.getString("from"))
        assertEquals("2026-01-06", params.getString("to"))
        assertEquals(listOf("migrations.memory.plan", "memory.sessionBackfill.preview"), gateway.names())
    }

    @Test fun profileAndVoiceShowProviderStateWithoutLoginIdentifiers() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("users.self", """{"user":{"displayName":"Me","role":"member","email":"hidden@example.com"}}""")
        gateway.reply("users.prefs.get", """{"entries":{"git.coauthor.enabled":false}}""")
        gateway.reply("users.listModelAccounts", """{"accounts":[{"authProfileId":"private-id","provider":"Demo",
            "label":"hidden@example.com","selected":true}]}""")
        val profile = gateway.open("profile")
        assertEquals("Me", profile.line("Display name").detail)
        assertEquals("Off", profile.line("Git co-author").detail)
        assertEquals("Selected", profile.line("Demo").badge)
        assertFalse(profile.blocks.toString().contains("hidden@example.com"))
        assertFalse(profile.blocks.toString().contains("private-id"))
        assertEquals("git.coauthor.enabled", gateway.calls[1].second.getJSONArray("keys").getString(0))
        gateway.reply("tts.status", """{"provider":"Demo","auto":"inbound",
            "providerStates":[{"id":"Demo","label":"Demo voice","configured":true}]}""")
        gateway.reply("talk.catalog", """{"modes":["realtime"],"realtime":{"activeProvider":"Demo","ready":true,
            "providers":[{"id":"Demo","models":["m"],"voicesByModel":{"m":["cedar","ash"]}}]}}""")
        gateway.reply("voicewake.get", """{"triggers":["Hey Bot"]}""")
        val voice = gateway.open("voice")
        assertEquals("Active", gateway.tab(voice, "Speech").line("Demo voice").badge)
        val talk = gateway.tab(voice, "Talk")
        assertEquals("cedar, ash", gateway.open(requireNotNull(talk.line("Demo").next)).line("m").detail)
        assertEquals("Hey Bot", gateway.tab(voice, "Voice Wake").lines().single().label)
        assertFalse(gateway.names().contains("talk.voice.get"))
    }

    @Test fun webSearchPreviewsOnlyAnAdvertisedCatalogModelForCurrentBot() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("webSearch.status", """{"agentId":"otto","enabled":true,"provider":"local",
            "providers":[{"id":"local","label":"Local","configured":true,"available":true}]}""")
        gateway.reply("models.list", """{"models":[{"provider":"demo","name":"Small","id":"small"},
            {"id":"demo/small"},{"id":"no-provider"}]}""")
        val search = gateway.open("search")
        assertEquals("Active", search.line("Local").badge)
        val models = gateway.open(search.blocks.filterIsInstance<ClawNext>().single().destination)
        gateway.open(requireNotNull(models.lines().single().next))
        val p = gateway.calls.last().second
        assertEquals(3, p.length())
        assertEquals("demo", p.getString("modelProvider"))
        assertEquals("small", p.getString("modelId"))
        assertEquals("otto", p.getString("agentId"))
        assertFalse(gateway.names().contains("webSearch.test"))
    }

    @Test fun workshopExcludesContentCommandsAndUsesBoundedRecordHistory() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("skills.proposals.list", """{"proposals":[{"id":"guide","skillName":"Guide","agentId":"otto",
            "title":"Add a checklist","kind":"update","status":"pending"},{"id":"other","agentId":"wren"}],
            "installedSkills":[{"name":"Guide"}]}""")
        gateway.reply("skills.proposals.inspect", """{"record":{"id":"guide","goal":"Keep it short",
            "scan":{"state":"clean","critical":0}},"content":"private-proposal-material","supportFiles":[{}]}""")
        gateway.reply("skills.proposals.events.list", """{"events":[{"type":"created","sequence":1}]}""")
        val tabs = gateway.open("skill-workshop")
        assertEquals("Guide", gateway.tab(tabs, "Skills").lines().single().label)
        val list = gateway.tab(tabs, "Suggestions")
        val details = gateway.open(requireNotNull(list.lines().single().next))
        assertEquals("Keep it short", details.line("Goal").detail)
        assertEquals("1", details.line("Support files").detail)
        assertEquals("#1", details.line("Created").caption)
        assertFalse(details.blocks.toString().contains("private-proposal-material"))
        assertTrue(gateway.calls.drop(1).all { it.second.getString("proposalId") == "guide" })
        assertTrue(gateway.calls.all { it.second.getString("agentId") == "otto" })
    }

    @Test fun mcpUsesSourceConfigAndDiscoversAppsOnlyOnRequest() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("config.get", """{"sourceConfig":{"mcp":{"apps":{"enabled":true},"servers":{
            "calendar":{"transport":"sse","url":"https://example.com/hidden","enabled":true},
            "files":{"command":"not-shown","args":["not-shown"],"enabled":false}}}},
            "resolved":{"mcp":{"servers":{"wrong":{}}}}}""")
        gateway.reply("agents.list", """{"mainKey":"home"}""")
        gateway.reply("mcp.app.discover", """{"servers":[{"serverName":"calendar","entrypoints":[
            {"title":"Plan week","toolName":"not-shown","entrypoint":{"type":"global"}}]}]}""")
        val mcp = gateway.open("mcp")
        assertEquals(listOf("config.get"), gateway.names())
        assertEquals("Disabled", mcp.line("files").badge)
        assertFalse(mcp.blocks.toString().contains("not-shown"))
        assertFalse(mcp.blocks.toString().contains("example.com"))
        assertFalse(mcp.lines().any { it.label == "wrong" })
        val apps = gateway.open(mcp.blocks.filterIsInstance<ClawNext>().single().destination)
        assertEquals("Plan week", apps.lines().single().label)
        assertEquals("agent:otto:home", gateway.calls.last().second.getString("sessionKey"))
        gateway.reply("config.get", """{"config":{"mcp":{"apps":{"enabled":false}}}}""")
        assertTrue(gateway.open("mcp").blocks.none { it is ClawNext })
    }

    @Test fun labsPreservesAbsentVsEmptyOverridesAndReadsOnlyWhitelistedGates() = runBlocking<Unit> {
        val defaults = labFeatures(JSONObject())
        assertEquals(listOf("Code Mode", "Tool Search"), defaults.filter { it.enabled }.map { it.title })
        val off = labFeatures(JSONObject("""{"tools":{"codeMode":{},"toolSearch":{}}}"""))
        assertFalse(off.any { it.enabled })
        val gateway = FictionalGateway()
        gateway.reply("config.get", """{"sourceConfig":{"tools":{"codeMode":{"enabled":"auto","executor":"quickjs"},
            "toolSearch":{"mode":"tools"}},"agents":{"defaults":{"experimental":{"decisionAssistance":true}}},
            "gateway":{"controlUi":{"experimental":{"customPlugins":true}}},"desktop":{"host":true},
            "cloudWorkers":{"desktop":true}},"raw":"never-rendered"}""")
        val labs = gateway.open("labs")
        assertEquals(6, labs.lines().size)
        assertTrue(labs.lines().all { it.badge == "On" })
        assertTrue(labs.line("Code Mode").caption.orEmpty().contains("QuickJS"))
        assertFalse(labs.blocks.toString().contains("never-rendered"))
        gateway.reply("config.get", """{"valid":false,"config":{}}""")
        expectFailure<IncompletePage> { gateway.open("labs") }
    }

    @Test fun aboutShowsUpdateHistoryAndRejectsMismatchedRuns() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("status", """{"runtimeVersion":"1.0"}""")
        gateway.reply("update.status", """{"updateAvailable":{"currentVersion":"1.0","latestVersion":"1.1"},
            "schedule":{"autoEnabled":false}}""")
        gateway.reply("update.runs.list", """{"runs":[{"runId":"r1","target":{"version":"1.1"},"status":"succeeded"}]}""")
        gateway.reply("update.runs.get", """{"run":{"runId":"r1","steps":[{"step":"install","status":"succeeded"}]}}""")
        val root = gateway.open("about")
        assertEquals("1.0", gateway.tab(root, "About").line("Runtime version").detail)
        val updates = gateway.tab(root, "Updates")
        assertEquals("Off", updates.line("Automatic updates").detail)
        val run = requireNotNull(updates.line("1.1").next)
        assertEquals("Succeeded", gateway.open(run).line("Install").badge)
        assertEquals("r1", gateway.calls.last().second.getString("runId"))
        gateway.reply("update.runs.get", """{"run":{"runId":"other"}}""")
        expectFailure<IncompletePage> { gateway.open(run) }
        assertFalse(gateway.names().contains("update.run"))
    }
}
