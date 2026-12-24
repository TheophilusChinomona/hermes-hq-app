package com.hqbot.android.memorecorder

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlin.math.roundToInt

internal enum class MemoPhase { Ready, Asking, Starting, Holding, Locked, Paused, Review, Adding, Closed }
internal enum class MemoNotice { Granted, Denied, Busy, Interrupted, Empty, Limit, Playback, Rejected }
internal enum class MemoDrag { Hold, NearLock, Lock, Cancel }
internal enum class DiscardAction { Retake, Close }

internal fun memoDrag(width: Float, dx: Float, dy: Float) = when {
    dx <= -minOf(120f, width.coerceAtLeast(1f) * 0.35f) -> MemoDrag.Cancel
    dy <= -72f -> MemoDrag.Lock
    dy <= -40f -> MemoDrag.NearLock
    else -> MemoDrag.Hold
}

internal data class MemoUi(
    val epoch: Long = 0,
    val phase: MemoPhase = MemoPhase.Ready,
    val held: Boolean = false,
    val drag: MemoDrag = MemoDrag.Hold,
    val frames: Int = 0,
    val levels: List<Float> = emptyList(),
    val position: Int = 0,
    val playing: Boolean = false,
    val speed: MemoSpeed = MemoSpeed.Normal,
    val notice: MemoNotice? = null,
    val discard: DiscardAction? = null
) {
    val recording get() = phase == MemoPhase.Holding || phase == MemoPhase.Locked
    val capturing get() = phase == MemoPhase.Starting || recording
    val streaming get() = capturing || playing
    val reviewing get() = phase == MemoPhase.Review || phase == MemoPhase.Adding
    val canReview get() = phase == MemoPhase.Review && discard == null
}

/**
 * Main-thread state machine. Each stream and each offer has a distinct epoch. A callback
 * from a retired stream cannot affect its successor, even after a pause or a retake.
 * No raw audio is in saved state, the UI model or a process-wide object.
 */
internal class MemoSession(
    val demo: Boolean,
    private val current: () -> Boolean,
    private val foreground: () -> Boolean,
    private val permitted: () -> Boolean,
    private val now: () -> Long,
    private val stopAudio: () -> Unit,
    private val onClose: () -> Unit,
    private val audioAvailable: (capturing: Boolean) -> Boolean,
    initialSpeed: MemoSpeed = MemoSpeed.Normal,
    private val saveSpeed: (MemoSpeed) -> Unit = {},
) {
    private val take = MemoTake(demo)
    private val changes = MutableStateFlow(MemoUi(speed = initialSpeed))
    val ui = changes.asStateFlow()
    val state get() = changes.value
    val limit get() = take.limit
    private var startedAt = 0L
    private var offer: Job? = null

    private fun transition(next: MemoUi) {
        val previous = state
        changes.value = next.copy(epoch = previous.epoch + 1)
        if (previous.streaming) stopAudio()
    }

    fun dispose() {
        if (state.phase == MemoPhase.Closed) return
        transition(MemoUi(phase = MemoPhase.Closed))
        take.clear()
        offer?.cancel()
    }

    fun ownerValid(): Boolean {
        if (state.phase == MemoPhase.Closed) return false
        if (runCatching { current() }.getOrDefault(false)) return true
        dispose()
        return false
    }

    private fun active(id: Long): Boolean {
        if (id != state.epoch || !ownerValid()) return false
        if (runCatching { foreground() }.getOrDefault(false)) return true
        interrupt()
        return false
    }

    private fun hasInput() = demo || runCatching { permitted() }.getOrDefault(false)

    fun streamValid(id: Long): Boolean {
        if (id != state.epoch || !state.streaming || !active(id)) return false
        if (state.capturing && !hasInput()) {
            interrupt(MemoNotice.Denied)
            return false
        }
        return true
    }

    /** Check platform audio before focus, after native setup and during a stalled read.
     * Retain the part already recorded for review. Never restart on a focus gain. */
    fun checkAudio(id: Long): Boolean {
        if (!streamValid(id)) return false
        if (demo || runCatching { audioAvailable(state.capturing) }.getOrDefault(false)) return true
        interrupt(if (state.phase == MemoPhase.Starting) MemoNotice.Busy else MemoNotice.Interrupted)
        return false
    }

    /** The permission activity can take focus. Its result only changes the explanation. */
    fun permissionResult(id: Long, granted: Boolean) {
        if (demo || id != state.epoch || state.phase != MemoPhase.Asking || !ownerValid()) return
        transition(state.copy(
            phase = if (take.frames > 0) MemoPhase.Paused else MemoPhase.Ready,
            notice = if (granted && hasInput()) MemoNotice.Granted else MemoNotice.Denied
        ))
    }

    fun begin(id: Long, held: Boolean, ask: (Long) -> Unit): Long? {
        if (!active(id) || (state.phase != MemoPhase.Ready && state.phase != MemoPhase.Paused)) return null
        if (!hasInput()) {
            transition(state.copy(phase = MemoPhase.Asking, notice = null))
            val request = state.epoch
            try {
                ask(request)
            } catch (_: Exception) {
                permissionResult(request, false)
            }
            return null
        }
        transition(state.copy(phase = MemoPhase.Starting, held = held, notice = null))
        val token = state.epoch
        if (demo) {
            started(token)
            // A quick stop still gives the demo a playable second of fictional history.
            if (take.frames == 0) demoTick(token, MEMO_RATE)
        }
        return token
    }

    fun started(id: Long) {
        if (!streamValid(id) || state.phase != MemoPhase.Starting) return
        startedAt = now()
        changes.value = state.copy(phase = if (state.held) MemoPhase.Holding else MemoPhase.Locked)
    }

    fun move(id: Long, drag: MemoDrag) {
        if (id != state.epoch || !state.held || state.drag == drag || !active(id)) return
        if (drag == MemoDrag.Lock) lock() else changes.value = state.copy(drag = drag)
    }

    private fun lock() {
        changes.value = state.copy(
            phase = if (state.phase == MemoPhase.Starting) MemoPhase.Starting else MemoPhase.Locked,
            held = false, drag = MemoDrag.Hold
        )
    }

    fun release(id: Long, canceled: Boolean = false) {
        if (id != state.epoch || !state.held || !active(id)) return
        when {
            canceled -> interrupt()
            state.drag == MemoDrag.Cancel -> reset()
            state.phase == MemoPhase.Starting || now() - startedAt < 1_000 -> lock()
            else -> review()
        }
    }

    fun captured(id: Long, input: ShortArray, count: Int) {
        if (demo || !streamValid(id) || !state.recording) return
        take.append(input, count)
        progress()
    }

    fun demoTick(id: Long, count: Int) {
        if (!demo || !streamValid(id) || !state.recording) return
        take.advanceDemo(count)
        progress()
    }

    private fun progress() {
        if (take.frames == limit) {
            if (state.held && state.drag == MemoDrag.Cancel) reset() else review(MemoNotice.Limit)
        } else if (state.frames == 0 || take.frames / METER_FRAMES != state.frames / METER_FRAMES) {
            changes.value = state.copy(frames = take.frames, levels = take.live())
        }
    }

    fun pause(id: Long) {
        if (!active(id) || state.phase != MemoPhase.Locked) return
        transition(state.copy(phase = MemoPhase.Paused, frames = take.frames, levels = take.live()))
    }

    fun stop(id: Long) {
        if (!active(id) || (!state.capturing && state.phase != MemoPhase.Paused)) return
        review()
    }

    private fun review(notice: MemoNotice? = null) {
        if (take.frames == 0) return reset(notice ?: MemoNotice.Empty)
        transition(MemoUi(
            phase = MemoPhase.Review, frames = take.frames, levels = take.peaks(),
            speed = state.speed, notice = notice
        ))
    }

    fun interrupt(notice: MemoNotice = MemoNotice.Interrupted) {
        if (!ownerValid()) return
        when {
            state.capturing -> review(notice)
            state.playing -> transition(state.copy(playing = false, notice = notice))
            state.phase == MemoPhase.Adding -> offer?.cancel()
        }
    }

    fun togglePlayback(id: Long) {
        if (!active(id) || !state.canReview) return
        val position = if (state.position == take.frames) 0 else state.position
        transition(state.copy(
            playing = !state.playing, position = position,
            notice = state.notice?.takeUnless { it == MemoNotice.Playback || it == MemoNotice.Interrupted }
        ))
    }

    fun previewSamples(id: Long, start: Int, buffer: ShortArray): Int {
        if (demo || !streamValid(id) || !state.playing) return 0
        return take.read(start, buffer)
    }

    fun played(id: Long, frames: Int) {
        if (!streamValid(id) || !state.playing) return
        if (frames >= take.frames) {
            transition(state.copy(position = 0, playing = false))
        } else if (frames >= state.position) {
            changes.value = state.copy(position = frames)
        }
    }

    fun seek(id: Long, fraction: Float) {
        if (!fraction.isFinite() || !active(id) || !state.canReview) return
        val position = (fraction.coerceIn(0f, 1f) * take.frames).roundToInt()
        if (position == state.position) return
        val next = state.copy(position = position, playing = state.playing && position < take.frames)
        if (state.playing) transition(next) else changes.value = next
    }

    fun cycleSpeed(id: Long) {
        if (!active(id) || !state.canReview) return
        changes.value = state.copy(speed = state.speed.next())
        saveSpeed(state.speed)
    }

    // A rejected callback can even mutate its argument. The original samples stay intact.
    suspend fun add(id: Long, accept: suspend (ByteArray, String) -> Boolean) {
        if (!active(id) || !state.canReview || take.frames == 0) return
        transition(state.copy(phase = MemoPhase.Adding, playing = false, notice = null))
        val token = state.epoch
        offer = currentCoroutineContext()[Job]
        var copy: ByteArray? = null
        var accepted = false
        try {
            currentCoroutineContext().ensureActive()
            val wav = take.wave()
            copy = wav
            if (!active(token)) return
            currentCoroutineContext().ensureActive()
            accepted = accept(wav, MEMO_MIME)
        } catch (canceled: CancellationException) {
            throw canceled
        } catch (_: Exception) {
            // The owner's exception may contain private draft or account data.
        } finally {
            offer = null
            if (!accepted) copy?.fill(0)
            if (token == state.epoch && ownerValid()) {
                if (accepted) finish() else transition(state.copy(
                    phase = MemoPhase.Review, notice = MemoNotice.Rejected
                ))
            }
        }
    }

    /** Long takes get one inline discard choice. Neither exit path ever offers audio. */
    fun discard(id: Long, action: DiscardAction) {
        if (id != state.epoch || !ownerValid() || state.phase == MemoPhase.Adding) return
        if (state.discard != null) {
            changes.value = state.copy(discard = null)
            return
        }
        if (take.frames >= 10 * MEMO_RATE) {
            if (!state.reviewing) review()
            transition(state.copy(playing = false, discard = action))
        } else if (action == DiscardAction.Close) finish() else reset()
    }

    fun confirmDiscard(id: Long) {
        if (!active(id)) return
        when (state.discard) {
            DiscardAction.Retake -> reset()
            DiscardAction.Close -> finish()
            null -> Unit
        }
    }

    private fun reset(notice: MemoNotice? = null) {
        transition(MemoUi(speed = state.speed, notice = notice))
        take.clear()
    }

    private fun finish() {
        dispose()
        onClose()
    }
}
