package com.hqbot.android.gallery

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.view.Surface
import androidx.compose.runtime.MutableIntState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat

// All access to MediaPlayer, the texture's Surface and audio focus is on the main
// thread. Only the playhead survives rotation. Starting always takes a user action.
internal class GalleryPlayer(
    private val context: Context,
    private val data: ByteArray,
    private val metadata: MediaDetails,
    private val playhead: MutableIntState,
    private val speech: Boolean = false,
) {
    var ready by mutableStateOf(false)
        private set
    var playing by mutableStateOf(false)
        private set
    var failed by mutableStateOf(false)
        private set
    var frameVisible by mutableStateOf(false)
        private set
    var rate by mutableStateOf(1f)
        private set
    var fixedSpeed by mutableStateOf(false)
        private set
    var focusDenied by mutableStateOf(false)
        private set
    var duration by mutableIntStateOf(metadata.duration)
        private set
    val position get() = playhead.intValue.coerceIn(0, duration)
    val canPlay get() = ready && (metadata.video == null || surface != null)

    private var player: MediaPlayer? = null
    private var source: AttachmentSource? = null
    private var texture: SurfaceTexture? = null
    private var surface by mutableStateOf<Surface?>(null)
    private var registered = false
    private var hasFocus = false
    private var disposed = false
    private var seeking = false
    private var appliedRate = 1f
    private val audio = context.getSystemService(AudioManager::class.java)
    private val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(when {
            speech -> AudioAttributes.CONTENT_TYPE_SPEECH
            metadata.video != null -> AudioAttributes.CONTENT_TYPE_MOVIE
            else -> AudioAttributes.CONTENT_TYPE_MUSIC
        })
        .build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes)
        .setWillPauseWhenDucked(true)
        .setOnAudioFocusChangeListener { change ->
            if (change < 0) pause()
        }
        .build()
    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) pause()
        }
    }

    fun prepare() {
        if (disposed || player != null) return
        try {
            ContextCompat.registerReceiver(
                context, noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
            registered = true
            val input = AttachmentSource(data)
            source = input
            val media = MediaPlayer()
            player = media
            media.setAudioAttributes(attributes)
            media.setOnPreparedListener { prepared ->
                if (player !== prepared) return@setOnPreparedListener
                try {
                    val millis = prepared.duration
                    if (millis !in 1..MAX_MEDIA_MILLIS) {
                        fail()
                    } else {
                        duration = millis
                        ready = true
                        if (position in 1 until millis) seek(position)
                    }
                } catch (_: RuntimeException) {
                    fail()
                }
            }
            media.setOnVideoSizeChangedListener { active, width, height ->
                if (active === player && (width != 0 || height != 0) &&
                    (metadata.video == null || !mediaSizeAllowed(width, height))
                ) fail()
            }
            media.setOnInfoListener { active, code, _ ->
                if (player === active && code == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START) frameVisible = true
                false
            }
            media.setOnSeekCompleteListener { active ->
                if (player === active) {
                    seeking = false
                    if (surface != null) frameVisible = true
                    tick()
                }
            }
            media.setOnCompletionListener { active ->
                if (player === active) {
                    playing = false
                    seeking = false
                    playhead.intValue = duration
                    abandonFocus()
                }
            }
            media.setOnErrorListener { active, _, _ ->
                if (active === player) fail()
                true
            }
            media.setDataSource(input)
            surface?.let { media.setSurface(it) }
            media.prepareAsync()
        } catch (_: Exception) {
            fail()
        }
    }

    fun attachTexture(next: SurfaceTexture) {
        if (disposed || failed || texture === next) return
        try {
            val previous = surface
            val attached = Surface(next)
            texture = next
            surface = attached
            try {
                player?.setSurface(attached)
            } finally {
                previous?.release()
            }
            if (ready && position in 1 until duration) seek(position)
        } catch (_: RuntimeException) {
            fail()
        }
    }

    fun detachTexture(old: SurfaceTexture) {
        if (old !== texture) return
        pause()
        runCatching { player?.setSurface(null) }
        texture = null
        surface?.release()
        surface = null
        frameVisible = false
    }

    fun toggle() {
        if (playing) pause() else play()
    }

    fun selectRate(value: Float) {
        if (!ready || disposed || fixedSpeed || value !in audioRates || metadata.video != null) return
        rate = value
        // MediaPlayer can implicitly start when given a non-zero playback speed.
        // Defer applying a selection made while paused until explicit playback.
        if (playing && hasFocus) player?.let(::applyRate)
    }

    private fun applyRate(media: MediaPlayer) {
        if (fixedSpeed || metadata.video != null) return
        try {
            media.playbackParams = media.playbackParams.setPitch(1f).setSpeed(rate)
            appliedRate = rate
        } catch (_: RuntimeException) {
            fixedSpeed = true
            rate = appliedRate
        }
    }

    private fun play() {
        val media = player ?: return
        if (!canPlay || playing || disposed) return
        try {
            hasFocus = audio?.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
            focusDenied = !hasFocus
            if (!hasFocus) return
            if (position >= duration) seek(0)
            if (player !== media) return
            media.start()
            playing = true
            if (rate != appliedRate) applyRate(media)
        } catch (_: RuntimeException) {
            fail()
        }
    }

    fun pause() {
        if (playing) {
            playing = false
            try {
                player?.pause()
                tick()
            } catch (_: RuntimeException) {
                fail()
            }
        }
        abandonFocus()
    }

    fun tick() {
        val media = player ?: return
        if (!ready || seeking) return
        try {
            playhead.intValue = media.currentPosition.coerceIn(0, duration)
        } catch (_: RuntimeException) {
            fail()
        }
    }

    fun seek(millis: Int) {
        val media = player ?: return
        if (!ready) return
        try {
            val next = millis.coerceIn(0, duration)
            playhead.intValue = next
            seeking = true
            media.seekTo(next.toLong(), MediaPlayer.SEEK_CLOSEST)
        } catch (_: RuntimeException) {
            fail()
        }
    }

    private fun abandonFocus() {
        if (hasFocus) {
            hasFocus = false
            runCatching { audio?.abandonAudioFocusRequest(focus) }
        }
    }

    fun fail() {
        failed = true
        release()
    }

    fun release() {
        if (disposed) return
        disposed = true
        val media = player
        player = null
        playing = false
        ready = false
        abandonFocus()
        if (registered) {
            registered = false
            runCatching { context.unregisterReceiver(noisy) }
        }
        runCatching { media?.release() }
        source?.close()
        source = null
        texture = null
        surface?.release()
        surface = null
    }
}
