package com.hqbot.android.claw

import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ClawClientTest {
    @Test fun administrativeActionsCannotBypassTheirTypedReviews() = runBlocking<Unit> {
        ClawFixture().use { gateway ->
            val client = gateway.client()
            val changes = com.hqbot.android.clawimport.importMutations + com.hqbot.android.clawdevices.deviceWriteScopes.keys +
                com.hqbot.android.clawvoice.voiceWriteScopes.keys + com.hqbot.android.clawboard.boardWriteScopes.keys +
                com.hqbot.android.clawcron.cronWriteScopes.keys + com.hqbot.android.clawmcp.mcpWriteScopes.keys +
                com.hqbot.android.clawcatalog.catalogWriteScopes.keys + com.hqbot.android.clawpages.CARETAKER +
                com.hqbot.android.clawfiles.SAVE_AGENT_FILE + com.hqbot.android.clawlive.liveManagement
            gateway.open(client, hello(scopes = listOf("operator.admin"), methods = changes.toList()))
            for (method in changes) {
                assertTrue(method, client.can(method))
                assertFalse(method, ClawProtocol.observation(method))
                expectClaw("FORBIDDEN") { client.rpc(method, JSONObject()) }
            }
            assertFalse(client.can("device.pair.list"))
            assertFalse(client.can("migrations.memory.plan"))
        }
    }

    @Test fun jobHistoryAndScratchpadReadsNeverConferWriteAccess() {
        val original = ClawDevice.read(endpoint, json("""{"token":"fixture"}"""))
        val read = com.hqbot.android.clawcron.cronReadScopes.keys
        val write = com.hqbot.android.clawcron.cronWriteScopes.keys
        for (scope in listOf("operator.read", "operator.write", "operator.admin")) {
            val all = original.accept(hello(scopes = listOf(scope), methods = (read + write).toList())) {}
            val limited = original.accept(hello(scopes = listOf(scope), methods = read.toList())) {}
            for (method in read) {
                assertTrue(method, ClawProtocol.observation(method))
                assertTrue(method, all.allowed(method))
            }
            for (method in write) {
                assertEquals(method, scope == "operator.admin", all.allowed(method))
                assertFalse(method, limited.allowed(method))
            }
        }
    }

    @Test fun voiceBoardAndChannelGrantsAreIndependent() {
        val original = ClawDevice.read(endpoint, json("""{"token":"fixture"}"""))
        val all = listOf("channels.status", "config.schema.lookup", "talk.config", "talk.voice.get",
            "talk.voice.set", "config.patch", "voicewake.set", "workboard.cards.move")
        fun grants(vararg named: String) = original.accept(hello(scopes = named.toList(), methods = all)) {}
        val reader = grants("operator.read")
        assertTrue(reader.allowed("channels.status"))
        assertFalse(reader.channelChecks)
        assertTrue(reader.allowed("talk.config"))
        assertFalse(reader.allowed("talk.voice.get"))
        val speaker = grants("operator.talk")
        assertTrue(speaker.allowed("talk.voice.set"))
        assertTrue(speaker.allowed("talk.voice.get"))
        assertFalse(speaker.allowed("voicewake.set"))
        assertFalse(speaker.allowed("workboard.cards.move"))
        val writer = grants("operator.write")
        assertTrue(writer.channelChecks)
        assertTrue(writer.allowed("talk.voice.get"))
        assertTrue(writer.allowed("talk.voice.set"))
        assertTrue(writer.allowed("voicewake.set"))
        assertTrue(writer.allowed("workboard.cards.move"))
        assertFalse(writer.allowed("workboard.cards.update"))
        assertFalse(writer.allowed("config.schema.lookup"))
        assertFalse(writer.allowed("config.patch"))
        assertFalse(writer.administrator)
        assertFalse(grants("operator.sessions.write").channelChecks)
        val admin = grants("operator.admin")
        assertTrue(admin.administrator && admin.channelChecks)
        assertTrue(admin.allowed("config.schema.lookup"))
        assertTrue(admin.allowed("config.patch"))
    }

    @Test fun providerChecksAndDetailedVoiceRequestsDoNotUseTheReadInterface() = runBlocking<Unit> {
        ClawFixture().use { fixture ->
            val client = fixture.client()
            fixture.open(client, hello(scopes = listOf("operator.admin"), methods =
                listOf("channels.status", "talk.config", "config.schema.lookup")))
            assertTrue(client.channelChecks)
            expectClaw("FORBIDDEN") { client.rpc("channels.status", JSONObject().put("probe", true)) }
            expectClaw("FORBIDDEN") { client.rpc("channels.status", JSONObject()) }
            expectClaw("FORBIDDEN") { client.rpc("talk.config", JSONObject().put("includeSecrets", true)) }
            expectClaw("FORBIDDEN") { client.rpc("config.schema.lookup", JSONObject().put("path", "profiles")) }
            expectClaw("FORBIDDEN") { client.rpc("config.schema.lookup", JSONObject().put("path", "channels.one.two")) }
            ClawProtocol.checkParams("channels.status", JSONObject().put("probe", false))
            ClawProtocol.checkParams("talk.config", JSONObject())
            ClawProtocol.checkParams("config.schema.lookup", JSONObject().put("path", "channels.studio"))
        }
    }

    @Test fun deviceManagementUsesOnlyExplicitConnectionGrantsAndNeverRequestsPairingOnReconnect() {
        val original = ClawDevice.read(endpoint, json("""{"token":"fixture"}"""))
        val record = mutableListOf<JSONObject>()
        val methods = listOf("node.list", "device.pair.list", "device.pair.remove", "node.pair.remove",
            "migrations.memory.apply", "migrations.memory.plan", "agents.workspace.get")
        val live = original.accept(hello(scopes = listOf("operator.pairing", "operator.read"), methods = methods)) {
            record += it
        }
        assertTrue(live.allowed("device.pair.list"))
        assertTrue(live.allowed("device.pair.remove"))
        assertFalse(live.allowed("migrations.memory.plan"))
        assertFalse(live.allowed("migrations.memory.apply"))
        assertFalse(live.allowed("device.token.rotate"))
        assertFalse(record.single().toString().contains("operator.pairing"))
        val next = live.device.accept(hello(scopes = listOf("operator.read"), methods = methods)) {}
        assertTrue(next.allowed("node.list"))
        assertFalse(next.allowed("device.pair.list"))
        assertFalse(next.allowed("node.pair.remove"))
        assertFalse(live.device.connectParams(challenge()).getJSONArray("scopes").toString().contains("operator.pairing"))
    }

    @Test fun pendingPairingRetriesWithOneIdentityAndSharedCredentialFreeHello() = runBlocking<Unit> {
        ClawFixture().use { gateway ->
            val client = gateway.client()
            expectClaw("NOT_CONNECTED") { client.rpc("agents.list") }
            gateway.enqueue()
            val rejected = async { expectClaw("PAIRING_REQUIRED") { client.connect() } }
            val first = gateway.next("connect")
            first.reject(json("""{"code":"NOT_PAIRED","message":"fictional-private",
                "details":{"code":"PAIRING_REQUIRED","requestId":"pair-demo-42"}}"""))
            assertEquals("pair-demo-42", rejected.await().pairingRequestId)
            assertFalse(client.ready)
            assertTrue(gateway.saved.isEmpty())
            assertTrue(gateway.noLoss())
            gateway.enqueue()
            val one = async { client.connect() }
            val two = async { client.connect() }
            val second = gateway.next("connect")
            assertEquals(first.params.getJSONObject("device").getString("id"), second.params.getJSONObject("device").getString("id"))
            second.ok(hello().put("controlUiUrl", "https://example.invalid/?token=fictional-private"))
            val hello = one.await()
            assertFalse(hello.toString().contains("fictional-private"))
            assertFalse(hello.toString().contains("dt-demo"))
            assertFalse(hello.toString().contains("deviceToken"))
            hello.getJSONObject("auth").put("scopes", JSONArray())
            assertTrue(two.await().getJSONObject("auth").getJSONArray("scopes").length() > 0)
            assertTrue(client.can("chat.send"))
            assertEquals(2, gateway.urls.size)
            assertTrue(gateway.urls.all { it == "https://studio.example/team/gateway" })
            assertEquals("dt-demo", gateway.saved.single().getString("deviceToken"))
            assertFalse(gateway.saved.single().has("token"))

            second.socket.close(1000, "fictional-private")
            assertFalse(gateway.loss().contains("fictional-private"))
            val third = gateway.open(client, hello("dt-new", listOf("operator.read")))
            assertEquals(1, third.params.getJSONObject("auth").length())
            assertEquals("dt-demo", third.params.getJSONObject("auth").getString("deviceToken"))
            assertEquals("dt-new", gateway.saved.last().getString("deviceToken"))
            assertFalse(client.can("chat.send"))
            client.close()
            client.close()
            assertTrue(gateway.noLoss())
            expectClaw("NOT_CONNECTED") { client.connect() }
        }
    }

    @Test fun invalidChallengePinWrongResponseAndSaveFailureDoNotBecomeReady() = runBlocking<Unit> {
        ClawFixture().use { gateway ->
            val client = gateway.client(save = { throw IllegalStateException("fictional-private") })
            gateway.enqueue(challenge().put("nonce", "n|other"))
            expectClaw("BAD_CHALLENGE") { client.connect() }
            assertTrue(gateway.methods.isEmpty())
            val pinned = gateway.client(json("""{"token":"demo"}""").put("tlsFingerprint", "ab".repeat(32)))
            gateway.enqueue()
            expectClaw("CERTIFICATE_MISMATCH") { pinned.connect() }
            assertTrue(gateway.methods.isEmpty())
            gateway.enqueue()
            val mismatch = async { expectClaw("PROTOCOL_MISMATCH") { client.connect() } }
            val call = gateway.next("connect")
            call.send(JSONObject().put("type", "res").put("id", "wrong").put("ok", true).put("payload", hello()))
            mismatch.await()
            gateway.enqueue()
            val unsaved = async { expectClaw("SAVE_FAILED") { client.connect() } }
            gateway.next("connect").ok(hello())
            unsaved.await()
            assertFalse(client.ready)
            assertTrue(gateway.noLoss())
        }
    }

    @Test fun reverseOrderCorrelationCancellationLimitsAndScrubbedErrors() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            val info = hello().apply { getJSONObject("policy").put("maxPayload", 240) }
            g.open(client, info)
            val agents = async { client.rpc("agents.list") }
            val a = g.next("agents.list")
            val sessions = async { client.rpc("sessions.list") }
            val b = g.next("sessions.list")
            assertNotEquals(a.id, b.id)
            b.ok(JSONArray().put("two"))
            a.ok(json("""{"first":true}"""))
            assertTrue(agents.await().getBoolean("first"))
            assertEquals("two", sessions.await().getJSONArray("items").getString(0))

            val abandoned = launch { client.rpc("chat.history") }
            val old = g.next("chat.history")
            abandoned.cancelAndJoin()
            old.ok(JSONObject().put("late", true))
            val denied = async { expectClaw("INVALID_REQUEST") { client.rpc("models.list") } }
            g.next("models.list").reject(json("""{"code":"INVALID_REQUEST","message":"fictional-private"}"""))
            denied.await()
            expectClaw("TOO_LARGE") {
                client.rpc("chat.send", JSONObject().put("deliver", false).put("message", "é".repeat(100)))
            }
            assertEquals(4, g.methods.count { it != "connect" })
            assertTrue(client.ready)
        }
    }

    @Test fun questionAccessFollowsSessionScopeCompatibilityButNeverPermitsGenericSubmission() = runBlocking<Unit> {
        val routes = listOf("question.list", "question.get", "question.resolve")
        for (scope in listOf("operator.admin", "operator.questions", "operator.write", "operator.sessions.write",
            "operator.read", "operator.sessions.read", "operator.approvals")) {
            val admitted = scope !in setOf("operator.read", "operator.sessions.read", "operator.approvals")
            ClawFixture().use { g ->
                val client = g.client()
                g.open(client, hello(scopes = listOf(scope), methods = routes))
                routes.forEach { assertEquals(scope, admitted, client.can(it)) }
                expectClaw("FORBIDDEN") { client.rpc("question.resolve") }
                expectClaw("FORBIDDEN") { client.fixedChoices(JSONObject()) { false } }
                assertEquals(listOf("connect"), g.methods.toList())
            }
        }
    }

    @Test fun explicitlyReadOnlyAndAdvertisedMethodsAreEnforcedEvenOnRawRpc() = runBlocking<Unit> {
        val advertised = listOf(
            "agents.list", "chat.history", "chat.send", "chat.abort", "sessions.patch",
            "approval.resolve", "exec.approval.resolve", "question.resolve",
        )
        for (deniedScopes in listOf(emptyList<String>(), listOf("operator.pairing"))) {
            ClawFixture().use { g ->
                val client = g.client()
                g.open(client, hello(scopes = deniedScopes, methods = advertised))
                assertFalse(client.can("chat.history"))
                assertFalse(client.can("agents.list"))
                assertFalse(client.can("models.list"))
                expectClaw("FORBIDDEN") { client.rpc("chat.history") }
                expectClaw("FORBIDDEN") { client.rpc("agents.list") }
                expectClaw("UNKNOWN_METHOD") { client.rpc("models.list") }
                for (method in listOf("sessions.patch", "chat.send", "chat.abort", "approval.resolve",
                    "exec.approval.resolve", "question.resolve")) {
                    expectClaw("FORBIDDEN") { client.rpc(method) }
                }
                assertEquals(listOf("connect"), g.methods.toList())
            }
        }
        for (scopes in listOf(listOf("operator.read"), listOf("operator.sessions.read"))) {
            ClawFixture().use { g ->
                val client = g.client()
                g.open(client, hello(scopes = scopes, methods = advertised))
                assertTrue(client.can("chat.history"))
                assertFalse(client.can("models.list"))
                expectClaw("UNKNOWN_METHOD") { client.rpc("models.list") }
                for (method in listOf("sessions.patch", "chat.send", "chat.abort", "approval.resolve",
                    "exec.approval.resolve", "question.resolve")) {
                    expectClaw("FORBIDDEN") { client.rpc(method) }
                }
                assertEquals(listOf("connect"), g.methods.toList())
            }
        }
        ClawFixture().use { g ->
            val client = g.client()
            g.open(client, hello(scopes = listOf("operator.admin")))
            for (method in listOf("approval.resolve", "plugin.approval.resolve", "openclaw.approval.resolve",
                "exec.approval.resolve", "device.token.rotate", "sessions.delete", "connect")) {
                expectClaw("FORBIDDEN") { client.rpc(method) }
            }
            expectClaw("FORBIDDEN") { client.rpc("sessions.patch", JSONObject().put("execAsk", "off")) }
            assertEquals(listOf("connect"), g.methods.toList())
        }
    }

    @Test fun onlyTheTerminalSurvivesASequenceGapAndTheNextSocketStartsClean() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            val socket = g.open(client)
            val pending = async { expectClaw("CONNECTION_LOST") { client.rpc("agents.list") } }
            g.next("agents.list")
            for ((seq, state) in listOf(3L to "delta", 3L to "duplicate", 2L to "stale", 4L to "next", 7L to "final"))
                socket.event("chat", JSONObject().put("state", state), seq)
            assertEquals(listOf("delta", "next", "final"), List(3) { g.event().second.getString("state") })
            assertTrue(g.loss().contains("missed"))
            pending.await()
            assertFalse(client.ready)
            val next = g.open(client)
            next.event("tick", JSONObject(), 1)
            assertEquals("tick", g.event().first)
            next.event("chat", JSONObject().put("state", "delta"), 4)
            assertTrue(g.loss().contains("missed"))
            assertEquals(listOf("connect", "agents.list", "connect"), g.methods.toList())
        }
    }

    @Test fun timeoutCancellationAndCloseReleaseWaitersWithoutReplaying() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client(timeoutMs = 1000)
            g.enqueue()
            val cancelled = launch { client.connect() }
            g.next("connect")
            cancelled.cancelAndJoin()
            assertFalse(client.ready)
            g.open(client)
            val missing = async { expectClaw("TIMEOUT") { client.rpc("models.list") } }
            val old = g.next("models.list")
            missing.await()
            old.ok()
            val pending = async { expectClaw("CONNECTION_LOST") { client.rpc("chat.history") } }
            g.next("chat.history")
            client.close()
            pending.await()
            assertTrue(g.noLoss())
            assertEquals(listOf("connect", "connect", "models.list", "chat.history"), g.methods.toList())
        }
    }

    @Test fun negotiatedHeartbeatAndChallengeTimeoutAreIndependent() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client(timeoutMs = 800)
            g.enqueue(null)
            expectClaw("TIMEOUT") { client.connect() }
            assertTrue(g.noLoss())
            val slowHandshake = g.client()
            g.open(slowHandshake, hello().apply { getJSONObject("policy").put("tickIntervalMs", 150) })
            assertTrue(withTimeout(3000) { g.loss() }.contains("respond"))
            assertFalse(slowHandshake.ready)
        }
    }

    @Test fun bufferPressureIsLocalAndApplicationFailuresAndProjectedEventsAreScrubbed() = runBlocking<Unit> {
        ClawFixture().use { g ->
            val client = g.client()
            val wire = g.open(client, hello().apply { getJSONObject("policy").put("maxBufferedBytes", 200) })
            expectClaw("BUSY") { client.rpc("agents.list", JSONObject().put("field", "a".repeat(150))) }
            assertEquals(listOf("connect"), g.methods.toList())
            val reply = g.answer("agents.list", json("""{"ok":false,"message":"private","body":"private",
                "error":{"cause":"private"},"extra":{"password":"private"}}""")) { client.rpc("agents.list") }
            assertFalse(reply.toString().contains("private"))
            wire.event("chat", json("""{"state":"delta","deltaText":"private",
                "message":{"content":"private","openclawDisplayContent":"Shown","display_content":"private"}}"""))
            val event = g.event().second
            assertFalse(event.toString().contains("private"))
            assertEquals("Shown", event.getJSONObject("message").getString("openclawDisplayContent"))
            wire.event("exec.approval.requested", json("""{"id":"pending","request":{"deviceToken":"private"}}"""))
            assertFalse(g.event().second.toString().contains("private"))
            assertEquals(listOf("connect", "agents.list"), g.methods.toList())
        }
    }
}
