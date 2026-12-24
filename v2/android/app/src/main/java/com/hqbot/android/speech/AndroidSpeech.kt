package com.hqbot.android.speech

import android.content.Context
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

internal class AndroidSpeech(
    private val context: Context,
    private val gateway: SpeechGateway?
) : SpeechDevice {
    override val connected: Boolean get() = gateway?.available == true
    override fun focus(lost: (String) -> Unit): SpeechFocus = SpeechAudio(context, lost).open()

    override suspend fun voices(): List<InstalledVoice> {
        val engine = AndroidVoiceEngine(context)
        return try {
            engine.load()
        } finally {
            engine.close()
        }
    }

    override fun output(plan: SpeechPlan): SpeechOutput = object : SpeechOutput {
        private var engine: AndroidVoiceEngine? = null
        private var closed = false

        override suspend fun prepare(text: String, gateway: Boolean): SpeechClip {
            currentCoroutineContext().ensureActive()
            if (closed) throw CancellationException()
            if (gateway) {
                if (!plan.gateway) throw SpeechProblem(NO_GATEWAY)
                val remote = this@AndroidSpeech.gateway ?: throw SpeechProblem(NO_GATEWAY)
                return remote.prepare(text, plan.rate, plan.recover)
            }
            val local = engine ?: AndroidVoiceEngine(context).also {
                engine = it
                it.select(plan)
            }
            currentCoroutineContext().ensureActive()
            if (closed) throw CancellationException()
            return local.utterance(text)
        }

        override fun close() {
            closed = true
            engine?.close()
            engine = null
        }
    }
}

@Suppress("DEPRECATION")
private fun Voice.offline(): Boolean {
    val flags = features.orEmpty()
    return eligibleVoice(
        isNetworkConnectionRequired,
        TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED in flags,
        TextToSpeech.Engine.KEY_FEATURE_NETWORK_SYNTHESIS in flags,
        TextToSpeech.Engine.KEY_FEATURE_EMBEDDED_SYNTHESIS in flags
    )
}

private fun Voice.key(engine: String) = VoiceKey(engine, name, locale.toLanguageTag())

private class AndroidVoiceEngine(private val context: Context) {
    private var tts: TextToSpeech? = null
    private var installed = emptyMap<VoiceKey, Voice>()
    private var selected: VoiceKey? = null

    suspend fun load(): List<InstalledVoice> {
        val initialized = CompletableDeferred<Int>()
        try {
            val instance = TextToSpeech(context) { initialized.complete(it) }
            tts = instance
            if (withTimeoutOrNull(10_000) { initialized.await() } != TextToSpeech.SUCCESS) {
                throw SpeechProblem(NO_ENGINE)
            }
            currentCoroutineContext().ensureActive()
            val (voices, catalog) = withContext(Dispatchers.IO) {
                val name = instance.defaultEngine ?: throw SpeechProblem(NO_ENGINE)
                val choices = instance.voices.orEmpty().asSequence()
                    .filter { it.offline() }
                    .associateBy { it.key(name) }
                    .filterKeys { it.valid }
                val system = instance.voice?.key(name)
                val entries = choices.map { (key, voice) -> InstalledVoice(key, voice.quality, key == system) }
                    .sortedWith(compareBy({ it.language }, { it.key.name }))
                choices to entries
            }
            installed = voices
            return catalog
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            throw SpeechProblem(NO_ENGINE)
        }
    }

    suspend fun select(plan: SpeechPlan) {
        val voice = chooseVoice(load(), plan.voice, Locale.getDefault()).key
        val instance = tts ?: throw SpeechProblem(NO_ENGINE)
        val choice = installed[voice] ?: throw SpeechProblem(MISSING_VOICE)
        if (instance.setVoice(choice) != TextToSpeech.SUCCESS) throw SpeechProblem(MISSING_VOICE)
        if (instance.setAudioAttributes(speechAttributes()) != TextToSpeech.SUCCESS ||
            instance.setSpeechRate(plan.rate) != TextToSpeech.SUCCESS
        ) throw SpeechProblem("This voice couldn’t use the selected speed or output. Try another Android voice.")
        selected = voice
    }

    fun utterance(text: String): SpeechClip {
        if (text.length > TextToSpeech.getMaxSpeechInputLength()) throw SpeechProblem(READ_FAILED)
        return AndroidUtterance(tts ?: throw SpeechProblem(NO_ENGINE), selected ?: throw SpeechProblem(NO_VOICE), text)
    }

    fun close() {
        val old = tts
        tts = null
        installed = emptyMap()
        runCatching { old?.stop() }
        runCatching { old?.shutdown() }
    }
}

private fun ttsFailure(code: Int): SpeechProblem = SpeechProblem(
    when (code) {
        TextToSpeech.ERROR_NOT_INSTALLED_YET -> MISSING_VOICE
        TextToSpeech.ERROR_NETWORK, TextToSpeech.ERROR_NETWORK_TIMEOUT ->
            "This voice needs a network connection. Choose an installed offline Android voice."
        TextToSpeech.ERROR_OUTPUT -> "Android couldn’t play speech. Check the media volume and output."
        TextToSpeech.ERROR_SERVICE -> NO_ENGINE
        else -> "Android couldn’t read this passage. Check the selected voice and try again."
    }
)

/** Android TTS has no pause call. Save the start of the current word and stop the
 * utterance. Engines without range events restart only the short current part. */
private class AndroidUtterance(
    private val tts: TextToSpeech,
    private val key: VoiceKey,
    private val text: String
) : SpeechClip {
    private class Attempt(val offset: Int) {
        val id: String = UUID.randomUUID().toString()
        val range = AtomicInteger(offset)
        val started = CompletableDeferred<Unit>()
        val done = CompletableDeferred<Boolean>()
    }

    @Volatile private var active: Attempt? = null
    private var offset = 0

    private val listener = object : UtteranceProgressListener() {
        private fun find(id: String?) = active?.takeIf { it.id == id }

        override fun onStart(utteranceId: String?) {
            find(utteranceId)?.started?.complete(Unit)
        }

        override fun onRangeStart(utteranceId: String?, start: Int, end: Int, frame: Int) {
            val attempt = find(utteranceId) ?: return
            val absolute = speechCheckpoint(text, attempt.offset, start, end) ?: return
            attempt.range.updateAndGet { previous -> maxOf(previous, absolute) }
        }

        override fun onDone(utteranceId: String?) {
            val attempt = find(utteranceId) ?: return
            attempt.done.complete(true)
            attempt.started.complete(Unit)
        }

        @Deprecated("Used by older speech engines")
        override fun onError(utteranceId: String?) = onError(utteranceId, TextToSpeech.ERROR)

        override fun onError(utteranceId: String?, errorCode: Int) {
            val attempt = find(utteranceId) ?: return
            attempt.done.completeExceptionally(ttsFailure(errorCode))
            attempt.started.complete(Unit)
        }

        override fun onStop(utteranceId: String?, interrupted: Boolean) =
            onError(utteranceId, TextToSpeech.ERROR_OUTPUT)
    }

    @Suppress("DEPRECATION")
    override suspend fun play(started: () -> Unit, outputChanged: () -> Unit): Boolean {
        currentCoroutineContext().ensureActive()
        // Some providers silently substitute a network voice after installation changes.
        val actual = tts.voice
        if (actual == null || !actual.offline() || tts.defaultEngine != key.engine ||
            actual.key(key.engine) != key
        ) throw SpeechProblem(MISSING_VOICE)
        val attempt = Attempt(offset)
        active = attempt
        try {
            val options = Bundle().apply {
                putString(TextToSpeech.Engine.KEY_FEATURE_EMBEDDED_SYNTHESIS, "true")
            }
            if (tts.setOnUtteranceProgressListener(listener) != TextToSpeech.SUCCESS ||
                tts.speak(text.substring(offset), TextToSpeech.QUEUE_FLUSH, options, attempt.id) != TextToSpeech.SUCCESS
            ) throw SpeechProblem(NO_ENGINE)
            if (withTimeoutOrNull(15_000) { attempt.started.await() } == null) {
                throw SpeechProblem("The Android voice didn’t start. Check voice data and try again.")
            }
            if (active === attempt && !attempt.done.isCompleted) started()
            return withTimeoutOrNull(180_000) { attempt.done.await() } ?: throw SpeechProblem(READ_FAILED)
        } finally {
            if (active === attempt) active = null
        }
    }

    override fun pause() {
        val attempt = active ?: return
        active = null
        if (attempt.done.isCompleted) return
        offset = attempt.range.get()
        if (tts.stop() != TextToSpeech.SUCCESS) throw SpeechProblem(READ_FAILED)
        attempt.done.complete(false)
        attempt.started.complete(Unit)
    }

    override fun close() {
        active = null
    }
}
