package com.hqbot.android.speech

import android.media.AudioRouting
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.hqbot.android.HqApi
import com.hqbot.android.calls.containsPrivateText
import com.hqbot.android.calls.speechBytes
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

private val missingProvider = Regex(
    """(?i)\b(?:no|missing)\b[^.\n]{0,40}\bprovider\b|\bprovider\b[^.\n]{0,40}\b(?:not (?:configured|available|installed|set)|unavailable|missing)\b"""
)
private const val GATEWAY_TIMEOUT = "The gateway voice didn’t answer in time. Try again or use an Android voice."

internal fun gatewayDiagnostic(detail: String?): String =
    if (detail != null && missingProvider.containsMatchIn(detail.take(512))) {
        "Hermes needs a text-to-speech provider for this Bot. Check its voice settings or use an Android voice."
    } else GATEWAY_FAILED

internal data class SpeechBinding(val account: String, val profile: String) {
    fun matches(currentAccount: String, currentProfile: String, profiles: List<String>): Boolean =
        account.isNotBlank() && profile.isNotBlank() && currentAccount == account &&
            currentProfile == profile && profile in profiles
}

/** One-shot client playback, bound to the original account and profile. Neither host
 * playback commands nor a server-provided location are ever opened. */
internal class SpeechGateway(
    private val binding: SpeechBinding,
    private val api: () -> HqApi?
) {
    private fun owner() = api()?.takeIf {
        !it.demo && binding.matches(it.accountId, it.profile, it.profiles)
    }

    val available: Boolean get() = owner() != null

    suspend fun prepare(text: String, speed: Float, recover: Boolean): SpeechClip {
        if (text.isBlank() || text.length > GATEWAY_PART || containsPrivateText(text)) {
            throw SpeechProblem(PRIVATE_WORDS)
        }
        val client = owner() ?: throw SpeechProblem(NO_GATEWAY)
        var bytes: ByteArray? = null
        var clip: GatewayClip? = null
        try {
            withContext(Dispatchers.IO) {
                currentCoroutineContext().ensureActive()
                if (owner() !== client) throw CancellationException()
                val reply = try {
                    withTimeoutOrNull(if (recover) 20_000L else 65_000L) {
                        client.request("/api/audio/speak", "POST", JSONObject().put("text", text), binding.profile)
                    }
                } catch (_: TimeoutCancellationException) {
                    currentCoroutineContext().ensureActive()
                    throw GatewayProblem(GATEWAY_TIMEOUT)
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    throw GatewayProblem(gatewayDiagnostic(error.message))
                } ?: throw GatewayProblem(GATEWAY_TIMEOUT)
                currentCoroutineContext().ensureActive()
                if (owner() !== client) throw CancellationException()
                bytes = try {
                    speechBytes(reply)
                } catch (_: Exception) {
                    val detail = (reply.opt("detail") as? String) ?: (reply.opt("error") as? String)
                    throw GatewayProblem(if (detail != null) gatewayDiagnostic(detail) else CLIP_FAILED)
                }
            }
            currentCoroutineContext().ensureActive()
            if (owner() !== client) throw CancellationException()
            val prepared = GatewayClip(requireNotNull(bytes), speed) { owner() === client }
            clip = prepared
            prepared.prepare()
            currentCoroutineContext().ensureActive()
            if (owner() !== client) throw CancellationException()
            clip = null
            bytes = null // The prepared clip owns and clears this buffer.
            return prepared
        } catch (error: CancellationException) {
            throw error
        } catch (error: GatewayProblem) {
            if (owner() !== client) throw CancellationException()
            throw error
        } catch (_: Exception) {
            if (owner() !== client) throw CancellationException()
            throw GatewayProblem(CLIP_FAILED)
        } finally {
            clip?.close()
            bytes?.fill(0)
        }
    }
}

private class SpeechBytes(private val audio: ByteArray) : MediaDataSource() {
    override fun getSize(): Long = audio.size.toLong()

    @Synchronized
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (size == 0) return 0
        if (position < 0 || position >= audio.size) return -1
        val start = position.toInt()
        val length = minOf(size, audio.size - start)
        audio.copyInto(buffer, offset, start, start + length)
        return length
    }

    @Synchronized
    override fun close() = audio.fill(0)
}

private class GatewayClip(
    bytes: ByteArray,
    private val speed: Float,
    private val owned: () -> Boolean
) : SpeechClip {
    private val source = SpeechBytes(bytes)
    private val player = MediaPlayer()
    private val ready = CompletableDeferred<Unit>()
    private var running: CompletableDeferred<Boolean>? = null
    private var failed = false
    private var finished = false
    private var closed = false
    private var first = true
    private var output: Int? = null
    private var routeLost: (() -> Unit)? = null
    private val routing = AudioRouting.OnRoutingChangedListener { sender ->
        if (!closed && running != null) {
            val id = sender.routedDevice?.id
            if (output != null && id != output) routeLost?.invoke() else output = id
        }
    }

    suspend fun prepare() {
        player.setAudioAttributes(speechAttributes())
        player.setOnPreparedListener { ready.complete(Unit) }
        player.setOnCompletionListener {
            if (!closed) {
                finished = true
                running?.complete(true)
            }
        }
        player.setOnErrorListener { _, _, _ ->
            if (!closed) {
                failed = true
                ready.completeExceptionally(GatewayProblem(CLIP_FAILED))
                running?.completeExceptionally(GatewayProblem(CLIP_FAILED))
            }
            true
        }
        if (Build.VERSION.SDK_INT >= 28) {
            player.addOnRoutingChangedListener(routing, Handler(Looper.getMainLooper()))
        }
        player.setDataSource(source)
        player.prepareAsync()
        if (withTimeoutOrNull(10_000) { ready.await() } == null) throw GatewayProblem(CLIP_FAILED)
    }

    override suspend fun play(started: () -> Unit, outputChanged: () -> Unit): Boolean {
        currentCoroutineContext().ensureActive()
        if (closed || !owned()) throw CancellationException()
        if (failed) throw GatewayProblem(CLIP_FAILED)
        if (finished) return true
        val done = CompletableDeferred<Boolean>()
        running = done
        routeLost = outputChanged
        output = null
        try {
            // Setting nonzero playback parameters can itself begin audio. From here
            // onward playback position is uncertain on failure, so never replay this part.
            started()
            if (first && speed != 1f) {
                player.playbackParams = PlaybackParams().setPitch(1f).setSpeed(speed)
            }
            first = false
            player.start()
            if (Build.VERSION.SDK_INT >= 28) output = player.routedDevice?.id
            return withTimeoutOrNull(480_000) { done.await() } ?: throw GatewayProblem(CLIP_FAILED)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            throw GatewayProblem(CLIP_FAILED)
        } finally {
            running = null
            routeLost = null
        }
    }

    override fun pause() {
        val done = running ?: return
        if (closed || done.isCompleted) return
        routeLost = null
        player.pause()
        done.complete(false)
    }

    override fun close() {
        if (closed) return
        closed = true
        routeLost = null
        if (Build.VERSION.SDK_INT >= 28) runCatching { player.removeOnRoutingChangedListener(routing) }
        runCatching { player.release() }
        source.close()
    }
}
