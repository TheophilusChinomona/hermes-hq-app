package com.hqbot.android.memorecorder

internal class MemoRelease(
    val recipient: String,
    val ready: () -> Boolean,
    val send: suspend (ByteArray, String) -> Boolean,
)

/**
 * Bridges one long press in the composer to one recording. Input events and
 * recorder transitions run on the main thread. Never re-arm an old gesture on
 * recomposition, a permission result, a retake, or a replacement window.
 */
internal class MemoHold(private val delivery: MemoRelease? = null) {
    private var recorder: MemoSession? = null
    private var submit: ((Long, MemoRelease) -> Unit)? = null
    private var advertised = false
    private var id: Long? = null
    private var armed = true
    private var ended = false
    private var drag = MemoDrag.Hold

    val recipient get() = delivery?.takeIf { !ended && it.ready() }?.recipient

    fun showedRecipient() {
        if (!ended && recorder?.state?.held == true) advertised = true
    }

    fun attach(session: MemoSession, onRelease: ((Long, MemoRelease) -> Unit)? = null) {
        if (!armed) return
        armed = false
        if (ended) {
            session.discard(session.state.epoch, DiscardAction.Close)
            return
        }
        // Permission was checked before the hold. A revocation during setup
        // cannot start a prompt or cause a later recording without another tap.
        val token = session.begin(session.state.epoch, true) { session.permissionResult(it, false) }
            ?: return
        recorder = session
        submit = onRelease
        id = token
        session.move(token, drag)
    }

    fun move(next: MemoDrag) {
        if (ended || drag == MemoDrag.Lock) return
        drag = next
        val token = id ?: return
        recorder?.move(token, next)
    }

    fun finish(interrupted: Boolean = false) {
        if (ended) return
        ended = true
        val session = recorder ?: return
        recorder = null
        val offer = submit
        submit = null
        val token = id ?: return
        val state = session.state
        if (state.epoch != token || !state.held) return
        when {
            interrupted -> session.interrupt()
            state.drag == MemoDrag.Cancel -> {
                session.release(token)
                if (session.state.phase == MemoPhase.Ready)
                    session.discard(session.state.epoch, DiscardAction.Close)
            }
            // This gesture has already crossed Android's long-press threshold.
            // A quick release must never turn into hands-free recording.
            else -> {
                if (delivery != null && !session.checkAudio(token)) return
                session.stop(token)
                val result = session.state
                if (delivery != null && advertised && state.phase == MemoPhase.Holding &&
                    state.drag == MemoDrag.Hold && result.canReview && result.notice == null &&
                    result.frames >= MEMO_RATE / 2 && delivery.ready()) {
                    offer?.invoke(result.epoch, delivery)
                }
            }
        }
    }

    fun detach() {
        armed = false
        ended = true
        recorder = null
        submit = null
    }
}
