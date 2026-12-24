package com.hqbot.android.clawdevices

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

private const val PAIRING = "operator.pairing"

internal enum class DeviceRead(val method: String, val scope: String = "operator.read") {
    Devices("device.pair.list", PAIRING),
    NodePairs("node.pair.list", PAIRING),
    Nodes("node.list"),
    Presence("system-presence"),
    System("system.info"),
    Describe("node.describe");

    fun params(nodeId: String?): JSONObject {
        if (this != Describe) {
            require(nodeId == null)
            return JSONObject()
        }
        require(nodeId != null && publicDeviceId(nodeId) == nodeId)
        return JSONObject().put("nodeId", nodeId)
    }
}

internal enum class Unpair(val method: String, val field: String, val label: String) {
    Device("device.pair.remove", "deviceId", "Unpair device"),
    Node("node.pair.remove", "nodeId", "Unpair node"),
}

// Requirements for the host's existing advertised methods and grants.
internal val deviceReadScopes: Map<String, String> = DeviceRead.entries.associate { it.method to it.scope }
internal val deviceWriteScopes: Map<String, String> = Unpair.entries.associate { it.method to PAIRING }

internal data class DeviceOwner(
    val account: String,
    val profile: String,
    val self: String,
    val profiles: Set<String>,
    val readOnly: Boolean,
    val grants: Set<String>,
    val fictional: Boolean = false,
) {
    val available: Boolean get() = account.isNotBlank() && profile.isNotBlank() &&
        (profiles.isEmpty() || profile in profiles) &&
        listOf(DeviceRead.Devices, DeviceRead.Nodes, DeviceRead.NodePairs).any { it.method in grants }

    fun allows(kind: Unpair): Boolean = available && !readOnly && profile in profiles &&
        kind.method in grants && DeviceRead.Devices.method in grants &&
        (kind != Unpair.Node || (DeviceRead.Nodes.method in grants && DeviceRead.NodePairs.method in grants))

    override fun toString() = "DeviceOwner"
}

internal class DeviceLink(
    val owner: DeviceOwner,
    val current: () -> Boolean,
    val read: suspend (DeviceRead, JSONObject) -> JSONObject,
    val submit: suspend (ReviewedDevice) -> JSONObject,
)

internal class DeviceAccessChanged : Exception()

/** Validate before and after each suspension. A revoked grant invalidates the whole snapshot. */
internal class DeviceReader(
    private val link: DeviceLink,
    private val current: () -> Boolean,
) {
    private val owner = link.owner
    private val wire = DeviceWire(owner)
    private val slots = Semaphore(3)

    private suspend fun verify() {
        currentCoroutineContext().ensureActive()
        if (!owner.available || !current() || !link.current()) throw DeviceAccessChanged()
    }

    private suspend fun <T : Any> read(
        operation: DeviceRead,
        nodeId: String? = null,
        project: (JSONObject) -> T,
    ): T {
        if (operation.method !in owner.grants) throw DeviceAccessChanged()
        return slots.withPermit {
            verify()
            val raw = withTimeout(15_000L) {
                verify()
                link.read(operation, operation.params(nodeId))
            }
            verify()
            val value = withContext(Dispatchers.Default) { project(raw) }
            verify()
            value
        }
    }

    suspend fun describe(nodeId: String) = read(DeviceRead.Describe, nodeId) { wire.report(it, nodeId) }

    suspend fun load(includeStatus: Boolean = true): DeviceInventory = coroutineScope {
        verify()
        val failed = mutableSetOf<DeviceRead>()
        fun <T : Any> section(operation: DeviceRead, enabled: Boolean = true, project: (JSONObject) -> T) = async {
            if (!enabled || operation.method !in owner.grants) return@async null
            try {
                read(operation, project = project)
            } catch (error: DeviceAccessChanged) {
                throw error
            } catch (_: DeviceOwnerMismatch) {
                throw DeviceAccessChanged()
            } catch (_: TimeoutCancellationException) {
                verify()
                synchronized(failed) { failed.add(operation) }
                null
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                verify()
                synchronized(failed) { failed.add(operation) }
                null
            }
        }
        val devices = section(DeviceRead.Devices) { wire.pairings(it, node = false) }
        val pairs = section(DeviceRead.NodePairs) { wire.pairings(it, node = true) }
        val nodes = section(DeviceRead.Nodes, project = wire::nodes)
        val presence = section(DeviceRead.Presence, includeStatus, wire::presence)
        val system = section(DeviceRead.System, includeStatus) { wire.report(it) }
        val result = DeviceInventory(
            devices.await(), pairs.await(), nodes.await(), presence.await(), system.await(), failed.toSet(),
        )
        verify()
        result
    }
}

private val directoryReads = setOf(DeviceRead.Devices, DeviceRead.Nodes, DeviceRead.NodePairs)

internal fun DeviceInventory.verifiedSelf(selfId: String): PairRecord? {
    if (!authenticatedId(selfId) || problems.any { it in directoryReads }) return null
    val own = entries[selfId]?.device ?: return null
    if (!own.explicitId || own.self == false || own.paired == false || own.connected == false) return null
    for (entry in entries.values) {
        if (entry.id != selfId && entry.id.equals(selfId, ignoreCase = true)) return null
        if (entry.id != selfId && (entry.device?.self == true || entry.node?.self == true || entry.nodePair?.self == true)) return null
        if (entry.id == selfId && (entry.node?.self == false || entry.nodePair?.self == false)) return null
    }
    return own
}

internal data class PairingProof(
    val self: PairRecord,
    val device: PairRecord?,
    val node: PairRecord?,
    val nodePair: PairRecord?,
)

/** One reviewed record per operation, including when a machine has both kinds of pairing. */
internal fun DeviceInventory.proof(owner: DeviceOwner, id: String, kind: Unpair): PairingProof? {
    if (!owner.allows(kind) || !authenticatedId(id) || id.equals(owner.self, ignoreCase = true)) return null
    val self = verifiedSelf(owner.self) ?: return null
    val entry = entries[id] ?: return null
    val device = entry.device
    val node = entry.node
    val nodePair = entry.nodePair
    if (requests.any { it.deviceId == id }) return null
    if (listOfNotNull(device, node, nodePair).any { !it.explicitId || !it.complete || it.self == true }) return null
    when (kind) {
        Unpair.Device -> {
            if (device == null || device.paired == false || device.approvedAt == null && device.createdAt == null) return null
            // The native contract removes the node first. Never chain destructive requests.
            if ((node != null && node.paired != false) || nodePair != null || "node" in device.roles) return null
        }
        Unpair.Node -> {
            // A node ID on its own is not an authenticated device identity.
            if (device == null || node?.paired != true || nodePair == null || nodePair.paired == false) return null
            if (nodePair.approvedAt == null && nodePair.createdAt == null) return null
            if (node.approvedAt != null && nodePair.approvedAt != null && node.approvedAt != nodePair.approvedAt) return null
        }
    }
    return PairingProof(self.reviewFields(), device?.reviewFields(), node?.reviewFields(), nodePair?.reviewFields())
}

internal fun DeviceInventory.confirmsRemoval(owner: DeviceOwner, review: DeviceReview): Boolean {
    val self = verifiedSelf(owner.self) ?: return false
    if (self.reviewFields() != review.proof.self || requests.any { it.deviceId == review.entry.id }) return false
    val entry = entries[review.entry.id]
    return when (review.kind) {
        Unpair.Device -> devices?.paired != null && entry?.device == null &&
            entry?.nodePair == null && entry?.node?.paired != true
        Unpair.Node -> nodePairs?.paired != null && nodes != null && entry?.nodePair == null &&
            (entry?.node == null || entry.node.paired == false) && "node" !in entry?.device?.roles.orEmpty() &&
            (review.proof.device?.roles.orEmpty().none { it != "node" } || entry?.device != null)
    }
}
