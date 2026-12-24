package com.hqbot.android.calls

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeout

private class ClipSource(private val clip: ByteArray) : MediaDataSource() {
    override fun getSize() = clip.size.toLong()
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (size == 0) return 0
        if (position < 0 || position >= clip.size) return -1
        val start = position.toInt()
        val count = minOf(size, clip.size - start)
        clip.copyInto(buffer, offset, start, start + count)
        return count
    }
    override fun close() = Unit
}

/** A decode/request failure before start is recoverable. An interruption after start
 * has unknown progress, so no part of that clip may be played a second time. */
internal suspend fun playSpeech(
    parts: List<String>, useGateway: Boolean,
    remote: suspend (String, started: () -> Unit) -> Unit,
    local: suspend (String) -> Unit, fallback: () -> Unit
) {
    var useRemote = useGateway
    for (part in parts) {
        currentCoroutineContext().ensureActive()
        if (useRemote) {
            var started = false
            try {
                remote(part) { started = true }
                continue
            } catch (failure: Exception) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                currentCoroutineContext().ensureActive()
                if (started) throw CallProblem("Playback stopped. The reply is available in Chat.")
                useRemote = false
                fallback()
            }
        }
        currentCoroutineContext().ensureActive()
        local(part)
    }
}

internal class CallOutput(private val context: Context, private val attributes: AudioAttributes) {
    private var engine: TextToSpeech? = null
    private var player: MediaPlayer? = null
    private val closed = AtomicBoolean(false)
    private val noVoice = CallProblem("No offline Android voice is available for this language. Choose text replies or gateway speech.")

    fun close() {
        closed.set(true)
        val previous = engine
        engine = null
        runCatching { previous?.stop() }
        runCatching { previous?.shutdown() }
        releasePlayer()
    }

    private fun releasePlayer() {
        val old = player
        player = null
        runCatching { old?.release() }
    }

    suspend fun say(text: String, gateway: CallGateway?, active: () -> Boolean, fallback: () -> Unit) {
        fun checkCall() {
            if (closed.get() || !active()) throw CancellationException("Call paused")
        }
        try {
            playSpeech(speechParts(text), gateway != null, remote = { part, started ->
                checkCall()
                val bytes = requireNotNull(gateway).speak(part)
                try {
                    checkCall()
                    withTimeout(180_000) {
                        playClip(bytes) {
                            checkCall()
                            started()
                        }
                    }
                } finally {
                    bytes.fill(0)
                }
            }, local = { part ->
                checkCall()
                val voice = engine ?: withTimeout(10_000) { offlineVoice() }
                checkCall()
                withTimeout(180_000) { speakLocal(voice, part) }
            }, fallback = { checkCall(); fallback() })
        } finally {
            close()
        }
    }

    suspend fun playLive(pcm: ByteArray, active: () -> Boolean) {
        val bytes = liveWave(pcm)
        try {
            withTimeout(140_000) {
                playClip(bytes) { if (!active()) throw CancellationException("Call paused") }
            }
        } finally {
            close()
            pcm.fill(0)
            bytes.fill(0)
        }
    }

    private suspend fun playClip(bytes: ByteArray, start: () -> Unit) {
        val ready = CompletableDeferred<Unit>()
        val finished = CompletableDeferred<Unit>()
        val instance = MediaPlayer()
        player = instance
        try {
            instance.setAudioAttributes(attributes)
            instance.setOnPreparedListener { ready.complete(Unit) }
            instance.setOnCompletionListener { finished.complete(Unit) }
            instance.setOnErrorListener { _, _, _ ->
                val error = CallProblem("Couldn’t play the gateway clip.")
                ready.completeExceptionally(error)
                finished.completeExceptionally(error)
                true
            }
            instance.setDataSource(ClipSource(bytes))
            instance.prepareAsync()
            withTimeout(10_000) { ready.await() }
            currentCoroutineContext().ensureActive()
            start()
            instance.start()
            finished.await()
        } finally {
            releasePlayer()
        }
    }

    private suspend fun offlineVoice(): TextToSpeech {
        val initialized = CompletableDeferred<Int>()
        val tts = TextToSpeech(context) { initialized.complete(it) }
        engine = tts
        if (initialized.await() != TextToSpeech.SUCCESS || closed.get()) throw noVoice
        val language = Locale.getDefault()
        val available = tts.voices.orEmpty().filter { voice ->
            !voice.isNetworkConnectionRequired &&
                TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in voice.features.orEmpty() &&
                voice.locale.language == language.language
        }
        val selected = available.firstOrNull { it == tts.voice }
            ?: available.firstOrNull { it.locale == language }
            ?: available.firstOrNull() ?: throw noVoice
        if (tts.setVoice(selected) != TextToSpeech.SUCCESS || tts.voice?.isNetworkConnectionRequired != false ||
            tts.setAudioAttributes(attributes) != TextToSpeech.SUCCESS) throw noVoice
        return tts
    }

    @Suppress("DEPRECATION")
    private suspend fun speakLocal(tts: TextToSpeech, text: String) {
        val result = CompletableDeferred<Unit>()
        val id = UUID.randomUUID().toString()
        val failed = CallProblem("Android speech stopped. Check the reply in Chat.")
        val listener = object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) = Unit
            override fun onDone(utteranceId: String?) {
                if (utteranceId == id) result.complete(Unit)
            }
            @Deprecated("Used on older engines")
            override fun onError(utteranceId: String?) {
                if (utteranceId == id) result.completeExceptionally(failed)
            }
            override fun onError(utteranceId: String?, errorCode: Int) {
                if (utteranceId == id) result.completeExceptionally(failed)
            }
            override fun onStop(utteranceId: String?, interrupted: Boolean) {
                if (utteranceId == id) result.completeExceptionally(failed)
            }
        }
        if (tts.setOnUtteranceProgressListener(listener) != TextToSpeech.SUCCESS) throw failed
        val flags = Bundle().apply { putString(TextToSpeech.Engine.KEY_FEATURE_EMBEDDED_SYNTHESIS, "true") }
        if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, flags, id) != TextToSpeech.SUCCESS) throw failed
        result.await()
    }
}
