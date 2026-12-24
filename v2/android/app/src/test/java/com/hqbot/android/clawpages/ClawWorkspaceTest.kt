package com.hqbot.android.clawpages

import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Pure fake transport. No Android runtime, saved account, test device or live gateway. */
internal class FictionalGateway(vararg methods: String) {
    val allowed = methods.toMutableSet()
    val calls = mutableListOf<Pair<String, JSONObject>>()
    val replies = mutableMapOf<String, JSONObject>()
    var current = true
    var onCall: ((String, JSONObject) -> JSONObject)? = null
    fun reader(profile: String = "otto"): ClawReader = ClawReader(profile, allowed::contains, { current }) { method, p ->
        calls.add(method to p)
        onCall?.invoke(method, p) ?: replies[method] ?: error("Missing fictional response")
    }
    suspend fun open(route: String): ClawPage = reader().load(workspaceRoot("openclaw:$route"))
    suspend fun open(link: ClawLink): ClawPage = reader().load(link)
    suspend fun tab(page: ClawPage, title: String): ClawPage = open(page.tabs.single { it.title == title })
    fun names(): List<String> = calls.map { it.first }
    fun reply(method: String, json: String) {
        allowed.add(method)
        replies[method] = JSONObject(json)
    }
}

internal fun ClawPage.lines(): List<ClawRow> = blocks.filterIsInstance<ClawGroup>().flatMap { it.rows }
internal fun ClawPage.line(name: String): ClawRow = lines().first { it.label == name }
internal fun ClawPage.metrics(): List<ClawStat> = blocks.filterIsInstance<ClawStats>().flatMap { it.items }

internal suspend inline fun <reified T : Throwable> expectFailure(block: () -> Unit) {
    try {
        block()
    } catch (e: Throwable) {
        if (e is T) return
        throw e
    }
    fail("Expected " + T::class.java.simpleName)
}

class ClawWorkspaceTest {
    @Test fun routesUseTheNativeDestinationsAndNeverGrantAccess() = runBlocking<Unit> {
        assertEquals(workspaceTitles.keys, workspaceMethods.keys)
        assertEquals(18, workspaceMethods.size)
        assertEquals(setOf("openclaw:profile", "openclaw:search", "openclaw:voice", "openclaw:skill-workshop",
            "openclaw:mcp", "openclaw:labs", "openclaw:about"), workspaceSettings)
        val mock = FictionalGateway()
        for ((route, methods) in workspaceMethods) {
            assertTrue(route.startsWith("openclaw:"))
            assertTrue(methods.all { it in workspaceScopes })
            assertFalse(workspaceAvailable(route) { false })
            expectFailure<AccessUnavailable> { mock.reader().load(workspaceRoot(route)) }
        }
        assertFalse(workspaceAvailable("openclaw:dashboards") { it == "board.get" })
        assertTrue(workspaceAvailable("openclaw:dashboards") { it in setOf("board.get", "sessions.list") })
        assertTrue(workspaceAvailable("openclaw:meetings") { it == "logbook.days" })
        assertFalse(workspaceAvailable("openclaw:debug") { true })
        assertTrue(mock.calls.isEmpty())
        assertEquals("operator.admin", workspaceScopes["terminal.list"])
        assertEquals("operator.admin", workspaceScopes["migrations.memory.plan"])
        assertEquals("operator.questions", workspaceScopes["question.resolve"])
        assertEquals("operator.talk", workspaceScopes["talk.voice.get"])
        assertEquals("operator.sessions.read", workspaceScopes["sessions.list"])
        assertFalse(workspaceScopes.keys.any { method ->
            method in setOf("config.patch", "openclaw.chat", "approval.resolve", "browser.request",
                "terminal.attach", "terminal.input", "update.run", "migrations.memory.apply", "chat.send")
        })
    }

    @Test fun allowlistAndScopeChangesApplyToInflightReads() = runBlocking<Unit> {
        val mock = FictionalGateway("status", "question.resolve", "config.patch")
        expectFailure<AccessUnavailable> { mock.reader().read("config.patch") }
        expectFailure<AccessUnavailable> { mock.reader().read("question.resolve") }
        assertTrue(mock.calls.isEmpty())
        mock.onCall = { _, _ -> mock.current = false; JSONObject() }
        expectFailure<AccessUnavailable> { mock.reader().read("status") }
        mock.current = true
        mock.onCall = { method, _ -> mock.allowed.remove(method); JSONObject() }
        expectFailure<AccessUnavailable> { mock.reader().read("status") }
        mock.allowed.add("status")
        mock.onCall = { _, _ -> throw CancellationException() }
        expectFailure<CancellationException> { mock.reader().optional("status") }
    }

    @Test fun sensitivePayloadsAndConflictingBotIdentifiersAreWithheld() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("openclaw.chat.history", """{"sensitive":true,"turns":[]}""")
        val root = gateway.open("custodian")
        expectFailure<IncompletePage> { gateway.tab(root, "Saved history") }
        val a = JSONObject("""{"agentId":"otto","effectiveAgentId":"wren"}""")
        val b = JSONObject("""{"agentId":"otto","sessionKey":"agent:wren:demo"}""")
        assertFalse(a.matchesProfile("otto"))
        assertFalse(b.matchesProfile("otto"))
        val record = JSONObject("""{"label":"Omit","isSecret":true}""")
        assertNull(record.text("label"))
    }

    @Test fun optionalFailuresArePartialAndAllFailuresOfferRetry() = runBlocking<Unit> {
        val mock = FictionalGateway("users.self", "users.prefs.get")
        expectFailure<IncompletePage> { mock.open("profile") }
        mock.reply("users.self", """{"profile":{"displayName":"Demo","role":"member"}}""")
        val page = mock.open("profile")
        assertTrue(page.partial)
        assertEquals("Demo", page.line("Display name").detail)
        mock.allowed.remove("users.prefs.get")
        assertFalse(mock.open("profile").partial)
    }

    @Test fun galleryScopesSearchAndReportBlocksWithoutGrantOrLiveContent() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("sessions.list", """{"sessions":[
            {"key":"agent:otto:demo","hasBoard":true,"derivedTitle":"Review","createdActor":{"label":"Ivy"}},
            {"key":"agent:otto:demo","label":"Duplicate"},
            {"key":"agent:wren:other","label":"Other profile"},
            {"key":"agent:otto:none","hasBoard":false}],"nextOffset":4,"hasMore":true}""")
        gateway.reply("board.get", """{"sessionKey":"demo","tabs":[
            {"tabId":"history","title":"History","position":2},{"tabId":"overview","title":"Overview","position":1}],
            "widgets":[
            {"name":"restricted","grantState":"pending","tabId":"overview","props":{"blocks":[{"type":"text","text":"hidden-body"}]}},
            {"name":"checks","pluginKind":"session:report","tabId":"overview","props":{"blocks":[
              {"type":"metrics","items":[{"label":"Checks","value":3},{"label":"Issues","value":"One"}]},
              {"type":"chart","style":"line","points":[{"label":"A","value":-1},{"label":"A","value":3}]}]}},
            {"name":"log","tabId":"history","pluginKind":"session:report","props":{"blocks":[
              {"type":"table","columns":["Check","State"],"rows":[["Build"],["Review","Done","ignored"]]}]}}
        ]}""")
        gateway.reply("progressCard.get", """{"card":{"sessionKey":"agent:otto:demo",
            "steps":[{"step":"Build","status":"completed"}]}}""")
        val gallery = gateway.open("dashboards")
        assertEquals(listOf("sessions.list"), gateway.names())
        val params = gateway.calls.single().second
        assertTrue(params.getBoolean("hasBoard"))
        assertEquals("all", params.getString("archived"))
        assertEquals("compact", params.getString("rowMode"))
        assertEquals(50, params.getInt("limit"))
        val row = gallery.lines().single()
        assertEquals("Review", row.label)
        assertEquals("Ivy", row.tag)
        val preview = gateway.open(requireNotNull(row.preview))
        assertEquals(listOf("3", "One"), preview.metrics().map { it.value })
        assertEquals(listOf("sessions.list", "board.get"), gateway.names())
        assertEquals("otto", gateway.calls.last().second.getString("agentId"))
        val board = gateway.open(requireNotNull(row.next))
        assertEquals(listOf("Overview", "History"), board.tabs.map { it.title })
        val overview = gateway.tab(board, "Overview")
        assertFalse(overview.blocks.toString().contains("hidden-body"))
        assertEquals("Completed", overview.line("Build").badge)
        val chart = overview.blocks.filterIsInstance<ClawChart>().single()
        assertTrue(chart.line)
        assertEquals(listOf(-1.0, 3.0), chart.points.map { it.value })
        val table = gateway.tab(board, "History").blocks.filterIsInstance<ClawTable>().single()
        assertEquals(listOf(listOf("Build", ""), listOf("Review", "Done")), table.rows)
        gateway.open(gallery.blocks.filterIsInstance<ClawNext>().single().destination)
        assertEquals(4, gateway.calls.last().second.getInt("offset"))
        gateway.reply("board.get", """{"sessionKey":"agent:wren:demo","widgets":[]}""")
        expectFailure<IncompletePage> { gateway.open(requireNotNull(row.next)) }
    }

    @Test fun reportLimitsAndRedactionOnlyProjectScalarFields() {
        assertNull(reportBlock(JSONObject("""{"type":"table","columns":[],"rows":[[]]}""")))
        assertNull(reportBlock(JSONObject("""{"type":"metric","label":"Count","value":{"body":"omitted"}}""")))
        val points = JSONArray()
        repeat(80) { points.put(JSONObject().put("label", "Round").put("value", it)) }
        val result = reportBlock(JSONObject().put("type", "chart").put("points", points)) as ClawChart
        assertEquals(40, result.points.size)
        assertFalse(display("See https://example.com/private?ticket=omitted").orEmpty().contains("omitted"))
        assertFalse(display("Authorization: omitted").orEmpty().contains("omitted"))
        assertNull(display("""{"not":"a label"}"""))
        assertEquals("Input tokens", display("Input tokens"))
        assertNull(JSONObject("""{"nextOffset":0,"hasMore":true}""").nextOffset(0, 4))
        assertNull(JSONObject("""{"nextOffset":40,"hasMore":true}""").nextOffset(10, 0))
        assertNull(JSONObject("""{"nextOffset":20,"hasMore":false}""").nextOffset(0, 20))
    }

    @Test fun transcriptReaderAndSearchUseSelectorsAndBoundedPages() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("transcripts.status", """{"providers":[{"providerId":"audio","name":"Audio"}],"active":[]}""")
        gateway.reply("transcripts.list", """{"sessions":[{"selector":"demo","title":"Review","hasSummary":true}],
            "nextCursor":"page-two"}""")
        gateway.reply("transcripts.get", """{"selector":"demo","summary":{"markdown":"Summary","decisions":["Ship"],
            "actionItems":["Review notes"]},"utterances":[{"sequence":1,"speakerLabel":"Wren","text":"All set."},
            {"sequence":1,"speakerLabel":"Wren","text":"Duplicate"}],"nextCursor":"part-two"}""")
        val root = gateway.open("meetings")
        assertEquals(listOf("Meetings"), root.tabs.map { it.title })
        val list = gateway.tab(root, "Meetings")
        val search = requireNotNull(list.form).open("review", LocalDate.parse("2026-01-01"), null, "audio")
        val filtered = gateway.open(search)
        val params = gateway.calls.last().second
        assertEquals(40, params.getInt("limit"))
        assertEquals("otto", params.getString("agentId"))
        assertEquals("audio", params.getString("providerId"))
        assertEquals("2026-01-01T00:00:00.000Z", params.getString("startedAfter"))
        gateway.open(filtered.blocks.filterIsInstance<ClawNext>().single().destination)
        assertEquals("page-two", gateway.calls.last().second.getString("cursor"))
        val opened = gateway.open(requireNotNull(filtered.line("Review").next))
        val request = gateway.calls.last().second
        assertTrue(request.getBoolean("includeUtterances"))
        assertEquals(100, request.getInt("limit"))
        assertEquals("demo", request.getString("selector"))
        assertEquals("Review notes", gateway.tab(opened, "Summary").line("Review notes").label)
        val transcript = gateway.tab(opened, "Transcript")
        assertEquals("All set.", transcript.lines().single().detail)
        gateway.open(transcript.blocks.filterIsInstance<ClawNext>().single().destination)
        assertEquals("part-two", gateway.calls.last().second.getString("cursor"))
        gateway.reply("transcripts.get", """{"selector":"other","utterances":[]}""")
        expectFailure<IncompletePage> { gateway.open(requireNotNull(filtered.line("Review").next)) }
    }

    @Test fun logbookAndCustodianOnlyReadDocumentedSummaries() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("logbook.days", """{"days":["2026-04-10",{"day":"bad date"}]}""")
        gateway.reply("logbook.timeline", """{"day":"2026-04-10","cards":[{"id":1,"title":"Planning",
            "category":"Review","summary":"Looked at notes."}]}""")
        val days = gateway.tab(gateway.open("meetings"), "Logbook")
        val page = gateway.open(requireNotNull(days.lines().single().next))
        assertEquals("Planning", page.lines().single().label)
        assertEquals("2026-04-10", gateway.calls.last().second.getString("day"))
        gateway.reply("openclaw.chat.history", """{"turns":[{"role":"user","text":"Check status"},
            {"role":"assistant","text":"Omit me","sensitive":true},{"role":"system","text":"Internal"}]}""")
        gateway.reply("openclaw.changes.list", """{"entries":[{"id":"1","summary":"New provider"}]}""")
        val custodian = gateway.open("custodian")
        val history = gateway.tab(custodian, "Saved history")
        assertEquals("Check status", history.blocks.filterIsInstance<ClawTurn>().single().text)
        assertEquals(60, gateway.calls.last().second.getInt("limit"))
        assertEquals("New provider", gateway.tab(custodian, "Changes").lines().single().label)
        assertFalse(gateway.names().contains("openclaw.chat"))
    }
}
