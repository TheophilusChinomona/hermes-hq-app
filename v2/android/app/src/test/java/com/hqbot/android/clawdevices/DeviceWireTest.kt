package com.hqbot.android.clawdevices

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DeviceWireTest {
    private val sample = DeviceDemo(1_800_000_000_000L)
    private val owner = sample.owner
    private val wire = DeviceWire(owner)

    @Test fun onlyNamedReadsAndSingleRecordRemovalsAreAvailable() {
        assertEquals(mapOf(
            "device.pair.list" to "operator.pairing",
            "node.pair.list" to "operator.pairing",
            "node.list" to "operator.read",
            "node.describe" to "operator.read",
            "system.info" to "operator.read",
            "system-presence" to "operator.read",
        ), deviceReadScopes)
        assertEquals(mapOf(
            "device.pair.remove" to "operator.pairing", "node.pair.remove" to "operator.pairing",
        ), deviceWriteScopes)
        for (op in DeviceRead.entries.filter { it != DeviceRead.Describe }) {
            assertEquals(0, op.params(null).length())
            assertThrows(IllegalArgumentException::class.java) { op.params(DeviceDemo.PHONE) }
        }
        val params = DeviceRead.Describe.params(DeviceDemo.MINI)
        assertEquals(1, params.length())
        assertEquals(DeviceDemo.MINI, params.getString("nodeId"))
        assertThrows(IllegalArgumentException::class.java) { DeviceRead.Describe.params(null) }
        assertThrows(IllegalArgumentException::class.java) { DeviceRead.Describe.params("not/an/id") }
    }

    @Test fun devicesAndNodesJoinByIdAndOlderPairingsStaySearchable() = runBlocking {
        val devices = DeviceReader(sample.link) { true }.load()
        assertTrue(devices.problems.isEmpty())
        assertEquals(4, devices.entries.size)
        assertEquals(3, devices.connectedCount)
        assertEquals(3, devices.liveCount)
        assertEquals(3, devices.groups.size)
        assertEquals(2, devices.requests.size)
        val laptop = devices.groups.single { it.first.id == DeviceDemo.LAPTOP }
        assertEquals(DeviceDemo.EARLIER, laptop.older.single().id)
        assertTrue(laptop.older.single().automatic)
        assertEquals("macOS 15", laptop.first.platform)
        val mini = devices.entries.getValue(DeviceDemo.MINI)
        assertEquals("Device and node", mini.kind)
        assertEquals(listOf("operator", "node"), mini.roles)
        assertEquals("Connected", mini.status)
        assertEquals("1 of 4 in use", mini.node?.stats?.slots)
        assertEquals(63, mini.node?.stats?.memoryPercent)
        assertEquals(29, mini.node?.stats?.diskPercent)
        assertEquals(1, devices.filtered("offline", owner.self).size)
        assertEquals(DeviceDemo.EARLIER, devices.filtered("macOS 14", owner.self).single().first.id)
        assertEquals(DeviceDemo.PHONE, devices.filtered("THIS DEVICE", owner.self).single().first.id)
        assertEquals(4, devices.filtered("operator.read", owner.self).size)
        assertTrue(devices.filtered("outside", owner.self).isEmpty())
        assertTrue(devices.requests.single { it.node }.matches("canvas"))
        assertTrue(devices.requests.single { !it.node }.matches("operator.read"))
    }

    @Test fun pendingRequestsCarryIdentityRepairAndEscalationContext() {
        val paired = JSONObject().put("deviceId", DeviceDemo.LAPTOP).put("displayName", "Tablet")
            .put("operatorLabel", "Spare tablet").put("role", "operator")
            .put("scopes", JSONArray().put("operator.read"))
        val request = JSONObject().put("id", "request-1").put("deviceId", DeviceDemo.LAPTOP)
            .put("roles", JSONArray().put("operator")).put("role", "node").put("ts", 900L)
            .put("scopes", JSONArray().put("operator.write")).put("isRepair", true)
        val result = wire.pairings(JSONObject().put("paired", JSONArray().put(paired))
            .put("pending", JSONArray().put(request)), node = false)
        val known = result.paired!!.single()
        val pending = result.pending.single()
        assertEquals("Spare tablet", known.identity.name)
        assertEquals(listOf("operator", "node"), pending.roles)
        assertEquals(900L, pending.requestedAt)
        assertTrue(pending.repair)
        assertEquals("Additional role requested", pending.reason(known))
        assertEquals("Additional scopes requested", pending.copy(roles = known.roles).reason(known))
        assertEquals("Reconnect details changed", pending.copy(roles = known.roles, scopes = known.scopes).reason(known))
        assertEquals("New device pairing request", pending.reason(null))
        assertEquals("New node pairing request", pending.copy(node = true).reason(known))
    }

    @Test fun presenceFiltersDisconnectsAndNeverInventsPairedAccess() {
        val rows = JSONArray()
            .put(JSONObject().put("mode", "gateway").put("platform", "linux"))
            .put(JSONObject().put("deviceId", "ignored").put("reason", "DISCONNECT"))
            .put(JSONObject().put("instanceId", "old").put("platform", "ios 18").put("ts", 104L))
        val live = wire.presence(JSONObject().put("presence", rows))
        val paired = wire.pairings(JSONObject().put("paired", JSONArray().put(JSONObject().put("id", "old"))), false)
        val result = DeviceInventory(paired, null, null, live, null, emptySet())
        assertEquals(1, result.liveCount)
        assertEquals("Linux", result.gateway?.identity?.platform)
        val old = result.entries.getValue("old")
        assertEquals("iOS 18", old.platform)
        assertEquals("Connection unknown", old.status)
        assertEquals(104L, old.seenAt)
        assertFalse(old.device!!.explicitId)
        assertNull(result.verifiedSelf("old"))
        assertNull(result.proof(owner, "old", Unpair.Device))
    }

    @Test fun diagnosticsProjectNumericStatsAndKnownCapabilitiesWithoutBodies() {
        val hidden = "excluded-marker"
        val node = JSONObject().put("nodeId", DeviceDemo.MINI).put("version", "2.0")
            .put("displayName", "Authorization $hidden").put("remoteIp", hidden).put("host", hidden)
            .put("publicKey", hidden).put("logs", JSONArray().put(hidden)).put("commands", JSONArray().put(hidden))
            .put("caps", JSONArray().put("camera").put("camera").put("pi-sessions").put(hidden))
            .put("workerSlots", JSONObject().put("total", 5).put("active", 3))
            .put("hostStats", JSONObject().put("memTotal", 80).put("memFree", 60).put("cpuPercent", 200)
                .put("disks", JSONArray().put(JSONObject().put("path", hidden).put("totalBytes", 100).put("freeBytes", 64))))
        val report = wire.report(node, DeviceDemo.MINI)
        assertEquals(25, report.stats?.memoryPercent)
        assertEquals(36, report.stats?.diskPercent)
        assertNull(report.stats?.cpuPercent)
        assertEquals("3 of 5 in use", report.stats?.slots)
        assertEquals(listOf("1 runtime", "Camera"), report.capabilities)
        assertFalse(report.toString().contains(hidden))
        val paired = wire.nodes(JSONObject().put("nodes", JSONArray().put(node))).single()
        assertNull(paired.identity.displayName)
        assertFalse(paired.complete)
        assertFalse(paired.toString().contains(hidden))
        assertThrows(InvalidDeviceReply::class.java) { wire.report(node, DeviceDemo.LAPTOP) }
        assertThrows(InvalidDeviceReply::class.java) { wire.report(JSONObject(), DeviceDemo.MINI) }
        assertThrows(InvalidDeviceReply::class.java) { wire.report(node.put("private", true), DeviceDemo.MINI) }
    }

    @Test fun untrustedTextCannotBecomeAnIdentityOrAConfirmationLabel() {
        for (raw in listOf("This device", "demo\nlaptop", "desk\u202Etx", "label@example.com",
            "sample.example.com", "demo://gateway", "Private key snippet", "Bearer example", "x".repeat(128))) {
            assertNull(deviceLabel(raw))
        }
        assertEquals("Study tablet (blue)", deviceLabel("Study tablet (blue)"))
        assertNull(publicDeviceId(" a"))
        assertNull(publicDeviceId(JSONObject.NULL))
        assertFalse(authenticatedId(DeviceDemo.LAPTOP.uppercase()))
        assertFalse(authenticatedId(DeviceDemo.PHONE + " "))
        assertTrue(authenticatedId(DeviceDemo.MINI))
    }

    @Test fun duplicatesAliasesConflictsPrivateRowsAndPartialListsFailClosed() {
        val row = JSONObject().put("deviceId", DeviceDemo.PHONE)
        for (bad in listOf(
            JSONObject(),
            JSONObject().put("paired", JSONObject.NULL),
            JSONObject().put("paired", JSONArray().put(row).put(row)),
            JSONObject().put("paired", JSONArray().put(JSONObject().put("deviceId", DeviceDemo.PHONE).put("id", DeviceDemo.MINI))),
            JSONObject().put("paired", JSONArray().put(JSONObject().put("deviceId", DeviceDemo.MINI).put("connected", "true"))),
            JSONObject().put("paired", JSONArray().put(JSONObject().put("deviceId", DeviceDemo.MINI).put("sensitive", true))),
            JSONObject().put("paired", JSONArray().put(row)).put("hasMore", true),
            JSONObject().put("paired", JSONArray().put(row)).put("pairedCount", 2),
            JSONObject().put("paired", JSONArray().put(row)).put("accountId", "other"),
            JSONObject().put("paired", JSONArray().put(row)).put("agentId", "another"),
            JSONObject().put("paired", JSONArray().put(row)).put("selfDeviceId", DeviceDemo.LAPTOP),
            JSONObject().put("paired", JSONArray().put(row)).put("success", "true"),
        )) {
            assertThrows(InvalidDeviceReply::class.java) { wire.pairings(bad, false) }
        }
    }
}
