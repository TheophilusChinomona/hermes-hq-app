package com.hqbot.android.claw

import com.hqbot.android.Bubble
import com.hqbot.android.ChatSnapshot
import com.hqbot.android.ClawConnection
import com.hqbot.android.ClawGateway
import com.hqbot.android.Draft
import com.hqbot.android.ModelChoice
import com.hqbot.android.Receipt
import com.hqbot.android.ThreadRef
import com.hqbot.android.resolvePostRunning
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress

class ClawChatTest {
    private suspend fun ClawFixture.bot(chat: ClawChat): ClawBot =
        answer("agents.list", agents()) { chat.bots(withPreviews = false).first() }

    private suspend fun ClawFixture.openRoom(chat: ClawChat, bot: ClawBot, history: JSONObject = transcript()): ClawSession =
        answer("chat.history", history) { chat.history(bot).session }

    private fun frame(state: String, id: String = "run-one", seq: Int? = null) =
        JSONObject().put("state", state).put("sessionKey", mainKey).put("runId", id).apply {
            if (seq != null) put("seq", seq)
        }

    @Test fun aFollowUpIsBoundToOneLiveRunAndCannotReplaceIt() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            val wire = g.open(client)
            val chat = client.chat
            val session = g.openRoom(chat, g.bot(chat))
            val active = async { chat.send(session, "Start", "run-one") }
            g.next("chat.send").ok(json("""{"runId":"run-one","status":"started"}"""))
            assertEquals(ClawDelivery.STARTED, active.await().status)
            for (direction in listOf(true, false)) {
                val id = if (direction) "guide" else "wait"
                val next = async {
                    chat.send(session, "Use paper", id, followUp = ClawFollowUp("run-one", direction))
                }
                val call = g.next("chat.send")
                assertEquals(if (direction) "steer" else "followup", call.params.getString("queueMode"))
                assertEquals(false, call.params.getBoolean("deliver"))
                assertEquals(mainKey, call.params.getString("sessionKey"))
                if (!direction) {
                    wire.event("chat", frame("final").put("message", "Finished"))
                    wire.event("chat", frame("delta", "run-two", 1).put("deltaText", "Newer"))
                    assertEquals("Finished", g.update().text)
                    assertEquals("Newer", g.update().text)
                }
                call.ok(JSONObject().put("runId", id).put("status", if (direction) "steered" else "queued"))
                assertEquals(if (direction) ClawDelivery.STEERED else ClawDelivery.SCHEDULED, next.await().status)
                assertEquals(if (direction) "run-one" else "run-two", chat.activeRun(session)?.runId)
            }
            expectClaw("SESSION_CHANGED") {
                chat.send(session, "Stale", "stale-run", followUp = ClawFollowUp("run-one", true))
            }
            assertEquals(3, g.methods.count { it == "chat.send" })
        }
    }

    @Test fun sendsOnceStreamsSnapshotsAndIgnoresLateOrMisroutedEvents() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            val wire = g.open(client)
            val chat = client.chat
            val bot = g.bot(chat)
            val session = g.openRoom(chat, bot)
            val sending = async { chat.send(session, "Check in", "admit-1") }
            val call = g.next("chat.send")
            assertEquals("juniper", call.params.getString("agentId"))
            assertEquals(mainKey, call.params.getString("sessionKey"))
            assertEquals("backing-1", call.params.getString("sessionId"))
            assertEquals("Check in", call.params.getString("message"))
            assertEquals("admit-1", call.params.getString("idempotencyKey"))
            assertFalse(call.params.getBoolean("deliver"))
            expectClaw("BUSY") { chat.send(session, "Duplicate", "admit-2") }
            call.ok(json("""{"status":"started","runId":"run-one"}"""))
            assertEquals(ClawDelivery.STARTED, sending.await().status)
            assertFalse(chat.canSend(session))
            wire.event("agent", json("""{"runId":"run-one","seq":1,"stream":"tool",
                "data":{"phase":"start","sessionKey":"agent:juniper:main","toolCallId":"t1","name":"exec"}}"""))
            assertEquals("start", g.update().tool?.phase)
            wire.event("agent", json("""{"runId":"run-one","seq":2,"stream":"tool",
                "data":{"phase":"result","sessionKey":"agent:juniper:main","toolCallId":"t1","name":"exec","result":"hi"}}"""))
            assertEquals("hi", g.update().tool?.text)
            wire.event("chat", frame("delta", seq = 3).put("deltaText", "[[reply_to_cur"))
            wire.event("chat", frame("delta", seq = 4).put("deltaText", "rent]] Hello "))
            assertEquals("Hello ", g.update().text)
            for (invalid in listOf(
                frame("delta", seq = 4), frame("delta", seq = 3), frame("delta", "other", 5),
                frame("delta", seq = 5).put("agentId", "nova"), frame("delta", seq = 5).put("sessionId", "wrong"),
                frame("delta", seq = 5).put("sessionKey", "agent:nova:main"),
                frame("delta", seq = 5).put("modelOnly", true),
            )) wire.event("chat", invalid.put("deltaText", "private"))
            wire.event("chat", frame("delta", seq = 6).put("deltaText", "from OpenClaw"))
            assertEquals("Hello from OpenClaw", g.update().text)
            wire.event("chat", frame("delta", seq = 7).put("message",
                json("""{"content":[{"type":"thinking","text":"private"},{"type":"text","text":"Snapshot"}]}""")))
            assertEquals("Snapshot", g.update().text)
            wire.event("chat", frame("delta", seq = 8).put("replace", true).put("deltaText", "Complete"))
            assertEquals("Complete", g.update().text)
            wire.event("chat", frame("final").put("usage", json("""{"inputTokens":3,"outputTokens":4,"totalTokens":7}""")))
            val terminal = g.update()
            assertTrue(terminal.terminal)
            assertEquals("Complete", terminal.text)
            assertEquals(7L, terminal.usage?.total)
            wire.event("chat", frame("final").put("message", "Duplicate"))
            wire.event("chat", frame("delta", seq = 9).put("deltaText", "Late"))
            wire.event("tick", JSONObject())
            while (g.event().first != "tick") { /* Drain prior frames in order. */ }
            assertTrue(g.noUpdates())
            assertNull(chat.activeRun(session))
            assertTrue(chat.canSend(session))
            assertEquals(1, g.methods.count { it == "chat.send" })
        }
    }

    @Test fun earlyHiddenCompletionAndSafeErrorsCannotReopenTheTurn() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            g.open(client)
            val chat = client.chat
            val session = g.openRoom(chat, g.bot(chat))
            val sending = async { chat.send(session, "Start", "run-one") }
            val call = g.next("chat.send")
            call.event("chat", frame("delta", seq = 1).put("deltaText", "Temporary"))
            assertEquals("Temporary", g.update().text)
            call.event("chat", frame("final", "other").put("modelOnly", true))
            call.event("chat", frame("final").put("message", json("""{"modelOnly":true,"content":"private"}""")))
            assertEquals("", g.update().text)
            call.ok(json("""{"status":"started","runId":"run-one"}"""))
            assertEquals(ClawDelivery.TERMINAL, sending.await().status)
            assertNull(chat.activeRun(session))

            val next = async { chat.send(session, "Again", "run-two") }
            val second = g.next("chat.send")
            second.event("chat", frame("error", "run-two").put("errorKind", "rate_limit")
                .put("errorMessage", "fictional-private").put("message", "fictional-private"))
            val failure = g.update()
            assertTrue(failure.error!!.contains("rate limit"))
            assertFalse(failure.toString().contains("fictional-private"))
            second.ok(json("""{"runId":"run-two","status":"started"}"""))
            assertEquals(ClawDelivery.TERMINAL, next.await().status)
            repeat(4) { assertFalse(g.event().second.toString().contains("private")) }
        }
    }

    @Test fun historyRestoresOnlyTheReviewedRunAndLateHistoryCannotResurrectIt() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            val wire = g.open(client)
            val chat = client.chat
            val bot = g.bot(chat)
            val inFlight = transcript().put("inFlightRun", json("""{"runId":"run-one","text":"Writing"}"""))
            val session = g.openRoom(chat, bot, inFlight)
            assertEquals("Writing", chat.activeRun(session)?.text)
            expectClaw("SESSION_CHANGED") { chat.abort(session, "other") }
            expectClaw("BUSY") { chat.send(session, "Wait") }
            val stopping = async { chat.abort(session, "run-one") }
            val stop = g.next("chat.abort")
            assertEquals(mainKey, stop.params.getString("sessionKey"))
            assertEquals("juniper", stop.params.getString("agentId"))
            assertEquals("run-one", stop.params.getString("runId"))
            stop.ok(JSONObject().put("aborted", true))
            assertTrue(stopping.await())
            val older = async { chat.history(bot) }
            val read = g.next("chat.history")
            wire.event("chat", frame("aborted"))
            assertEquals("aborted", g.update().state)
            read.ok(inFlight)
            val refreshed = older.await()
            assertNull(refreshed.inFlight)
            assertTrue(chat.canSend(refreshed.session))
            expectClaw("SESSION_CHANGED") { chat.abort(session, "run-one") }
            assertEquals(1, g.methods.count { it == "chat.abort" })
        }
    }

    @Test fun lateAcknowledgmentCannotStopANewerRunAndRefreshDoesNotKeepAStaleRunningFlag() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            val wire = g.open(client)
            val chat = client.chat
            val bot = g.bot(chat)
            val session = g.openRoom(chat, bot)
            val sending = async { chat.send(session, "First", "run-one") }
            val pending = g.next("chat.send")
            wire.event("chat", frame("final").put("message", "Finished"))
            wire.event("chat", frame("delta", "run-two", 1).put("deltaText", "Newer"))
            assertEquals("Finished", g.update().text)
            assertEquals("Newer", g.update().text)
            pending.ok(json("""{"runId":"run-one","status":"started"}"""))
            val receipt = sending.await()
            assertEquals(ClawDelivery.TERMINAL, receipt.status)
            assertEquals("run-one", receipt.runId)
            assertEquals("run-two", chat.activeRun(session)?.runId)
            val ref = ThreadRef("juniper", mainKey, "Bot Chat")
            val latest = ChatSnapshot(ref, mainKey, running = false)
            val posted = latest.copy(
                rows = listOf(Bubble("run-two", "assistant", "Newer", partial = true)),
                running = true,
            )
            val coordReceipt = Receipt("terminal", runId = receipt.runId.orEmpty())
            assertTrue(resolvePostRunning(posted, latest, coordReceipt, activeRunId = chat.activeRun(session)?.runId))
            assertTrue(resolvePostRunning(posted, latest, coordReceipt, activeRunId = null))
            assertFalse(resolvePostRunning(latest, latest, coordReceipt, activeRunId = null))
            val restored = g.openRoom(chat, bot, transcript().put("inFlightRun",
                json("""{"runId":"run-two","text":"Newer words"}""")))
            assertTrue(restored.running)
            wire.event("chat", frame("final", "run-two"))
            assertTrue(g.update().terminal)
            val fresh = g.openRoom(chat, bot)
            assertFalse(fresh.running)
            assertTrue(chat.canSend(fresh))
        }
    }

    @Test fun modelChangeStopsIfAReplyStartsWhileCatalogIsLoading() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            val wire = g.open(client)
            val chat = client.chat
            val session = g.openRoom(chat, g.bot(chat))
            val choosing = async {
                expectClaw("SESSION_CHANGED") { chat.selectModel(session, ClawCodec.models(catalog()).first()) }
            }
            val options = g.next("models.list")
            wire.event("chat", frame("delta", seq = 1).put("deltaText", "Writing"))
            wire.event("chat", frame("final"))
            assertEquals("Writing", g.update().text)
            assertTrue(g.update().terminal)
            options.ok(catalog())
            choosing.await()
            assertFalse("sessions.patch" in g.methods)
        }
    }

    @Test fun createSelectEffortResetAndSessionEditsUseGatewayPreconditions() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            g.open(client)
            val chat = client.chat
            val bot = g.bot(chat)
            val current = g.openRoom(chat, bot)
            val model = ClawCodec.models(catalog()).first()
            val invalid = async { expectClaw("EFFORT_UNAVAILABLE") { chat.selectModel(current, model, "xhigh") } }
            g.next("models.list").ok(catalog())
            invalid.await()
            val selection = async { chat.selectModel(current, model, "none") }
            val options = g.next("models.list")
            assertEquals(mainKey, options.params.getString("sessionKey"))
            assertTrue(options.params.getBoolean("includeDetails"))
            options.ok(catalog())
            val edit = g.next("sessions.patch")
            assertEquals("sample/writer", edit.params.getString("model"))
            assertEquals("off", edit.params.getString("thinkingLevel"))
            assertEquals("backing-1", edit.params.getString("expectedSessionId"))
            assertEquals("r1", edit.params.getString("expectedLifecycleRevision"))
            edit.ok(json("""{"key":"agent:juniper:main","ok":true,"entry":{"lifecycleRevision":"r2"}}"""))
            val selected = selection.await()
            assertEquals("none", selected.thinkingLevel)
            expectClaw("SESSION_CHANGED") { chat.selectModel(current, null) }
            val resetting = async { chat.selectModel(selected, null) }
            val reset = g.next("sessions.patch")
            assertTrue(reset.params.has("model") && reset.params.isNull("model"))
            assertEquals("r2", reset.params.getString("expectedLifecycleRevision"))
            reset.ok(JSONObject().put("ok", true))
            assertEquals("", resetting.await().model)

            val creating = async { chat.create(bot, "First-Turn", model, "high") }
            val list = g.next("models.list")
            assertFalse(list.params.has("sessionKey"))
            list.ok(catalog())
            val create = g.next("sessions.create")
            assertEquals("sample/writer", create.params.getString("model"))
            assertEquals("high", create.params.getString("thinkingLevel"))
            assertEquals("agent:juniper:hq-first-turn", create.params.getString("key"))
            assertEquals("First-Turn", create.params.getString("idempotencyKey"))
            create.ok(json("""{"key":"agent:juniper:hq-first-turn","sessionId":"side-1"}"""))
            val side = creating.await()
            val renaming = async { chat.rename(side, "Proofs") }
            val patch = g.next("sessions.patch")
            assertEquals("side-1", patch.params.getString("expectedSessionId"))
            patch.ok(JSONObject().put("ok", true))
            val renamed = renaming.await()
            assertEquals("Proofs", renamed.title)
            val pinned = g.answer("sessions.patch", JSONObject().put("ok", true)) { chat.pin(renamed, true) }
            assertTrue(pinned.pinned)
            val archived = g.answer("sessions.patch", JSONObject().put("ok", true)) { chat.archive(pinned, true) }
            assertFalse(chat.canSend(archived))
            expectClaw("FORBIDDEN") { chat.send(archived, "No") }
            val restored = g.answer("sessions.patch", JSONObject().put("ok", true)) { chat.archive(archived, false) }
            assertTrue(chat.canSend(restored))
        }
    }

    @Test fun malformedAcknowledgmentIsUncertainAndReconnectRequiresNewHandlesAndReceipts() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            g.open(client)
            val chat = client.chat
            val bot = g.bot(chat)
            val session = g.openRoom(chat, bot)
            val sending = async { chat.send(session, "Same", "turn-1") }
            val send = g.next("chat.send")
            send.send(JSONObject().put("type", "res").put("id", send.id).put("ok", "true"))
            assertEquals(ClawDelivery.UNKNOWN, sending.await().status)
            g.loss()
            g.open(client)
            expectClaw("SESSION_CHANGED") { chat.send(session, "Same", "turn-1") }
            expectClaw("SESSION_CHANGED") { chat.history(bot) }
            val fresh = g.openRoom(chat, g.bot(chat))
            val reviewing = async { chat.admitted(fresh, "turn-1") }
            val request = g.next("chat.history")
            assertEquals("turn-1", request.params.getJSONArray("inputRunIds").getString(0))
            request.ok(transcript().put("inputReceipts", JSONArray("""[{"state":"consumed","runId":"turn-1"}]""")))
            assertTrue(reviewing.await())
            assertEquals(1, g.methods.count { it == "chat.send" })
        }
    }

    @Test fun scopedListingAttachmentsAndReadOnlyPolicies() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            val methods = listOf("agents.list", "sessions.list", "sessions.search", "chat.history", "chat.send")
            g.open(client, hello(methods = methods).apply {
                getJSONObject("policy").put("attachments", json("""{"maxBytes":20,"maxImageBytes":4}"""))
            })
            val chat = client.chat
            val bot = g.bot(chat)
            val searching = async { chat.sessions(bot, query = "proof") }
            val summary = g.next("sessions.list")
            assertEquals("compact", summary.params.getString("rowMode"))
            assertTrue(summary.params.getBoolean("includeGlobal"))
            assertEquals("proof", summary.params.getString("search"))
            summary.ok(json("""{"sessions":[]}"""))
            val matches = g.next("sessions.search")
            assertEquals(25, matches.params.getInt("limit"))
            assertFalse(matches.params.has("agentId"))
            val searchScope = matches.params.getJSONObject("scope")
            assertEquals("juniper", searchScope.getString("agentId"))
            assertTrue(searchScope.getBoolean("includeGlobal"))
            matches.ok(json("""{"results":[{"sessionKey":"agent:juniper:weekend","snippet":"Proof"}]}"""))
            assertEquals("Proof", searching.await().sessions.single().title)
            val refreshed = g.answer("agents.list", agents()) { chat.bots(withPreviews = false) }
            expectClaw("SESSION_CHANGED") { chat.history(bot) }
            val current = refreshed.single { it.id == bot.id }
            val secondaryBot = refreshed.last()
            val secondarySearch = async { chat.sessions(secondaryBot, query = "note") }
            val secondarySummary = g.next("sessions.list")
            assertFalse(secondarySummary.params.optBoolean("includeGlobal"))
            secondarySummary.ok(json("""{"sessions":[]}"""))
            val secondaryMatches = g.next("sessions.search")
            assertFalse(secondaryMatches.params.has("agentId"))
            val secondaryScope = secondaryMatches.params.getJSONObject("scope")
            assertEquals("nova", secondaryScope.getString("agentId"))
            assertFalse(secondaryScope.has("includeGlobal"))
            secondaryMatches.ok(json("""{"results":[]}"""))
            assertTrue(secondarySearch.await().sessions.isEmpty())
            val session = g.openRoom(chat, current)
            expectClaw("TOO_LARGE") { chat.send(session, "", files = listOf(ClawUpload("a.png", "image/png", ByteArray(5)))) }
            expectClaw("INVALID_REQUEST") { chat.send(session, "", files = listOf(ClawUpload("/tmp/a", "text/plain", byteArrayOf(1)))) }
            val photo = ClawUpload("sample.png", "image/png", byteArrayOf(1, 2, 3))
            val sending = async { chat.send(session, "", "send-image", listOf(photo)) }
            val send = g.next("chat.send")
            assertEquals("AQID", send.params.getJSONArray("attachments").getJSONObject(0).getString("content"))
            send.ok(json("""{"runId":"send-image","status":"completed"}"""))
            assertEquals(ClawDelivery.TERMINAL, sending.await().status)
            val denied = g.openRoom(chat, current, transcript().apply { getJSONObject("sessionInfo").put("sendPolicy", "deny") })
            assertFalse(chat.canSend(denied))
            expectClaw("FORBIDDEN") { chat.send(denied, "Blocked") }
            val writable = g.openRoom(chat, current, transcript().apply {
                getJSONObject("sessionInfo").put("readOnly", false).put("sendPolicy", "allow")
            })
            assertFalse(writable.readOnly)
            assertTrue(chat.canSend(writable))
        }
    }

    @Test fun emptyVisibleDeltaKeepsNewRunActiveAndCompactListPreservesDenial() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            val wire = g.open(client)
            val chat = client.chat
            val bot = g.bot(chat)
            val denied = g.openRoom(chat, bot, transcript().apply {
                getJSONObject("sessionInfo").put("readOnly", true).put("sendPolicy", "deny")
            })
            assertTrue(denied.readOnly)
            val listed = g.answer(
                "sessions.list",
                json("""{"hasMore":false,"sessions":[{"key":"agent:juniper:main","sessionId":"backing-1","label":"Main"}]}"""),
            ) { chat.sessions(bot) }
            assertTrue(listed.sessions.single().readOnly)
            val sparseHistory = g.openRoom(chat, bot, json("""{"sessionKey":"agent:juniper:main","sessionId":"backing-1","messages":[],
                "sessionInfo":{"agentId":"juniper","modelProvider":"sample","model":"writer"}}"""))
            assertTrue(sparseHistory.readOnly)
            assertFalse(chat.canSend(sparseHistory))

            val writable = g.openRoom(chat, bot, transcript().apply {
                getJSONObject("sessionInfo").put("readOnly", false).put("sendPolicy", "allow")
            })
            val sending = async { chat.send(writable, "First", "run-a") }
            val sendCall = g.next("chat.send")
            wire.event("chat", frame("final", "run-a").put("message", "Done"))
            wire.event("chat", frame("delta", "run-b", 1).put("deltaText", ""))
            assertEquals("Done", g.update().text)
            sendCall.ok(json("""{"runId":"run-a","status":"started"}"""))
            val receipt = sending.await()
            assertTrue(g.noUpdates())
            assertEquals(ClawDelivery.TERMINAL, receipt.status)
            assertEquals("run-b", chat.activeRun(writable)?.runId)
            val latest = ChatSnapshot(ThreadRef("juniper", mainKey, "Bot Chat"), mainKey, running = false)
            assertTrue(resolvePostRunning(latest, latest, Receipt("terminal", runId = "run-a"), activeRunId = chat.activeRun(writable)?.runId))
            val aborting = async { chat.abort(writable, "run-b") }
            val abortCall = g.next("chat.abort")
            assertEquals("run-b", abortCall.params.getString("runId"))
            abortCall.ok(json("""{"agentId":"juniper","sessionKey":"agent:juniper:main","sessionId":"backing-1","runId":"run-b","aborted":true}"""))
            assertTrue(aborting.await())
        }
    }

    @Test fun gatewayCurrentRunIdAndStopFollowEmptyVisibleReplacementRun() = runBlocking<Unit> {
        ClawFixture().use { g ->
            ClawConnection(
                base = endpoint,
                credentials = json("""{"token":"fictional-token"}"""),
                saveChecked = { _, commit -> commit() },
                emit = { _, _ -> },
                disconnected = {},
                factory = g.factory,
            ).use { connection ->
                val gateway = ClawGateway("acct-1", "juniper", connection)
                val methods = listOf(
                    "agents.list", "sessions.list", "chat.history", "chat.send",
                    "chat.abort",
                )
                g.enqueue()
                val connecting = async { gateway.connect() }
                g.next("connect").ok(hello(methods = methods))
                connecting.await()

                val loadingBots = async { gateway.bots() }
                g.next("agents.list").ok(agents())
                g.next("sessions.list").ok(json("""{"sessions":[]}"""))
                loadingBots.await()

                val ref = ThreadRef("juniper", mainKey, "Bot Chat")
                val snap = g.answer("chat.history", transcript()) { gateway.open(ref, Draft()) }
                val posting = async {
                    gateway.post(snap, Draft(text = "First", input = "run-a"), emptyList(), ModelChoice())
                }
                val sendCall = g.next("chat.send")
                sendCall.event("chat", frame("final", "run-a").put("message", "Done"))
                sendCall.event("chat", frame("delta", "run-b", 1).put("deltaText", ""))
                sendCall.ok(json("""{"runId":"run-a","status":"started"}"""))
                val receipt = posting.await()
                assertEquals("terminal", receipt.status)
                assertEquals("run-a", receipt.runId)
                assertEquals("run-b", gateway.currentRunId(snap.runtime))

                val stopping = async { gateway.stop(snap) }
                val abortCall = g.next("chat.abort")
                assertEquals("run-b", abortCall.params.getString("runId"))
                abortCall.ok(json("""{"agentId":"juniper","sessionKey":"agent:juniper:main","sessionId":"backing-1","runId":"run-b","aborted":true}"""))
                stopping.await()
            }
        }
    }

    @Test fun concurrentSessionDenialInvalidatesLiveHandleAndWinsOverSparseHistory() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            g.open(client)
            val chat = client.chat
            val bot = g.bot(chat)
            val writable = g.openRoom(chat, bot, transcript().apply {
                getJSONObject("sessionInfo").put("readOnly", false).put("sendPolicy", "allow")
            })
            assertTrue(chat.canSend(writable))

            val reloading = async { chat.history(bot) }
            val historyCall = g.next("chat.history")
            val denied = g.answer(
                "sessions.list",
                json("""{"hasMore":false,"sessions":[{"key":"agent:juniper:main","sessionId":"backing-1","sendPolicy":"deny"}]}"""),
            ) { chat.sessions(bot) }
            assertTrue(denied.sessions.single().readOnly)
            assertFalse(chat.canSend(writable))

            historyCall.ok(json("""{"sessionKey":"agent:juniper:main","sessionId":"backing-1","messages":[],
                "sessionInfo":{"agentId":"juniper","modelProvider":"sample","model":"writer"}}"""))
            val reopened = reloading.await().session
            assertTrue(reopened.readOnly)
            assertFalse(chat.canSend(reopened))
        }
    }

    @Test fun sessionDenialWithNoHistoryInFlightBlocksSendAndCompanionSideCalls() = runBlocking<Unit> {
        ClawFixture().use { g ->
            ClawConnection(
                base = endpoint,
                credentials = json("""{"token":"fictional-token"}"""),
                saveChecked = { _, commit -> commit() },
                emit = { _, _ -> },
                disconnected = {},
                factory = g.factory,
            ).use { connection ->
                val gateway = ClawGateway("acct-1", "juniper", connection)
                val chat = connection.client.chat
                val methods = listOf(
                    "agents.list", "sessions.list", "chat.history", "chat.send",
                    "sessions.companion.ask", "sessions.companion.reset",
                )
                g.enqueue()
                val connecting = async { gateway.connect() }
                g.next("connect").ok(hello(methods = methods))
                connecting.await()

                val loadingBots = async { gateway.bots() }
                g.next("agents.list").ok(agents())
                g.next("sessions.list").ok(json("""{"sessions":[]}"""))
                val bot = loadingBots.await().let { connection.agents.first { it.id == "juniper" } }

                val ref = ThreadRef("juniper", mainKey, "Bot Chat")
                g.answer("chat.history", transcript().apply {
                    getJSONObject("sessionInfo").put("readOnly", false).put("sendPolicy", "allow")
                }) { gateway.open(ref, Draft()) }
                val handle = connection.handles[mainKey]!!
                assertTrue(chat.canSend(handle))
                assertTrue(gateway.canSide(ref, "ask"))
                assertTrue(gateway.canSide(ref, "reset"))

                g.answer(
                    "sessions.list",
                    json("""{"hasMore":false,"sessions":[{"key":"agent:juniper:main","sessionId":"backing-1","sendPolicy":"deny"}]}"""),
                ) { chat.sessions(bot) }
                assertFalse(chat.canSend(handle))
                expectClaw("SESSION_CHANGED") { chat.send(handle, "Blocked") }
                assertFalse(gateway.canSide(ref, "ask"))
                assertFalse(gateway.canSide(ref, "reset"))
                val sideErr = try {
                    gateway.sideCall(ref, "ask", JSONObject().put("agentId", "juniper").put("sessionKey", mainKey).put("question", "Hi"))
                    throw AssertionError("Expected 403 GatewayError")
                } catch (e: com.hqbot.android.GatewayError) {
                    e
                }
                assertEquals(403, sideErr.code)
                assertEquals(0, g.methods.count { it == "sessions.companion.ask" })
                val resetErr = try {
                    gateway.sideCall(ref, "reset", JSONObject().put("agentId", "juniper").put("sessionKey", mainKey))
                    throw AssertionError("Expected 403 GatewayError")
                } catch (e: com.hqbot.android.GatewayError) {
                    e
                }
                assertEquals(403, resetErr.code)
                assertEquals(0, g.methods.count { it == "sessions.companion.reset" })
            }
        }
    }

    @Test fun rejectedEnqueueDoesNotMarkUncertainWhileDisconnectAfterEnqueueDoes() = runBlocking<Unit> {
        val server = MockWebServer().apply { start(InetAddress.getByName("127.0.0.1"), 0) }
        val http = OkHttpClient.Builder().followRedirects(false).retryOnConnectionFailure(false).build()
        var rejectChatSend = true
        var dropAfterEnqueue = false
        val factory = object : WebSocket.Factory {
            override fun newWebSocket(request: Request, listener: WebSocketListener): WebSocket {
                val real = http.newWebSocket(request.newBuilder().url(server.url(request.url.encodedPath)).build(), listener)
                return object : WebSocket by real {
                    override fun send(text: String): Boolean {
                        val isChatSend = text.contains("\"method\":\"chat.send\"")
                        if (isChatSend && rejectChatSend) return false
                        val enqueued = real.send(text)
                        if (isChatSend && enqueued && dropAfterEnqueue) real.cancel()
                        return enqueued
                    }
                    override fun send(bytes: ByteString): Boolean = real.send(bytes)
                }
            }
        }
        try {
            fun enqueueHandshake(onReq: (WebSocket, JSONObject) -> Unit) {
                server.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        webSocket.send(JSONObject().put("type", "event")
                            .put("event", "connect.challenge").put("payload", challenge()).toString())
                    }
                    override fun onMessage(webSocket: WebSocket, text: String) {
                        onReq(webSocket, JSONObject(text))
                    }
                }))
            }
            fun reply(ws: WebSocket, req: JSONObject, payload: JSONObject) {
                ws.send(JSONObject().put("type", "res").put("id", req.getString("id")).put("ok", true).put("payload", payload).toString())
            }
            enqueueHandshake { ws, req ->
                when (req.getString("method")) {
                    "connect" -> reply(ws, req, hello())
                    "agents.list" -> reply(ws, req, agents())
                    "chat.history" -> reply(ws, req, transcript())
                }
            }
            val client = ClawClient(endpoint, json("""{"token":"fictional-token"}"""), {}, { _, _ -> }, {}, factory, 5000)
            client.use {
                client.connect()
                val bot = client.chat.bots(withPreviews = false).first()
                val session = client.chat.history(bot).session
                expectClaw("CONNECTION_LOST") { client.chat.send(session, "Rejected", "reject-1") }

                rejectChatSend = false
                dropAfterEnqueue = true
                enqueueHandshake { ws, req ->
                    when (req.getString("method")) {
                        "connect" -> reply(ws, req, hello())
                        "agents.list" -> reply(ws, req, agents())
                        "chat.history" -> reply(ws, req, transcript())
                    }
                }
                client.connect()
                val freshBot = client.chat.bots(withPreviews = false).first()
                val freshSession = client.chat.history(freshBot).session
                val outcome = client.chat.send(freshSession, "Dropped", "drop-1")
                assertEquals(ClawDelivery.UNKNOWN, outcome.status)
                assertFalse(client.chat.canSend(freshSession))
            }
        } finally {
            server.shutdown()
            http.connectionPool.evictAll()
            http.dispatcher.executorService.shutdown()
        }
    }
}
