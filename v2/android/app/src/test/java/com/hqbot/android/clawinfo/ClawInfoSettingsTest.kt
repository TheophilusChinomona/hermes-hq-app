package com.hqbot.android.clawinfo

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ClawInfoSettingsTest {
    @Test fun gatewayConfigPrefersSourceProjectsFixedChoicesAndHonorsNestedSecretHints() = runBlocking<Unit> {
        val api = InfoFixture("config.set", "config.apply", "config.patch", "config.schema.lookup")
        api.reply("config.get", """{
            "exists":true,"valid":false,"issues":[{"message":"marker:issue","path":["marker:field"]}],
            "warnings":["marker:warning"], "path":"marker:path","raw":"marker:raw",
            "configRevisionHash":"marker:current","appliedConfigHash":"marker:previous",
            "sourceConfig":{"gateway":{"mode":"remote","bind":"marker:bind","port":4123,
                    "auth":{"mode":"token","token":"marker:token"},"controlUi":{"enabled":true}},
                "agents":{"list":[{"name":"marker:name"}],"defaults":{"contextTokens":7,"maxConcurrent":4}},
                "cron":{"enabled":true},"ui":{"theme":"marker:theme"},
                "logging":{"level":"marker:level","redactSensitive":"all"},"marker:plugin":"marker:value"},
            "resolved":{"gateway":{"mode":"local"}},"config":{"gateway":{"mode":"local"}}
        }""")
        api.reply("config.schema", """{
            "schema":{"properties":{
                "gateway":{"description":"marker:description","properties":{
                    "mode":{"enum":["marker:enum"]},"controlUi":{"properties":{"enabled":{"format":"password"}}},
                    "tls":{"properties":{"enabled":{"default":"marker:default"}}}
                }},
                "agents":{"properties":{"defaults":{"properties":{"contextTokens":{},"maxConcurrent":{}}}}},
                "cron":{"properties":{"enabled":{}}},"marker:key":{"properties":{}}
            }},
            "uiHints":{"agents.defaults.contextTokens":{"sensitive":true,"label":"marker:label"},
                "cron":{"writeOnly":true},"gateway.mode":{"label":"marker:custom"}}
        }""")
        val page = api.open(CONFIG, InfoTab.Configuration)
        assertEquals(listOf("config.get", "config.schema"), api.names())
        assertTrue(api.calls.all { it.second.length() == 0 })
        assertEquals("Present", page.stat("File"))
        assertEquals("Needs attention", page.stat("Validation"))
        assertEquals("Pending", page.stat("Application"))
        assertEquals("1", page.stat("Issues"))
        assertEquals("1", page.stat("Warnings"))
        val gateway = page.row("Gateway").local()
        assertEquals("Remote", gateway.row("Mode").value)
        assertEquals("Value not shown", gateway.row("TLS").value)
        assertTrue(gateway.rows.none { it.title == "Control interface" })
        val agents = page.row("Agents").local()
        assertEquals("4", agents.row("Concurrent tasks").value)
        assertEquals("1", agents.row("Configured agents").value)
        assertTrue(agents.rows.none { it.title == "Context limit" })
        assertTrue(page.rows.none { it.title == "Automations" })
        assertTrue(page.row("Interface").target == null)
        assertEquals("All", page.row("Logging").local().row("Redaction").value)
        assertFalse(page.visibleText().contains("marker:"))
        assertFalse(page.visibleText().contains("4123"))
        assertTrue(page.rows.all { it.target == null || it.target is InfoRequest.Local })
        assertNull(page.excerpt)
    }

    @Test fun configFallbackNeverParsesRawJsonOrUnhidesABlockedSource() = runBlocking<Unit> {
        val api = InfoFixture()
        api.reply("config.get", """{"config":{"gateway":{"mode":"local"}},
            "resolved":{"gateway":{"mode":"remote"}},"configRevisionHash":"same","appliedConfigHash":"same"}""")
        val resolved = api.open(CONFIG, InfoTab.Configuration)
        assertEquals("Current", resolved.stat("Application"))
        assertEquals("Remote", resolved.row("Gateway").local().row("Mode").value)
        api.reply("config.get", """{"sourceConfig":{"private":true},"resolved":{"gateway":{"mode":"local"}}}""")
        expectInfo(InfoProblem.Withheld) { api.open(CONFIG, InfoTab.Configuration) }
        api.reply("config.get", """{"raw":"{gateway:{mode:'local'}}"}""")
        expectInfo(InfoProblem.Shape) { api.open(CONFIG, InfoTab.Configuration) }
        api.reply("config.get", """{"exists":false}""")
        assertEquals("Missing", api.open(CONFIG, InfoTab.Configuration).stat("File"))
        api.reply("config.get", """{"config":{"gateway":{"tls":{"enabled":"true"},"mode":"unknown"},
            "agents":{"defaults":{"timeoutSeconds":-1,"contextTokens":"100"}}}}""")
        val malformed = api.open(CONFIG, InfoTab.Configuration)
        assertTrue(malformed.rows.all { it.target == null })
        assertTrue(api.names().all { it == "config.get" })
    }

    @Test fun schemaOnlyUsesLocalLabelsAndCannotRequestValues() = runBlocking<Unit> {
        val api = InfoFixture()
        api.reply("config.schema", """{"properties":{
            "gateway":{"title":"hidden marker","properties":{"mode":{"default":"hidden marker"},
            "tls":{"sensitive":true,"properties":{"enabled":{}}}}},
            "auth":{"properties":{"key":{"default":"hidden marker"}}}
        }}""")
        val page = api.open(CONFIG, InfoTab.Configuration)
        assertEquals("Schema only", page.rows.single().value)
        assertEquals("Mode", page.rows.single().local().rows.single().title)
        assertEquals("Value not shown", page.rows.single().local().rows.single().value)
        assertFalse(page.visibleText().contains("hidden marker"))
        assertEquals(listOf("config.schema"), api.names())
        assertFalse(api.access(MEMORY).available)
    }

    @Test fun secretStoreProjectsMetadataWithoutEnvironmentValuesHostsOrProtectedNames() = runBlocking<Unit> {
        val api = InfoFixture("secrets.store.set", "secrets.store.get", "secrets.store.delete", "secrets.reload")
        api.reply("secrets.store.list", """{"entries":[
            {"kind":"env","name":"PALETTE","value":"hidden marker","plaintext":"hidden marker",
                "updatedBy":"hidden marker","createdAtMs":1765000000000,"updatedAtMs":1766000000000},
            {"kind":"secret","name":"ORCHARD_API_KEY","value":"hidden marker","id":"hidden marker",
                "allowedHosts":["hidden marker","hidden marker"]},
            {"kind":"secret","name":"PASTEL","isPrivate":true},
            {"kind":"env","name":"SATIN","sensitive":"true"},
            {"kind":"env","name":"COTTON","visible":false},
            {"kind":"other","name":"HIDDEN","value":"hidden marker"},
            {"kind":"env","name":"hidden marker","allowedHosts":["hidden marker"]}
        ]}""")
        val page = api.open(SECRETS, InfoTab.Entries)
        assertEquals(listOf("secrets.store.list"), api.names())
        assertEquals(0, api.calls.single().second.length())
        assertEquals("2", page.stat("Protected"))
        assertEquals("4", page.stat("Environment"))
        assertNotNull(page.row("PALETTE").local().row("Updated").value)
        assertEquals("2", page.row("Protected entry 2").local().row("Host rules").value)
        val text = page.visibleText()
        for (word in listOf("hidden marker", "ORCHARD_API_KEY", "PASTEL", "SATIN", "COTTON", "HIDDEN")) {
            assertFalse(text.contains(word))
        }
        assertTrue(page.rows.all { row ->
            row.local().excerpt == null && row.local().rows.none { it.target != null }
        })
        assertEquals(2, page.filtered("", "Protected").flatMap { it.rows }.size)
        assertEquals(1, page.filtered("palEtTe", "Environment").flatMap { it.rows }.size)
        api.reply("secrets.store.list", """{"entries":[]}""")
        assertTrue(api.open(SECRETS, InfoTab.Entries).rows.isEmpty())
        api.reply("secrets.store.list", """{"other":"hidden marker"}""")
        expectInfo(InfoProblem.Shape) { api.open(SECRETS, InfoTab.Entries) }
    }

    @Test fun snapshotUsesNonProbingHealthAndOnlyBoundedRuntimeFactsAndCounts() = runBlocking<Unit> {
        val api = InfoFixture("logs.tail", "models.list", "commands.list")
        api.reply("health", """{"ok":false,"durationMs":81,"channels":{"hidden marker":{}},
            "reason":"hidden marker","errors":["hidden marker"]}""")
        api.reply("status", """{"status":"ready","runtimeVersion":"v2.3.4","pid":97421,"host":"hidden marker",
            "sessions":{"count":4,"active":2,"recent":[{"label":"hidden marker"}]},
            "queuedSystemEvents":["hidden marker"],"auth":{"mode":"hidden marker"}}""")
        api.reply("system.info", """{"platform":"linux","memoryTotalBytes":4096,"memoryFreeBytes":1024,
            "cpuCount":3,"processMemory":{"rssBytes":1024},"eventLoop":{"cpuCoreRatio":0.25},
            "arch":"hidden marker","username":"hidden marker","ip":"hidden marker"}""")
        api.reply("system-presence", """{"items":[
            {"mode":"gateway","host":"hidden marker"},{"mode":"cli","reason":"disconnect"},
            {"mode":"node","connected":false},{"mode":"ui","displayName":"hidden marker"},
            {"mode":"hidden marker","id":"hidden marker"},{"mode":"cli","reason":"self"}
        ]}""")
        val page = api.open(DEBUG, InfoTab.Snapshots)
        assertEquals(listOf("health", "status", "system.info", "system-presence"), api.names())
        assertEquals(setOf("probe"), api.params("health").keySetForInfo())
        assertFalse(api.params("health").getBoolean("probe"))
        assertEquals("Needs attention", page.row("Gateway").value)
        assertEquals("Ready", page.row("Status").value)
        assertEquals("v2.3.4", page.row("Version").value)
        assertEquals("3 KiB", page.row("Memory used").value)
        assertEquals(.75f, page.row("Memory used").fraction!!, .00001f)
        assertEquals("25% of one core", page.row("CPU use").value)
        assertEquals("2", page.row("Total").value)
        assertEquals("1", page.row("App").value)
        assertEquals("1", page.row("Other").value)
        assertFalse(page.visibleText().contains("hidden marker"))
        assertFalse(page.visibleText().contains("97421"))
        assertNull(page.excerpt)
    }

    @Test fun catalogsContainCountsWithoutNamesArgumentsOrExecutableTargets() = runBlocking<Unit> {
        val api = InfoFixture("commands.run", "models.set")
        api.reply("models.list", """{"models":[{"id":"hidden marker","reasoning":true},
            {"name":"hidden marker","reasoning":false}]}""")
        api.reply("commands.list", """{"commands":[{"name":"hidden marker","source":"plugin",
            "args":["hidden marker"]},{"source":"hidden marker","usage":"hidden marker"}]}""")
        val page = api.open(DEBUG, InfoTab.Catalog)
        assertEquals(listOf("models.list", "commands.list"), api.names())
        assertFalse(api.params("commands.list").getBoolean("includeArgs"))
        assertEquals("2", page.row("Models").value)
        assertEquals("2", page.row("Commands").value)
        assertEquals("1", page.row("Plugin").value)
        assertEquals("1", page.row("Reasoning supported").value)
        assertTrue(page.rows.none { it.target != null })
        assertFalse(page.visibleText().contains("hidden marker"))
    }

    @Test fun recentSeverityCountsRequireExplicitSelectionAndDiscardEveryLineAndCursor() = runBlocking<Unit> {
        val api = InfoFixture("logs.tail")
        val entries = JSONArray()
            .put("""{"_meta":{"logLevelName":"warn"},"message":"hidden marker"}""")
            .put("[ERROR] hidden marker")
            .put("2026-11-01T00:00:00Z INFO hidden marker")
            .put("\u001b[33mWARN\u001b[0m hidden marker")
            .put(JSONObject("""{"level":"crit","message":"hidden marker"}"""))
            .put("hidden marker DEBUG")
        api.replies["logs.tail"] = fields("lines" to entries, "cursor" to "hidden marker",
            "file" to "hidden marker", "truncated" to true)
        val frame = InfoFrame("Logs", InfoRequest.Root(InfoTab.Logs))
        frame.load(api.reader(DEBUG))
        frame.refresh()
        assertFalse(frame.refreshable)
        assertTrue(api.calls.isEmpty())
        frame.update(frame.options.copy(summarizeLogs = true))
        frame.load(api.reader(DEBUG))
        frame.load(api.reader(DEBUG))
        val page = frame.page!!
        assertEquals(listOf("logs.tail"), api.names())
        val params = api.params("logs.tail")
        assertEquals(setOf("maxBytes", "limit"), params.keySetForInfo())
        assertEquals(500, params.getInt("limit"))
        assertEquals(250000, params.getInt("maxBytes"))
        assertEquals("6", page.stat("Entries counted"))
        assertEquals("2", page.row("Warning").value)
        assertEquals("1", page.row("Error").value)
        assertEquals("1", page.row("Info").value)
        assertEquals("1", page.row("Fatal").value)
        assertEquals("1", page.row("Unclassified").value)
        assertFalse(page.visibleText().contains("hidden marker"))
        assertTrue(page.rows.none { it.target != null })
        assertTrue(page.notices.any { "omitted" in it })
        assertNull(page.excerpt)
    }

    @Test fun logsNeverPageAndCountAtMostOneBoundedSample() = runBlocking<Unit> {
        val api = InfoFixture("logs.tail")
        val lines = JSONArray().put("[fatal] Old")
        repeat(500) { lines.put("[debug] A placeholder") }
        api.replies["logs.tail"] = fields("lines" to lines)
        val options = InfoOptions(summarizeLogs = true)
        val page = api.open(DEBUG, InfoTab.Logs, options)
        assertEquals("500", page.stat("Entries counted"))
        assertEquals("Debug", page.rows.single().title)
        assertEquals(1f, page.rows.single().fraction!!, 0f)
        assertEquals(1, api.calls.size)
        api.replies["logs.tail"] = fields("lines" to JSONArray())
        val empty = api.open(DEBUG, InfoTab.Logs, options)
        assertEquals("0", empty.stat("Entries counted"))
        assertTrue(empty.rows.isEmpty())
        assertEquals(LogLevel.Other, logLevel(null))
        assertEquals(LogLevel.Other, logLevel("traceback hidden marker"))
        assertEquals(LogLevel.Trace, logLevel("""{"level":"trace"}"""))
    }
}
