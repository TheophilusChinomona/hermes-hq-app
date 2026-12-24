package com.hqbot.android.claw

import com.hqbot.android.Bubble
import com.hqbot.android.ChatSnapshot
import com.hqbot.android.ClawApprovalTracker
import com.hqbot.android.GatewayError
import com.hqbot.android.GatewayEvent
import com.hqbot.android.ReconnectState
import com.hqbot.android.ThreadRef
import com.hqbot.android.clawDetails
import com.hqbot.android.completedRunVisible
import com.hqbot.android.consume
import com.hqbot.android.gatewayAddress
import com.hqbot.android.isTerminalError
import com.hqbot.android.loadClawSections
import com.hqbot.android.maskFields
import com.hqbot.android.obj
import com.hqbot.android.pairingCode
import com.hqbot.android.sanitizePickName
import com.hqbot.android.terminalClawErrors
import com.hqbot.android.timeline
import com.hqbot.android.toBubbles
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.EOFException
import java.util.Base64
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException

class ClawIntegrationTest {
    private val otto = ClawBot("otto", "Otto", "", true, "agent:otto:main", "writer", "sample", "", 0L)
    private val wren = ClawBot("wren", "Wren", "", false, "agent:wren:main", "writer", "sample", "", 0L)
    private val bots = listOf(otto, wren)
    private val pinHex = "ab".repeat(32)
    private val pinFormatted = List(32) { "AB" }.joinToString(":")

    @Test fun pairingCodePreservesPinChecksExpiryAndNormalizesCaseAndIpv6() {
        val inner = JSONObject().put("url", "https://studio.example.com/gw").put("bootstrapToken", "demo-boot-123")
            .put("tlsFingerprint", pinHex)
        val encoded = Base64.getUrlEncoder().withoutPadding().encodeToString(inner.toString().toByteArray())
        val (base, creds) = pairingCode("OC-PAIR://$encoded")
        assertEquals("wss://studio.example.com/gw", base)
        assertEquals("demo-boot-123", creds.getString("bootstrapToken"))
        assertEquals(pinFormatted, creds.getString("tlsFingerprint"))

        val wrapped = JSONObject().put("setupCode", encoded).put("tlsFingerprint", "cd".repeat(32))
        assertThrows(GatewayError::class.java) { pairingCode(wrapped.toString()) }

        val ipv6 = JSONObject().put("tls", true).put("host", "::1").put("port", 18789)
            .put("bootstrapToken", "demo-boot-v6").put("tlsFingerprint", pinHex)
        val (v6Base, v6Creds) = pairingCode(ipv6.toString())
        assertEquals("wss://[::1]:18789", v6Base)
        assertEquals(pinFormatted, v6Creds.getString("tlsFingerprint"))

        val trailing = JSONObject().put("url", "https://studio.example.com/gw/").put("bootstrapToken", "demo-boot-slash")
        val (slashBase, _) = pairingCode(trailing.toString())
        assertEquals("wss://studio.example.com/gw/", slashBase)
        assertEquals("wss://studio.example.com/gw/", gatewayAddress("wss://studio.example.com/gw/", true))
        assertNotEquals(ClawSetup.endpoint(slashBase), ClawSetup.endpoint("wss://studio.example.com/gw"))

        val overflowPort = JSONObject().put("tls", true).put("host", "studio.example.com")
            .put("port", 4_294_967_297L + 18789L).put("bootstrapToken", "demo-port")
        assertThrows(GatewayError::class.java) { pairingCode(overflowPort.toString()) }

        val expired = JSONObject().put("url", "wss://studio.example.com/gw").put("bootstrapToken", "old")
            .put("expiresAtMs", 1L)
        assertThrows(GatewayError::class.java) { pairingCode(expired.toString()) }
    }

    @Test fun chatEventsClearWithheldPartialTextAndUpdateToolProgressInPlace() {
        val ref = ThreadRef("otto", "agent:otto:main", "Bot Chat")
        val start = ChatSnapshot(ref, "agent:otto:main")
        val status = start.consume(GatewayEvent("message.start", ref.sid, JSONObject().put("run_id", "r1")))
        assertTrue(status.running)
        assertTrue(status.rows.isEmpty())

        val streaming = status.consume(GatewayEvent("message.replace", ref.sid,
            JSONObject().put("run_id", "r1").put("text", "Temporary")))
        assertEquals("Temporary", streaming.rows.single().text)
        val cleared = streaming.consume(GatewayEvent("message.complete", ref.sid,
            JSONObject().put("run_id", "r1").put("text", "")))
        assertTrue(cleared.rows.isEmpty())
        assertFalse(cleared.running)

        val emptyReplace = streaming.consume(GatewayEvent("message.replace", ref.sid,
            JSONObject().put("run_id", "r1").put("text", "")))
        assertTrue(emptyReplace.rows.isEmpty())

        val abortedEmpty = streaming.consume(GatewayEvent("turn.interrupted", ref.sid,
            JSONObject().put("run_id", "r1").put("text", "")))
        assertTrue(abortedEmpty.rows.isEmpty())

        val abortedPartial = streaming.consume(GatewayEvent("turn.interrupted", ref.sid,
            JSONObject().put("run_id", "r1").put("text", "Kept")))
        assertEquals("Kept", abortedPartial.rows.single().text)
        assertFalse(abortedPartial.rows.single().partial)

        val toolFirst = start
            .consume(GatewayEvent("tool.start", ref.sid,
                JSONObject().put("tool_id", "t1").put("name", "read").put("summary", "Opening")))
            .consume(GatewayEvent("message.replace", ref.sid,
                JSONObject().put("run_id", "r2").put("text", "Working")))
        val progressed = toolFirst.consume(GatewayEvent("tool.progress", ref.sid,
            JSONObject().put("tool_id", "t1").put("name", "read").put("summary", "Halfway")))
        assertEquals(listOf("tool", "assistant"), progressed.rows.map { it.role })
        assertEquals("Halfway", progressed.rows.first().text)

        val priorReply = start.copy(rows = listOf(Bubble("r0", "assistant", "Earlier", partial = false)))
        val withheldEvent = GatewayEvent("message.complete", ref.sid, JSONObject().put("run_id", "r1").put("text", ""))
        val afterWithheld = priorReply
            .consume(GatewayEvent("message.replace", ref.sid, JSONObject().put("run_id", "r1").put("text", "Temp")))
            .consume(withheldEvent)
        assertNull(completedRunVisible(priorReply, afterWithheld, withheldEvent))
        val visibleEvent = GatewayEvent("message.complete", ref.sid, JSONObject().put("run_id", "r2").put("text", "Done"))
        val afterVisible = priorReply.consume(visibleEvent)
        assertEquals("Done", completedRunVisible(priorReply, afterVisible, visibleEvent)?.text)
        val duplicateEvent = GatewayEvent("message.complete", ref.sid, JSONObject().put("text", "Done"))
        assertNull(completedRunVisible(afterVisible, afterVisible, duplicateEvent))
        val emptyInterrupt = GatewayEvent("turn.interrupted", ref.sid, JSONObject().put("run_id", "r3").put("text", ""))
        assertNull(completedRunVisible(priorReply, priorReply.consume(emptyInterrupt), emptyInterrupt))
        val keptInterrupt = GatewayEvent("turn.interrupted", ref.sid, JSONObject().put("run_id", "r4").put("text", "Partial"))
        assertEquals("Partial", completedRunVisible(priorReply, priorReply.consume(keptInterrupt), keptInterrupt)?.text)
        val emptyError = GatewayEvent("turn.error", ref.sid, JSONObject().put("run_id", "r5").put("text", "").put("error", "Boom"))
        assertNull(completedRunVisible(priorReply, priorReply.consume(emptyError), emptyError))
        val keptError = GatewayEvent("turn.error", ref.sid, JSONObject().put("run_id", "r6").put("text", "Stopped"))
        assertEquals("Stopped", completedRunVisible(priorReply, priorReply.consume(keptError), keptError)?.text)
    }

    @Test fun terminalErrorClassificationAndReconnectStateGateAutoRetry() {
        assertTrue(isTerminalError(GatewayError("Expired", 401)))
        val expectedTerminal = setOf(
            "UNAUTHORIZED", "PAIRING_REQUIRED", "PROTOCOL_MISMATCH", "CERTIFICATE_MISMATCH",
            "INVALID_CREDENTIALS", "BOOTSTRAP_TOKEN_INVALID", "DEVICE_TOKEN_REQUIRED",
            "FORBIDDEN", "NO_AGENTS", "SAVE_FAILED", "INVALID_ADDRESS",
        )
        assertEquals(expectedTerminal, terminalClawErrors)
        for (code in expectedTerminal) {
            assertTrue(code, isTerminalError(ClawException(code, "Stopped")))
        }
        assertTrue(gatewayError(JSONObject().put("code", "FORBIDDEN")
            .put("details", JSONObject().put("code", "AUTH_SCOPE_MISMATCH")), false).isAccountError())
        assertTrue(gatewayError(JSONObject().put("code", "FORBIDDEN")
            .put("details", JSONObject().put("code", "OPERATOR_ACCESS_DENIED")), false).isAccountError())
        val tokenMismatch = gatewayError(JSONObject().put("code", "FORBIDDEN")
            .put("details", JSONObject().put("code", "AUTH_TOKEN_MISMATCH")), false)
        assertEquals("UNAUTHORIZED", tokenMismatch.code)
        assertTrue(tokenMismatch.isAccountError())
        val deviceAuthFail = gatewayError(JSONObject().put("code", "FORBIDDEN")
            .put("details", JSONObject().put("code", "DEVICE_AUTH_SIGNATURE_INVALID")), false)
        assertEquals("UNAUTHORIZED", deviceAuthFail.code)
        assertTrue(deviceAuthFail.isAccountError())
        assertTrue(gatewayError(JSONObject().put("code", "PAIRING_REQUIRED"), false).isAccountError())
        assertTrue(gatewayError(JSONObject().put("code", "BOOTSTRAP_TOKEN_INVALID"), false).isAccountError())
        val authRateLimited = gatewayError(JSONObject().put("code", "FORBIDDEN")
            .put("details", JSONObject().put("code", "AUTH_RATE_LIMITED").put("retryAfterMs", 2500)), false)
        assertEquals("RATE_LIMITED", authRateLimited.code)
        assertEquals(2500L, authRateLimited.retryAfterMs)
        assertTrue(authRateLimited.isAccountError())
        assertFalse(gatewayError(JSONObject().put("code", "FORBIDDEN"), false).isAccountError())
        assertTrue(isTerminalError(SSLPeerUnverifiedException("pin mismatch")))
        assertTrue(isTerminalError(SSLHandshakeException("untrusted")))
        assertFalse(isTerminalError(SSLHandshakeException("EOF").apply { initCause(EOFException()) }))
        for (transient in listOf("CONNECTION_LOST", "TIMEOUT", "RATE_LIMITED", "BUSY")) {
            assertFalse(transient, isTerminalError(ClawException(transient, "Retry")))
        }

        val state = ReconnectState()
        assertEquals(1_000L, state.onFailure(ClawException("CONNECTION_LOST", "Drop"), allowAutoRetry = true))
        assertTrue(state.canAutoRetry())
        assertNull(state.onFailure(ClawException("CERTIFICATE_MISMATCH", "Bad pin"), allowAutoRetry = true))
        assertFalse(state.canAutoRetry())
        assertNull(state.onFailure(ClawException("CONNECTION_LOST", "Drop"), allowAutoRetry = true))
        state.onManualRetry()
        assertTrue(state.canAutoRetry())
        assertEquals(1_000L, state.onFailure(ClawException("CONNECTION_LOST", "Drop"), allowAutoRetry = true))
    }

    @Test fun approvalTrackerEnforcesFamilyOwnerContextAndIdOnlyLifecycle() {
        val now = 10_000L
        val tracker = ClawApprovalTracker()
        assertNull(tracker.handle("custom.approval.requested", JSONObject().put("id", "a1")
            .put("sessionKey", "agent:otto:main"), bots, now))
        assertNull(tracker.handle("exec.approval.requested", JSONObject().put("id", "a1")
            .put("sessionKey", "agent:otto:main").put("agentId", "wren"), bots, now))
        assertNull(tracker.handle("exec.approval.requested", JSONObject().put("id", "a1")
            .put("sessionKey", "agent:otto:main")
            .put("request", JSONObject().put("sessionKey", "agent:wren:main")), bots, now))
        assertNull(tracker.handle("exec.approval.requested", JSONObject().put("id", "a1")
            .put("sessionKey", "agent:otto:main")
            .put("request", JSONObject().put("command", "ls").put("expiresAtMs", now - 1)), bots, now))

        val requested = tracker.handle("exec.approval.requested", JSONObject().put("id", "a2")
            .put("sessionKey", "agent:otto:main")
            .put("request", JSONObject().put("command", "ls").put("cwd", "/Users/me").put("expiresAtMs", now + 5000)),
            bots, now)
        assertNotNull(requested)
        assertEquals("otto", requested!!.first)
        assertEquals("approval.request", requested.second.name)
        assertEquals("/Users/me", requested.second.payload.getString("cwd"))
        assertEquals(now + 5000, requested.second.payload.getLong("deadline_at"))

        // Unrelated family (even with matching session), missing ID, or conflicting session must not remove the exec request.
        assertNull(tracker.handle("plugin.approval.removed", JSONObject().put("id", "a2"), bots, now))
        assertNull(tracker.handle("plugin.approval.resolved", JSONObject().put("id", "a2")
            .put("sessionKey", "agent:otto:main"), bots, now))
        assertNull(tracker.handle("exec.approval.removed", JSONObject().put("sessionKey", "agent:otto:main"), bots, now))
        assertNull(tracker.handle("exec.approval.resolved", JSONObject().put("id", "a2")
            .put("sessionKey", "agent:wren:main"), bots, now))

        // Simultaneous exec and plugin approvals sharing an ID remain distinct through consume().
        val ref = ThreadRef("otto", "agent:otto:main", "Bot Chat")
        val pluginReq = tracker.handle("plugin.approval.requested", JSONObject().put("id", "a2")
            .put("sessionKey", "agent:otto:main")
            .put("request", JSONObject().put("command", "echo").put("expiresAtMs", now + 5000)),
            bots, now)!!
        val both = ChatSnapshot(ref, ref.sid).consume(requested.second).consume(pluginReq.second)
        assertEquals(2, both.questions.size)
        assertEquals(setOf("exec", "plugin"), both.questions.map { it.family }.toSet())
        val wrongFamilyEvent = both.consume(GatewayEvent("approval.resolved", ref.sid,
            JSONObject().put("request_id", "a2").put("family", "openclaw")))
        assertEquals(2, wrongFamilyEvent.questions.size)
        val missingFamilyEvent = both.consume(GatewayEvent("approval.resolved", ref.sid,
            JSONObject().put("request_id", "a2")))
        assertEquals(2, missingFamilyEvent.questions.size)
        val pluginResolved = tracker.handle("plugin.approval.resolved", JSONObject().put("id", "a2")
            .put("sessionKey", "agent:otto:main"), bots, now)!!
        val onlyExec = both.consume(pluginResolved.second)
        assertEquals(1, onlyExec.questions.size)
        assertEquals("exec", onlyExec.questions.single().family)

        // ID-only removal in the matching family recovers the original agent/session once.
        val removed = tracker.handle("exec.approval.removed", JSONObject().put("id", "a2"), bots, now)
        assertEquals("otto", removed!!.first)
        assertEquals("agent:otto:main", removed.second.session)
        assertEquals("approval.cancelled", removed.second.name)
        assertNull(tracker.handle("exec.approval.removed", JSONObject().put("id", "a2"), bots, now))

        val ignored = onlyExec.consume(GatewayEvent("approval.resolved", ref.sid, JSONObject()))
        assertEquals(1, ignored.questions.size)
        val cleared = onlyExec.consume(removed.second)
        assertTrue(cleared.questions.isEmpty())
    }

    @Test fun historyToBubblesPreservesFailedToolsWhenToolActivityIsDisabled() {
        val session = ClawCodec.session(otto, "agent:otto:main", JSONObject())
        val failedTool = ClawTool("t1", "exec", "complete", "Tool failed.", failed = true)
        val okTool = ClawTool("t2", "read", "complete", "OK", failed = false)
        val history = ClawHistory(
            session = session,
            messages = listOf(
                ClawMessage("m1", "tool", "exec", 1L, tool = failedTool),
                ClawMessage("m2", "tool", "read", 2L, tool = okTool),
                ClawMessage("m3", "assistant", "Summary", 3L),
            ),
            nextOffset = null,
            windowReset = false,
            inFlight = null,
            usage = null,
            contextWindow = null,
        )
        val bubbles = history.toBubbles()
        assertTrue(bubbles[0].failed)
        assertFalse(bubbles[1].failed)
        val timeline = ChatSnapshot(ThreadRef("otto", "agent:otto:main", "Bot Chat"), "agent:otto:main", bubbles)
            .timeline(obj("tools" to false), "")
        assertEquals(listOf("m1", "m3"), timeline.rows.map { it.key })
    }

    @Test fun clawDetailsFilterExpiredScopedApprovalsAndHiddenMemoryAndMaskSecrets() {
        val now = 10_000L
        val approvals = JSONObject().put("approvals", JSONArray()
            .put(JSONObject().put("request", JSONObject().put("command", "ls").put("cwd", "/Users/me")
                .put("agentId", "otto").put("expiresAtMs", now + 1000)))
            .put(JSONObject().put("request", JSONObject().put("command", "rm").put("agentId", "otto")
                .put("expiresAtMs", now - 1)))
            .put(JSONObject().put("status", "resolved").put("request", JSONObject().put("command", "cat")
                .put("agentId", "otto")))
            .put(JSONObject().put("request", JSONObject().put("command", "pwd").put("agentId", "wren"))))
        val shown = clawDetails("exec.approval.list", approvals, profile = "otto", now = now)
        assertEquals(1, shown.size)
        assertEquals("ls", shown.single().name)
        assertTrue(shown.single().detail.contains("/Users/me"))

        val memory = JSONObject().put("results", JSONArray()
            .put(JSONObject().put("path", "hidden.md").put("snippet", "secret").put("modelOnly", true))
            .put(JSONObject().put("path", "empty.md").put("snippet", "secret").put("openclawDisplayContent", ""))
            .put(JSONObject().put("path", "ok.md").put("snippet", "secret").put("openclawDisplayContent", "Visible")))
        val notes = clawDetails("memory.search", memory, profile = "otto", now = now)
        assertEquals(1, notes.size)
        assertEquals("Visible", notes.single().detail)

        val raw = "x".repeat(70) + " api_token_v2: val1\n" +
            "GITHUB_PAT=val2\nhttps://example.com/view?access_token=val3\n" +
            "AIzaSyDummyKeyValue1234567890"
        val masked = maskFields(raw)
        for (secret in listOf("val1", "val2", "val3", "AIzaSyDummyKeyValue1234567890")) {
            assertFalse(secret, masked.contains(secret))
        }
    }

    @Test fun sanitizePickNameMatchesClawTextFilename() {
        for (raw in listOf("Report #1.pdf", "FAQ?.md", " notes.pdf ", "..", "/Users/me/it's.txt")) {
            val cleaned = sanitizePickName(raw)
            assertEquals(raw, cleaned, ClawText.filename(cleaned))
            assertTrue(cleaned.isNotBlank())
        }
        assertTrue(sanitizePickName("Report #1.pdf").endsWith(".pdf"))
        assertTrue(sanitizePickName("FAQ?.md").endsWith(".md"))
    }

    @Test fun loadClawSectionsIsolatesSiblingFailuresAndRethrowsConnectionLoss() = runBlocking<Unit> {
        val partial = loadClawSections(listOf("usage.status", "usage.cost"), "otto") { method, _ ->
            if (method == "usage.status") throw ClawException("UNKNOWN_METHOD", "Unsupported")
            JSONObject().put("daily", JSONArray().put(JSONObject().put("date", "2026-12-20").put("totalTokens", 12)))
        }
        assertEquals(1, partial.size)
        assertEquals("2026-12-20", partial.single().name)

        expectClaw("CONNECTION_LOST") {
            loadClawSections(listOf("usage.status", "usage.cost"), "otto") { _, _ ->
                throw ClawException("CONNECTION_LOST", "Dropped")
            }
        }
    }
}
