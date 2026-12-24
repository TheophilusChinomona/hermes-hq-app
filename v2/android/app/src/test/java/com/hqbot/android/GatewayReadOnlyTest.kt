package com.hqbot.android

import com.hqbot.android.claw.ClawProtocol
import com.hqbot.android.viewer.isViewerMessage
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

class GatewayReadOnlyTest {
    @Test fun accountFlagIsLocalAndMalformedValuesNeverRemoveRestrictions() {
        val initial = Account("demo-a", "Studio", "https://studio.example", Engine.HERMES)
        assertEquals(initial, Account.parse(initial.json()))
        val limited = initial.copy(readOnly = true)
        assertEquals(limited, Account.parse(limited.json()))
        for (bad in listOf("false", 0, org.json.JSONObject.NULL)) {
            assertTrue(Account.parse(initial.json().put(READ_ONLY, bad)).readOnly)
        }
        assertTrue(limited.copy(name = "Renamed").readOnly)
    }

    @Test fun newCallsAndCrossPurposePayloadsRequireExplicitReviewByDefault() {
        for (method in listOf("session.create", "session.mutate", "session.interrupt", "prompt.submit",
            "unknown.method", "session.redirect", "session.steer", "file.attach", "vault.unlock",
            "projects.update", "approval.respond", "display.lease.acquire", "message.react", "profiles.configure")) {
            assertFalse(method, GatewayReads.permits(method, obj()))
        }
        assertTrue(GatewayReads.permits("session.resume", obj("session_id" to "a", "profile" to "b")))
        assertFalse(GatewayReads.permits("session.resume", obj("session_id" to "a", "start" to true)))
        assertTrue(GatewayReads.permits("cron.manage", obj("action" to "list")))
        assertFalse(GatewayReads.permits("cron.manage", obj("action" to "run")))
        assertFalse(GatewayReads.permits("skills.manage", obj("action" to "install")))
        assertTrue(GatewayReads.permits("skills.manage", obj("action" to "browse")))
        assertTrue(GatewayReads.permits("groups.log", obj()))
        assertFalse(GatewayReads.permits("groups.send", obj()))
    }

    @Test fun disabledTransportStopsBeforeAnyHttpRequest() = runTest {
        var calls = 0
        val client = networkClient.newBuilder().addInterceptor { calls++; error("Unexpected network") }.build()
        val http = GatewayHttp("https://studio.example", obj("token" to "fixture"), client, readOnly = true) {}
        suspend fun rejected(block: suspend () -> Any) {
            val error = runCatching { block() }.exceptionOrNull()
            assertEquals(403, (error as? GatewayError)?.code)
        }
        rejected { http.request("/api/profiles/ivy", "DELETE") }
        rejected { http.request("/api/profiles", "POST", obj()) }
        rejected { http.request("/api/auth/ws-ticket", "POST") }
        rejected { http.upload("/api/files/upload", "test.txt", byteArrayOf(1), "default") }
        rejected { http.pluginSocket("/api/plugins/hermes-hq-push/terminal", emptyMap()) }
        assertEquals(0, calls)
    }

    @Test fun onlyBrowserViewingMessagesAndOpenClawReadsRemainAvailable() {
        for (type in listOf("ack", "pong", "hello", "view", "tab", "follow")) assertTrue(isViewerMessage(obj("type" to type)))
        for (type in listOf("take", "give", "navigate", "mouse", "input", "keyboard", "unknown"))
            assertFalse(isViewerMessage(obj("type" to type)))
        for (name in listOf("chat.history", "agents.list", "sessions.list", "question.get", "exec.approval.list"))
            assertTrue(name, ClawProtocol.observation(name))
        for (name in listOf("chat.send", "sessions.patch", "sessions.create", "question.resolve", "progressCard.refresh",
            "sessions.companion.ask", "sessions.companion.reset", "unreviewed.method"))
            assertFalse(name, ClawProtocol.observation(name))
    }

    @Test fun pinsAndSearchFollowTheSameAvailableDestinations() {
        val pages = Directory.shown(Engine.HERMES, obj())
        val available = pages.filter { GatewayReads.available(it.id, true) }
        val saved = listOf("bots", "terminal", "browser")
        assertFalse("terminal" in Directory.visible(saved, available))
        assertTrue("terminal" in Directory.visible(saved, pages))
        assertTrue("browser" in Directory.visible(saved, available))
        assertTrue(Directory.search("terminal", available, false).none { it.id == "terminal" })
        assertEquals(READ_ONLY, searchControls("read-only gateway", available, Engine.HERMES).single().key)
    }
}
