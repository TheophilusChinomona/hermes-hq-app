package com.hqbot.android.clawdevices

import java.util.Locale

/** Only the fields used in the directory survive the projection from a gateway reply. */
internal data class DeviceIdentity(
    val alias: String? = null,
    val displayName: String? = null,
    val client: String? = null,
    val mode: String? = null,
    val platform: String? = null,
    val family: String? = null,
    val model: String? = null,
    val version: String? = null,
) {
    val name: String? get() = alias ?: displayName ?: client
}

internal data class DeviceStats(
    val cores: Int? = null,
    val load: Double? = null,
    val cpuPercent: Int? = null,
    val memoryPercent: Int? = null,
    val diskPercent: Int? = null,
    val slots: String? = null,
    val uptimeMs: Long? = null,
    val sampledAt: Long? = null,
)

internal data class PairRecord(
    val id: String,
    val explicitId: Boolean,
    val identity: DeviceIdentity,
    val roles: List<String>,
    val scopes: List<String>,
    val connected: Boolean?,
    val paired: Boolean?,
    val self: Boolean?,
    val approvedVia: String?,
    val approvedAt: Long?,
    val createdAt: Long?,
    val seenAt: Long?,
    val connectedAt: Long?,
    val capabilities: List<String>,
    val stats: DeviceStats?,
    val complete: Boolean,
) {
    // A changing load meter or last-seen time is unrelated to the identity a person reviewed.
    fun reviewFields() = copy(seenAt = null, stats = null)
}

internal data class PairRequest(
    val requestId: String,
    val node: Boolean,
    val deviceId: String?,
    val identity: DeviceIdentity,
    val roles: List<String>,
    val scopes: List<String>,
    val repair: Boolean,
    val requestedAt: Long?,
    val capabilities: List<String>,
) {
    val name: String get() = identity.name ?: deviceId?.briefId() ?: requestId.briefId()
    val key: String get() = (if (node) "node/" else "device/") + requestId
    fun reason(known: PairRecord?): String = when {
        node -> "New node pairing request"
        known == null -> "New device pairing request"
        !known.roles.containsAll(roles) -> "Additional role requested"
        !known.scopes.containsAll(scopes) -> "Additional scopes requested"
        else -> "Reconnect details changed"
    }

    fun matches(query: String): Boolean = query.matchesAny(
        name, deviceId, requestId, identity.client, identity.displayName, identity.platform,
        identity.model, if (node) "node" else "device", "pending approval",
        if (repair) "repair" else null, roles.joinToString(), scopes.joinToString(), capabilities.joinToString(),
    )
}

internal data class LiveDevice(
    val id: String?,
    val instance: String?,
    val gateway: Boolean,
    val identity: DeviceIdentity,
    val seenAt: Long?,
    val idleSeconds: Long?,
)

internal data class NodeReport(val identity: DeviceIdentity, val capabilities: List<String>, val stats: DeviceStats?)

internal data class DeviceEntry(
    val id: String,
    val device: PairRecord?,
    val node: PairRecord?,
    val nodePair: PairRecord?,
    val presence: LiveDevice?,
) {
    private val identities = listOfNotNull(device?.identity, node?.identity, nodePair?.identity)
    private val display = identities.firstNotNullOfOrNull { it.displayName }
    val client = identities.firstNotNullOfOrNull { it.client }
    val mode = identities.firstNotNullOfOrNull { it.mode }
    val name = device?.identity?.alias ?: display ?: client ?: id.briefId()
    val platform = presence?.identity?.platform ?: identities.firstNotNullOfOrNull { it.platform }
    val version = presence?.identity?.version ?: identities.firstNotNullOfOrNull { it.version }
    val family = presence?.identity?.family ?: identities.firstNotNullOfOrNull { it.family }
    val model = presence?.identity?.model ?: identities.firstNotNullOfOrNull { it.model }
    val isNode = node != null || nodePair != null || "node" in device?.roles.orEmpty()
    val kind = when {
        device != null && isNode -> "Device and node"
        isNode -> "Node"
        else -> "Device"
    }
    val roles = (device?.roles.orEmpty() + if (node?.paired == true || nodePair != null)
        listOf("node") else emptyList()).distinct()
    val scopes = (device?.scopes.orEmpty() + node?.scopes.orEmpty() + nodePair?.scopes.orEmpty()).distinct()
    val capabilities = (node?.capabilities.orEmpty() + nodePair?.capabilities.orEmpty()).distinct()
    val connected: Boolean? = when {
        node?.connected == true || device?.connected == true -> true
        node?.connected == false || device?.connected == false -> false
        else -> null
    }
    val status = when (connected) {
        true -> "Connected"
        false -> "Offline"
        null -> "Connection unknown"
    }
    val seenAt = listOfNotNull(device?.seenAt, node?.seenAt, node?.connectedAt, presence?.seenAt).maxOrNull()
    val approvedAt = listOfNotNull(device?.approvedAt, node?.approvedAt, nodePair?.approvedAt).maxOrNull()
    val automatic = device?.approvedVia in setOf("silent", "trusted-cidr", "ssh-verified")
    val groupKey = when {
        display != null -> "name/" + display.lowercase(Locale.ROOT)
        client != null || mode != null -> "client/${client.orEmpty()}/${mode.orEmpty()}".lowercase(Locale.ROOT)
        else -> "id/$id"
    }

    fun matches(query: String, selfId: String): Boolean = query.matchesAny(
        id, name, display, client, mode, platform, family, model, version, kind, status,
        if (selfId == id && authenticatedId(selfId)) "this device" else null, if (automatic) "auto-paired" else null,
        roles.joinToString(), scopes.joinToString(), capabilities.joinToString(),
    )
}

internal data class DeviceGroup(val first: DeviceEntry, val older: List<DeviceEntry>)

private fun String.matchesAny(vararg fields: String?): Boolean {
    val term = trim()
    return term.isEmpty() || fields.any { it?.contains(term, ignoreCase = true) == true }
}

internal fun String.briefId(): String = if (length > 18) take(8) + "…" + takeLast(8) else this

internal data class PairList(val paired: List<PairRecord>?, val pending: List<PairRequest>)

internal data class DeviceInventory(
    val devices: PairList?,
    val nodePairs: PairList?,
    val nodes: List<PairRecord>?,
    val presence: List<LiveDevice>?,
    val system: NodeReport?,
    val problems: Set<DeviceRead>,
) {
    val requests = devices?.pending.orEmpty() + nodePairs?.pending.orEmpty()
    val gateway = presence?.firstOrNull { it.gateway }
    val liveCount = presence?.count { !it.gateway }

    // Join only on an exact ID. Names are useful for presentation, never for targeting a change.
    val entries: Map<String, DeviceEntry> = run {
        val paired = devices?.paired.orEmpty().associateBy { it.id }
        val nodesById = nodes.orEmpty().associateBy { it.id }
        val nodeRecords = nodePairs?.paired.orEmpty().associateBy { it.id }
        val active = mutableMapOf<String, LiveDevice>()
        for (row in presence.orEmpty()) {
            if (row.gateway) continue
            val key = row.id ?: row.instance ?: continue
            if ((row.seenAt ?: 0L) >= (active[key]?.seenAt ?: 0L)) active[key] = row
        }
        (paired.keys + nodesById.keys + nodeRecords.keys).associateWith { id ->
            DeviceEntry(id, paired[id], nodesById[id], nodeRecords[id], active[id])
        }
    }

    val groups = entries.values.sortedWith(
        compareByDescending<DeviceEntry> { it.connected == true }
            .thenByDescending { it.seenAt ?: it.approvedAt ?: 0L }.thenBy { it.id },
    ).groupBy { it.groupKey }.values.map { DeviceGroup(it.first(), it.drop(1)) }

    val loaded: Boolean get() = devices != null || nodes != null || nodePairs != null
    val connectedCount: Int get() = entries.values.count { it.connected == true }

    fun filtered(query: String, selfId: String): List<DeviceGroup> {
        if (query.isBlank()) return groups
        // A matching older record stays visible even if its primary record did not match.
        return groups.flatMap { group ->
            (listOf(group.first) + group.older).filter { it.matches(query, selfId) }
                .map { DeviceGroup(it, emptyList()) }
        }
    }
}
