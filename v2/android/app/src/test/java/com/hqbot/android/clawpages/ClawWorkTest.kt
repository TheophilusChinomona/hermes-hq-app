package com.hqbot.android.clawpages

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ClawWorkTest {
    @Test fun systemsShowValidCapacityAndFallbackOnlyForMissingStorage() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("system.info", """{"machineName":"Demo host","memoryTotalBytes":1024,"memoryFreeBytes":256,
            "disks":[{"totalBytes":400,"availableBytes":200}],"loadAverage":[0.1,0.2,0.3]}""")
        gateway.reply("node.list", """{"nodes":[{"displayName":"Demo tablet","connected":true,
            "hostStats":{"memTotal":800,"memFree":200}}]}""")
        gateway.reply("environments.list", """{"environments":[{"type":"worker","displayName":"Review",
            "status":"ready","worker":{"attachedSessionIds":["not-displayed"]}}]}""")
        gateway.reply("backup.status", """{"targets":[{"kind":"archive","target":"not-displayed",
            "latest":{"status":"ok","location":{"storedBytes":1024}}}],"locations":[]}""")
        gateway.reply("storage.locations.list", """{"locations":[{"name":"Archive","encrypted":true}]}""")
        gateway.reply("worktrees.list", """{"worktrees":[{"name":"Docs","branch":"docs","dirty":true}]}""")
        val root = gateway.open("systems")
        val machines = gateway.tab(root, "Machines")
        assertEquals(.75f, requireNotNull(machines.line("Memory").fraction), 0.0001f)
        assertEquals("50%", machines.line("Disk 1").badge)
        assertEquals("Online", machines.line("Demo tablet").badge)
        assertTrue(machines.line("Review").detail.orEmpty().contains("1 session"))
        assertFalse(machines.blocks.toString().contains("not-displayed"))
        assertNull(usageRow("Memory", 10, 20))
        assertNull(usageRow("Memory", -10, 1))
        val storage = gateway.tab(root, "Backups & storage")
        assertEquals("OK", storage.line("Archive backup").badge)
        assertEquals("Archive", storage.line("Archive").label)
        assertFalse(storage.blocks.toString().contains("not-displayed"))
        gateway.reply("backup.status", """{"locations":[{"name":"On this gateway"}]}""")
        gateway.tab(root, "Backups & storage")
        assertEquals(1, gateway.names().count { it == "storage.locations.list" })
        val worktrees = gateway.tab(root, "Worktrees")
        assertEquals("Yes", gateway.open(requireNotNull(worktrees.line("Docs").next)).line("Uncommitted changes").detail)
    }

    @Test fun liveAndPortalPagesNeverRetainAccessLinksOrTerminalInput() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("portal.list", """{"portals":[{"id":"1","title":"Preview","port":8080,
            "url":"https://example.com/hidden","targetUrl":"https://example.com/hidden","status":"open"},
            {"title":"Other","agentId":"wren"}]}""")
        val listing = gateway.open("portals")
        val portal = gateway.open(requireNotNull(listing.lines().single().next))
        assertEquals("8080", portal.line("Port").detail)
        assertFalse(portal.blocks.toString().contains("example.com"))
        gateway.reply("terminal.list", """{"sessions":[{"sessionId":"one","title":"not-displayed",
            "shell":"not-displayed","cwd":"not-displayed","exited":true}]}""")
        gateway.reply("computer.status", """{"available":true,"display":{"width":800,"height":600}}""")
        val live = gateway.open("live")
        val sessions = gateway.tab(live, "Terminal")
        assertFalse(sessions.blocks.toString().contains("not-displayed"))
        assertEquals("Ended", sessions.lines().single().badge)
        assertEquals("800 × 600", gateway.tab(live, "Desktop").line("Display").detail)
        assertEquals(listOf("portal.list", "terminal.list", "computer.status"), gateway.names())
    }

    @Test fun workboardOnlyJumpsToOneUnambiguousAgentAndLinkedSession() {
        val key = "agent:otto:gallery"
        val ids = objForLink(key)
        assertEquals(ClawConversation("otto", key), workSession(ids))
        assertEquals(ClawConversation("otto", key), workSession(JSONObject().put("execution", ids)))
        assertEquals(ClawConversation("otto", key), workSession(JSONObject().put("metadata", ids)))
        assertEquals(ClawConversation("otto", key), workSession(JSONObject().put("key", key), tile = true))
        assertNull(workSession(JSONObject().put("key", key)))
        assertNull(workSession(objForLink(key).put("metadata", objForLink("agent:wren:other"))))
        assertNull(workSession(objForLink(key).put("agentId", "wren")))
        assertNull(workSession(objForLink(key).put("sensitive", true)))
        assertNull(workSession(objForLink("agent:otto:")))
        assertNull(workSession(objForLink("gallery")))
        assertNull(workSession(objForLink("agent:otto:report\nother")))
    }

    private fun objForLink(key: String) = JSONObject().put("sessionKey", key)

    @Test fun boardProjectsTheRightHistoryWithoutRevealingWorkerLogs() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("workboard.cards.list", """{"boards":[{"id":"team","name":"Team","archived":3},
            {"id":"chats","name":"Chats","kind":"sessions"}],
            "cards":[{"id":"a","boardId":"unused","title":"Review notes","status":"review","labels":["draft"],
              "agentId":"wren","metadata":{"automation":{"boardId":"team"},"comments":[{"author":"Ivy","body":"Ready"}],
              "attempts":[{"status":"done"}],"workerLogs":[{"message":"not-displayed"}]},
              "events":[{"kind":"moved","toStatus":"review"}]},
            {"id":"b","boardId":"team","title":"Archived","metadata":{"archivedAt":42}}]}""")
        gateway.reply("workboard.sessionsBoard.read", """{"board":{"id":"chats"},"columns":[{"id":"active","label":"Active"}],
            "sessions":[{"key":"agent:otto:demo","columnId":"active","label":"Planning"}]}""")
        val root = gateway.open("workboard")
        val team = gateway.tab(root, "Team")
        assertEquals("Review notes", team.lines().single().label)
        assertEquals(1, visibleBlocks(team, "wren", "Review", false).size)
        assertTrue(visibleBlocks(team, "missing", null, false).isEmpty())
        val detail = gateway.open(requireNotNull(team.line("Review notes").next))
        assertEquals(listOf("Overview", "Activity", "Session", "Details"), detail.tabs.map { it.title })
        assertEquals("Ready", gateway.tab(detail, "Overview").line("Ivy").detail)
        assertEquals("Done", gateway.tab(detail, "Session").line("Attempt 1").badge)
        assertEquals("Moved to Review", gateway.tab(detail, "Activity").line("Moved to Review").label)
        detail.tabs.forEach { assertFalse(gateway.open(it).blocks.toString().contains("not-displayed")) }
        assertEquals("Archived", gateway.open(team.blocks.filterIsInstance<ClawNext>().single().destination).lines().single().label)
        assertEquals("Planning", gateway.tab(root, "Chats").lines().single().label)
        val params = gateway.calls.last().second
        assertEquals("chats", params.getString("boardId"))
        assertEquals(1, params.getJSONObject("view").length())
        assertTrue(params.getJSONObject("view").getBoolean("includePeople"))
    }

    @Test fun jobDetailsAndHistoryStayWithTheSelectedJob() = runBlocking<Unit> {
        val gateway = FictionalGateway()
        gateway.reply("cron.list", """{"jobs":[{"id":"a","displayName":"Brief","agentId":"otto",
            "schedule":{"kind":"every","everyMs":7200000},"state":{"lastRunStatus":"error"}},
            {"id":"b","agentId":"wren","name":"Other job"}],"hasMore":true,"nextOffset":2}""")
        gateway.reply("cron.get", """{"job":{"id":"a","enabled":true,"schedule":{"kind":"on-exit","command":"not-displayed"},
            "delivery":{"mode":"announce","to":"not-displayed"},"payload":{"message":"not-displayed"}}}""")
        gateway.reply("cron.runs", """{"entries":[{"jobId":"a","status":"ok","summary":"Sent the brief",
            "usage":{"total_tokens":15}},{"jobId":"b","summary":"Wrong job"}]}""")
        val jobs = gateway.open("jobs")
        assertEquals("Needs attention", jobs.lines().single().badge)
        assertTrue(gateway.calls.first().second.getBoolean("includeDisabled"))
        val target = requireNotNull(jobs.lines().single().next)
        val details = gateway.open(target)
        val shown = gateway.tab(details, "Details")
        assertEquals("On process exit", shown.line("Schedule").detail)
        assertFalse(shown.blocks.toString().contains("not-displayed"))
        val runs = gateway.tab(details, "Run history")
        assertEquals("Sent the brief", runs.lines().single().detail)
        val params = gateway.calls.last().second
        assertEquals("job", params.getString("scope"))
        assertEquals("a", params.getString("id"))
        assertEquals(3, params.length())
        val run = gateway.open(requireNotNull(runs.lines().single().next))
        assertEquals("15", run.metrics().single().value)
        gateway.reply("cron.get", """{"job":{"id":"other"}}""")
        expectFailure<IncompletePage> { gateway.open(target) }
        gateway.allowed.remove("cron.get")
        assertEquals("Every 2h 0m", gateway.tab(gateway.open(target), "Details").line("Schedule").detail)
        gateway.open(jobs.blocks.filterIsInstance<ClawNext>().single().destination)
        assertEquals(2, gateway.calls.last().second.getInt("offset"))
    }

    private fun question(): JSONObject = JSONObject("""{
        "id":"choice-1","agentId":"otto","sessionKey":"agent:otto:main","status":"pending","expiresAtMs":4102444800000,
        "questions":[{"questionId":"format","header":"Format","question":"Which format?",
            "options":[{"label":"List","value":"list"},{"label":"Table","value":"table"}]},
            {"questionId":"days","question":"Which days?","multiSelect":true,
            "options":[{"label":"Friday"},{"label":"Sunday"}]}]
    }""")

    @Test fun answersRecheckAndSerializeOnlyTheReviewedOptionsInSourceOrder() = runBlocking<Unit> {
        val gateway = FictionalGateway("question.resolve")
        val q = question()
        gateway.reply("question.list", """{"questions":[$q]}""")
        gateway.reply("question.get", """{"question":$q}""")
        gateway.reply("question.resolve", """{"ok":true}""")
        val listing = gateway.open("questions")
        val form = gateway.open(requireNotNull(listing.lines().single().next))
        val review = form.blocks.filterIsInstance<ClawQuestion>().single().review
        gateway.reader().answer(review, mapOf("format" to listOf("table"), "days" to listOf("Sunday", "Friday"))) { 100L }
        assertEquals(listOf("question.list", "question.get", "question.get", "question.resolve"), gateway.names())
        val payload = gateway.calls.last().second
        assertEquals(2, payload.length())
        assertEquals("choice-1", payload.getString("id"))
        val answers = payload.getJSONObject("answers").getJSONObject("answers")
        assertEquals(2, answers.length())
        assertEquals("table", answers.getJSONArray("format").getString(0))
        assertEquals("Friday", answers.getJSONArray("days").getString(0))
        assertEquals("Sunday", answers.getJSONArray("days").getString(1))
    }

    @Test fun noSecretAmbiguousExpiredOrApprovalRecordBecomesAnAnswerForm() = runBlocking<Unit> {
        fun first(raw: JSONObject) = raw.getJSONArray("questions").getJSONObject(0)
        val invalid = listOf(
            question().put("status", "answered"), question().put("agentId", "wren"),
            question().put("sessionKey", "agent:wren:main"), question().put("expiresAtMs", 100L),
            question().put("isSecret", true), question().put("kind", "approval"),
            question().also { first(it).put("secretStore", JSONObject()) },
            question().also { first(it).put("isSecret", "false") },
            question().also { first(it).put("question", "Which password?") },
            question().also { first(it).put("question", "Allow access?") },
            question().also { first(it).put("questionId", "days") },
            question().also { first(it).getJSONArray("options").getJSONObject(0).put("value", "table") },
            question().also { first(it).getJSONArray("options").getJSONObject(0).put("isSecret", true) },
            question().also { first(it).remove("options") },
        )
        invalid.forEach { assertNull(verifiedQuestion(it, "otto", 100)) }
        val mock = FictionalGateway()
        mock.reply("question.list", """{"questions":[${question()}]}""")
        assertNull(mock.open("questions").lines().single().next)
        val record = requireNotNull(verifiedQuestion(question(), "otto", 100))
        expectFailure<QuestionChanged> { record.answerParams(mapOf("days" to listOf("Friday")), 100) }
        expectFailure<QuestionChanged> {
            record.answerParams(mapOf("format" to listOf("not-a-choice"), "days" to listOf("Friday")), 100)
        }
        expectFailure<QuestionChanged> {
            record.answerParams(mapOf("format" to listOf("list", "table"), "days" to listOf("Friday")), 100)
        }
    }

    @Test fun scopeRevokedDuringTheFinalReadCannotSendAnyChoice() = runBlocking<Unit> {
        val gateway = FictionalGateway("question.list", "question.get", "question.resolve")
        val record = requireNotNull(verifiedQuestion(question(), "otto", 100))
        val choices = mapOf("format" to listOf("list"), "days" to listOf("Friday"))
        gateway.onCall = { _, _ ->
            gateway.allowed.remove("question.resolve")
            question()
        }
        expectFailure<AccessUnavailable> { gateway.reader().answer(record, choices) { 100 } }
        assertEquals(listOf("question.get"), gateway.names())
    }

    @Test fun changedQuestionsOrScopesBlockWritesAndUnknownDeliveryIsNeverRetried() = runBlocking<Unit> {
        val mock = FictionalGateway("question.list", "question.get", "question.resolve")
        val review = requireNotNull(verifiedQuestion(question(), "otto", 100))
        val choices = mapOf("format" to listOf("list"), "days" to listOf("Friday"))
        mock.replies["question.get"] = question().put("isSecret", true)
        expectFailure<QuestionChanged> { mock.reader().answer(review, choices) { 100 } }
        mock.replies["question.get"] = question().also {
            it.getJSONArray("questions").getJSONObject(0).put("question", "A different question?")
        }
        expectFailure<QuestionChanged> { mock.reader().answer(review, choices) { 100 } }
        mock.replies["question.get"] = question()
        mock.allowed.remove("question.resolve")
        expectFailure<AccessUnavailable> { mock.reader().answer(review, choices) { 100 } }
        assertFalse(mock.names().contains("question.resolve"))
        mock.allowed.add("question.resolve")
        mock.onCall = { method, _ -> if (method == "question.get") question() else error("Delivery unknown") }
        expectFailure<AnswerUnconfirmed> { mock.reader().answer(review, choices) { 100 } }
        assertEquals(1, mock.names().count { it == "question.resolve" })
    }
}
