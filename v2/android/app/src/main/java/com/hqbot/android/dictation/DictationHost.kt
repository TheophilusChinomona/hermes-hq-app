package com.hqbot.android.dictation

import android.content.Context
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hqbot.android.HqApi
import com.hqbot.android.calls.micAllowed
import com.hqbot.android.calls.micUsable
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

internal enum class DictationSample(val label: String) {
    Phrase("Sample phrase"), Denied("Permission denied"), Missing("No speech service"),
    Silent("No speech"), Offline("Offline"), NoProvider("Hermes speech is off")
}

internal class DictationHost(
    private val app: Context,
    private val scope: CoroutineScope,
    val demo: Boolean,
    initial: String,
    private val api: () -> HqApi?,
    private val onPreference: (String) -> Unit,
    private val onInsert: (String) -> Boolean,
    private val onClose: () -> Unit
) {
    var state by mutableStateOf(DictationState())
        private set
    private val session = DictationSession { state = it }
    var source by mutableStateOf(DictationInput.Device)
        private set
    var preferences by mutableStateOf(DictationPreferences.read(initial))
        private set
    var sample by mutableStateOf(DictationSample.Phrase)
        private set
    var support by mutableStateOf(DictationSupport(false, false, false, false))
        private set
    var devices by mutableStateOf<List<DictationMicrophone>>(emptyList())
        private set
    var microphone by mutableStateOf<Int?>(null)
        private set
    var actualInput by mutableStateOf<Int?>(null)
        private set
    var seconds by mutableIntStateOf(0)
        private set
    var level by mutableFloatStateOf(0f)
        private set

    private var owner = api()?.dictationTarget()
    private var disposed = false
    private var operation: Job? = null
    private var audio: DictationAudio? = null
    private var clip: ByteArray? = null
    private var startedAt = 0L
    private var finishingAt = 0L
    var foreground: () -> Boolean = { false }

    val microphoneMissing get() = microphone != null && devices.none { it.id == microphone }
    private val demoGateway get() = demo && api() != null
    private fun current(id: Long) = !disposed && session.active(id) && foreground()
    private fun target(): DictationTarget? = if (demo || disposed) null else
        api()?.dictationTarget()?.takeIf { it.allowed && it == owner }

    /** A temporary loss of connectivity leaves local recognition and any reviewed text intact. */
    fun connectionChanged() {
        if (disposed) return
        val next = api()?.dictationTarget()
        if (owner == null) owner = next
        if (next != null && next != owner) {
            close()
            return
        }
        val available = if (demo) demoGateway && sample != DictationSample.Offline else target() != null
        support = support.copy(hermes = available)
        if (!available && state.active && state.input == DictationInput.Hermes) interrupt(DictationNote.Disconnected)
    }

    fun refresh() {
        if (disposed) return
        connectionChanged()
        if (disposed) return
        val previous = support
        support = if (demo) {
            val speech = sample != DictationSample.Missing
            DictationSupport(speech, speech, support.hermes, sample != DictationSample.Denied)
        } else app.dictationSupport(support.hermes)
        if (!previous.permission && support.permission && state.note == DictationNote.Denied) session.notice(null)
        if (previous.muted && !support.muted && state.note == DictationNote.Muted) session.notice(null)
        val inputs = if (demo) listOf(
            DictationMicrophone(1, "Built-in microphone"), DictationMicrophone(2, "USB microphone")
        ) else app.dictationInputs()
        if (inputs != devices && state.capturing) interrupt(DictationNote.Changed)
        devices = inputs
    }

    fun chooseSample(value: DictationSample) {
        if (!demo || state.phase != DictationPhase.Ready) return
        sample = value
        session.notice(null)
        refresh()
        when (value) {
            DictationSample.Denied -> session.notice(DictationNote.Denied)
            DictationSample.Missing -> session.notice(DictationNote.MissingService)
            DictationSample.NoProvider -> if (support.hermes) choose(DictationInput.Hermes)
                else session.notice(DictationNote.Provider)
            DictationSample.Offline -> session.notice(DictationNote.Network)
            else -> Unit
        }
    }

    fun choose(input: DictationInput) {
        if (state.phase != DictationPhase.Ready || input == DictationInput.Test || !support.available(input)) return
        source = input
        session.notice(null)
    }

    fun selectMic(id: Int?) {
        if (state.phase != DictationPhase.Ready || (id != null && devices.none { it.id == id })) return
        microphone = id
        session.notice(null)
    }

    fun liveWords(enabled: Boolean) {
        if (state.phase != DictationPhase.Ready || !source.recognizes) return
        preferences = preferences.copy(liveWords = enabled)
        if (!demo) onPreference(preferences.encode())
    }

    fun permissionResult(granted: Boolean) {
        if (disposed || demo) return
        refresh()
        session.notice(if (granted && support.permission) null else DictationNote.Denied)
        // A delayed permission reply never starts the microphone.
    }

    fun settingsFailed() = session.notice(DictationNote.Settings)
    fun edit(id: Long, text: String) = session.edit(id, text)
    fun more(id: Long) = session.more(id)
    fun returnToReview() = session.returnToReview()
    fun usePartial(id: Long) = session.usePartial(id)

    fun begin(test: Boolean = false) {
        if (disposed || !foreground() || state.phase != DictationPhase.Ready) return
        refresh()
        if (disposed) return
        val input = if (test) DictationInput.Test else source
        support.problem(input)?.let { return session.notice(it) }
        if (!input.recognizes && microphoneMissing) return session.notice(DictationNote.Changed)
        val id = session.begin(input, preferences.liveWords) ?: return
        actualInput = null
        seconds = 0
        level = 0f
        startedAt = 0L
        finishingAt = 0L
        runTake(id) {
            if (demo) simulate(id, input)
            else capture(id, input)
        }
    }

    private fun listening(id: Long, route: Int? = null) {
        if (current(id) && state.phase == DictationPhase.Starting) {
            startedAt = SystemClock.elapsedRealtime()
            actualInput = route
            session.listening(id)
        }
    }

    private fun ending(id: Long): Boolean {
        if (!session.finishing(id)) return false
        finishingAt = SystemClock.elapsedRealtime()
        return true
    }

    fun finish(id: Long) {
        if (!current(id) || !ending(id)) return
        try {
            audio?.finish()
        } catch (_: Exception) {
            interrupt(DictationNote.Interrupted)
        }
    }

    fun discard(id: Long) {
        if (state.id != id) return
        session.discardTake(id)
        release()
    }

    fun interrupt(note: DictationNote) {
        if (!state.active) return
        session.fail(state.id, note)
        release()
    }

    fun insert(id: Long) {
        if (disposed || !foreground()) return
        val now = api()?.dictationTarget()
        val sameOwner = now == null || owner == null || now == owner
        if (session.insert(id) { words -> sameOwner && onInsert(words) }) close()
    }

    fun close() {
        if (disposed) return
        dispose()
        onClose()
    }

    fun dispose() {
        if (disposed) return
        disposed = true
        session.close()
        release()
        foreground = { false }
    }

    private fun release() {
        val previous = operation
        operation = null
        audio?.close()
        audio = null
        previous?.cancel()
        clip?.fill(0)
        clip = null
    }

    private fun runTake(id: Long, work: suspend () -> Unit) {
        val job = scope.launch(start = CoroutineStart.LAZY) {
            try {
                if (!current(id)) throw DictationFailure(DictationNote.Background)
                work()
            } catch (error: Exception) {
                if (!isActive || !session.active(id)) return@launch
                val note = when {
                    error is DictationFailure -> error.note
                    error is TimeoutCancellationException -> DictationNote.Timeout
                    error is CancellationException -> DictationNote.Interrupted
                    state.phase == DictationPhase.Transcribing ->
                        if (error is IOException) DictationNote.Disconnected else DictationNote.Provider
                    error is SecurityException -> DictationNote.Denied
                    state.input.recognizes -> DictationNote.Failure
                    else -> DictationNote.Busy
                }
                val speechAccess = note == DictationNote.Denied && state.input.recognizes && !demo && app.micAllowed()
                session.fail(id, if (speechAccess) DictationNote.ServiceAccess else note)
                if (!demo) refresh()
            } finally {
                if (operation === coroutineContext[Job]) operation = null
            }
        }
        operation = job
        job.start()
    }

    private suspend fun capture(id: Long, input: DictationInput) = coroutineScope {
        val mic = DictationAudio(app, { current(id) }) { note ->
            if (session.active(id) && state.capturing) interrupt(note)
        }
        audio = mic
        val watch = launch {
            val requestedAt = SystemClock.elapsedRealtime()
            while (session.active(id) && state.capturing) {
                delay(200)
                if (!session.active(id) || !state.capturing) break
                mic.verify()
                val now = SystemClock.elapsedRealtime()
                when (state.phase) {
                    DictationPhase.Starting -> if (now - requestedAt >= 12_000L) throw DictationFailure(DictationNote.Timeout)
                    DictationPhase.Listening -> {
                        seconds = ((now - startedAt) / 1000L).toInt()
                        if (seconds >= (if (input == DictationInput.Test) TEST_SECONDS else TAKE_SECONDS)) finish(id)
                    }
                    DictationPhase.Finishing -> if (now - finishingAt >= 12_000L) throw DictationFailure(DictationNote.Timeout)
                    else -> Unit
                }
            }
        }
        try {
            if (input.recognizes) {
                val text = mic.recognize(input == DictationInput.Device, state.liveWords, { listening(id) },
                    { if (current(id)) level = it }, { if (current(id)) session.partial(id, it) }, { ending(id) })
                mic.verify()
                session.result(id, text)
            } else {
                mic.record(microphone, input == DictationInput.Test, { listening(id, it) },
                    { if (current(id)) level = it }) { heard, wave ->
                    mic.close()
                    // The sample limit can stop capture before the foreground clock ticks.
                    ending(id)
                    when {
                        !current(id) -> false
                        input == DictationInput.Test -> {
                            session.tested(id, heard)
                            false
                        }
                        wave == null -> {
                            session.fail(id, DictationNote.NoWords)
                            false
                        }
                        session.clipReady(id) -> {
                            clip = wave
                            true
                        }
                        else -> false
                    }
                }
            }
        } finally {
            watch.cancel()
            mic.close()
            if (audio === mic) audio = null
        }
    }

    fun transcribe(id: Long) {
        if (!current(id) || !session.requestTranscript(id)) return
        runTake(id) {
            if (demo) {
                delay(550)
                if (current(id)) {
                    if (sample == DictationSample.NoProvider) session.fail(id, DictationNote.Provider)
                    else session.result(id, sampleWords.last())
                }
                return@runTake
            }
            val bytes = clip ?: throw DictationFailure(DictationNote.NoWords)
            clip = null
            try {
                val client = api() ?: throw DictationFailure(DictationNote.Disconnected)
                val destination = target() ?: throw DictationFailure(DictationNote.Disconnected)
                val text = transcribeDictation(bytes, destination, current = {
                    if (!app.micAllowed()) throw DictationFailure(DictationNote.Denied)
                    if (!app.micUsable()) throw DictationFailure(DictationNote.Muted)
                    if (current(id) && state.phase == DictationPhase.Transcribing) target() else null
                }) { path, method, body, profile ->
                    if (client.dictationTarget() != destination) throw DictationFailure(DictationNote.Disconnected)
                    client.request(path, method, body, profile)
                }
                if (current(id)) session.result(id, text)
            } finally {
                bytes.fill(0)
            }
        }
    }

    private suspend fun simulate(id: Long, input: DictationInput) {
        delay(220)
        if (!current(id)) return
        listening(id, if (input.recognizes) null else microphone ?: devices.firstOrNull()?.id)
        val silent = sample == DictationSample.Silent
        var tick = 0
        val test = input == DictationInput.Test
        while (current(id) && state.phase == DictationPhase.Listening) {
            level = if (silent) 0f else sampleLevels[tick % sampleLevels.size]
            seconds = tick / 8
            if (input.recognizes && !silent) {
                session.partial(id, sampleWords[(tick / 7).coerceAtMost(sampleWords.lastIndex)])
            }
            if (tick >= (if (test) TEST_SECONDS * 8 else 48)) break
            tick++
            delay(125)
        }
        if (!current(id)) return
        ending(id)
        delay(360)
        if (!current(id)) return
        when {
            test -> session.tested(id, !silent)
            silent -> session.fail(id, DictationNote.NoWords)
            input == DictationInput.Hermes -> session.clipReady(id)
            input == DictationInput.Android && sample == DictationSample.Offline -> session.fail(id, DictationNote.Network)
            else -> session.result(id, sampleWords.last())
        }
    }

    private companion object {
        val sampleLevels = floatArrayOf(.12f, .44f, .78f, .52f, .30f, .15f, .67f, .88f, .49f, .12f)
        val sampleWords = listOf("Save", "Save a seat", "Save two seats", "Save two seats for the",
            "Save two seats for the lantern workshop", "Save two seats for the lantern workshop on Saturday.")
    }
}
