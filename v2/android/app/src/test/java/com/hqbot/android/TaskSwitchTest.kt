package com.hqbot.android

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TaskSwitchTest {
    private class Server(scope: CoroutineScope, override val readOnly: Boolean = false) :
        HqApi by DemoGateway("ivy", SampleWorkspace(), scope, {}) {
        override val demo = false
        var current = obj("enabled" to true, "capture" to "ask", "newField" to obj("retain" to true))
        var writes = 0
        var deny = false
        var ignore = false
        var loseReceipt = false
        var afterRead = {}
        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
            assertEquals("default", profile)
            assertEquals("/api/plugins/hermes-hq-push/tasks/settings", path)
            if (method == "GET") return current.copyObject().also { afterRead() }
            assertEquals("PUT", method)
            writes++
            if (deny) return obj("ok" to false)
            val received = requireNotNull(body)
            if (!ignore) current = received.copyObject()
            if (loseReceipt) error("Disconnected after upload")
            return received
        }
    }

    @Test fun switchPreservesOtherBotSettingsAndNewGatewayFields() = runTest {
        val server = Server(this)
        val settings = TaskSwitchWire(server) { true }
        assertEquals(TaskSwitchValue(true, true), settings.read())
        server.current.put("capture", "auto")
        settings.change(true, false)
        assertEquals(TaskSwitchValue(false, true), settings.read())
        settings.change(false, true)
        assertEquals(2, server.writes)
        assertEquals("auto", server.current.text("capture"))
        assertTrue(server.current.child("newField").getBoolean("retain"))
    }

    @Test fun missingMalformedAndChangedFieldsCannotBeToggled() = runTest {
        val server = Server(this)
        val settings = TaskSwitchWire(server) { true }
        server.current.remove("enabled")
        assertEquals(TaskSwitchValue(null, false), settings.read())
        server.current.put("enabled", "false")
        assertEquals(TaskSwitchValue(null, false), settings.read())
        server.current.put("enabled", false)
        assertTrue(runCatching { settings.change(true, false) }.isFailure)
        assertEquals(0, server.writes)
    }

    @Test fun staleAndReadOnlyGatewaysNeverWrite() = runTest {
        val server = Server(this, readOnly = true)
        val settings = TaskSwitchWire(server) { true }
        assertFalse(settings.read().writable)
        assertTrue(runCatching { settings.change(true, false) }.isFailure)
        assertEquals(0, server.writes)
        val changed = Server(this)
        var active = true
        changed.afterRead = { active = false }
        assertTrue(runCatching { TaskSwitchWire(changed) { active }.change(true, false) }.isFailure)
        assertEquals(0, changed.writes)
    }

    @Test fun failedWriteAndContradictoryReadbackNeverReportSuccessfulChange() = runTest {
        val server = Server(this)
        val settings = TaskSwitchWire(server) { true }
        server.deny = true
        assertTrue(runCatching { settings.change(true, false) }.isFailure)
        server.deny = false
        server.ignore = true
        assertTrue(runCatching { settings.change(true, false) }.isFailure)
        assertEquals(true, settings.read().enabled)
        assertEquals(2, server.writes)
    }

    @Test fun interruptedWriteRequiresFreshReadAndDoesNotReplay() = runTest {
        val server = Server(this)
        val settings = TaskSwitchWire(server) { true }
        server.loseReceipt = true
        assertTrue(runCatching { settings.change(true, false) }.isFailure)
        assertEquals(false, settings.read().enabled)
        assertEquals(1, server.writes)
    }

    @Test fun localHidingAndGatewayPauseBothSuspendDueAlertsAndTaskNavigation() {
        val prefs = obj("notifications" to true, AlertKind.TASK.preference to true)
        fun available() = Directory.shown(Engine.HERMES, prefs).any { it.id == "tasks" }
        assertTrue(available() && prefs.taskRemindersEnabled())
        prefs.put(GATEWAY_TASKS, false)
        assertFalse(available())
        assertFalse(prefs.taskRemindersEnabled())
        prefs.put("showTasks", false).put(GATEWAY_TASKS, true)
        assertFalse(available())
        assertFalse(prefs.taskRemindersEnabled())
    }
}
