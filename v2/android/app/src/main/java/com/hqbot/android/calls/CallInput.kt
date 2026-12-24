package com.hqbot.android.calls

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

internal fun Context.micAllowed(): Boolean =
    checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

internal fun Context.micUsable(): Boolean = micAllowed() &&
    runCatching { getSystemService(AudioManager::class.java)?.isMicrophoneMute == false }.getOrDefault(false)

internal fun Context.hasLocalRecognition(): Boolean =
    Build.VERSION.SDK_INT >= 31 && runCatching { SpeechRecognizer.isOnDeviceRecognitionAvailable(this) }
        .getOrDefault(false)

internal fun Context.verifyMic() {
    if (!micAllowed()) throw CallProblem("Allow microphone access to continue.")
    if (!micUsable()) {
        throw CallProblem("The microphone is muted in Android. Check your privacy controls.")
    }
}

private fun recognitionProblem(code: Int) = CallProblem(when (code) {
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Allow microphone access in Android settings."
    SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_AUDIO ->
        "Microphone unavailable. Finish any other recording and try again."
    SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
        "On-device speech recognition needs a language pack. Install one in Android settings."
    else -> "On-device recognition stopped. Check Android speech settings or choose gateway transcription."
})

/** One instance per utterance. No partial recognition event can cross the final result boundary. */
internal class CallInput(private val context: Context, private val communicationRoute: Boolean = false) {
    private var recognizer: SpeechRecognizer? = null
    private val capture = AtomicReference<AudioRecord?>()
    private val finished = AtomicBoolean()
    private val closed = AtomicBoolean()

    fun finish() {
        if (closed.get() || !finished.compareAndSet(false, true)) return
        recognizer?.stopListening()
    }

    fun close() {
        closed.set(true)
        val old = recognizer
        recognizer = null
        runCatching { old?.cancel() }
        runCatching { old?.destroy() }
        // The capture worker owns release(). Stop synchronously on focus loss or hold.
        capture.getAndSet(null)?.let { runCatching { it.stop() } }
    }

    suspend fun listen(
        gateway: CallGateway?, ready: () -> Unit, transcribing: () -> Unit, stillActive: () -> Boolean
    ): String {
        context.verifyMic()
        return try {
            if (gateway == null) withTimeout(125_000) { onDevice(ready, transcribing) }
            else {
                val wave = withTimeout(125_000) { microphone(ready) } ?: return ""
                try {
                    transcribing()
                    currentCoroutineContext().ensureActive()
                    if (closed.get() || !stillActive()) throw CallProblem("Call paused.")
                    context.verifyMic()
                    gateway.transcribe(wave)
                } finally {
                    wave.fill(0)
                }
            }
        } finally {
            close()
        }
    }

    private suspend fun onDevice(ready: () -> Unit, transcribing: () -> Unit): String {
        if (Build.VERSION.SDK_INT < 31 || !context.hasLocalRecognition()) {
            throw CallProblem("On-device recognition is unavailable. Choose gateway transcription to talk.")
        }
        // EXTRA_PREFER_OFFLINE alone is a hint. Never substitute a default network recognizer.
        val service = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        recognizer = service
        val result = CompletableDeferred<String>()
        val started = CompletableDeferred<Unit>()
        result.invokeOnCompletion { started.complete(Unit) }
        service.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                started.complete(Unit)
                if (!closed.get() && !result.isCompleted) ready()
            }

            override fun onEndOfSpeech() {
                if (!closed.get() && !result.isCompleted) transcribing()
            }

            override fun onResults(results: Bundle?) {
                if (!closed.get()) {
                    val best = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    result.complete(best.orEmpty())
                }
            }

            override fun onError(error: Int) {
                if (closed.get()) return
                when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> result.complete("")
                    else -> result.completeExceptionally(recognitionProblem(error))
                }
            }

            override fun onPartialResults(partialResults: Bundle?) = Unit
            override fun onBeginningOfSpeech() = Unit
            override fun onRmsChanged(rmsdB: Float) = Unit
            override fun onBufferReceived(buffer: ByteArray?) = Unit
            override fun onEvent(eventType: Int, params: Bundle?) = Unit
        })
        service.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        })
        withTimeout(12_000) { started.await() }
        return result.await()
    }

    private suspend fun microphone(ready: () -> Unit): ByteArray? {
        val samples = ShortArray(TURN_LIMIT)
        return try {
            val detector = VoiceActivity()
            var offset = 0
            record(CALL_RATE, ready) { chunk, size ->
                val count = minOf(size, samples.size - offset)
                chunk.copyInto(samples, offset, 0, count)
                val done = detector.append(samples, offset, count)
                offset += count
                done
            }
            if (closed.get()) null else detector.wave(samples)
        } finally {
            samples.fill(0)
        }
    }

    suspend fun stream(rate: Int, ready: () -> Unit, emit: (ByteArray) -> Unit) {
        require(rate == 16_000 || rate == 24_000)
        val bytes = ByteBuffer.allocate(rate * 2 * 60 / 1000).order(ByteOrder.LITTLE_ENDIAN)
        try {
            record(rate, ready) { chunk, size ->
                for (i in 0 until size) {
                    bytes.putShort(chunk[i])
                    if (!bytes.hasRemaining()) {
                        withContext(Dispatchers.Main.immediate) {
                            if (!closed.get()) emit(bytes.array())
                        }
                        bytes.clear()
                    }
                }
                false
            }
        } finally {
            bytes.array().fill(0)
            close()
        }
    }

    @SuppressLint("MissingPermission") // Rechecked on the worker and again before any transfer.
    private suspend fun record(rate: Int, ready: () -> Unit, consume: suspend (ShortArray, Int) -> Boolean) =
        withContext(Dispatchers.IO) {
            context.verifyMic()
            val channel = AudioFormat.CHANNEL_IN_MONO
            val encoding = AudioFormat.ENCODING_PCM_16BIT
            val minimum = AudioRecord.getMinBufferSize(rate, channel, encoding)
            val unavailable = CallProblem("The microphone could not start. Check your audio device and try again.")
            if (minimum <= 0) throw unavailable
            val source = if (communicationRoute) MediaRecorder.AudioSource.VOICE_COMMUNICATION else MediaRecorder.AudioSource.VOICE_RECOGNITION
            val audio = AudioRecord(source, rate, channel, encoding,
                maxOf(8192, minimum * 2))
            val chunk = ShortArray(rate / 50)
            try {
                if (audio.state != AudioRecord.STATE_INITIALIZED) throw unavailable
                capture.set(audio)
                withContext(Dispatchers.Main.immediate) {
                    if (closed.get()) throw unavailable
                    audio.startRecording()
                    if (audio.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw unavailable
                    ready()
                }
                var empty = 0
                var sinceCheck = 0
                while (!closed.get() && !finished.get()) {
                    currentCoroutineContext().ensureActive()
                    val read = audio.read(chunk, 0, chunk.size, AudioRecord.READ_NON_BLOCKING)
                    if (read < 0) throw unavailable
                    if (read == 0) {
                        if (++empty >= 300) throw unavailable
                        delay(10)
                        continue
                    }
                    empty = 0
                    sinceCheck += read
                    if (sinceCheck >= rate / 2) {
                        context.verifyMic()
                        sinceCheck = 0
                    }
                    if (consume(chunk, read)) break
                }
                currentCoroutineContext().ensureActive()
            } finally {
                if (capture.compareAndSet(audio, null)) runCatching { audio.stop() }
                audio.release()
                chunk.fill(0)
            }
        }
}
