package com.hqbot.android.realtime

import android.content.Context
import android.os.Handler
import android.os.Looper
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.Logging
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.audio.JavaAudioDeviceModule

// io.github.webrtc-sdk:android:150.7871.10. Serialize JNI access, including disposal.
// Only application-wide initialization is shared. Every call owns its own audio module,
// factory, peer and data channel, all constructed after Start, permission and status.
private val rtcWorker = Dispatchers.IO.limitedParallelism(1)
private var initialized = false

@Synchronized
internal fun initializeRtc(app: Context) {
    if (initialized) return
    val options = PeerConnectionFactory.InitializationOptions.builder(app)
        .setInjectableLogger({ _, _, _ -> }, Logging.Severity.LS_NONE)
        .createInitializationOptions()
    PeerConnectionFactory.initialize(options)
    initialized = true
}

private suspend fun description(apply: (SdpObserver) -> Unit): SessionDescription? {
    val result = CompletableDeferred<SessionDescription?>()
    apply(object : SdpObserver {
        override fun onCreateSuccess(sdp: SessionDescription) { result.complete(sdp) }
        override fun onSetSuccess() { result.complete(null) }
        override fun onCreateFailure(error: String?) = failed()
        override fun onSetFailure(error: String?) = failed()
        private fun failed() { result.completeExceptionally(RealtimeFailure(RealtimeIssue.Invalid)) }
    })
    return result.await()
}

internal class RealtimeWebRtc(context: Context, private val lost: (RealtimeIssue) -> Unit) : RealtimePeer {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val audio = RealtimeAudio(app, lost)
    private val incoming = Channel<String>(64)
    private val gathered = CompletableDeferred<Unit>()
    private val failed = AtomicBoolean()
    @Volatile private var stopped = false
    @Volatile private var recording = false
    @Volatile private var micStarted = CompletableDeferred<Unit>()
    @Volatile private var module: JavaAudioDeviceModule? = null
    @Volatile private var events: DataChannel? = null
    private var factory: PeerConnectionFactory? = null
    private var peer: PeerConnection? = null
    private var source: AudioSource? = null
    private var track: AudioTrack? = null

    private fun report(issue: RealtimeIssue = RealtimeIssue.Connection) {
        // WebRTC forbids disposal in an observer. Post to the owner even if this
        // callback happened to arrive on the UI thread.
        if (!stopped && failed.compareAndSet(false, true)) {
            main.post { if (!stopped) lost(issue) }
        }
    }

    private fun requireOpen() {
        if (stopped || failed.get()) throw RealtimeFailure(RealtimeIssue.Connection)
    }

    private val audioErrors = object : JavaAudioDeviceModule.AudioRecordErrorCallback,
        JavaAudioDeviceModule.AudioTrackErrorCallback {
        override fun onWebRtcAudioRecordInitError(message: String?) = report(RealtimeIssue.Audio)
        override fun onWebRtcAudioRecordStartError(
            code: JavaAudioDeviceModule.AudioRecordStartErrorCode, message: String?
        ) = report(RealtimeIssue.Audio)
        override fun onWebRtcAudioRecordError(message: String?) = report(RealtimeIssue.Audio)
        override fun onWebRtcAudioTrackInitError(message: String?) = report(RealtimeIssue.Audio)
        override fun onWebRtcAudioTrackStartError(
            code: JavaAudioDeviceModule.AudioTrackStartErrorCode, message: String?
        ) = report(RealtimeIssue.Audio)
        override fun onWebRtcAudioTrackError(message: String?) = report(RealtimeIssue.Audio)
    }

    private val recorder = object : JavaAudioDeviceModule.AudioRecordStateCallback {
        override fun onWebRtcAudioRecordStart() { micStarted.complete(Unit) }
        override fun onWebRtcAudioRecordStop() {
            if (recording) report(RealtimeIssue.Audio)
        }
    }

    private val connection = object : PeerConnection.Observer {
        override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
            when (state) {
                PeerConnection.IceConnectionState.DISCONNECTED,
                PeerConnection.IceConnectionState.FAILED,
                PeerConnection.IceConnectionState.CLOSED -> report()
                else -> Unit
            }
        }
        override fun onConnectionChange(state: PeerConnection.PeerConnectionState) {
            when (state) {
                PeerConnection.PeerConnectionState.DISCONNECTED,
                PeerConnection.PeerConnectionState.FAILED,
                PeerConnection.PeerConnectionState.CLOSED -> report()
                else -> Unit
            }
        }
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {
            if (state == PeerConnection.IceGatheringState.COMPLETE) gathered.complete(Unit)
        }
        override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
        override fun onIceCandidate(candidate: IceCandidate) = Unit
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
        override fun onAddStream(stream: MediaStream) = Unit
        override fun onRemoveStream(stream: MediaStream) = Unit
        override fun onRenegotiationNeeded() = Unit
        override fun onDataChannel(channel: DataChannel) {
            // Only the locally created oai-events channel is part of this session.
            main.post {
                runCatching { channel.close() }
                runCatching { channel.dispose() }
            }
        }
    }

    private val channelObserver = object : DataChannel.Observer {
        override fun onBufferedAmountChange(previousAmount: Long) = Unit
        override fun onStateChange() {
            if (stopped) return
            when (events?.state()) {
                DataChannel.State.CLOSING, DataChannel.State.CLOSED -> report()
                else -> Unit
            }
        }

        override fun onMessage(buffer: DataChannel.Buffer) {
            if (stopped || failed.get() || buffer.binary) return
            // The native buffer expires when this callback returns. Bound both a
            // single frame and the backlog, and fail closed instead of dropping words.
            val bytes = buffer.data.duplicate()
            if (bytes.remaining() !in 1..EVENT_LIMIT) return report()
            val text = try {
                val copy = ByteArray(bytes.remaining())
                bytes.get(copy)
                copy.decodeToString(throwOnInvalidSequence = true)
            } catch (_: Exception) {
                return report()
            }
            if (incoming.trySend(text).isFailure) report()
        }
    }

    override suspend fun offer(): String {
        audio.acquire()
        return withContext(rtcWorker) {
            initializeRtc(app)
            requireOpen()
            val device = JavaAudioDeviceModule.builder(app)
                .setAudioAttributes(audio.attributes)
                .setEnableVolumeLogger(false)
                .setAudioRecordErrorCallback(audioErrors)
                .setAudioTrackErrorCallback(audioErrors)
                .setAudioRecordStateCallback(recorder)
                .createAudioDeviceModule()
            module = device
            device.setMicrophoneMute(true)
            device.setSpeakerMute(true)
            val localFactory = PeerConnectionFactory.builder()
                .setAudioDeviceModule(device).createPeerConnectionFactory()
            factory = localFactory
            requireOpen()
            val config = PeerConnection.RTCConfiguration(emptyList()).apply {
                sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            }
            val pc = localFactory.createPeerConnection(config, connection)
                ?: throw RealtimeFailure(RealtimeIssue.Connection)
            peer = pc
            pc.setAudioRecording(false)
            pc.setAudioPlayout(false)
            val input = localFactory.createAudioSource(MediaConstraints())
            source = input
            val mic = localFactory.createAudioTrack("hq-mic", input)
            track = mic
            if (!mic.setEnabled(false)) throw RealtimeFailure(RealtimeIssue.Audio)
            pc.addTrack(mic, listOf("hq-voice"))
            val channel = pc.createDataChannel("oai-events", DataChannel.Init())
                ?: throw RealtimeFailure(RealtimeIssue.Connection)
            events = channel
            channel.registerObserver(channelObserver)

            val offer = description { pc.createOffer(it, MediaConstraints()) }
                ?: throw RealtimeFailure(RealtimeIssue.Invalid)
            requireOpen()
            description { pc.setLocalDescription(it, offer) }
            // No external STUN/TURN servers or trickle endpoint. Use the gathered
            // local description once, with the same upper bound as the iOS peer.
            withTimeoutOrNull(1_500) { gathered.await() }
            requireOpen()
            pc.localDescription?.description ?: offer.description
        }
    }

    override suspend fun accept(answer: String) {
        withContext(rtcWorker) {
            requireOpen()
            val remote = SessionDescription(SessionDescription.Type.ANSWER, answer)
            description { requireNotNull(peer).setRemoteDescription(it, remote) }
        }
    }

    override suspend fun receive(): String = incoming.receive()

    override fun checkAudio() {
        requireOpen()
        audio.check()
    }

    private fun send(control: RealtimeControl) = sendFrame(control.frame)

    private fun sendFrame(frame: String): Boolean {
        val channel = events ?: return false
        if (channel.state() != DataChannel.State.OPEN || channel.bufferedAmount() > 65_536L) return false
        return channel.send(DataChannel.Buffer(ByteBuffer.wrap(frame.toByteArray(Charsets.UTF_8)), false))
    }

    override suspend fun append(item: RealtimeAppend) {
        withContext(rtcWorker) {
            requireOpen()
            if (!sendFrame(item.frame)) throw RealtimeFailure(RealtimeIssue.ReturnFailed)
        }
    }

    override suspend fun activate() {
        audio.beginCommunication()
        setInput(muted = false, initial = true)
        audio.watchOutput()
        requireNotNull(module).setSpeakerMute(false)
    }

    override suspend fun mute(muted: Boolean) = setInput(muted, initial = false)

    override suspend fun interrupt() {
        withContext(rtcWorker) {
            requireOpen()
            if (!send(RealtimeControl.Interrupt)) throw RealtimeFailure(RealtimeIssue.Connection)
        }
    }

    private suspend fun setInput(muted: Boolean, initial: Boolean) {
        checkAudio()
        val device = requireNotNull(module)
        // Silence immediately, before dispatching potentially blocking native work.
        if (muted) device.setMicrophoneMute(true)
        withContext(rtcWorker) {
            requireOpen()
            val pc = requireNotNull(peer)
            val mic = requireNotNull(track)
            if (events?.state() != DataChannel.State.OPEN) throw RealtimeFailure(RealtimeIssue.Connection)
            if (initial) pc.setAudioPlayout(true)
            if (!muted) micStarted = CompletableDeferred()
            recording = !muted
            if (!mic.setEnabled(!muted)) throw RealtimeFailure(RealtimeIssue.Audio)
            pc.setAudioRecording(!muted)
            if (!initial && !send(if (muted) RealtimeControl.Mute else RealtimeControl.Unmute)) {
                throw RealtimeFailure(RealtimeIssue.Connection)
            }
            if (!muted && withTimeoutOrNull(5_000) { micStarted.await() } == null) {
                throw RealtimeFailure(RealtimeIssue.Audio)
            }
        }
        // Only the foreground thread opens the audio gate. Cancellation, a lost
        // grant or a route change during native setup leaves it closed.
        currentCoroutineContext().ensureActive()
        checkAudio()
        if (!muted) device.setMicrophoneMute(false)
    }

    override fun silence(silent: Boolean) {
        checkAudio()
        requireNotNull(module).setSpeakerMute(silent)
    }

    override fun stopNow() {
        if (stopped) return
        stopped = true
        recording = false
        runCatching { module?.setMicrophoneMute(true) }
        runCatching { module?.setSpeakerMute(true) }
        incoming.cancel()
        audio.close()
    }

    override suspend fun dispose() {
        stopNow()
        withContext(rtcWorker) {
            // Do not wait for network acknowledgment before releasing Android audio.
            runCatching { track?.setEnabled(false) }
            runCatching { peer?.setAudioRecording(false) }
            runCatching { peer?.setAudioPlayout(false) }
            // Older gateways have no release handle. Give the close frame a
            // bounded chance to leave the local SCTP queue with both streams off.
            runCatching {
                if (send(RealtimeControl.Close)) withTimeoutOrNull(500) {
                    while ((events?.bufferedAmount() ?: 0L) > 0L) delay(10)
                }
            }
            runCatching { events?.unregisterObserver() }
            runCatching { events?.close() }
            runCatching { events?.dispose() }
            events = null
            runCatching { peer?.dispose() }
            peer = null
            runCatching { track?.dispose() }
            track = null
            runCatching { source?.dispose() }
            source = null
            runCatching { factory?.dispose() }
            factory = null
            runCatching { module?.release() }
            module = null
        }
    }
}
