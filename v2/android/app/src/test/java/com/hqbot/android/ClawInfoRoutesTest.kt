package com.hqbot.android

import com.hqbot.android.claw.ClawProtocol
import com.hqbot.android.clawinfo.infoMethods
import com.hqbot.android.clawinfo.infoScopes
import com.hqbot.android.clawpages.workspaceScopes
import org.junit.Assert.*
import org.junit.Test

class ClawInfoRoutesTest {
    @Test fun gatewayConfigurationAndDiagnosticsOpenFromSettingsOnlyWhenGranted() {
        val claw = Directory.shown(Engine.OPENCLAW, obj())
        val hermes = Directory.shown(Engine.HERMES, obj())
        for ((route, methods) in infoMethods) {
            val page = claw.single { it.id == route }
            assertTrue(hermes.none { it.id == route })
            assertFalse(clawAvailable(route) { false })
            for (method in methods) {
                assertTrue(method, clawAvailable(route) { it == method })
                assertTrue(method in infoScopes)
            }
            val work = route in listOf("openclaw:memory", "openclaw:activity")
            assertEquals(if (work) 2 else 3, Directory.path(page).size)
            assertEquals(work, page.pinnable)
            assertEquals(route, Directory.search(page.label, claw).first().id)
            assertEquals(1, Directory.search(page.label, claw).count { it.id == route })
        }
    }

    @Test fun scopeAndAdvertisementAreIndependentAndNoAdminPermissionIsInferred() {
        val read = listOf("operator.read")
        val sessions = listOf("operator.sessions.read")
        for ((method, scope) in infoScopes) {
            workspaceScopes[method]?.let { assertEquals(method, it, scope) }
            assertFalse(method, ClawProtocol.allowed(method, emptyList()))
            assertEquals(method, scope != "operator.admin", ClawProtocol.allowed(method, read))
            assertEquals(method, scope == "operator.sessions.read", ClawProtocol.allowed(method, sessions))
        }
        assertFalse(clawAvailable("openclaw:secrets") { ClawProtocol.allowed(it, read) })
        assertFalse(clawAvailable("openclaw:config") { it == "config.schema" && ClawProtocol.allowed(it, read) })
        assertTrue(clawAvailable("openclaw:memory") { it == "wiki.overview" && ClawProtocol.allowed(it, read) })
        assertTrue(clawAvailable("openclaw:activity") { it == "sessions.list" && ClawProtocol.allowed(it, sessions) })
        assertFalse(clawAvailable("openclaw:activity") { it == "audit.run.inspect" })
        assertFalse(ClawProtocol.allowed("config.set", read))
        assertFalse(ClawProtocol.allowed("secrets.resolve", read))
    }
}
