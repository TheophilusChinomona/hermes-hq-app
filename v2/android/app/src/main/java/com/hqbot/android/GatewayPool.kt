package com.hqbot.android

import androidx.compose.runtime.mutableStateMapOf
import com.hqbot.android.cloud.dashboard
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import okhttp3.OkHttpClient
import org.json.JSONObject

/** Both active and standby dashboards use this same validation and renewal path. Retirement
 * invalidates a queued token write before a forgotten or reauthenticated account can be reused. */
internal suspend fun openDashboard(
    account: Account, store: LocalStore, io: CoroutineDispatcher, network: OkHttpClient
): GatewayHttp {
    val key = account.key + "/login"
    val secret = withContext(io) { store.read(key) } ?: throw statusError(401)
    val tunnel = secret.optJSONObject("ssh")?.let { data ->
        val signIn = SshSignIn.parse(data)
        if (signIn.target.address != account.base) throw statusError(401)
        SshTunnel(signIn)
    }
    if (tunnel == null && gatewayAddress(account.base) != account.base) throw statusError(401)
    lateinit var session: GatewayHttp
    session = GatewayHttp(tunnel?.target?.base ?: account.base, secret, tunnel?.client ?: network, readOnly = account.readOnly) { fresh ->
        withContext(io) {
            session.ensureActive()
            store.write(key, fresh)
        }
    }
    return session
}

/** Owns only secondary Hermes connections. No session.resume, question response or prompt is issued
 * by a standby socket. Every callback checks the slot identity, including after each suspension. */
internal class GatewayPool(
    private val scope: CoroutineScope, private val store: LocalStore, private val io: CoroutineDispatcher,
    private val network: OkHttpClient, private val app: android.content.Context? = null,
) {
    private class Slot(var account: Account) {
        val refresh = Channel<Unit>(Channel.CONFLATED)
        var runner: Job? = null
        var http: GatewayHttp? = null
        var gateway: HermesGateway? = null
        var profiles = listOf("default")
        var prefs = JSONObject()
        var ready = false
        var stopped = false
        fun detach(promote: Boolean): GatewayHttp? {
            stopped = true
            val session = http
            val reuse = promote && ready
            http = null
            runner?.cancel()
            refresh.close()
            gateway?.close()
            gateway = null
            if (reuse) return session
            session?.retire()
            return null
        }
    }

    val sections = mutableStateMapOf<String, GatewaySection>()
    private val slots = mutableMapOf<String, Slot>()
    private val permits = Semaphore(3)
    private val parked = mutableSetOf<String>()

    fun reconcile(active: Account?, saved: List<Account>, enabled: Boolean, foreground: Boolean) {
        val keep = if (showTogether(enabled, active, saved)) eligibleGateways(saved).filter { it != active } else emptyList()
        val keys = keep.map { it.key }
        parked.retainAll(keys.toSet())
        slots.keys.toList().filter { !foreground || it !in keys }.forEach { drop(it) }
        sections.keys.toList().filterNot { it in keys }.forEach { sections.remove(it) }
        for (account in keep) {
            val slot = slots[account.key]
            if (!foreground) {
                sections[account.key]?.let { sections[account.key] = it.copy(account = account, state = Standby.PAUSED) }
            } else if (slot == null || slot.account.copy(name = account.name) != account) {
                start(account)
            } else if (slot.account != account) {
                // A display name edit must not interrupt a live standby connection.
                slot.account = account
                sections[account.key]?.let { sections[account.key] = it.copy(account = account) }
            }
        }
    }

    fun close() {
        slots.keys.toList().forEach { drop(it) }
        sections.clear()
        parked.clear()
    }

    fun drop(key: String, promote: Boolean = false): GatewayHttp? {
        sections.remove(key)
        return slots.remove(key)?.detach(promote)
    }

    fun forget(key: String) {
        drop(key)
        parked.remove(key)
    }

    fun refresh(key: String) {
        val slot = slots[key] ?: return
        if (slot.ready) slot.refresh.trySend(Unit)
        else if (sections[key]?.state == Standby.CACHED) start(slot.account)
    }

    private fun start(account: Account) {
        val key = account.key
        val initial = sections[key] ?: GatewaySection(account)
        drop(key)
        val slot = Slot(account)
        slots[key] = slot
        sections[key] = initial.copy(account = account, state = Standby.CONNECTING)
        slot.runner = scope.launch {
            try {
                val (prefs, cache) = withContext(io) {
                    (store.read(key + "/prefs") ?: JSONObject()) to (store.read(key + "/roster") ?: JSONObject())
                }
                if (!current(slot)) return@launch
                slot.prefs = prefs
                val initialState = when {
                    key in parked -> Standby.SIGN_IN
                    dashboard(account.base) != null -> Standby.CLOUD
                    else -> Standby.CONNECTING
                }
                val rows = if (prefs.optBoolean("offline", true)) cache.rows("threads").mapNotNull { ThreadRef.parse(it) } else emptyList()
                sections[key] = gatewaySection(slot.account, initialState, cache.rows("bots").mapNotNull(Bot::parse), rows, prefs)
                // A standby refresh must never wake a billed Cloud machine.
                if (initialState != Standby.CONNECTING) return@launch
                val retry = ReconnectState()
                while (isActive && current(slot)) {
                    try {
                        runConnection(slot, retry)
                    } catch (e: Exception) {
                        if (e is CancellationException && e !is TimeoutCancellationException) throw e
                        if (!current(slot)) return@launch
                        val wait = retry.onFailure(e, true)
                        if (wait == null) parked.add(key)
                        status(slot, if (wait == null) Standby.SIGN_IN else Standby.CACHED)
                        if (wait == null) return@launch
                        delay(wait)
                    }
                }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { status(slot, Standby.CACHED) }
        }
    }

    private fun current(slot: Slot) = !slot.stopped && slots[slot.account.key] === slot
    private fun status(slot: Slot, state: Standby) {
        if (!current(slot)) return
        val key = slot.account.key
        sections[key]?.let { sections[key] = it.copy(state = state) }
    }

    private suspend fun runConnection(slot: Slot, retry: ReconnectState) {
        val account = slot.account
        val key = account.key
        var disconnected = false
        status(slot, Standby.CONNECTING)
        try {
            permits.withPermit {
                if (!current(slot)) throw CancellationException()
                val http = openDashboard(account, store, io, network)
                slot.http = http
                lateinit var service: HermesGateway
                service = HermesGateway(key, "default", http, { slot.profiles }, { event ->
                    if (!event.replayed && event.name in refreshEvents) scope.launch {
                        if (current(slot) && slot.gateway === service) slot.refresh.trySend(Unit)
                    }
                }, {
                    scope.launch {
                        if (current(slot) && slot.gateway === service) {
                            disconnected = true
                            slot.refresh.trySend(Unit)
                        }
                    }
                })
                slot.gateway = service
                service.connect()
                load(slot, service)
                if (disconnected) throw GatewayError()
                slot.ready = true
                retry.reset()
            }
            while (current(slot)) {
                withTimeoutOrNull(90_000) { slot.refresh.receive() }
                if (disconnected) throw GatewayError()
                delay(450)
                permits.withPermit { load(slot, slot.gateway ?: throw CancellationException()) }
            }
        } finally {
            slot.ready = false
            val previous = slot.gateway
            slot.gateway = null
            previous?.close()
            slot.http?.retire()
            slot.http = null
        }
    }

    private suspend fun load(slot: Slot, service: HermesGateway) {
        val roster = service.bots()
        if (!current(slot)) return
        slot.profiles = roster.map(Bot::key)
        val threads = if (roster.isEmpty()) emptyList() else service.sessions()
        if (!current(slot)) return
        val updated = gatewaySection(slot.account, Standby.READY, roster, threads, slot.prefs,
            sections[slot.account.key]?.rooms.orEmpty())
        sections[slot.account.key] = updated
        val rooms = gatewayRooms(service, app) { current(slot) && slot.gateway === service }
        if (current(slot) && slot.gateway === service) sections[slot.account.key] = updated.copy(account = slot.account, rooms = rooms)
    }

    private companion object {
        val refreshEvents = setOf("message.complete", "turn.interrupted", "turn.error", "profiles.changed",
            "profile.updated", "session.created", "session.updated", "sessions.changed", "groups.changed")
    }
}
