package com.hqbot.android.realtime

import android.Manifest
import androidx.annotation.RequiresApi
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import com.hqbot.android.canUseAudioMode
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat

internal fun Context.hasRealtimeMic(): Boolean =
    ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

/** A foreground-only audio lease. Use Android's communication output, never force a
 * loudspeaker or change global mic mute. Losing focus, including ducking, ends the call. */
internal class RealtimeAudio(private val app: Context, private val lost: (RealtimeIssue) -> Unit) {
    private val manager = app.getSystemService(AudioManager::class.java)
        ?: throw RealtimeFailure(RealtimeIssue.Audio)
    private val main = Handler(Looper.getMainLooper())
    private var closed = false
    private var focused = false
    private var restoredMode: Int? = null
    private var registered = false
    private var watching = false
    private var outputIds = emptySet<Int>()
    private var stopWatchingRoute: (() -> Unit)? = null

    val attributes: AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()

    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes)
        .setWillPauseWhenDucked(true)
        .setOnAudioFocusChangeListener({ value ->
            if (!closed && value < 0) lost(RealtimeIssue.Focus)
        }, main).build()

    private val changes = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (closed) return
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) lost(RealtimeIssue.Route)
            else if (runCatching { manager.isMicrophoneMute }.getOrDefault(true)) lost(RealtimeIssue.Privacy)
        }
    }

    private fun outputs() = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).mapTo(mutableSetOf()) { it.id }

    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) = changed()
        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) = changed()
        private fun changed() {
            if (!closed && watching && runCatching { outputs() != outputIds }.getOrDefault(true)) {
                lost(RealtimeIssue.Route)
            }
        }
    }

    fun acquire() {
        if (!app.hasRealtimeMic()) throw RealtimeFailure(RealtimeIssue.Permission)
        if (manager.isMicrophoneMute) throw RealtimeFailure(RealtimeIssue.Privacy)
        if (!canUseAudioMode(manager.mode) ||
            manager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            throw RealtimeFailure(RealtimeIssue.Busy)
        }
        focused = true
        val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (Build.VERSION.SDK_INT >= 28) filter.addAction(AudioManager.ACTION_MICROPHONE_MUTE_CHANGED)
        ContextCompat.registerReceiver(app, changes, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        registered = true
        outputIds = outputs()
        manager.registerAudioDeviceCallback(devices, main)
        watching = true
    }

    fun check() {
        if (closed || !focused) throw RealtimeFailure(RealtimeIssue.Focus)
        if (!app.hasRealtimeMic()) throw RealtimeFailure(RealtimeIssue.Permission)
        if (manager.isMicrophoneMute) throw RealtimeFailure(RealtimeIssue.Privacy)
        if (watching && outputs() != outputIds) throw RealtimeFailure(RealtimeIssue.Route)
        if (!canUseAudioMode(manager.mode, ownsCommunication = restoredMode != null)) {
            throw RealtimeFailure(RealtimeIssue.Busy)
        }
    }

    fun beginCommunication() {
        check()
        restoredMode = AudioManager.MODE_NORMAL
        manager.mode = AudioManager.MODE_IN_COMMUNICATION
    }

    // Switching to communication mode can itself change the default device.
    // Take the baseline after the muted audio streams start, before audible output.
    fun watchOutput() {
        check()
        if (Build.VERSION.SDK_INT >= 31) watchRoute()
    }

    @RequiresApi(31)
    private fun watchRoute() {
        var initial = manager.communicationDevice?.id
        val listener = AudioManager.OnCommunicationDeviceChangedListener { device ->
            if (initial == null) initial = device?.id
            if (!closed && device?.id != initial) lost(RealtimeIssue.Route)
        }
        manager.addOnCommunicationDeviceChangedListener(app.mainExecutor, listener)
        stopWatchingRoute = { manager.removeOnCommunicationDeviceChangedListener(listener) }
    }

    fun close() {
        if (closed) return
        closed = true
        if (registered) runCatching { app.unregisterReceiver(changes) }
        if (watching) runCatching { manager.unregisterAudioDeviceCallback(devices) }
        runCatching { stopWatchingRoute?.invoke() }
        stopWatchingRoute = null
        restoredMode?.let { previous ->
            runCatching {
                if (manager.mode == AudioManager.MODE_IN_COMMUNICATION) manager.mode = previous
            }
        }
        if (focused) runCatching { manager.abandonAudioFocusRequest(focus) }
    }
}
