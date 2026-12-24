package com.hqbot.android.memorecorder

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.PlaybackParams
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.hqbot.android.canUseAudioMode
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext

/** Dialog-local audio. No files, audio routing, volume changes or background services. */
internal class MemoAudio(context: Context) {
    private var active: Stream? = null
    private val manager = context.getSystemService(AudioManager::class.java)

    fun available(capturing: Boolean): Boolean = manager != null && canUseAudioMode(manager.mode) &&
        (!capturing || !manager.isMicrophoneMute)

    fun stop() {
        val prior = active
        active = null
        prior?.close()
    }

    suspend fun run(session: MemoSession, id: Long) {
        if (session.demo || !session.checkAudio(id)) return
        val preview = session.state.playing
        try {
            val stream = Stream(checkNotNull(manager), session, id, preview)
            active = stream
            try {
                if (stream.focus() && session.checkAudio(id)) {
                    if (preview) stream.play() else stream.record()
                } else if (session.streamValid(id)) {
                    session.interrupt(MemoNotice.Busy)
                }
            } finally {
                if (active === stream) active = null
                stream.close()
            }
        } catch (canceled: CancellationException) {
            throw canceled
        } catch (_: Exception) {
            if (session.streamValid(id)) {
                session.interrupt(if (preview) MemoNotice.Playback else MemoNotice.Busy)
            }
        }
    }

    /** A fresh focus listener for every run, so a late loss cannot interrupt another take. */
    private class Stream(
        private val manager: AudioManager,
        private val session: MemoSession,
        private val id: Long,
        preview: Boolean
    ) {
        private var input: AudioRecord? = null
        private var output: AudioTrack? = null
        @Volatile private var closed = false
        private var focused = false
        private val attributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .apply {
                if (Build.VERSION.SDK_INT >= 29) setAllowedCapturePolicy(AudioAttributes.ALLOW_CAPTURE_BY_NONE)
            }.build()
        private val request = AudioFocusRequest.Builder(
            if (preview) AudioManager.AUDIOFOCUS_GAIN_TRANSIENT else AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE
        ).setAudioAttributes(attributes)
            .setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener({ change ->
                if (change < 0 && !closed && session.state.epoch == id) session.interrupt()
            }, Handler(Looper.getMainLooper()))
            .build()

        fun focus(): Boolean {
            if (closed || !session.streamValid(id)) return false
            focused = manager.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
            return focused && !closed && session.streamValid(id)
        }

        // Called synchronously on main by the window, lifecycle, owner and audio focus guards.
        // Native release follows in the worker's finally block, after its last nonblocking read.
        fun close() {
            if (closed) return
            closed = true
            runCatching { input?.stop() }
            runCatching { output?.pause() }
            runCatching { output?.flush() }
            input = null
            output = null
            if (focused) runCatching { manager.abandonAudioFocusRequest(request) }
        }

        @SuppressLint("MissingPermission") // Checked at the gesture, before start and for each read.
        suspend fun record() = withContext(Dispatchers.IO) {
            val channel = AudioFormat.CHANNEL_IN_MONO
            val encoding = AudioFormat.ENCODING_PCM_16BIT
            val minimum = AudioRecord.getMinBufferSize(MEMO_RATE, channel, encoding)
            check(minimum > 0)
            val samples = ShortArray(MEMO_RATE / 25)
            val recorder = AudioRecord(
                MediaRecorder.AudioSource.MIC, MEMO_RATE, channel, encoding, maxOf(8_192, 2 * minimum)
            )
            try {
                check(recorder.state == AudioRecord.STATE_INITIALIZED)
                val ready = withContext(Dispatchers.Main.immediate) {
                    if (closed || !session.checkAudio(id)) false else {
                        input = recorder
                        recorder.startRecording()
                        check(recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING)
                        session.started(id)
                        !closed && session.streamValid(id)
                    }
                }
                var lastRead = SystemClock.elapsedRealtime()
                while (ready && isActive && !closed) {
                    val count = recorder.read(samples, 0, samples.size, AudioRecord.READ_NON_BLOCKING)
                    if (closed) break
                    check(count >= 0)
                    val now = SystemClock.elapsedRealtime()
                    if (count == 0) {
                        check(now - lastRead < 3_000)
                        delay(12)
                        continue
                    }
                    lastRead = now
                    if (Build.VERSION.SDK_INT >= 29) {
                        check(recorder.activeRecordingConfiguration?.isClientSilenced != true)
                    }
                    withContext(Dispatchers.Main.immediate) {
                        if (!closed) session.captured(id, samples, count)
                    }
                }
            } finally {
                samples.fill(0)
                releaseNative { recorder.release() }
            }
        }

        suspend fun play() = withContext(Dispatchers.IO) {
            val channel = AudioFormat.CHANNEL_OUT_MONO
            val encoding = AudioFormat.ENCODING_PCM_16BIT
            val minimum = AudioTrack.getMinBufferSize(MEMO_RATE, channel, encoding)
            check(minimum > 0)
            val track = AudioTrack.Builder()
                .setAudioAttributes(attributes)
                .setAudioFormat(AudioFormat.Builder().setChannelMask(channel)
                    .setEncoding(encoding).setSampleRate(MEMO_RATE).build())
                .setTransferMode(AudioTrack.MODE_STREAM)
                .setBufferSizeInBytes(maxOf(MEMO_RATE / 2, 2 * minimum))
                .build()
            try {
                check(track.state == AudioTrack.STATE_INITIALIZED)
                withContext(Dispatchers.Main.immediate) {
                    if (!closed && session.checkAudio(id)) {
                        output = track
                        pump(track)
                    }
                }
            } finally {
                releaseNative { track.release() }
            }
        }

        // Keep the entire dispatch back to the worker non-cancellable. Otherwise
        // canceling the composition during the main-thread stop can skip release.
        private suspend fun releaseNative(release: () -> Unit) {
            withContext(NonCancellable) {
                try {
                    withContext(Dispatchers.Main.immediate) { close() }
                } finally {
                    runCatching { release() }
                }
            }
        }

        // Only nonblocking writes run beside the main-thread take. The playback head,
        // not how many samples we enqueued, determines the pause and seek position.
        private suspend fun pump(track: AudioTrack) {
            val start = session.state.position
            val end = session.state.frames
            val scratch = ShortArray(METER_FRAMES)
            var sent = start
            var last = start
            var lastProgress = SystemClock.elapsedRealtime()
            var speed = session.state.speed
            try {
                track.playbackParams = params(speed)
                track.play()
                while (!closed && session.streamValid(id)) {
                    if (session.state.speed != speed) {
                        speed = session.state.speed
                        track.playbackParams = params(speed)
                    }
                    // Fill the startup threshold even for a sub-buffer clip and drain
                    // the time stretcher with silence. Padding never enters the WAV.
                    if (sent < end + track.bufferSizeInFrames + MEMO_RATE / 4) {
                        val count = if (sent >= end) 0 else session.previewSamples(id, sent, scratch)
                        if (closed) break
                        if (count < scratch.size) scratch.fill(0, count)
                        val written = track.write(scratch, 0, scratch.size, AudioTrack.WRITE_NON_BLOCKING)
                        check(written >= 0)
                        sent += written
                    }
                    val position = start + track.playbackHeadPosition
                    val now = SystemClock.elapsedRealtime()
                    if (position >= end || position - last >= MEMO_RATE / 25) {
                        session.played(id, position)
                        last = position
                        lastProgress = now
                    }
                    check(now - lastProgress < 3_000)
                    if (!closed) delay(16)
                }
            } finally {
                scratch.fill(0)
            }
        }

        private fun params(speed: MemoSpeed) = PlaybackParams().allowDefaults().setPitch(1f).setSpeed(speed.rate)
    }
}
