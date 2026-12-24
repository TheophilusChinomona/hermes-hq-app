package com.hqbot.android.memorecorder

import android.Manifest
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioManager
import android.os.PowerManager
import android.os.SystemClock
import android.view.View
import android.view.ViewTreeObserver
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * Mount in a protected window, keyed to its original account and chat.
 * current checks that same owner against live state. Only Add to draft offers a WAV.
 * A true result transfers the array to the caller, a false result leaves review open.
 */
@Composable
internal fun MemoRecorder(
    demo: Boolean,
    current: () -> Boolean,
    onAccept: suspend (ByteArray, String) -> Boolean,
    onClose: () -> Unit,
    hold: MemoHold? = null,
) {
    key(LocalView.current, LocalLifecycleOwner.current.lifecycle, demo, hold) {
        RecordingWindow(demo, current, onAccept, onClose, hold)
    }
}

@Composable
private fun RecordingWindow(
    demo: Boolean,
    current: () -> Boolean,
    onAccept: suspend (ByteArray, String) -> Boolean,
    onClose: () -> Unit,
    hold: MemoHold?,
) {
    val app = LocalContext.current.applicationContext
    val view = LocalView.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val firstOwner = remember { current }
    val latestOwner by rememberUpdatedState(current)
    val accept by rememberUpdatedState(onAccept)
    val close by rememberUpdatedState(onClose)
    val scope = rememberCoroutineScope()
    val owner = remember { { firstOwner() && latestOwner() } }
    val window = remember { MemoWindow(app, view, lifecycle, demo) }
    val audio = remember { if (demo) null else MemoAudio(app) }
    val playback = LocalMemoSpeeds.current
    val session = remember {
        MemoSession(
            demo = demo, current = owner, foreground = window::active,
            permitted = { app.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED },
            now = SystemClock::uptimeMillis, stopAudio = { audio?.stop() }, onClose = { close() },
            initialSpeed = playback.value, saveSpeed = playback::select,
            audioAvailable = { capturing -> audio?.available(capturing) == true }
        )
    }

    val state by session.ui.collectAsState()
    if (state.phase == MemoPhase.Closed) return
    DisposableEffect(session) {
        val unregister = window.observe(session)
        onDispose {
            hold?.detach()
            session.dispose()
            unregister()
        }
    }
    SideEffect { session.ownerValid() }
    LaunchedEffect(session, hold) {
        hold?.attach(session) { epoch, target ->
            scope.launch(start = CoroutineStart.UNDISPATCHED) {
                session.add(epoch) { bytes, mime ->
                    try { target.send(bytes, mime) } finally { bytes.fill(0) }
                }
            }
        }
    }
    LaunchedEffect(session) {
        snapshotFlow { runCatching { owner() }.getOrDefault(false) }.first { !it }
        session.dispose()
    }
    LaunchedEffect(session) {
        // current may read a plain callback instead of observable Compose state.
        // Also check during native initialization and a stalled microphone read.
        var nextAudioCheck = 0L
        while (session.ownerValid()) {
            if (session.state.streaming) {
                val now = SystemClock.uptimeMillis()
                if (now >= nextAudioCheck) {
                    session.checkAudio(session.state.epoch)
                    nextAudioCheck = now + 200
                } else session.streamValid(session.state.epoch)
            }
            delay(if (session.state.streaming) 50 else 200)
        }
    }

    var request by remember { mutableStateOf<Long?>(null) }
    val launcher = if (demo) null else rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val id = request
        request = null
        if (id != null) session.permissionResult(id, granted)
    }

    val epoch = state.epoch
    LaunchedEffect(session, epoch) {
        if (session.streamValid(epoch)) {
            if (demo) simulateMemo(session, epoch) else audio?.run(session, epoch)
        }
    }
    BackHandler { session.discard(session.state.epoch, DiscardAction.Close) }
    key(state.reviewing) {
        MemoRecorderContent(
            session, state, hold,
            ask = { id ->
                if (launcher != null && request == null) {
                    request = id
                    try {
                        launcher.launch(Manifest.permission.RECORD_AUDIO)
                    } catch (_: Exception) {
                        request = null
                        session.permissionResult(id, false)
                    }
                } else session.permissionResult(id, false)
            },
            add = {
                scope.launch(start = CoroutineStart.UNDISPATCHED) {
                    session.add(epoch, accept)
                }
            }
        )
    }
}

private suspend fun simulateMemo(session: MemoSession, id: Long) {
    while (session.demo && session.streamValid(id)) {
        delay(50)
        val state = session.state
        if (state.playing) {
            val step = (MEMO_RATE / 20 * state.speed.rate).toInt()
            session.played(id, state.position + step)
        } else session.demoTick(id, MEMO_RATE / 20)
    }
}

/** Observe the window which owns the actual recording surface. */
private class MemoWindow(
    private val app: Context,
    private val view: View,
    private val lifecycle: Lifecycle,
    private val demo: Boolean
) {
    private val power = if (demo) null else app.getSystemService(PowerManager::class.java)
    private val keyguard = if (demo) null else app.getSystemService(KeyguardManager::class.java)

    fun active(): Boolean = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
        view.isAttachedToWindow && view.windowVisibility == View.VISIBLE && view.hasWindowFocus() &&
        (demo || (power?.isInteractive == true && keyguard?.let { !it.isKeyguardLocked && !it.isDeviceLocked } == true))

    fun observe(session: MemoSession): () -> Unit {
        val events = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP -> session.interrupt()
                Lifecycle.Event.ON_DESTROY -> session.dispose()
                else -> Unit
            }
        }
        val focus = ViewTreeObserver.OnWindowFocusChangeListener { if (!it) session.interrupt() }
        val attach = object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) = Unit
            override fun onViewDetachedFromWindow(v: View) = session.interrupt()
        }
        val interrupt = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                when (intent?.action) {
                    Intent.ACTION_SCREEN_OFF, AudioManager.ACTION_AUDIO_BECOMING_NOISY -> session.interrupt()
                }
            }
        }
        val filter = IntentFilter(Intent.ACTION_SCREEN_OFF).apply {
            if (!demo) addAction(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        }
        val watching = runCatching {
            ContextCompat.registerReceiver(app, interrupt, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        }.isSuccess
        val tree = view.viewTreeObserver
        tree.addOnWindowFocusChangeListener(focus)
        view.addOnAttachStateChangeListener(attach)
        lifecycle.addObserver(events)
        return {
            if (watching) runCatching { app.unregisterReceiver(interrupt) }
            val attached = if (tree.isAlive) tree else view.viewTreeObserver
            if (attached.isAlive) attached.removeOnWindowFocusChangeListener(focus)
            view.removeOnAttachStateChangeListener(attach)
            lifecycle.removeObserver(events)
        }
    }
}
