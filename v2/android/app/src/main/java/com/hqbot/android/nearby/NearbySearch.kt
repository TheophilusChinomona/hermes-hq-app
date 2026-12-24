package com.hqbot.android.nearby

internal const val NEARBY_TIMEOUT_MS = 10_000L
internal const val MAX_NEARBY_SERVICES = 8

internal enum class NearbyStatus { Searching, Finished, Stopped, Unavailable, Denied, Demo }

internal data class NearbyState(
    val status: NearbyStatus,
    val gateways: List<NearbyGateway> = emptyList(),
) {
    // A row may have disappeared or changed between pointer down and activation.
    fun review(gateway: NearbyGateway, current: () -> Boolean, select: (String) -> Boolean): Boolean {
        val address = gateway.reviewAddress ?: return false
        return gateway in gateways && current() && select(address)
    }
}

internal data class NearbyId(val name: String, val network: Long? = null)

internal fun nearbyDemo(): NearbyState {
    fun example(name: String, host: String, tls: Boolean) = checkNotNull(
        NearbyGateway.parse(
            OPENCLAW_SERVICE, name,
            mapOf("lanHost" to host.encodeToByteArray(), "gatewayTls" to tls.toString().encodeToByteArray()),
        )
    )
    return NearbyState(
        NearbyStatus.Demo,
        listOf(
            example("Maple Studio", "maple-demo.local", true),
            example("Willow Workshop", "willow-demo.local", false),
        ),
    )
}

/** Callbacks are asynchronous and serialized on the main thread. */
internal interface NearbyNsd<S> {
    val supportsUpdates: Boolean
    fun start(search: NearbySearch<S>)
    fun stop()
    fun resolve(service: S, publish: (NearbyGateway?) -> Unit): () -> Unit
}

/** One non-reusable search per user request. Never retain an advertisement after loss. */
internal class NearbySearch<S>(
    private val nsd: NearbyNsd<S>,
    private val current: () -> Boolean,
    private val update: (NearbyState) -> Unit,
) : AutoCloseable {
    private class Entry<S>(val service: S) {
        var cancel: (() -> Unit)? = null
        var gateway: NearbyGateway? = null
    }

    private val entries = linkedMapOf<NearbyId, Entry<S>>()
    private var resolving: Entry<S>? = null
    private var started = false
    private var closed = false
    private var attempts = 0
    private var resolutionFailed = false

    fun start() {
        if (closed || started) return
        if (!current()) {
            close()
            return
        }
        started = true
        guarded { nsd.start(this) }
    }

    private fun active(): Boolean {
        if (started && !closed && !current()) close()
        return started && !closed
    }

    fun found(type: String?, id: NearbyId, service: S) {
        if (!active() || !isOpenClawType(type) || id.name.length !in 1..255 || id.name.isBlank()) return
        if (id in entries || entries.size >= MAX_NEARBY_SERVICES || attempts >= MAX_NEARBY_SERVICES * 2) return
        attempts++
        entries[id] = Entry(service)
        resolveNext()
    }

    fun lost(type: String?, id: NearbyId) {
        if (!active() || !isOpenClawType(type)) return
        val entry = entries.remove(id) ?: return
        // Legacy Android cannot cancel an in-flight resolve. Wait for it to free the slot.
        if (resolving !== entry) entry.cancel?.invoke()
        if (entry.gateway != null) update(snapshot(NearbyStatus.Searching))
    }

    private fun resolveNext() {
        if (!active() || resolving != null) return
        val (id, entry) = entries.entries.firstOrNull { it.value.cancel == null } ?: return
        if (!nsd.supportsUpdates) resolving = entry
        guarded {
            entry.cancel = nsd.resolve(entry.service) { gateway ->
                if (!active()) return@resolve
                if (entries[id] === entry) {
                    entry.gateway = gateway
                    update(snapshot(NearbyStatus.Searching))
                }
                if (resolving === entry) {
                    resolving = null
                    resolveNext()
                }
            }
        }
    }

    private inline fun guarded(action: () -> Unit) {
        try {
            action()
        } catch (_: SecurityException) {
            finish(NearbyStatus.Denied)
        } catch (_: RuntimeException) {
            finish(NearbyStatus.Unavailable)
        }
    }

    private fun snapshot(status: NearbyStatus): NearbyState {
        val rows = entries.values.mapNotNull { it.gateway }
            .sortedWith(compareBy({ it.name.lowercase() }, { it.endpoint }))
            .distinctBy { it.reviewAddress ?: it.endpoint }
        return NearbyState(status, rows)
    }

    // A platform error on one advertisement must not hide other usable results.
    fun noteResolutionFailure() {
        if (active()) resolutionFailed = true
    }

    fun finish(status: NearbyStatus = NearbyStatus.Finished) {
        if (!active()) return
        val result = if (status == NearbyStatus.Finished) snapshot(status) else NearbyState(status)
        close()
        if (!current()) return
        if (resolutionFailed && result.gateways.isEmpty() && status == NearbyStatus.Finished) {
            update(NearbyState(NearbyStatus.Unavailable))
        } else {
            update(result)
        }
    }

    override fun close() {
        if (closed) return
        closed = true
        if (started) nsd.stop()
        val pending = resolving
        resolving = null
        if (pending != null && pending !in entries.values) pending.cancel?.invoke()
        entries.values.forEach { it.cancel?.invoke() }
        entries.clear()
    }
}
