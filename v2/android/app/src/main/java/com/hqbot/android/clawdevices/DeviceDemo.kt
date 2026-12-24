package com.hqbot.android.clawdevices

import org.json.JSONArray
import org.json.JSONObject

/** A new, isolated fictional gateway per demo. It has no HqApi, storage or transport. */
internal class DeviceDemo(private val now: Long = System.currentTimeMillis()) {
    private val devices = mutableSetOf(PHONE, LAPTOP, EARLIER, MINI)
    private val nodes = mutableSetOf(MINI)
    val owner = DeviceOwner(
        account = "sample", profile = "Otto", self = PHONE, profiles = setOf("Otto"), readOnly = false,
        grants = deviceReadScopes.keys + deviceWriteScopes.keys, fictional = true,
    )
    val link = DeviceLink(owner, { true }, { op, params -> read(op, params) }, { submit(it) })

    private fun device(id: String, name: String, platform: String, age: Long, online: Boolean) = JSONObject()
        .put("deviceId", id).put("displayName", name).put("platform", platform).put("connected", online)
        .put("approvedAtMs", now - age).put("lastSeenAtMs", now - if (online) 20_000L else age / 2)
        .put("approvedVia", if (id == EARLIER) "silent" else "manual")
        .put("clientId", "hermes-hq").put("clientMode", "ui").put("role", "operator")
        .put("scopes", JSONArray().put("operator.read").put("operator.write"))

    private fun stats() = JSONObject().put("cpuCount", 8).put("loadAverage", JSONArray().put(1.4))
        .put("memoryTotalBytes", 16_000_000_000L).put("memoryFreeBytes", 6_000_000_000L)
        .put("diskTotalBytes", 500_000_000_000L).put("diskAvailableBytes", 355_000_000_000L)
        .put("updatedAtMs", now - 12_000L)

    private fun node() = JSONObject().put("nodeId", MINI).put("displayName", "Workshop mini")
        .put("platform", "linux").put("coreVersion", "2.0.3").put("paired", true).put("connected", true)
        .put("approvedAtMs", now - 18 * DAY).put("connectedAtMs", now - 2 * DAY)
        .put("hostStats", stats()).put("workerSlots", JSONObject().put("capacity", 4).put("available", 3))
        .put("caps", JSONArray().put("browser").put("canvas").put("file").put("pi-sessions"))

    private fun read(operation: DeviceRead, params: JSONObject): JSONObject {
        check(params.length() == if (operation == DeviceRead.Describe) 1 else 0)
        return when (operation) {
            DeviceRead.Devices -> {
                val rows = JSONArray()
                if (PHONE in devices) rows.put(device(PHONE, "Pocket phone", "android 15", 12 * DAY, true))
                if (LAPTOP in devices) rows.put(device(LAPTOP, "Studio laptop", "macos 15", 8 * DAY, true)
                    .put("lastSeenAtMs", now - 3_000L))
                if (EARLIER in devices) rows.put(device(EARLIER, "Studio laptop", "macos 14", 90 * DAY, false))
                if (MINI in devices) rows.put(device(MINI, "Workshop mini", "linux", 25 * DAY, false))
                val request = JSONObject().put("requestId", "new-tablet").put("deviceId", "f606".repeat(16))
                    .put("displayName", "Reading tablet").put("platform", "ipados 18").put("clientId", "hermes-hq")
                    .put("role", "operator").put("scopes", JSONArray().put("operator.read")).put("ts", now - 180_000L)
                JSONObject().put("paired", rows).put("pending", JSONArray().put(request))
            }
            DeviceRead.NodePairs -> {
                val request = JSONObject().put("requestId", "new-display").put("nodeId", "e505".repeat(16))
                    .put("displayName", "Desk display").put("platform", "linux").put("ts", now - 300_000L)
                    .put("caps", JSONArray().put("screen").put("canvas"))
                JSONObject().put("pending", JSONArray().put(request))
                    .put("paired", JSONArray().apply { if (MINI in nodes) put(node()) })
            }
            DeviceRead.Nodes -> JSONObject().put("nodes", JSONArray().apply { if (MINI in nodes) put(node()) })
            DeviceRead.Presence -> JSONObject().put("items", JSONArray().apply {
                put(JSONObject().put("mode", "gateway").put("platform", "linux").put("version", "2.0.3"))
                put(JSONObject().put("mode", "ui").put("deviceId", PHONE).put("lastInputSeconds", 45))
                if (LAPTOP in devices) put(JSONObject().put("mode", "ui").put("deviceId", LAPTOP).put("lastInputSeconds", 15))
                if (MINI in nodes) put(JSONObject().put("mode", "node").put("deviceId", MINI))
            })
            DeviceRead.System -> stats().put("osLabel", "Linux").put("uptimeMs", 5 * DAY)
            DeviceRead.Describe -> {
                check(params.opt("nodeId") == MINI && MINI in nodes)
                node().put("modelIdentifier", "Mini 4").put("deviceFamily", "Desktop")
            }
        }
    }

    private fun submit(review: ReviewedDevice): JSONObject {
        val params = review.consume()
        val kind = Unpair.entries.single { it.method == review.method }
        val id = params.getString(kind.field)
        check(params.length() == 1 && id != PHONE)
        val removed = when (kind) {
            Unpair.Device -> id !in nodes && devices.remove(id)
            Unpair.Node -> nodes.remove(id)
        }
        return JSONObject().put(kind.field, id).put("removed", removed)
    }

    companion object {
        private const val DAY = 86_400_000L
        val PHONE = "a101".repeat(16)
        val LAPTOP = "b202".repeat(16)
        val EARLIER = "c303".repeat(16)
        val MINI = "d404".repeat(16)
    }
}
