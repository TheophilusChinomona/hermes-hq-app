package com.hqbot.android.dictation

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.speech.SpeechRecognizer
import com.hqbot.android.calls.hasLocalRecognition
import com.hqbot.android.calls.micAllowed
import com.hqbot.android.calls.micUsable

internal data class DictationMicrophone(val id: Int, val label: String)

internal fun Context.dictationSupport(hermes: Boolean): DictationSupport {
    val permission = micAllowed()
    return DictationSupport(
        device = hasLocalRecognition(),
        android = runCatching { SpeechRecognizer.isRecognitionAvailable(this) }.getOrDefault(false),
        hermes = hermes,
        permission = permission,
        muted = permission && !micUsable()
    )
}

private fun inputLabel(type: Int): String? = when (type) {
    AudioDeviceInfo.TYPE_BUILTIN_MIC -> "Built-in microphone"
    AudioDeviceInfo.TYPE_WIRED_HEADSET -> "Wired headset"
    AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_ACCESSORY -> "USB microphone"
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET -> "Bluetooth headset"
    AudioDeviceInfo.TYPE_LINE_ANALOG, AudioDeviceInfo.TYPE_LINE_DIGITAL -> "Line input"
    else -> null
}

internal fun AudioManager.dictationDevices(): List<AudioDeviceInfo> =
    getDevices(AudioManager.GET_DEVICES_INPUTS).filter { it.isSource && inputLabel(it.type) != null }

internal fun Context.dictationInputs(): List<DictationMicrophone> = runCatching {
    val counts = mutableMapOf<String, Int>()
    getSystemService(AudioManager::class.java)?.dictationDevices().orEmpty()
        .sortedBy { it.id }
        .mapNotNull { device ->
            // Avoid personal device names, addresses and identifiers in the UI and saved preferences.
            val name = inputLabel(device.type) ?: return@mapNotNull null
            val n = (counts[name] ?: 0) + 1
            counts[name] = n
            DictationMicrophone(device.id, if (n == 1) name else "$name $n")
        }
}.getOrDefault(emptyList())

internal fun Context.watchDictationInputs(refresh: () -> Unit): () -> Unit {
    val audio = getSystemService(AudioManager::class.java) ?: return {}
    val callback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) = refresh()
        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) = refresh()
    }
    if (runCatching { audio.registerAudioDeviceCallback(callback, Handler(Looper.getMainLooper())) }.isFailure) return {}
    return { runCatching { audio.unregisterAudioDeviceCallback(callback) } }
}
