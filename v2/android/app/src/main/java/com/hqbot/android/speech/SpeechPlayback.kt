package com.hqbot.android.speech

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal enum class SpeechPhase { Idle, Preparing, Playing, Paused }
internal enum class ReadingKind { Reply, AndroidPreview, GatewayPreview, DemoReply }

internal data class SpeechStatus(
    val phase: SpeechPhase = SpeechPhase.Idle,
    val kind: ReadingKind = ReadingKind.Reply,
    val part: Int = 0,
    val count: Int = 0,
    val gateway: Boolean = false,
    val notice: String? = null
)

internal data class SpeechPlan(
    val voice: VoiceKey?,
    val rate: Float,
    val gateway: Boolean,
    val recover: Boolean
)

internal fun SpeechPreferences.plan(kind: ReadingKind, rate: Float, connected: Boolean): SpeechPlan {
    val remote = connected && hermes && (kind == ReadingKind.Reply || kind == ReadingKind.GatewayPreview)
    return SpeechPlan(voice, speechRate(speed ?: rate), remote, remote && recover && kind == ReadingKind.Reply)
}

internal interface SpeechDevice {
    val connected: Boolean
    suspend fun voices(): List<InstalledVoice>
    fun focus(lost: (String) -> Unit): SpeechFocus
    fun output(plan: SpeechPlan): SpeechOutput
}

internal interface SpeechFocus {
    fun current(): Boolean
    fun close()
}

internal interface SpeechOutput {
    suspend fun prepare(text: String, gateway: Boolean): SpeechClip
    fun close()
}

internal interface SpeechClip {
    // False means a deliberate pause. The next play continues at the saved position.
    suspend fun play(started: () -> Unit, outputChanged: () -> Unit): Boolean
    fun pause()
    fun close()
}

// Only a known, pre-playback failure can authorize the user's optional local recovery.
internal class GatewayProblem(val explanation: String) : Exception(explanation)

/**
 * Single foreground owner. All mutations run on the UI dispatcher. A pause releases
 * focus but retains the current clip, so resuming a gateway clip never posts it twice.
 * Stop and replacement synchronously release the output before a new one can start.
 */
internal class SpeechPlayback(
    private val scope: CoroutineScope,
    private val device: SpeechDevice,
    private val foreground: () -> Boolean,
    private val changed: (SpeechStatus) -> Unit,
    private val issue: (String) -> Unit,
    private val work: CoroutineDispatcher = Dispatchers.Default
) {
    private var reading: Reading? = null
    private var disposed = false
    var status = SpeechStatus()
        private set

    private fun publish(next: SpeechStatus) {
        status = next
        changed(next)
    }

    fun matches(text: String, messageId: String?): Boolean {
        val active = reading ?: return false
        return active.kind == ReadingKind.Reply && active.messageId == messageId &&
            (messageId != null || active.text == text)
    }

    fun toggle(text: String, messageId: String?, plan: SpeechPlan) {
        if (matches(text, messageId)) stop() else start(text, messageId, ReadingKind.Reply, plan)
    }

    fun start(text: String, messageId: String?, kind: ReadingKind, plan: SpeechPlan) {
        if (disposed || !foreground()) return
        stop()
        val next = Reading(text, messageId, kind, plan)
        reading = next
        publish(SpeechStatus(SpeechPhase.Preparing, kind, gateway = plan.gateway))
        val job = scope.launch(start = CoroutineStart.LAZY) { next.run() }
        next.job = job
        job.start()
    }

    fun pause(reason: String? = null) = reading?.hold(reason) ?: Unit
    fun resume() = reading?.resume() ?: Unit

    fun stop() {
        val previous = reading ?: return
        reading = null
        previous.job?.cancel()
        previous.release()
        publish(SpeechStatus())
    }

    fun dispose() {
        disposed = true
        stop()
    }

    private inner class Reading(
        val text: String,
        val messageId: String?,
        val kind: ReadingKind,
        val plan: SpeechPlan
    ) {
        var job: Job? = null
        private var output: SpeechOutput? = null
        private var clip: SpeechClip? = null
        private var focus: SpeechFocus? = null
        private var gate: CompletableDeferred<Unit>? = null
        private var activeAttempt: Any? = null
        private var recovered: String? = null
        private val current get() = reading === this && !disposed

        fun release() {
            activeAttempt = null
            releaseClip()
            val old = output
            output = null
            runCatching { old?.close() }
            releaseFocus()
            gate?.cancel()
            gate = null
        }

        private fun releaseFocus() {
            val old = focus
            focus = null
            runCatching { old?.close() }
        }

        private fun releaseClip() {
            val old = clip
            clip = null
            runCatching { old?.close() }
        }

        private fun acquire() {
            if (!current || !foreground()) throw CancellationException()
            var owner: SpeechFocus? = null
            owner = device.focus { reason ->
                if (current && owner != null && focus === owner) hold(reason)
            }
            focus = owner
        }

        fun hold(reason: String?) {
            if (!current || gate != null) return
            gate = CompletableDeferred()
            activeAttempt = null
            try {
                clip?.pause()
            } catch (_: Exception) {
                stop()
                issue(READ_FAILED)
                return
            }
            releaseFocus()
            if (current) publish(status.copy(phase = SpeechPhase.Paused, notice = reason ?: recovered))
        }

        fun resume() {
            val waiting = gate ?: return
            if (!current || !foreground()) return
            try {
                acquire()
            } catch (error: Exception) {
                releaseFocus()
                val notice = (error as? SpeechProblem)?.notice ?: BUSY_AUDIO
                if (current) {
                    publish(status.copy(notice = notice))
                    issue(notice)
                }
                return
            }
            gate = null
            publish(status.copy(phase = SpeechPhase.Preparing, notice = recovered))
            waiting.complete(Unit)
        }

        private suspend fun awaitOutput() {
            while (current) {
                currentCoroutineContext().ensureActive()
                val waiting = gate
                when {
                    waiting != null -> waiting.await()
                    !foreground() -> hold("Reading paused while you were away.")
                    focus?.current() != true -> hold(AUDIO_CHANGED)
                    else -> return
                }
            }
            throw CancellationException()
        }

        suspend fun run() {
            var failure: String? = null
            try {
                if (gate == null && focus == null) acquire()
                val parts = withContext(work) {
                    val content = readableSpeech(text)
                    val limit = if (plan.gateway && !plan.recover) GATEWAY_PART else LOCAL_PART
                    val segments = splitSpeech(content, limit, oneSentence = plan.recover)
                    if (plan.gateway && segments.size > 512) {
                        throw SpeechProblem("This reply needs too many gateway clips. Choose an Android voice.")
                    }
                    segments
                }
                awaitOutput()
                if (plan.gateway && !device.connected) throw SpeechProblem(NO_GATEWAY)
                val sink = device.output(plan)
                output = sink
                var gateway = plan.gateway
                for ((index, part) in parts.withIndex()) {
                    awaitOutput()
                    publish(status.copy(phase = SpeechPhase.Preparing, part = index + 1, count = parts.size))
                    var started = false
                    try {
                        play(sink, part, gateway) { started = true }
                    } catch (problem: GatewayProblem) {
                        currentCoroutineContext().ensureActive()
                        if (!gateway || !plan.recover || started) throw problem
                        awaitOutput()
                        gateway = false
                        recovered = "Gateway speech is unavailable. Continuing with the Android voice."
                        publish(status.copy(phase = SpeechPhase.Preparing, gateway = false, notice = recovered))
                        issue(requireNotNull(recovered))
                        play(sink, part, false) {}
                    }
                }
            } catch (_: CancellationException) {
                // Navigation, stopping and replacement do not produce a playback error.
            } catch (error: Exception) {
                failure = when (error) {
                    is SpeechProblem -> error.notice
                    is GatewayProblem -> error.explanation
                    else -> READ_FAILED
                }
            } finally {
                release()
                if (current) {
                    reading = null
                    publish(SpeechStatus())
                    failure?.let(issue)
                }
            }
        }

        private suspend fun play(sink: SpeechOutput, part: String, gateway: Boolean, started: () -> Unit) {
            awaitOutput()
            val prepared = sink.prepare(part, gateway)
            if (!current) {
                prepared.close()
                throw CancellationException()
            }
            clip = prepared
            try {
                while (current) {
                    awaitOutput()
                    val attempt = Any()
                    activeAttempt = attempt
                    val finished = prepared.play(started = {
                        if (current && gate == null && activeAttempt === attempt) {
                            started()
                            publish(status.copy(phase = SpeechPhase.Playing))
                        }
                    }, outputChanged = {
                        if (current && activeAttempt === attempt) hold(AUDIO_CHANGED)
                    })
                    activeAttempt = null
                    if (finished) return
                }
            } finally {
                activeAttempt = null
                releaseClip()
            }
        }
    }
}
