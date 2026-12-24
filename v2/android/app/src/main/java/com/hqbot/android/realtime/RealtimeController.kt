package com.hqbot.android.realtime

import com.hqbot.android.HqApi
import java.io.IOException
import kotlin.coroutines.EmptyCoroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

/** Foreground and audio ownership are checked on the UI thread. Native callbacks
 * only enqueue events or report a loss on that thread. No callback can start audio. */
internal interface RealtimePeer {
    suspend fun offer(): String
    suspend fun accept(answer: String)
    suspend fun receive(): String
    suspend fun activate()
    suspend fun mute(muted: Boolean)
    suspend fun interrupt()
    suspend fun append(item: RealtimeAppend)
    fun silence(silent: Boolean)
    fun checkAudio()
    fun stopNow()
    suspend fun dispose()
}

internal enum class RealtimePhase { Ready, Permission, Checking, Connecting, Live, Ended, Review }

internal class RealtimeReview(val line: Long, val text: String)

internal data class RealtimeState(
    val phase: RealtimePhase = RealtimePhase.Ready,
    val attempt: Long = 0L,
    val sample: Boolean = false,
    val permissionGranted: Boolean = false,
    val muted: Boolean = false,
    val changingMic: Boolean = false,
    val interrupting: Boolean = false,
    val silent: Boolean = false,
    val finishing: Boolean = false,
    val lines: List<RealtimeLine> = emptyList(),
    val issue: RealtimeIssue? = null,
    val review: RealtimeReview? = null,
    val reviewRequests: Boolean = false,
    val request: RealtimeRequest? = null,
    val working: Boolean = false,
    val notice: String? = null,
    val reconnectable: Boolean = false,
    val preview: String? = null
) {
    val active get() = phase == RealtimePhase.Checking || phase == RealtimePhase.Connecting ||
        phase == RealtimePhase.Live

    override fun toString() = "RealtimeState(phase=$phase, attempt=$attempt, sample=$sample)"
}

private class Attempt(val number: Long, val chat: RealtimeChat?, previous: List<RealtimeLine>) {
    val frames = RealtimeFrames()
    val transcript = RealtimeTranscript(previous)
    var peer: RealtimePeer? = null
    var job: Job? = null
    var delivery: Job? = null
    var idle: Job? = null
    var stopPhrase: Job? = null
    var sampleStep = 0
}

/** One controller per account, profile, saved chat and foreground view. All entry
 * points run on the main thread. The injectable boundaries also support JVM tests. */
internal class RealtimeController(
    val owner: RealtimeOwner,
    private val scope: CoroutineScope,
    private val api: () -> HqApi,
    private val foreground: () -> Boolean,
    private val permission: () -> Boolean,
    private val newPeer: (lost: (RealtimeIssue) -> Unit) -> RealtimePeer,
    private val draft: (String) -> Unit,
    private val close: () -> Unit,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val openChat: (() -> RealtimeChat?)? = null
) {
    private val updates = MutableStateFlow(RealtimeState())
    val state: StateFlow<RealtimeState> get() = updates
    private var ui: RealtimeState
        get() = updates.value
        set(value) { updates.value = value }
    private var current: Attempt? = null
    private var disposed = false
    private val source = api()

    private fun present() = !disposed && scope.isActive && api() === source && owner.matches(source) && foreground()

    fun reviewRequests(enabled: Boolean) {
        if (present() && ui.phase == RealtimePhase.Ready) ui = ui.copy(reviewRequests = enabled)
    }

    fun start(sample: Boolean, askPermission: () -> Unit) {
        if (ui.phase == RealtimePhase.Ready) begin(sample, false, askPermission)
    }

    fun reconnect(attempt: Long, askPermission: () -> Unit) {
        if (ui.attempt == attempt && ui.phase == RealtimePhase.Ended && ui.reconnectable) {
            begin(ui.sample, true, askPermission)
        }
    }

    private fun begin(sample: Boolean, reconnect: Boolean, askPermission: () -> Unit) {
        if (!present() || current != null || ui.finishing) return
        val preview = sample && !owner.demo
        val chat = if (preview) null else openChat?.invoke()
        val issue = when {
            source.readOnly || !preview && openChat != null && chat == null -> RealtimeIssue.Chat
            !preview && ui.reviewRequests && chat == null -> RealtimeIssue.Chat
            else -> chat?.issue()
        }
        if (issue != null) {
            ui = ui.copy(issue = issue)
            return
        }
        if (!sample) {
            if (owner.demo || !owner.valid) {
                ui = ui.copy(issue = RealtimeIssue.Chat)
                return
            }
            if (!runCatching(permission).getOrDefault(false)) {
                ui = ui.copy(phase = RealtimePhase.Permission, issue = null, permissionGranted = false)
                try {
                    askPermission()
                } catch (_: Exception) {
                    permissionResult(false)
                }
                return
            }
        }
        // A reconnect retains display lines only. All event IDs, pending requests,
        // reply tracking, mic permission checks and native resources start fresh.
        val previous = if (reconnect) ui.lines else emptyList()
        val call = Attempt(ui.attempt + 1, chat, previous)
        current = call
        ui = RealtimeState(
            phase = if (sample) RealtimePhase.Live else RealtimePhase.Checking,
            attempt = call.number, sample = sample, lines = previous, reviewRequests = ui.reviewRequests,
            notice = if (reconnect) "Previous words stay here. Nothing was resent." else null
        )
        if (sample) {
            if (!reconnect) nextSample()
            return
        }
        val gateway = RealtimeGateway(source, owner, io)
        // Establish ownership before an immediate dispatcher can produce a callback.
        val job = scope.launch(start = CoroutineStart.LAZY) { runCall(call, gateway) }
        call.job = job
        job.start()
    }

    fun permissionResult(granted: Boolean) {
        if (disposed || ui.phase != RealtimePhase.Permission) return
        // A permission result can arrive after rotation, pausing or leaving HQ.
        // Return to setup. It never acts as a second Start.
        ui = ui.copy(
            phase = if (ui.reconnectable) RealtimePhase.Ended else RealtimePhase.Ready,
            permissionGranted = granted, issue = if (!granted) RealtimeIssue.Permission
                else if (ui.reconnectable) RealtimeIssue.Connection else null
        )
    }

    fun nextSample() {
        val call = current ?: return
        if (!present() || !ui.sample || ui.phase != RealtimePhase.Live || ui.muted) return
        checkForeground()
        for (raw in sampleExchange(call.sampleStep++)) {
            if (current !== call) break
            consume(call, call.frames.read(raw))
        }
    }

    fun disconnectSample() {
        if (ui.sample && ui.phase == RealtimePhase.Live && ui.reviewRequests) finish(RealtimeIssue.Connection)
    }

    private fun requireCurrent(call: Attempt) {
        if (current !== call) throw CancellationException()
        if (!present()) throw RealtimeFailure(RealtimeIssue.Away)
        call.chat?.issue()?.let { throw RealtimeFailure(it) }
        if (ui.sample) return
        if (!permission()) throw RealtimeFailure(RealtimeIssue.Permission)
        call.peer?.checkAudio()
    }

    private suspend fun runCall(call: Attempt, gateway: RealtimeGateway) {
        try {
            requireCurrent(call)
            gateway.checkCapability()
            requireCurrent(call)
            ui = ui.copy(phase = RealtimePhase.Connecting)
            val peer = newPeer { issue -> if (current === call) finish(issue) }
            call.peer = peer
            val offer = withTimeout(12_000) { peer.offer() }
            requireCurrent(call)
            val answer = gateway.exchange(offer)
            requireCurrent(call)
            withTimeout(15_000) {
                peer.accept(answer)
                // Channel-open alone does not mean the service accepted this session.
                while (true) {
                    val event = call.frames.read(peer.receive()) ?: continue
                    if (event == RealtimeEvent.Started) break
                    throw RealtimeFailure(RealtimeIssue.Service)
                }
                requireCurrent(call)
                peer.activate()
            }
            requireCurrent(call)
            ui = ui.copy(phase = RealtimePhase.Live)
            resetIdle(call)
            worker(call) {
                delay(3_600_000)
                if (current === call) finish(RealtimeIssue.Limit)
            }
            while (current === call) {
                val event = call.frames.read(peer.receive())
                currentCoroutineContext().ensureActive()
                // Focus and device callbacks plus the foreground guard monitor
                // audio. Avoid querying every Android audio device for each token.
                if (!present()) throw RealtimeFailure(RealtimeIssue.Away)
                consume(call, event)
            }
        } catch (error: Exception) {
            if (current === call) finish(failure(error))
        } catch (_: LinkageError) {
            if (current === call) finish(RealtimeIssue.Unsupported)
        } finally {
            // stopNow silences immediately, including while an HTTP request is in flight.
            // Finish native release off the observer stack even after composition disposal.
            withContext(NonCancellable) {
                try {
                    call.peer?.dispose()
                } finally {
                    call.peer = null
                    gateway.release()
                    if (!disposed && ui.attempt == call.number) ui = ui.copy(finishing = false)
                }
            }
        }
    }

    private fun worker(
        call: Attempt, start: CoroutineStart = CoroutineStart.DEFAULT, block: suspend () -> Unit
    ): Job = scope.launch(call.job ?: EmptyCoroutineContext, start = start) {
        try {
            block()
        } catch (error: Exception) {
            if (isActive && current === call) finish(failure(error))
        } catch (_: LinkageError) {
            if (current === call) finish(RealtimeIssue.Unsupported)
        }
    }

    private fun failure(error: Exception) = when (error) {
        is RealtimeFailure -> error.issue
        is TimeoutCancellationException -> RealtimeIssue.Timeout
        is SecurityException -> RealtimeIssue.Permission
        is IOException -> RealtimeIssue.Gateway
        else -> RealtimeIssue.Connection
    }

    private fun resetIdle(call: Attempt) {
        call.idle?.cancel()
        call.idle = worker(call) {
            delay(120_000)
            if (current === call) finish(RealtimeIssue.Idle)
        }
    }

    private fun consume(call: Attempt, event: RealtimeEvent?) {
        if (current !== call || ui.phase != RealtimePhase.Live) return
        when (event) {
            null, RealtimeEvent.Started -> Unit
            RealtimeEvent.SpeechStarted -> if (!ui.muted) call.transcript.beginSpeech()
            RealtimeEvent.Boundary -> call.transcript.responseEnded()
            RealtimeEvent.Failed -> finish(RealtimeIssue.Service)
            RealtimeEvent.Ended -> finish(RealtimeIssue.Connection)
            RealtimeEvent.UnsupportedRequest -> finish(if (ui.working) RealtimeIssue.Service else RealtimeIssue.Handoff)
            is RealtimeEvent.Delegation -> delegate(call, event.id)
            is RealtimeEvent.Fragment -> {
                if (event.mine && ui.muted) return
                val line = call.transcript.append(event)
                ui = ui.copy(lines = call.transcript.lines, notice = if (event.mine) null else ui.notice)
                if (!ui.sample) {
                    if (event.delta.isNotBlank()) resetIdle(call)
                    if (event.mine) {
                        call.stopPhrase?.cancel()
                        if (isEndPhrase(line.words)) call.stopPhrase = worker(call) {
                            delay(1_500)
                            if (current === call) finish(null)
                        }
                    }
                }
            }
        }
    }

    private fun delegate(call: Attempt, id: String) {
        if (!ui.reviewRequests) return finish(RealtimeIssue.Handoff)
        val busy = ui.request != null || ui.working || ui.changingMic || ui.muted
        val words = call.transcript.takeRequest()
        if (busy || words == null) {
            if (!ui.sample) worker(call) {
                requireCurrent(call)
                val note = if (busy) RealtimeNoteKind.Busy else RealtimeNoteKind.Unheard
                requireNotNull(call.peer).append(RealtimeAppend.note(id, note))
            }
            return
        }
        if (isEndPhrase(words)) return finish(null)
        call.stopPhrase?.cancel()
        // Close the local gate before the next event can arrive. Native muting
        // starts in this callback, before we enable either review action.
        ui = ui.copy(request = RealtimeRequest(id, words), muted = true, changingMic = !ui.sample, notice = null)
        if (!ui.sample) worker(call, CoroutineStart.UNDISPATCHED) {
            requireCurrent(call)
            val peer = requireNotNull(call.peer)
            peer.mute(true)
            requireCurrent(call)
            peer.interrupt()
            requireCurrent(call)
            ui = ui.copy(changingMic = false)
        }
    }

    fun editRequest(review: RealtimeRequest, text: String) {
        if (present() && ui.request === review && text.length <= PHRASE_LIMIT) {
            ui = ui.copy(request = RealtimeRequest(review.id, text, review.original))
        }
    }

    fun decline(review: RealtimeRequest) {
        val call = current ?: return
        if (!present() || ui.request !== review || ui.changingMic) return
        ui = ui.copy(request = null, changingMic = true)
        call.delivery = worker(call) {
            requireCurrent(call)
            call.peer?.append(RealtimeAppend.note(review.id, RealtimeNoteKind.Declined))
            resume(call, "Request declined. Nothing was sent.")
        }
    }

    fun approve(review: RealtimeRequest) {
        val call = current ?: return
        if (!present() || ui.request !== review || ui.changingMic || ui.working) return
        val words = delegationWords(review.text) ?: return
        ui = ui.copy(request = null, working = true)
        if (!ui.sample) resetIdle(call)
        call.delivery = worker(call, CoroutineStart.UNDISPATCHED) {
            requireCurrent(call)
            val chat = call.chat
            val result = if (ui.sample && !owner.demo) {
                // A sample inside a real account is entirely local, even on Send.
                delay(400)
                RealtimeResult.Answer("Sky Patch · Please leave a little basil and thyme for the bees.")
            } else {
                if (chat == null || owner.demo != ui.sample) throw RealtimeFailure(RealtimeIssue.Chat)
                try {
                    chat.submit(words) {
                        current === call && ui.working && runCatching { requireCurrent(call) }.isSuccess
                    }
                } catch (_: Exception) {
                    throw RealtimeFailure(RealtimeIssue.Delivery)
                }
                awaitReply(call, chat)
            }
            requireCurrent(call)
            if (words != review.original && (result is RealtimeResult.Answer || result == RealtimeResult.NoSpeech)) {
                // Keep the original speech intact. An edit is never eligible for
                // another delegation or a post-call voice draft.
                call.transcript.appendReviewed(words)
                ui = ui.copy(lines = call.transcript.lines)
            }
            when (result) {
                is RealtimeResult.Answer -> {
                    val frames = RealtimeAppend.reply(review.id, result)
                    call.transcript.appendReply(result.words)
                    ui = ui.copy(lines = call.transcript.lines)
                    for (item in frames) {
                        requireCurrent(call)
                        call.peer?.append(item)
                    }
                    resume(call, if (ui.sample && !owner.demo) "Sample reply. Chat hasn’t changed." else null)
                }
                RealtimeResult.NoSpeech -> {
                    call.peer?.append(RealtimeAppend.note(review.id, RealtimeNoteKind.NoSpeech))
                    resume(call, "No spoken reply. Check Chat for details.")
                }
                is RealtimeResult.Stopped -> finish(result.issue)
                RealtimeResult.Waiting -> finish(RealtimeIssue.NoReply)
            }
        }
    }

    private suspend fun awaitReply(call: Attempt, chat: RealtimeChat): RealtimeResult {
        // The coordinator keeps running if the person ends the call. Only this
        // one bounded foreground wait can forward a result to this connection.
        repeat(900) {
            // The page watches the audio route and permission. Check those again
            // before returning text, without querying every device on each poll.
            if (current !== call) throw CancellationException()
            if (!present()) throw RealtimeFailure(RealtimeIssue.Away)
            val result = chat.result()
            if (result != RealtimeResult.Waiting) return result
            delay(100)
        }
        return RealtimeResult.Stopped(RealtimeIssue.NoReply)
    }

    private suspend fun resume(call: Attempt, note: String?) {
        requireCurrent(call)
        call.transcript.discardRequest()
        call.peer?.mute(false)
        requireCurrent(call)
        ui = ui.copy(muted = false, changingMic = false, working = false, notice = note)
        if (!ui.sample) resetIdle(call)
    }

    fun toggleMic() {
        val call = current ?: return
        if (!present() || ui.phase != RealtimePhase.Live || ui.changingMic || ui.request != null || ui.working) return
        val mute = !ui.muted
        call.transcript.discardRequest()
        ui = ui.copy(muted = true, changingMic = !ui.sample)
        if (ui.sample) {
            ui = ui.copy(muted = mute)
            return
        }
        // Close the local input gate in this tap before native changes are queued.
        worker(call, CoroutineStart.UNDISPATCHED) {
            requireCurrent(call)
            requireNotNull(call.peer).mute(mute)
            requireCurrent(call)
            ui = ui.copy(muted = mute, changingMic = false)
        }
    }

    fun toggleSound() {
        val call = current ?: return
        if (!present() || ui.sample || ui.phase != RealtimePhase.Live) return
        try {
            requireCurrent(call)
            requireNotNull(call.peer).silence(!ui.silent)
            ui = ui.copy(silent = !ui.silent)
        } catch (error: Exception) {
            finish(failure(error))
        }
    }

    fun interrupt() {
        val call = current ?: return
        if (!present() || ui.sample || ui.phase != RealtimePhase.Live || ui.interrupting ||
            ui.request != null || ui.working) return
        call.transcript.discardRequest()
        ui = ui.copy(interrupting = true)
        worker(call) {
            requireCurrent(call)
            requireNotNull(call.peer).interrupt()
            requireCurrent(call)
            ui = ui.copy(interrupting = false)
        }
    }

    /** Additional guard for a runtime grant or system microphone setting changing in place. */
    fun checkForeground() {
        val call = current ?: return
        if (!present()) return finish(RealtimeIssue.Away)
        try {
            requireCurrent(call)
        } catch (error: Exception) {
            finish(failure(error))
        }
    }

    fun away() = finish(RealtimeIssue.Away)
    fun end() = finish(null)

    fun setup() {
        if (present() && ui.phase == RealtimePhase.Ended && !ui.finishing) {
            ui = RealtimeState(attempt = ui.attempt)
        }
    }

    private fun finish(issue: RealtimeIssue?) {
        val call = current ?: return
        current = null
        call.chat?.detach()
        call.delivery?.cancel()
        ui = ui.copy(
            phase = RealtimePhase.Ended, issue = issue, muted = false, silent = false, changingMic = false,
            finishing = call.peer != null, interrupting = false, lines = call.transcript.lines,
            working = false, request = null,
            notice = if (ui.working) "Check Chat for the request. HQ won’t resend it." else null,
            reconnectable = issue in setOf(RealtimeIssue.Connection, RealtimeIssue.Gateway,
                RealtimeIssue.Service, RealtimeIssue.Timeout, RealtimeIssue.ReturnFailed)
        )
        call.peer?.stopNow()
        call.job?.cancel()
    }

    fun review(attempt: Long, id: Long) {
        if (!present() || ui.phase != RealtimePhase.Ended || ui.attempt != attempt) return
        val line = ui.lines.firstOrNull { it.id == id && it.mine } ?: return
        val words = reviewedPhrase(line.words) ?: return
        ui = ui.copy(phase = RealtimePhase.Review, review = RealtimeReview(id, words))
    }

    fun edit(text: String) {
        val review = ui.review ?: return
        if (!disposed && text.length <= PHRASE_LIMIT) ui = ui.copy(review = RealtimeReview(review.line, text))
    }

    fun cancelReview() {
        if (!disposed && ui.phase == RealtimePhase.Review) ui = ui.copy(phase = RealtimePhase.Ended, review = null)
    }

    fun addToDraft(review: RealtimeReview) {
        if (!present() || ui.phase != RealtimePhase.Review || ui.review !== review || current != null ||
            ui.lines.none { it.mine && it.id == review.line }) return
        val words = reviewedPhrase(review.text) ?: return
        // A sample on a connected account never changes a real draft. On a fictional
        // demo account the host can exercise its actual local draft insertion path.
        if (ui.sample && (!owner.demo || !owner.valid)) {
            ui = ui.copy(phase = RealtimePhase.Ended, preview = words, review = null)
            return
        }
        if (!owner.valid || owner.demo != ui.sample) return
        ui = ui.copy(phase = RealtimePhase.Ended, review = null)
        try {
            draft(words)
        } catch (_: Exception) {
            ui = ui.copy(issue = RealtimeIssue.Draft)
            return
        }
        leave()
    }

    fun leave() {
        if (disposed) return
        dispose()
        close()
    }

    fun dispose() {
        if (disposed) return
        disposed = true
        finish(null)
        ui = RealtimeState()
    }
}
