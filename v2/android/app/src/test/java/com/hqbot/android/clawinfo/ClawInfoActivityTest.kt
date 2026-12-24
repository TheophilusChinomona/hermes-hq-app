package com.hqbot.android.clawinfo

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ClawInfoActivityTest {
    private val now = Instant.parse("2026-11-01T08:15:00Z")
    private val zone = ZoneId.of("America/Chicago")

    @Test fun bucketBoundariesUseCalendarDaysAcrossClockChangesAndBothPartialBuckets() {
        for (period in ActivityPeriod.entries) {
            val edges = activityEdges(period, now, zone)
            assertEquals(period.buckets + 1, edges.size)
            assertTrue(edges.zipWithNext().all { (a, b) -> a < b })
            assertTrue(edges[edges.lastIndex - 1] <= now.toEpochMilli())
            assertTrue(edges.last() > now.toEpochMilli())
        }
        val days = activityEdges(ActivityPeriod.Week, now, zone)
        assertEquals(25L * 3_600_000, days.last() - days[days.lastIndex - 1])
        val summer = activityEdges(ActivityPeriod.Week, Instant.parse("2026-03-08T10:00:00Z"), zone)
        assertEquals(23L * 3_600_000, summer.last() - summer[summer.lastIndex - 1])
    }

    @Test fun selectedBotAndVisibleConversationsOwnCountsRecapsAndDetails() = runBlocking<Unit> {
        val api = InfoFixture("audit.run.inspect", "artifacts.list", "sessions.activitySummary.ensure")
        api.reply("sessions.list", """{"activityPulse":{"sessions":999},"sessions":[
            {"key":"agent:ivy:main","derivedTitle":"Orchard","status":"queued","hasActiveRun":true,
             "lastActivityAt":"2026-10-31T22:00:00Z","lastInteractionAt":"2026-11-01T07:00:00Z",
             "updatedAt":"2026-11-01T08:00:00Z","observerDigest":{"runId":"run-one"},
             "activitySummary":{"summary":"Check the tree count.","canEnsure":true},"lastMessagePreview":"hidden marker"},
            {"key":"agent:ivy:cron:daily","createdVia":"cron","title":"Daily check"},
            {"key":"agent:ivy:notes","title":"Notes","status":"running","lastActivityAt":"2026-11-01T08:00:00Z"},
            {"key":"agent:ivy:notes","title":"Duplicate"},
            {"key":"agent:wren:main","title":"hidden marker"},
            {"key":"agent:ivy:wrong","agentId":"wren","title":"hidden marker"},
            {"key":"agent:ivy:sensitive","private":true,"title":"hidden marker"}]}""")
        val page = api.reader(ACTIVITY).sessionActivity(InfoOptions(involvingMe = true), now, zone)
        val params = api.params("sessions.list")
        assertEquals("ivy", params.getString("agentId"))
        assertEquals("all", params.getString("archived"))
        assertTrue(params.getBoolean("involvingMe"))
        assertTrue(params.getBoolean("includeDerivedTitles"))
        assertFalse(params.has("includeLastMessage"))
        assertEquals(10080, params.getInt("activeMinutes"))
        assertEquals(9, params.getJSONArray("activityPulseBoundaries").length())
        assertEquals("2", page.stat("Sessions"))
        assertEquals("1", page.stat("Queued"))
        assertEquals("1", page.stat("Running"))
        assertEquals(2L, page.series!!.points.sumOf { it.value })
        assertEquals("Notes", page.rows.first().title)
        val detail = page.row("Orchard").local()
        assertTrue(detail.visibleText().contains("Check the tree count."))
        assertTrue(detail.row("Inspect run").target is InfoRequest.Run)
        assertTrue(detail.row("Artifacts").target is InfoRequest.Files)
        assertFalse(page.visibleText().contains("hidden marker"))
        assertFalse(page.visibleText().contains("agent:"))
        assertFalse(page.visibleText().contains("Daily check"))
        assertEquals(listOf("sessions.list"), api.names())
        val all = api.reader(ACTIVITY).sessionActivity(InfoOptions(background = true,
            period = ActivityPeriod.All), now, zone)
        assertEquals("3", all.stat("Sessions"))
        assertFalse(api.params("sessions.list").has("activeMinutes"))
        assertFalse(api.params("sessions.list").getBoolean("excludeSubagents"))
        assertTrue(all.rows.any { it.title == "Daily check" })
    }

    @Test fun activityTimePrefersConversationActivityAndBackgroundClassificationIsExplicit() {
        val row = fields("lastActivityAt" to 1_733_200_000, "lastInteractionAt" to 1_733_300_000_000L,
            "updatedAt" to 1_733_500_000_000L)
        assertEquals(1_733_300_000_000L, activityTime(row))
        assertTrue(backgroundSession(row, "agent:ivy:subagent:notes"))
        assertTrue(backgroundSession(fields("source" to "scheduled"), "agent:ivy:news"))
        assertTrue(backgroundSession(fields("hasAutomation" to true), "agent:ivy:news"))
        assertFalse(backgroundSession(row, "agent:ivy:news"))
        assertEquals("Queued", activityStatus(fields("hasActiveRun" to true, "status" to "queued")))
    }

    @Test fun auditFallbackUsesOnlyAllowedMethodsOmitsUnsupportedFiltersAndDoesNotReplayDenials() = runBlocking<Unit> {
        val api = InfoFixture("audit.activity.list", "audit.list", "audit.run.inspect")
        api.respond = { method, _ ->
            when (method) {
                "audit.activity.list" -> JSONObject("""{"error":{"code":"UNKNOWN_METHOD"}}""")
                "audit.list" -> JSONObject("""{"items":[
                    {"kind":"message","agentId":"ivy","eventId":"ev1","outcome":"succeeded",
                     "actor":{"id":"hidden marker"},"runId":"seed","action":"hidden marker","durationMs":450},
                    {"kind":"message","eventId":"ev1","status":"succeeded"},
                    {"kind":"agent_run","status":"succeeded"},{"agentId":"wren","kind":"message","status":"succeeded"}
                    ],"nextCursor":"older"}""")
                else -> throw AssertionError("Unexpected method")
            }
        }
        val options = InfoOptions(auditKind = AuditKind.Message, auditStatus = AuditStatus.Succeeded)
        val page = api.open(ACTIVITY, InfoTab.Audit, options)
        assertEquals(1, page.rows.count { it.title == "Message" })
        assertEquals("message", api.params("audit.activity.list").getString("kind"))
        assertFalse(api.params("audit.list").has("kind"))
        assertEquals("succeeded", api.params("audit.list").getString("status"))
        assertFalse(page.visibleText().contains("hidden marker"))
        assertTrue(page.row("Message").local().row("Inspect run").target is InfoRequest.Run)
        val next = api.reader(ACTIVITY).load(page.row("Earlier events").target!!)
        assertEquals("older", api.params("audit.list").getString("cursor"))
        assertTrue(next.rows.none { it.title == "Earlier events" })
        api.calls.clear()
        api.respond = { _, _ -> JSONObject("""{"error":{"code":"FORBIDDEN"}}""") }
        expectInfo(InfoProblem.Access) { api.open(ACTIVITY, InfoTab.Audit) }
        assertEquals(listOf("audit.activity.list"), api.names())
    }

    @Test fun runInspectionRetainsOnlyCountsAndIndependentCursors() = runBlocking<Unit> {
        val api = InfoFixture("sessions.list")
        api.reply("audit.run.inspect", """{"run":{"runId":"seed","status":"succeeded","agentId":"ivy"},
            "identity":{"context":{"invoker":"hidden marker"}},"executions":[{"status":"started"}],
            "decisionDisplays":[{"outcome":"approved","evidence":"hidden marker","summary":"hidden marker"}],
            "nextDecisionCursor":"d2","nextExecutionCursor":"x2"}""")
        val page = api.reader(ACTIVITY).load(InfoRequest.Run("seed"))
        assertEquals("1", page.row("Allowed").value)
        assertFalse(page.visibleText().contains("hidden marker"))
        api.reader(ACTIVITY).load(page.row("More decisions").target!!)
        val request = api.params("audit.run.inspect")
        assertEquals(setOf("decisionCursor", "decisionLimit", "executionLimit", "runId"), request.keySetForInfo())
        assertEquals("d2", request.getString("decisionCursor"))
        api.reply("audit.run.inspect", """{"run":{"runId":"other","status":"failed"}}""")
        expectInfo(InfoProblem.Access) { api.reader(ACTIVITY).load(InfoRequest.Run("seed")) }
    }

    @Test fun artifactsNeverDownloadAndPicturePaginationRequiresAScopedSession() = runBlocking<Unit> {
        val api = InfoFixture("sessions.list", "artifacts.download")
        api.reply("artifacts.list", """{"artifacts":[{"type":"image","sizeBytes":2048,
            "sessionKey":"agent:ivy:main","download":{"url":"hidden marker"}},
            {"type":"image","sessionKey":"agent:ivy:other","title":"hidden marker"}],"nextCursor":"more"}""")
        expectInfo(InfoProblem.Access) { api.reader(ACTIVITY).load(InfoRequest.Files("agent:wren:main")) }
        assertTrue(api.calls.isEmpty())
        val images = api.reader(ACTIVITY).load(InfoRequest.Files("agent:ivy:main", images = true))
        assertTrue(images.visibleText().contains("2 KiB"))
        assertFalse(images.visibleText().contains("hidden marker"))
        api.reader(ACTIVITY).load(images.row("Older pictures").target!!)
        val params = api.params("artifacts.list")
        assertEquals("more", params.getString("cursor"))
        assertEquals(4, params.getInt("limit"))
        assertEquals("image", params.getString("type"))
        api.reader(ACTIVITY).load(InfoRequest.Files("agent:ivy:main"))
        assertEquals(setOf("sessionKey", "agentId"), api.params("artifacts.list").keySetForInfo())
        assertTrue(api.names().all { it == "artifacts.list" })
    }

    @Test fun suggestedTasksHaveNoRunDismissOrDraftAction() = runBlocking<Unit> {
        val api = InfoFixture("taskSuggestions.accept", "taskSuggestions.dismiss")
        api.reply("taskSuggestions.list", """{"suggestions":[{"title":"Check the orchard","agentId":"ivy",
            "tldr":"Review the tree count.","cwd":"hidden marker","prompt":"hidden marker"},
            {"agentId":"wren","title":"hidden marker"}]}""")
        val page = api.open(ACTIVITY, InfoTab.Suggestions)
        assertEquals("Check the orchard", page.rows.single().title)
        val detail = page.rows.single().local()
        assertNull(detail.excerpt)
        assertTrue(detail.rows.none { it.target != null })
        assertFalse(page.visibleText().contains("hidden marker"))
        assertEquals(listOf("taskSuggestions.list"), api.names())
    }

    @Test fun providerWindowsOmitExpiredAndUnknownReadingsAndSeparateLogins() {
        val raw = JSONObject("""{"providers":[
            {"provider":"orchard","plan":"Plus","accountId":"hidden marker","windows":[
                {"label":"5h","usedPercent":0,"resetAt":1800000000},
                {"label":"Expired","usedPercent":20,"resetAt":1000000000},
                {"label":"Missing"},{"label":"Invalid","usedPercent":"12"}]},
            {"provider":"orchard","error":"hidden marker","windows":[{"label":"Week","usedPercent":70}]}
        ],"refreshing":true}""")
        val report = providerReport(raw, now.toEpochMilli())
        assertEquals(listOf("orchard · Login 1", "orchard · Login 2"), report.groups.map { it.title })
        val page = InfoPage(groups = report.groups, notices = report.notices)
        assertEquals("100% left", page.row("5h").value)
        assertEquals(1_800_000_000_000L, page.row("5h").expires)
        assertEquals("30% left", page.row("Week").value)
        assertFalse(page.visibleText().contains("hidden marker"))
        assertTrue(page.notices.any { "updating" in it })
        assertTrue(page.rows.none { it.title in setOf("Missing", "Expired", "Invalid") })
        val later = page.filtered("", null, now = 1_800_000_000_001L)
        assertTrue(later.flatMap { it.rows }.none { it.title == "5h" })
    }

    @Test fun anonymousAllowancesUseOnlyTheServiceSlugEvenWhenADisplayNameIsPresent() = runBlocking<Unit> {
        val api = InfoFixture()
        api.reply("usage.status", """{"providers":[
            {"displayName":"Hidden Name","windows":[{"label":"Week","usedPercent":99.999}]},
            {"provider":"garden","displayName":"Hidden Name","windows":[{"label":"Day","usedPercent":110}]}
        ]}""")
        val page = api.open(ACTIVITY, InfoTab.Usage)
        assertEquals(listOf("usage.status"), api.names())
        assertEquals(0, api.params("usage.status").length())
        assertEquals(listOf("Provider", "garden"), page.groups.map { it.title })
        assertFalse(page.visibleText().contains("Hidden Name"))
        assertEquals("<0.01% left", page.row("Week").value)
        assertEquals("0% left", page.row("Day").value)
        assertTrue(page.rows.all { it.target == null })
        val other = InfoFixture()
        other.reply("sessions.usage", """{"agentScope":"all","totals":{"totalTokens":14}}""")
        expectInfo(InfoProblem.Access) { other.open(ACTIVITY, InfoTab.Usage) }
    }

    @Test fun dailyAndCostReportsMergeByDayModelAndBotWithoutDoubleCounting() = runBlocking<Unit> {
        val api = InfoFixture()
        api.reply("sessions.usage", """{"agentId":"ivy","aggregates":{"daily":[
            {"date":"2026-10-31","messages":6},{"date":"2026-11-01","messages":1,"tokens":15}],
            "sessionCount":3,"modelDaily":[{"model":"writer","tokens":30},{"model":"writer","tokens":6,"cost":0.25}],
            "tools":{"tools":[{"name":"Proofreader","count":3}]}}}""")
        api.reply("usage.cost", """{"totals":{"input":20,"output":10,"cacheRead":5,"cacheWrite":1,"totalCost":0.25},
            "daily":[{"date":"2026-10-31","input":20,"output":10,"cacheRead":5,"cacheWrite":1},
            {"date":"2026-11-01","tokens":15}]}""")
        val page = api.reader(ACTIVITY).usageReport(InfoOptions(), now, zone)
        val request = api.params("sessions.usage")
        assertEquals("ivy", request.getString("agentId"))
        assertEquals(1000, request.getInt("limit"))
        assertEquals("30d", request.getString("range"))
        assertEquals("specific", request.getString("mode"))
        assertEquals(zone.id, request.getString("timeZone"))
        assertEquals(30, api.params("usage.cost").getInt("days"))
        assertEquals("ivy", api.params("usage.cost").getString("agentId"))
        assertEquals("36", page.stat("Tokens"))
        assertEquals("$0.25", page.stat("Estimated cost"))
        assertEquals("7", page.stat("Messages"))
        assertEquals("3", page.stat("Sessions"))
        assertEquals(listOf(36L, 15L), page.series!!.points.map { it.value })
        assertTrue(page.row("By model").local().row("writer").detail!!.contains("36 tokens"))
        assertEquals("3 calls", page.row("By tool").local().row("Proofreader").value)
        assertEquals("2 days", page.row("Daily usage").value)
    }

    @Test fun reportsUseExplicitCalendarDatesAndNeverCombineScopeOrTimezoneModes() = runBlocking<Unit> {
        val options = InfoOptions(report = ReportPeriod.Custom, utc = true,
            start = LocalDate.parse("2026-10-15"), end = LocalDate.parse("2026-11-01"))
        val custom = usageParams("ivy", options, now, zone)
        assertEquals(setOf("limit", "agentId", "mode", "startDate", "endDate"), custom.keySetForInfo())
        assertEquals("utc", custom.getString("mode"))
        assertEquals("2026-10-15", custom.getString("startDate"))
        val today = usageParams("ivy", InfoOptions(report = ReportPeriod.Today),
            Instant.parse("2026-11-01T00:30:00Z"), zone)
        assertEquals("2026-10-31", today.getString("startDate"))
        assertEquals(today.getString("startDate"), today.getString("endDate"))
        expectInfo(InfoProblem.Params) { usageParams("ivy", options.copy(end = options.start!!.minusDays(1)),
            now, ZoneOffset.UTC) }
        val api = InfoFixture("usage.cost")
        api.reply("sessions.usage", """{"totals":{"totalTokens":4}}""")
        api.reader(ACTIVITY).usageReport(options, now, zone)
        assertEquals(listOf("sessions.usage"), api.names())
    }

    @Test fun usageTotalsFallBackOnlyToCompleteMatchingSessionMetrics() = runBlocking<Unit> {
        val api = InfoFixture()
        api.reply("sessions.usage", """{"sessions":[
            {"key":"agent:ivy:first","usage":{"input":2,"output":3,"totalCost":0.03,"messageCounts":{"total":4}}},
            {"key":"agent:ivy:second","usage":{"totalTokens":6,"messageCounts":{"total":1}}}]}""")
        val page = api.open(ACTIVITY, InfoTab.Usage)
        assertEquals("11", page.stat("Tokens"))
        assertEquals("5", page.stat("Messages"))
        assertNull(page.stat("Estimated cost"))
        assertTrue(page.rows.none { it.title == "Input" || it.title == "Output" })
        val source = api.replies.getValue("sessions.usage")
        source.put("sessionsLimitReached", true)
        assertNull(api.open(ACTIVITY, InfoTab.Usage).stat("Tokens"))
        source.put("sessionsLimitReached", false)
        source.put("aggregates", fields("sessionCount" to 4))
        assertNull(api.open(ACTIVITY, InfoTab.Usage).stat("Tokens"))
        source.put("totals", fields("agentId" to "wren", "totalTokens" to 20))
        expectInfo(InfoProblem.Access) { api.open(ACTIVITY, InfoTab.Usage) }
        val costs = InfoFixture()
        costs.reply("usage.cost", """{"totals":{"agentId":"wren","totalCost":0.02}}""")
        expectInfo(InfoProblem.Access) { costs.open(ACTIVITY, InfoTab.Usage) }
    }

    @Test fun computingSessionsDoNotInventZerosAndLimitedReportsCanStillLoad() = runBlocking<Unit> {
        val api = InfoFixture()
        api.reply("sessions.usage", """{"cacheStatus":{"status":"warming","message":"hidden marker"},
            "sessions":[{"key":"agent:ivy:main","computing":true,"usage":null},
            {"key":"agent:wren:main","label":"hidden marker","usage":{"totalTokens":400}}]}""")
        val page = api.open(ACTIVITY, InfoTab.Usage)
        assertNull(page.stat("Tokens"))
        assertNull(page.stat("Estimated cost"))
        assertEquals("1", page.stat("Sessions"))
        assertTrue(page.notices.any { it.contains("calculated") })
        assertFalse(page.visibleText().contains("hidden marker"))
        assertEquals("Calculating", page.row("Sessions").local().rows.single().value)
        val other = InfoFixture()
        other.reply("usage.cost", """{"agentId":"ivy","totals":{"totalCost":0.0}}""")
        assertEquals("$0.00", other.open(ACTIVITY, InfoTab.Usage).stat("Estimated cost"))
        assertEquals(listOf("usage.cost"), other.names())
        val mismatched = InfoFixture()
        mismatched.replies["sessions.usage"] = fields("agentId" to "wren", "sessions" to JSONArray())
        mismatched.methods += "sessions.usage"
        expectInfo(InfoProblem.Access) { mismatched.open(ACTIVITY, InfoTab.Usage) }
    }
}
