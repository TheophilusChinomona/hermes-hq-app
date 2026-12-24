package com.hqbot.android.billing

import java.math.BigDecimal
import org.json.JSONObject

internal data class CloudMachine(
    val name: String,
    val status: String,
    val plan: String?,
    val health: String?,
    val region: String?,
    val cpu: Int?,
    val memoryMb: Int?,
    val storageGb: Int?,
    val deletion: Long?,
)

internal data class CloudSnapshot(
    val signedIn: Boolean?,
    val stale: Boolean,
    val machines: List<CloudMachine> = emptyList(),
    val plan: String? = null,
    val status: String? = null,
    val organization: String? = null,
    val balance: BigDecimal? = null,
    val partial: Boolean = false,
)

private fun JSONObject.positiveInt(vararg keys: String): Int? = keys.firstNotNullOfOrNull { key ->
    finite(key)?.takeIf { it in 1.0..10_000_000.0 && it.toInt().toDouble() == it }?.toInt()
}

private fun stateWord(status: String?): String? = when (status?.lowercase()) {
    "running", "started" -> "Running"
    "active", "awake" -> "Active"
    "ready" -> "Ready"
    "healthy", "ok", "up" -> "Healthy"
    "stopped" -> "Stopped"
    "paused" -> "Paused"
    "suspended" -> "Suspended"
    "sleeping", "asleep" -> "Sleeping"
    "idle" -> "Idle"
    "starting", "waking" -> "Starting"
    "creating", "provisioning" -> "Provisioning"
    "resizing" -> "Resizing"
    "updating" -> "Updating"
    "stopping" -> "Stopping"
    "restarting" -> "Restarting"
    "pending" -> "Pending"
    "destroying", "deleting" -> "Deleting"
    "destroyed", "deleted" -> "Deleted"
    "degraded", "warning" -> "Degraded"
    "unreachable", "down", "offline" -> "Offline"
    "error", "failed", "errored", "unhealthy" -> "Needs attention"
    else -> null
}

private fun JSONObject.cloudOwner() = text("account_id") ?: text("accountId")

private fun JSONObject.cloudBalance(): BigDecimal? {
    usd("balance_display")?.let { return it }
    for (key in listOf("balance_usd", "balanceUsd")) {
        val value = opt(key)
        val decimal = when (value) {
            is Number -> value.toString()
            is String -> value
            else -> continue
        }
        usdValue(decimal, plain = true)?.let { return it }
    }
    return null
}

private fun JSONObject.machine(index: Int, owner: String?, organization: String?): CloudMachine? {
    val id = text("agent_id") ?: text("agentId") ?: text("id") ?: return null
    val rowOwner = cloudOwner()
    if (rowOwner != null && owner != null && rowOwner != owner) return null
    val rowOrg = text("org_id") ?: text("orgId")
    if (rowOrg != null && organization != null && rowOrg != organization) return null
    val size = optJSONObject("size")
    val name = (label("name") ?: label("label"))?.takeUnless { it == id } ?: "Machine ${index + 1}"
    val health = text("dashboardGatewayState") ?: text("dashboard_gateway_state") ?: text("gatewayState") ?: text("health")
    val sleeping = flag("isSleeping") ?: flag("is_sleeping") ?: flag("sleeping")
    return CloudMachine(
        name = name,
        status = if (sleeping == true) "Sleeping" else stateWord(text("status") ?: text("state")) ?: "Status unavailable",
        plan = size?.label("key") ?: size?.label("name") ?: label("size") ?: label("tier") ?: label("plan"),
        health = stateWord(health),
        region = label("region") ?: optJSONObject("region")?.label("name"),
        cpu = size?.positiveInt("cpus", "cpu", "vcpus") ?: positiveInt("cpus", "vcpus"),
        memoryMb = size?.positiveInt("memoryMb", "memory_mb") ?: positiveInt("memoryMb", "memory_mb"),
        storageGb = positiveInt("diskGb", "disk_gb", "volumeGb", "volume_gb", "diskSizeGb", "disk_size_gb")
            ?: size?.positiveInt("diskGb", "disk_gb"),
        deletion = instant(opt("scheduledDeletionAt") ?: opt("scheduled_deletion_at")),
    )
}

/** Gateway Cloud and Nous billing can refer to different identities. Do not join their balances. */
internal fun parseCloud(json: JSONObject): CloudSnapshot? {
    val loggedIn = json.flag("logged_in") ?: json.flag("loggedIn")
    if (loggedIn == false || json.flag("loggedIn") == false) return CloudSnapshot(false, stale = false)
    val rows = json.optJSONArray("machines") ?: json.optJSONArray("agents")
    val owner = json.cloudOwner()
    val organization = json.text("org_id") ?: json.text("orgId")
    val entries = (0 until minOf(rows?.length() ?: 0, 64)).mapNotNull { rows?.optJSONObject(it) }
    // An unscoped list containing machines from multiple accounts has no safe default owner.
    if (owner == null && entries.mapNotNull { it.cloudOwner() }.distinct().size > 1) return null
    val machines = entries.mapIndexedNotNull { index, row -> row.machine(index, owner, organization) }
    if (loggedIn == null && machines.isEmpty() && rows == null) return null
    val org = json.optJSONObject("organization")
    val balance = json.cloudBalance() ?: org?.cloudBalance()
    val authenticated = loggedIn == true || machines.isNotEmpty()
    return CloudSnapshot(
        signedIn = if (authenticated) true else null,
        stale = json.flag("stale") == true,
        machines = machines,
        plan = if (authenticated) json.label("plan") ?: json.label("tier") else null,
        status = if (authenticated) stateWord(json.text("status")) else null,
        organization = if (authenticated) org?.label("name") ?: json.label("organizationName") ?: json.label("org_name") else null,
        balance = if (authenticated) balance else null,
        partial = rows == null || rows.length() != machines.size,
    )
}
