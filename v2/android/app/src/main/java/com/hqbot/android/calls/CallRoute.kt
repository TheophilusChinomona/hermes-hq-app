package com.hqbot.android.calls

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
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.hqbot.android.canUseAudioMode
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull

internal data class CallRouteChoice(val id: Int, val label: String)

private fun label(type: Int): String? = when (type) {
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Speaker"
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "Earpiece"
    AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "Wired headphones"
    AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE -> "USB audio"
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET -> "Bluetooth headset"
    AudioDeviceInfo.TYPE_HEARING_AID -> "Hearing aid"
    AudioDeviceInfo.TYPE_BLE_SPEAKER -> "Bluetooth speaker"
    else -> null
}

private fun Context.canRoute(): Boolean = Build.VERSION.SDK_INT >= 31 &&
    checkSelfPermission(Manifest.permission.MODIFY_AUDIO_SETTINGS) == PackageManager.PERMISSION_GRANTED

internal fun Context.callRoutes(): List<CallRouteChoice> {
    if (Build.VERSION.SDK_INT < 31 || !canRoute()) return emptyList()
    return runCatching {
        val devices = getSystemService(AudioManager::class.java)?.availableCommunicationDevices.orEmpty()
        val counts = mutableMapOf<String, Int>()
        devices.mapNotNull { device ->
            val name = label(device.type) ?: return@mapNotNull null
            val index = counts.getOrDefault(name, 0) + 1
            counts[name] = index
            CallRouteChoice(device.id, if (index == 1) name else "$name $index")
        }
    }.getOrDefault(emptyList())
}

internal fun Context.observeCallOutputs(refresh: () -> Unit): (() -> Unit)? {
    val manager = getSystemService(AudioManager::class.java) ?: return null
    val callback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) = refresh()
        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) = refresh()
    }
    if (runCatching { manager.registerAudioDeviceCallback(callback, Handler(Looper.getMainLooper())) }.isFailure) return null
    return { runCatching { manager.unregisterAudioDeviceCallback(callback) } }
}

private const val CHANGED = "Audio output changed. Check your headset before resuming."

/** Active only while this foreground screen owns the audio session. Never fall from
 * headphones to loudspeaker, re-request lost focus or resume capture on a device event. */
internal class CallRoute(
    private val context: Context, private val requested: Int?, private val pause: (String) -> Unit
) {
    private val manager = context.getSystemService(AudioManager::class.java)
        ?: throw CallProblem("Android audio is unavailable.")
    private val handler = Handler(Looper.getMainLooper())
    private var closed = false
    private var focused = false
    private var routed = false
    private var oldMode: Int? = null
    private var stopWatching: (() -> Unit)? = null
    private var connected = emptySet<Int>()
    private var currentDevice: Int? = null
    private var watching = false
    private var registered = false

    val attributes: AudioAttributes = AudioAttributes.Builder()
        .setUsage(if (requested == null) AudioAttributes.USAGE_MEDIA else AudioAttributes.USAGE_VOICE_COMMUNICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()

    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes).setWillPauseWhenDucked(true)
        .setOnAudioFocusChangeListener({ change ->
            if (!closed && change < 0) pause("Another app needs audio. Resume when you’re ready.")
        }, handler).build()

    private val audioChanges = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (closed) return
            when {
                intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY -> pause(CHANGED)
                Build.VERSION.SDK_INT >= 28 && intent?.action == AudioManager.ACTION_MICROPHONE_MUTE_CHANGED &&
                    runCatching { manager.isMicrophoneMute }.getOrDefault(true) ->
                    pause("Android muted the microphone. Check privacy controls before resuming.")
            }
        }
    }

    private fun outputs() = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        .filter { label(it.type) != null || it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP }
        .mapTo(mutableSetOf()) { it.id }

    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) = changed()
        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) = changed()
        private fun changed() {
            if (!closed && watching && runCatching { outputs() != connected }.getOrDefault(true)) pause(CHANGED)
        }
    }

    @Suppress("UnspecifiedRegisterReceiverFlag")
    suspend fun open() {
        if (!canUseAudioMode(manager.mode)) throw CallProblem("Finish the other call first.")
        if (manager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            throw CallProblem("Audio focus is unavailable. Finish other audio and try again.")
        }
        focused = true
        if (!canUseAudioMode(manager.mode)) throw CallProblem("Finish the other call first.")
        val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (Build.VERSION.SDK_INT >= 28) filter.addAction(AudioManager.ACTION_MICROPHONE_MUTE_CHANGED)
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(audioChanges, filter, Context.RECEIVER_NOT_EXPORTED)
        else context.registerReceiver(audioChanges, filter)
        registered = true
        if (requested != null) {
            if (Build.VERSION.SDK_INT < 31 || !context.canRoute()) throw CallProblem(CHANGED)
            select(requested)
        }
        if (Build.VERSION.SDK_INT >= 31 && context.canRoute()) watchCommunicationRoute()
        connected = outputs()
        manager.registerAudioDeviceCallback(devices, handler)
        watching = true
    }

    @RequiresApi(31)
    private suspend fun select(id: Int) {
        val target = manager.availableCommunicationDevices.firstOrNull { it.id == id && label(it.type) != null }
            ?: throw CallProblem("The selected output disconnected. Choose another audio device.")
        if (!canUseAudioMode(manager.mode)) throw CallProblem("Finish the other call first.")
        oldMode = AudioManager.MODE_NORMAL
        manager.mode = AudioManager.MODE_IN_COMMUNICATION
        routed = manager.setCommunicationDevice(target)
        if (!routed || withTimeoutOrNull(3500) {
                while (manager.communicationDevice?.id != id) delay(50)
                true
            } != true) throw CallProblem("Android could not switch to the selected output.")
    }

    @RequiresApi(31)
    private fun watchCommunicationRoute() {
        currentDevice = manager.communicationDevice?.id
        if (requested != null && currentDevice != requested) throw CallProblem(CHANGED)
        val listener = AudioManager.OnCommunicationDeviceChangedListener { device ->
            if (!closed && device?.id != currentDevice) pause(CHANGED)
        }
        manager.addOnCommunicationDeviceChangedListener(context.mainExecutor, listener)
        stopWatching = { manager.removeOnCommunicationDeviceChangedListener(listener) }
    }

    fun current(): Boolean = !closed && focused && runCatching {
        canUseAudioMode(manager.mode, ownsCommunication = oldMode != null) &&
            (!watching || outputs() == connected) && (Build.VERSION.SDK_INT < 31 || stopWatching == null ||
            manager.communicationDevice?.id == currentDevice)
    }.getOrDefault(false)

    fun close() {
        if (closed) return
        closed = true
        if (registered) runCatching { context.unregisterReceiver(audioChanges) }
        if (watching) runCatching { manager.unregisterAudioDeviceCallback(devices) }
        runCatching { stopWatching?.invoke() }
        if (Build.VERSION.SDK_INT >= 31 && routed) runCatching { manager.clearCommunicationDevice() }
        oldMode?.let { mode ->
            runCatching { if (manager.mode == AudioManager.MODE_IN_COMMUNICATION) manager.mode = mode }
        }
        if (focused) runCatching { manager.abandonAudioFocusRequest(focus) }
    }
}
