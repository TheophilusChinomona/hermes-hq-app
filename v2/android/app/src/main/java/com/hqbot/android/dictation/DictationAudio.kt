package com.hqbot.android.dictation

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import com.hqbot.android.calls.CALL_RATE
import com.hqbot.android.calls.hasLocalRecognition
import com.hqbot.android.calls.micAllowed
import com.hqbot.android.calls.micUsable
import java.util.Locale
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

internal fun recognitionIssue(code: Int) = when (code) {
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> DictationNote.Denied
    SpeechRecognizer.ERROR_AUDIO, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> DictationNote.Busy
    SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> DictationNote.Language
    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> DictationNote.NoWords
    SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_NETWORK -> DictationNote.Network
    SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> DictationNote.Interrupted
    else -> DictationNote.Failure
}

/** One take, always started and closed on the main thread. Android handles the recognizer's input.
 * For the local meter and explicit Hermes recordings, HQ owns the AudioRecord and audio focus. */
internal class DictationAudio(
    private val app: Context,
    private val foreground: () -> Boolean,
    private val interrupt: (DictationNote) -> Unit
) {
    private val manager = app.getSystemService(AudioManager::class.java) ?: throw DictationFailure(DictationNote.Busy)
    private var service: SpeechRecognizer? = null
    private val lock = Any()
    private var recorder: AudioRecord? = null
    private var focused = false
    @Volatile private var closed = false
    @Volatile private var finished = false

    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        .setWillPauseWhenDucked(true)
        .setOnAudioFocusChangeListener({ change ->
            if (!closed && change < 0) interrupt(DictationNote.Interrupted)
        }, Handler(Looper.getMainLooper()))
        .build()

    fun verify() {
        if (closed || !foreground()) throw DictationFailure(DictationNote.Background)
        if (!app.micAllowed()) throw DictationFailure(DictationNote.Denied)
        if (!app.micUsable()) throw DictationFailure(DictationNote.Muted)
        // Include screening, redirection and future call modes. Only ordinary audio is idle.
        if (manager.mode != AudioManager.MODE_NORMAL) throw DictationFailure(DictationNote.Busy)
    }

    fun finish() {
        if (closed || finished) return
        finished = true
        service?.stopListening()
    }

    fun close() {
        if (closed) return
        closed = true
        val old = service
        service = null
        runCatching { old?.cancel() }
        runCatching { old?.destroy() }
        stopRecorder()
        if (focused) runCatching { manager.abandonAudioFocusRequest(focus) }
    }

    private fun stopRecorder() = synchronized(lock) {
        val active = recorder
        recorder = null
        if (active != null) runCatching { active.stop() }
        Unit
    }

    suspend fun recognize(
        local: Boolean, liveWords: Boolean, ready: () -> Unit,
        level: (Float) -> Unit, partial: (String) -> Unit, ending: () -> Unit
    ): String {
        verify()
        val recognizer = if (local) {
            if (Build.VERSION.SDK_INT < 31 || !app.hasLocalRecognition()) {
                throw DictationFailure(DictationNote.MissingLocal)
            }
            SpeechRecognizer.createOnDeviceSpeechRecognizer(app)
        } else {
            // Only after the user has selected Android speech service. PREFER_OFFLINE is only a hint.
            if (!SpeechRecognizer.isRecognitionAvailable(app)) throw DictationFailure(DictationNote.MissingService)
            SpeechRecognizer.createSpeechRecognizer(app)
        }
        service = recognizer
        val result = CompletableDeferred<String>()
        var lastLevel = 0L
        fun open() = !closed && !result.isCompleted
        fun best(bundle: Bundle?) = runCatching {
            bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
        }.getOrDefault("")
        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                if (open()) ready()
            }
            override fun onBeginningOfSpeech() {
                if (open()) ready()
            }
            override fun onRmsChanged(rmsdB: Float) {
                val now = SystemClock.elapsedRealtime()
                if (open() && rmsdB.isFinite() && now - lastLevel >= 90L) {
                    lastLevel = now
                    level(((rmsdB + 2f) / 12f).coerceIn(0f, 1f))
                }
            }
            override fun onPartialResults(partialResults: Bundle?) {
                if (open() && liveWords) {
                    ready()
                    partial(best(partialResults))
                }
            }
            override fun onEndOfSpeech() {
                if (open()) {
                    ready()
                    ending()
                }
            }
            override fun onResults(results: Bundle?) {
                if (open()) result.complete(best(results))
            }
            override fun onError(error: Int) {
                if (open()) result.completeExceptionally(DictationFailure(recognitionIssue(error)))
            }
            override fun onBufferReceived(buffer: ByteArray?) = Unit
            override fun onEvent(eventType: Int, params: Bundle?) = Unit
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, liveWords)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        }
        verify()
        recognizer.startListening(intent)
        return try {
            result.await()
        } finally {
            result.cancel()
        }
    }

    @SuppressLint("MissingPermission") // Verified before construction, before start and during the take.
    suspend fun record(
        selected: Int?, test: Boolean, ready: (Int?) -> Unit, level: (Float) -> Unit,
        complete: (heard: Boolean, wave: ByteArray?) -> Boolean
    ) {
        verify()
        if (manager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            throw DictationFailure(DictationNote.Busy)
        }
        focused = true
        withContext(Dispatchers.IO) {
            val channel = AudioFormat.CHANNEL_IN_MONO
            val encoding = AudioFormat.ENCODING_PCM_16BIT
            val minimum = AudioRecord.getMinBufferSize(CALL_RATE, channel, encoding)
            if (minimum <= 0) throw DictationFailure(DictationNote.Busy)
            val device = selected?.let { id ->
                manager.dictationDevices().firstOrNull { it.id == id } ?: throw DictationFailure(DictationNote.Changed)
            }
            val meter = DictationMeter(test)
            val chunk = ShortArray(CALL_RATE / 50)
            val route = DictationRoute(selected)
            try {
                val audio = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, CALL_RATE, channel, encoding,
                    maxOf(8192, minimum * 2))
                try {
                    if (audio.state != AudioRecord.STATE_INITIALIZED) throw DictationFailure(DictationNote.Busy)
                    if (device != null && !audio.setPreferredDevice(device)) throw DictationFailure(DictationNote.Routing)
                    withContext(Dispatchers.Main.immediate) {
                        verify()
                        synchronized(lock) {
                            recorder = audio
                            audio.startRecording()
                        }
                        if (audio.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                            throw DictationFailure(DictationNote.Busy)
                        }
                        val actual = audio.routedDevice?.id
                        route.verify(actual)
                        ready(actual)
                    }
                    var empty = 0
                    var lastLevel = 0L
                    var peak = 0f
                    while (!closed && !finished && !meter.full) {
                        currentCoroutineContext().ensureActive()
                        val n = audio.read(chunk, 0, chunk.size, AudioRecord.READ_NON_BLOCKING)
                        if (n < 0) throw DictationFailure(DictationNote.Busy)
                        if (n == 0) {
                            if (++empty >= 300) throw DictationFailure(DictationNote.Interrupted)
                            delay(10)
                            continue
                        }
                        empty = 0
                        route.verify(audio.routedDevice?.id)
                        peak = maxOf(peak, meter.accept(chunk, n))
                        val now = SystemClock.elapsedRealtime()
                        if (now - lastLevel >= 100L) {
                            if (Build.VERSION.SDK_INT >= 29 && audio.activeRecordingConfiguration?.isClientSilenced == true) {
                                throw DictationFailure(DictationNote.Busy)
                            }
                            withContext(Dispatchers.Main.immediate) {
                                verify()
                                level(peak)
                            }
                            peak = 0f
                            lastLevel = now
                        }
                    }
                    currentCoroutineContext().ensureActive()
                    route.verify(audio.routedDevice?.id)
                } finally {
                    stopRecorder()
                    audio.release()
                }
                val wave = meter.finish()
                var retained = false
                try {
                    withContext(Dispatchers.Main.immediate) {
                        verify()
                        retained = complete(meter.detected, wave)
                    }
                } finally {
                    if (!retained) wave?.fill(0)
                }
            } finally {
                chunk.fill(0)
                meter.close()
            }
        }
    }
}
