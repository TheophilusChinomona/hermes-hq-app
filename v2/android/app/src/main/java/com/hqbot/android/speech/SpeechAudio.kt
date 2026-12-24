package com.hqbot.android.speech

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaRouter
import android.os.Build
import android.os.Handler
import android.os.Looper

internal fun speechAttributes(): AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_MEDIA)
    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
    .apply {
        if (Build.VERSION.SDK_INT >= 29) setAllowedCapturePolicy(AudioAttributes.ALLOW_CAPTURE_BY_NONE)
    }.build()

/**
 * Media playback only. Do not enter communication mode, force speakerphone, change
 * volume or retain a Bluetooth name. Device identities live only as long as focus.
 */
internal class SpeechAudio(
    private val context: Context,
    private val lost: (String) -> Unit
) : SpeechFocus {
    private val manager = context.getSystemService(AudioManager::class.java)
        ?: throw SpeechProblem("Android audio is unavailable. Check Sound settings.")
    private val router = context.getSystemService(MediaRouter::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private var closed = false
    private var focused = false
    private var listening = false
    private var watching = false
    private var routing = false
    private var outputs = emptySet<Int>()
    private var selected: MediaRouter.RouteInfo? = null

    private val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(speechAttributes())
        .setWillPauseWhenDucked(true)
        .setOnAudioFocusChangeListener({ change ->
            if (change < 0 && !closed) lost(FOCUS_LOST)
        }, handler)
        .build()

    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (!closed && intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) lost(AUDIO_CHANGED)
        }
    }

    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) = checkRoute()
        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) = checkRoute()
    }

    private val routes = object : MediaRouter.SimpleCallback() {
        override fun onRouteSelected(router: MediaRouter, type: Int, info: MediaRouter.RouteInfo) = checkRoute()
        override fun onRouteUnselected(router: MediaRouter, type: Int, info: MediaRouter.RouteInfo) {
            if (!closed && info === selected) lost(AUDIO_CHANGED)
        }
    }

    private fun outputIds() = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        .mapTo(mutableSetOf()) { it.id }

    private fun selectedRoute() = router?.getSelectedRoute(MediaRouter.ROUTE_TYPE_LIVE_AUDIO)

    private fun checkRoute() {
        if (!closed && !current()) lost(AUDIO_CHANGED)
    }

    @Suppress("UnspecifiedRegisterReceiverFlag")
    fun open(): SpeechAudio {
        try {
            if (manager.mode != AudioManager.MODE_NORMAL) throw SpeechProblem(BUSY_AUDIO)
            if (manager.isStreamMute(AudioManager.STREAM_MUSIC) ||
                manager.getStreamVolume(AudioManager.STREAM_MUSIC) == 0
            ) throw SpeechProblem("Media volume is off. Check your output and raise the media volume.")
            outputs = outputIds()
            selected = selectedRoute()
            if (manager.requestAudioFocus(request) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                throw SpeechProblem(BUSY_AUDIO)
            }
            focused = true
            val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
            if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(noisy, filter, Context.RECEIVER_NOT_EXPORTED)
            else context.registerReceiver(noisy, filter)
            listening = true
            manager.registerAudioDeviceCallback(devices, handler)
            watching = true
            if (router != null) {
                router.addCallback(MediaRouter.ROUTE_TYPE_LIVE_AUDIO, routes, 0)
                routing = true
            }
            if (!current()) throw SpeechProblem(AUDIO_CHANGED)
            return this
        } catch (error: Exception) {
            close()
            throw (error as? SpeechProblem ?: SpeechProblem("Couldn’t monitor audio output. Check Sound settings."))
        }
    }

    override fun current(): Boolean = !closed && focused && runCatching {
        manager.mode == AudioManager.MODE_NORMAL && outputs == outputIds() && selectedRoute() === selected
    }.getOrDefault(false)

    override fun close() {
        if (closed) return
        closed = true
        if (routing) runCatching { router?.removeCallback(routes) }
        if (watching) runCatching { manager.unregisterAudioDeviceCallback(devices) }
        if (listening) runCatching { context.unregisterReceiver(noisy) }
        if (focused) runCatching { manager.abandonAudioFocusRequest(request) }
        outputs = emptySet()
        selected = null
    }
}
