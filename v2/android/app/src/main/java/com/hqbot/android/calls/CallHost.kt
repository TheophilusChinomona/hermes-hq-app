package com.hqbot.android.calls

import android.content.Context
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Optional information from the chat coordinator. Send only an ordinary single clarification
 * here. For protected, expired, connection, approval or multi-part requests set blocked alone.
 * The coordinator retains the request and validates its generation again on explicit submit.
 */
internal data class CallQuestion(
    val id: String, val text: String, val choices: List<String> = emptyList(),
    val expiresAt: Long? = null, val submit: (id: String, answer: String) -> Unit
)
internal data class CallChatAccess(
    val owner: CallOwner,
    val blocked: Boolean = false,
    val question: CallQuestion? = null,
    val addToDraft: ((String) -> Unit)? = null,
    val phone: CallPhoneTransport? = null,
    val openPhone: ((PhonePlan?) -> Unit)? = null,
    val realtime: (() -> Unit)? = null,
    val monitor: (() -> ChatUpdate?)? = null,
    val preferGrok: Boolean = false
)
internal val LocalCallChatAccess = staticCompositionLocalOf<CallChatAccess?> { null }

internal class CallHost(
    val owner: CallOwner, context: Context,
    private val scope: CoroutineScope,
    private val api: () -> HqApi,
    private val chat: () -> ChatUpdate,
    private val foreground: () -> Boolean,
    private val onPhrase: (String) -> Unit,
    private val interrupt: () -> Unit,
    private val close: () -> Unit,
    private val monitor: (() -> ChatUpdate?)? = null,
) {
    private val app = context.applicationContext
    val history = CallHistory(app, owner)
    var state by mutableStateOf(CallTurn())
        private set
    var ready by mutableStateOf(false)
        private set
    var notice by mutableStateOf("")
        private set
    var began by mutableStateOf(0L)
        private set

    private var lastUpdate: ChatUpdate? = null
    private var startedAt = 0L
    private var deadline = 0L
    private var input: CallInput? = null
    private var speaker: CallOutput? = null
    private var route: CallRoute? = null
    private var live: GrokCall? = null
    private var liveTimeout: Job? = null
    private var liveReply: ByteArray? = null
    private var awaitingLiveAudio = false
    private var operation: Job? = null
    private var disposed = false
    private var saved = false
    private fun now() = SystemClock.elapsedRealtime()
    private fun matches() = !disposed && owner.valid && api().owns(owner)
    private var progress: VoiceGrant? by mutableStateOf(null)
    val canContinue get() = !owner.demo && monitor != null
    val continuing get() = progress != null
    private fun canStay() = progress?.let { it === OngoingVoice.active && it.allows(now()) } == true
    private fun present() = matches() && (foreground() || canStay())

    fun away(reason: String) {
        if (!canStay()) hold(reason)
    }

    private fun beginProgress() {
        val read = monitor ?: return
        if (!canContinue || !foreground() || !matches() || state.options.grokLive || !state.inForegroundCall) return
        val connection = api()
        val grant = VoiceGrant(owner, connection, java.util.UUID.randomUUID().toString(), now(),
            turn = { state },
            valid = { matches() && connection === api() && read()?.blocked == false && app.micAllowed() },
            refresh = ::refresh,
            act = { action ->
                when (action) {
                    VoiceAction.END -> end()
                    VoiceAction.HOLD -> hold("Background calling stopped. Resume here to continue.")
                    VoiceAction.MUTE -> if (!state.muted) advance(state.toggleMic(now()))
                }
            })
        if (app.startVoiceProgress(grant)) progress = grant
        else notice = "Keep HQ open for this call. Check microphone and notification access for background calls."
    }

    private fun endProgress() {
        val grant = progress ?: return
        progress = null
        OngoingVoice.release(grant)
    }
    private fun allowed(ticket: Long) = present() && state.ticket == ticket &&
        state.inForegroundCall && !chat().blocked && !chat().running && (owner.demo ||
        (app.micUsable() && route?.current() == true))

    fun refresh() {
        if (disposed) return
        if (!matches()) {
            hold("Open the original conversation to continue.")
            return
        }
        val update = chat()
        if (lastUpdate == update) return
        lastUpdate = update
        if (owner.demo && state.active && !update.running && !update.blocked) return
        if (state.stage == CallStage.Waiting) {
            if (update.running && !state.running) deadline = now() + 300_000
            if (!update.running && state.running) deadline = now() + 4_000
        }
        advance(state.chat(update, now()))
    }

    suspend fun liveStatus(): LiveStatus {
        if (!present() || owner.demo || state.inForegroundCall || state.blocked) throw CallProblem("Open the original chat.")
        return CallGateway(owner, api()).status()
    }

    fun start(options: CallOptions, keepTalking: Boolean = false) {
        refresh()
        if (!present() || !state.canStart || (owner.demo && options.grokLive)) return
        if (!owner.demo && !app.micAllowed()) {
            notice = "Allow microphone access to start a call."
            return
        }
        began = now()
        startedAt = System.currentTimeMillis()
        notice = ""
        advance(state.start(options, began))
        if (keepTalking) beginProgress()
    }

    fun hold(reason: String = "Microphone and playback are off.") = advance(state.hold(reason))

    fun keepTranscript(keep: Boolean) = advance(state.keepTranscript(keep))

    fun resume(settings: CallOptions, keepTalking: Boolean = false) {
        refresh()
        if (!present() || state.stage != CallStage.Held || state.blocked || state.running ||
            (owner.demo && settings.grokLive)) return
        notice = ""
        advance(state.resume(now(), settings))
        if (keepTalking) beginProgress()
    }

    fun toggleMic() {
        refresh()
        if (present()) advance(state.toggleMic(now()))
    }

    fun toggleSpeaker() {
        if (present()) {
            if (awaitingLiveAudio) hold("Live voice stopped. Resume to start a new connection.")
            else advance(state.toggleSpeech(now()))
        }
    }

    fun edit(text: String) = advance(state.edit(text))
    fun discard(ticket: Long) {
        if (ticket != state.ticket || state.stage != CallStage.Review || !allowed(ticket)) return
        if (state.options.grokLive && runCatching { requireNotNull(live).decline() }.isFailure) {
            return hold("Live voice disconnected. No work was sent to the Bot.")
        }
        advance(state.discard(ticket, now()))
    }

    fun submit(ticket: Long) {
        refresh()
        if (allowed(ticket)) advance(state.approve(ticket))
        else if (state.ticket == ticket) hold("This chat changed. Nothing was sent.")
    }

    fun stopResponse(ticket: Long) {
        refresh()
        if (state.ticket != ticket || !present()) return
        when (state.stage) {
            CallStage.Speaking -> if (awaitingLiveAudio) hold("Live voice stopped. Resume to reconnect.")
                else advance(state.finishedSpeech(ticket, now()))
            CallStage.Waiting -> {
                val canStop = state.running && !state.blocked && !owner.demo && chat().running
                hold("Check the conversation before resuming.")
                if (canStop) runCatching { interrupt() }
                    .onFailure { notice = "Couldn’t confirm that the response stopped. Check Chat." }
            }
            else -> Unit
        }
    }

    fun finishSpeaking(ticket: Long) {
        if (state.options.grokLive || !ready || state.stage != CallStage.Listening || !allowed(ticket)) return
        advance(state.transcribing(ticket))
        if (owner.demo) {
            val example = if (state.sent % 2 == 0) "When is the studio free?" else "Tell me about Monday."
            advance(state.heard(ticket, example, now()))
        } else try {
            input?.finish()
        } catch (_: Exception) {
            hold("The microphone stopped. Nothing was sent.")
        }
    }

    fun end() {
        if (disposed || state.stage == CallStage.Ended) return
        advance(state.end())
    }

    fun dispose() {
        if (disposed) return
        disposed = true
        endProgress()
        cancelAudio(release = true)
        save(interrupted = true)
    }

    private fun save(interrupted: Boolean) {
        if (saved || startedAt == 0L) return
        saved = true
        history.ended(CallRecord.from(state, startedAt, (now() - began) / 1000, interrupted))
    }

    private fun cancelAudio(release: Boolean) {
        operation?.cancel()
        operation = null
        ready = false
        input?.close()
        input = null
        speaker?.close()
        speaker = null
        awaitingLiveAudio = false
        if (release) {
            liveTimeout?.cancel()
            liveTimeout = null
            live?.close()
            live = null
            liveReply?.fill(0)
            liveReply = null
            route?.close()
            route = null
        }
    }

    private suspend fun listenLive(ticket: Long, mic: CallInput) {
        val link = live ?: run {
            lateinit var started: GrokCall
            started = GrokCall(CallGateway(owner, api())) {
                scope.launch { if (live === started) hold("Live voice disconnected. Resume to start a new session.") }
            }
            live = started
            started.connect { allowed(ticket) }
            liveTimeout = scope.launch {
                delay(3_600_000)
                if (live === started) hold("The live session ended after one hour.")
            }
            started
        }
        if (!allowed(ticket)) return hold("Check your audio and chat before resuming.")
        val response = link.listen(mic, active = { allowed(ticket) }, ready = {
            if (state.ticket == ticket) ready = true
        }, heard = { text ->
            if (state.ticket == ticket) {
                if (stopCall(text)) end()
                else advance(state.transcribing(ticket))
            }
        })
        refresh()
        if (state.ticket != ticket) return
        if (!allowed(ticket)) return hold("Check Chat before resuming.")
        val next = state.liveResult(ticket, response, now())
        if (next.stage == CallStage.Speaking) liveReply = response.pcm else response.pcm?.fill(0)
        advance(next)
    }

    private fun advance(next: CallTurn) {
        if (disposed || state == next) return
        val before = state
        // Check the original ticket before committing a send to the transcript or summary.
        // Chat updates within Waiting retain their ticket and never authorize another send.
        if (next.ticket != before.ticket && next.stage == CallStage.Waiting &&
            (!allowed(before.ticket) || (next.options.grokLive && (before.stage != CallStage.Review || live == null)))) {
            return hold("The chat changed. Nothing was sent.")
        }
        state = next // Invalidate the old ticket before a synchronous stop can produce callbacks.
        if (!next.inForegroundCall) endProgress()
        if (next.ticket == before.ticket) return
        val ticket = next.ticket
        if (before.stage == CallStage.Speaking) {
            liveReply?.fill(0)
            liveReply = null
        }
        if (before.stage == CallStage.Waiting && next.options.grokLive && next.replies > before.replies &&
            !next.options.readReplies && (!allowed(ticket) || runCatching { live?.acknowledge() }.isFailure)) {
            return hold("Live voice disconnected. Check the reply in Chat.")
        }
        cancelAudio(!next.inForegroundCall || next.stage == CallStage.Muted)
        when (next.stage) {
            CallStage.Ended -> {
                save(interrupted = false)
                close()
            }
            CallStage.Listening -> launch(ticket) {
                if (before.capturing || before.stage == CallStage.Speaking) delay(550)
                if (owner.demo) {
                    ready = true
                    return@launch
                }
                if (!present() || state.ticket != ticket || chat().blocked || chat().running) {
                    if (state.ticket == ticket) hold("Check Chat before resuming.")
                    return@launch
                }
                app.verifyMic()
                val audio = route ?: CallRoute(app, next.options.outputId, ::hold).also {
                    route = it
                    it.open()
                }
                if (!audio.current() || !allowed(ticket)) return@launch hold("Check your microphone and chat before resuming.")
                val mic = CallInput(app, next.options.outputId != null).also { input = it }
                if (next.options.grokLive) return@launch listenLive(ticket, mic)
                val gateway = if (next.options.gatewayInput) CallGateway(owner, api()) else null
                val text = mic.listen(gateway,
                    ready = { if (ticket == state.ticket) ready = true },
                    transcribing = { advance(state.transcribing(ticket)) },
                    stillActive = { allowed(ticket) })
                refresh()
                if (ticket != state.ticket) return@launch
                if (!allowed(ticket)) return@launch hold("The call changed. Nothing was sent.")
                app.verifyMic()
                advance(state.heard(ticket, text, now()))
            }
            CallStage.Waiting -> {
                if (owner.demo) {
                    launch(ticket) {
                        delay(1200)
                        val text = if (next.sent % 2 == 1) "The studio has a Monday opening." else "Monday afternoon is free."
                        advance(state.chat(ChatUpdate(reply = text, id = "demo-voice-$ticket"), now()))
                    }
                    return
                }
                deadline = now() + 20_000
                try {
                    onPhrase(next.lines.last().text)
                } catch (_: Exception) {
                    return hold("Delivery is unconfirmed. Check Chat before trying again.")
                }
                if (state.ticket != ticket) return
                launch(ticket) {
                    while (state.ticket == ticket && now() < deadline) delay(250)
                    if (state.ticket == ticket) hold("No new final reply. Check Chat for a request or delivery issue.")
                }
            }
            CallStage.Speaking -> launch(ticket) {
                if (owner.demo) delay(1800)
                else {
                    if (!allowed(ticket)) return@launch hold("Check the reply in Chat.")
                    val audio = requireNotNull(route)
                    val output = CallOutput(app, audio.attributes).also { speaker = it }
                    if (next.options.grokLive) {
                        val bytes = liveReply ?: run {
                            awaitingLiveAudio = true
                            val answer = requireNotNull(live).speakAnswer(next.lines.last().text)
                            awaitingLiveAudio = false
                            answer
                        }
                        liveReply = null
                        output.playLive(bytes) { allowed(ticket) }
                    } else {
                        notice = ""
                        output.say(next.lines.last().text,
                            if (next.options.gatewayVoice) CallGateway(owner, api()) else null,
                            active = { allowed(ticket) },
                            fallback = { notice = "Gateway speech is unavailable. Using the Android voice." })
                    }
                }
                if (state.ticket == ticket && !allowed(ticket)) return@launch hold("Check the reply in Chat.")
                advance(state.finishedSpeech(ticket, now()))
            }
            else -> Unit
        }
    }

    private fun launch(ticket: Long, block: suspend () -> Unit) {
        // Install ownership before starting. Immediate completion can synchronously advance again.
        val job = scope.launch(start = CoroutineStart.LAZY) {
            try {
                block()
            } catch (error: Exception) {
                if (!isActive || disposed || state.ticket != ticket) return@launch
                val note = when (error) {
                    is CallProblem -> error.notice
                    is TimeoutCancellationException -> "Audio timed out. Check Chat before resuming."
                    is CancellationException -> "Audio stopped. Resume when you’re ready."
                    is SecurityException -> "Microphone or audio access changed. Check Android settings."
                    else -> if (state.options.grokLive) "Grok Live is unavailable. Check the provider or choose standard voice."
                        else if (state.stage == CallStage.Speaking) "Speech is unavailable. Choose text replies to continue."
                        else "Couldn’t get a transcript. Check the selected speech service and microphone."
                }
                advance(state.failure(ticket, note))
            }
        }
        operation = job
        job.start()
    }
}
