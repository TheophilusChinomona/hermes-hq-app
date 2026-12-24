package com.hqbot.android.quota

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Hoist this once above More / Bots / Sessions, then use QuotaButton(state, slots) in each
 * visible header. The parent owns placement and supplies a session only for this account and Bot.
 * current() must still authorize the bound API, including usage.status for OpenClaw.
 */
@Composable
internal fun rememberQuotaState(
    api: HqApi?,
    openClaw: Boolean,
    provider: String,
    sessionId: String,
    current: () -> Boolean,
): QuotaState {
    val source = QuotaConnection(api, openClaw, provider.trim().lowercase(), if (openClaw) "" else sessionId)
    val allowed = source.valid && current()
    val activeSource = rememberUpdatedState(source.takeIf { allowed })
    val latest = rememberUpdatedState(current)
    val state = remember(source, allowed) {
        QuotaState(source, allowed) { activeSource.value == source && latest.value() }
    }
    LaunchedEffect(state) { state.observe() }
    return state
}

internal class QuotaState(
    private val source: QuotaConnection,
    private val allowed: Boolean,
    private val current: () -> Boolean,
) {
    private var snapshot = QuotaSnapshot()
    private var observers by mutableIntStateOf(0)
    private var generation by mutableIntStateOf(0)
    private var visibleScope: CoroutineScope? = null
    private var turn: Job? = null
    private var retryReady = false

    var frame by mutableStateOf(QuotaFrame(emptyList(), null, false))
        private set
    var now by mutableLongStateOf(System.currentTimeMillis())
        private set
    var updating by mutableStateOf(false)
        private set
    var updatedAt by mutableStateOf<Long?>(null)
        private set
    var issue by mutableStateOf<String?>(null)
        private set

    val demo get() = source.demo
    val online get() = allowed && source.matches() && current()
    val offline get() = source.api == null

    internal fun attach() { observers++ }
    internal fun detach() { observers-- }

    private fun display(value: QuotaSnapshot, time: Long = System.currentTimeMillis()) {
        snapshot = value
        now = time
        frame = value.project(source.provider, time)
        updatedAt = value.updatedAt
        issue = value.issue
    }

    private fun read(manual: Boolean = false, force: Boolean = false) {
        val scope = visibleScope ?: return
        val mine = generation
        fun active() = scope.isActive && generation == mine && observers > 0 && online
        if (updating || !active()) return
        if (!manual && !force && !snapshot.due(System.currentTimeMillis())) return
        updating = true
        scope.launch {
            try {
                QuotaReader(source, ::active).load(snapshot, manual) { value ->
                    if (active()) display(value)
                }
            } finally {
                if (mine == generation && visibleScope === scope) {
                    updating = false
                    if (retryReady && active()) {
                        retryReady = false
                        if (snapshot.updatedAt == null) read(force = true)
                    }
                }
            }
        }
    }

    /** Device time and zone changes, and opening the panel, also reconcile a missed reset. */
    internal fun reconcile(opening: Boolean = false) {
        val stamp = System.currentTimeMillis()
        val elapsed = frame.deadline?.let { it <= stamp } == true
        display(snapshot, stamp)
        if (opening || elapsed) read(force = elapsed)
    }

    internal fun refresh() = read(manual = true)

    // Optional parent event hooks for a transport that remains the same object through a reconnect.
    fun gatewayReady() {
        if (updating) retryReady = true else if (frame.blocks.isEmpty()) read(force = true)
    }

    fun invalidate() {
        generation++
        visibleScope = null
        retryReady = false
        updating = false
        display(QuotaSnapshot())
    }

    fun turnCompleted() {
        turn?.cancel()
        turn = visibleScope?.launch {
            delay(3_000)
            val minimum = if (source.openClaw) MINUTE else 2 * MINUTE
            val checked = snapshot.checkedAt
            if (checked == null || System.currentTimeMillis() - checked >= minimum) read()
        }
    }

    // Coalesce two headers swapping in one composition. A hoisted reader with no visible header
    // has no live jobs, retries, or timestamp ticks.
    internal suspend fun observe() {
        snapshotFlow { if (observers > 0 && online) generation else null }.collectLatest { mine ->
            if (mine == null) return@collectLatest
            coroutineScope {
                visibleScope = this
                try {
                    reconcile(opening = true)
                    snapshotFlow { frame.deadline }.collectLatest { deadline ->
                        while (isActive) {
                            val stamp = System.currentTimeMillis()
                            val minuteTick = MINUTE - stamp % MINUTE
                            val wait = minOf(minuteTick, deadline?.minus(stamp) ?: MINUTE)
                            if (wait > 0) delay(wait)
                            if (!online || observers == 0 || generation != mine) break
                            // Minutes only update local copy. A real reset or expiry requests a fresh
                            // configured catalog, never another on-demand read.
                            reconcile()
                            if (deadline != frame.deadline) break
                        }
                    }
                } finally {
                    if (visibleScope === this) {
                        if (updating) snapshot = snapshot.copy(checkedAt = null)
                        updating = false
                        retryReady = false
                        visibleScope = null
                        turn = null
                    }
                }
            }
        }
    }
}

@Composable
internal fun ObserveQuotaHeader(state: QuotaState) {
    val owner = LocalLifecycleOwner.current
    val context = LocalContext.current
    DisposableEffect(state, owner, context) {
        var observing = false
        val clock = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (observing) state.reconcile()
            }
        }
        fun observe(active: Boolean) {
            if (observing == active) return
            observing = active
            if (active) {
                state.attach()
                val filter = IntentFilter().apply {
                    addAction(Intent.ACTION_TIME_CHANGED)
                    addAction(Intent.ACTION_TIMEZONE_CHANGED)
                    addAction(Intent.ACTION_DATE_CHANGED)
                }
                ContextCompat.registerReceiver(context, clock, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
            } else {
                state.detach()
                context.unregisterReceiver(clock)
            }
        }
        val listener = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> observe(true)
                Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_DESTROY -> observe(false)
                else -> Unit
            }
        }
        owner.lifecycle.addObserver(listener)
        observe(owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        onDispose {
            owner.lifecycle.removeObserver(listener)
            observe(false)
        }
    }
}
