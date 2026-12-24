package com.hqbot.android.viewer

import android.graphics.Bitmap
import android.os.SystemClock
import com.hqbot.android.HqApi
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject

/**
 * For the parent's authenticated stream implementation, only on /api/display/ws.
 *
 * Observe [profile] with display.observe on the original account, validate the exact path and running
 * status, and keep both returned capabilities in the parent. Before opening the socket, optionally bind
 * the public viewer hash (12 lowercase hex digits) and two calls returning the unmodified {lease} results
 * of display.lease.acquire and display.lease.release for that profile and that viewer_id, without force.
 * Omit the binding for a read-only connection. Never forward viewer_id or profile as socket query items.
 */
abstract class ViewerDisplayListener(val profile: String) : WebSocketListener() {
    abstract fun bindLease(
        viewerHash: String,
        acquire: suspend () -> JSONObject,
        release: suspend () -> JSONObject,
    )
}

internal class ComputerViewer(
    api: HqApi,
    target: ViewerTarget,
    private val stream: ViewerStream,
) : ViewerSession(api, target) {
    private class LeaseCalls(
        val hash: String,
        val acquire: suspend () -> JSONObject,
        val release: suspend () -> JSONObject,
    )

    @Volatile private var binding: LeaseCalls? = null
    @Volatile private var opened = false
    @Volatile private var socket: WebSocket? = null
    private var maybeHeld = false
    private var poll: Job? = null
    private val chunks = Channel<ByteString>(256)
    private val queued = AtomicInteger()
    private var macRoute = SCREEN_HEALTH
    private var lastProgress = 0L
    private var waitingForBytes = true
    private var pictureDue = 0L
    private var verifiedAt = 0L
    private var serial = 0L
    private fun now() = SystemClock.elapsedRealtime()

    override suspend fun checkSetup() {
        val status = inspect()
        if (current()) state = state.copy(step = ViewerStep.Ready, screen = status)
    }

    private suspend fun inspect(): ScreenStatus {
        val value = try {
            withTimeout(20_000) {
                api.rpc("display.status", JSONObject().put("profile", target.profile))
            }
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            val reason = e.message.orEmpty().lowercase()
            if ((e as? com.hqbot.android.GatewayError)?.code == -32601 || "-32601" in reason || "method not found" in reason || "unknown method" in reason) {
                throw ViewerProblem("This gateway doesn’t support live screen viewing.")
            }
            throw e
        }
        if (!current()) throw ViewerProblem(CONTROL_LOST)
        val status = screenStatus(value, target.profile)
        val previous = state.screen
        if (previous != null && (status.mac != previous.mac || previous.profileKey != status.profileKey)) {
            throw ViewerProblem("This Bot’s computer changed. Check the screen again.")
        }
        if (!status.mac) return status
        var health = api.pluginHealth(macRoute)
        if (health == null && macRoute == SCREEN_HEALTH && current()) {
            health = api.pluginHealth(LEGACY_SCREEN_HEALTH)
            if (health != null) macRoute = LEGACY_SCREEN_HEALTH
        }
        if (health == null) throw ViewerProblem("Hermes HQ Screen isn’t available on this Mac.")
        return status.copy(inputNotice = macInputNotice(health))
    }

    override suspend fun connect(row: BrowserRow?) {
        val status = inspect()
        if (!current()) return
        state = state.copy(screen = status)
        val listener = DisplayListener()
        guarded { receive() }
        withTimeout(16_000) {
            val ws = stream(DISPLAY_PATH, emptyMap(), listener)
            retain(ws, isOpen = false)
        }
        if (!current()) return
        lastProgress = now()
        guarded { watchdog() }
    }

    private fun retain(ws: WebSocket, isOpen: Boolean): Boolean {
        synchronized(this) {
            if (!stopped && !transportLost) {
                socket = ws
                if (isOpen) opened = true
                return true
            }
        }
        ws.close(1000, null)
        return false
    }

    private inner class DisplayListener : ViewerDisplayListener(target.profile) {
        override fun bindLease(
            viewerHash: String,
            acquire: suspend () -> JSONObject,
            release: suspend () -> JSONObject,
        ) {
            require(validViewerHash(viewerHash))
            synchronized(this@ComputerViewer) {
                check(!opened && binding == null && !stopped && !transportLost)
                binding = LeaseCalls(viewerHash, acquire, release)
            }
        }

        override fun onOpen(webSocket: WebSocket, response: Response) {
            if (!retain(webSocket, isOpen = true)) return
            guarded {
                lastProgress = now()
                applyStatus(state.screen ?: throw ViewerProblem(CONTROL_LOST))
                startPolling()
            }
        }

        override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
            if (stopped || transportLost || bytes.size == 0) return
            if (bytes.size > IMAGE_LIMIT || queued.addAndGet(bytes.size) > 12 * 1024 * 1024 ||
                !chunks.trySend(bytes).isSuccess
            ) disconnected("The display sent more data than this device can show.")
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            disconnected("This gateway returned an incompatible display stream.")
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            if (!stopped) disconnected(ending(code))
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            if (!stopped) disconnected(ending(code))
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            if (!stopped) disconnected(ending(response?.code ?: 0))
        }

        private fun ending(code: Int) = when (code) {
            4000 -> "Another viewer took control. Open the screen again to watch."
            4001 -> "The computer stopped sharing its screen."
            401, 403, 4401, 4403 -> "The gateway didn’t allow this display connection."
            1003 -> "The gateway couldn’t read the display stream."
            else -> "The screen disconnected. Check the gateway and try again."
        }
    }

    private suspend fun receive() {
        val jpeg = JpegTile { bytes, buffer, x, y, w, h ->
            val tile = decodeJpeg(bytes, w, h)
            try {
                tile.getPixels(buffer.argb, y * buffer.width + x, buffer.width, 0, 0, w, h)
            } finally {
                tile.recycle()
            }
        }
        DisplayFrames(jpeg).use { frames ->
            // Only reuse the older bitmap after the other one has been drawn. Avoid a framebuffer-sized
            // native allocation per update, and never change pixels currently displayed by Compose.
            val buffers = arrayOfNulls<Bitmap>(2)
            var back = 0
            for (chunk in chunks) {
                queued.addAndGet(-chunk.size)
                if (!current()) return
                lastProgress = now()
                waitingForBytes = true
                val (batch, image) = withContext(Dispatchers.Default) {
                    val batch = frames.accept(chunk.toByteArray())
                    val pixels = frames.pixels
                    val image = if (batch.painted && pixels != null) {
                        val frame = buffers[back]?.takeIf { it.width == pixels.width && it.height == pixels.height }
                            ?: Bitmap.createBitmap(pixels.width, pixels.height, Bitmap.Config.ARGB_8888)
                                .also { buffers[back] = it }
                        frame.setPixels(pixels.argb, 0, pixels.width, 0, 0, pixels.width, pixels.height)
                        back = 1 - back
                        frame
                    } else null
                    batch to image
                }
                if (!current()) return
                lastProgress = now()
                waitingForBytes = frames.awaitingBytes
                for (reply in batch.replies) if (!write(reply)) return
                if (batch.resized) {
                    if (state.control.phase.needsRelease) throw ViewerProblem("The screen size changed. Open the screen again to watch.")
                    clearPicture()
                    pictureDue = 0L
                }
                if (frames.pixels != null && !state.hasPicture && pictureDue == 0L) pictureDue = now() + 20_000
                if (image != null) {
                    pictureDue = 0L
                    val start = now()
                    present(ViewerPicture(++serial, image, image.width, image.height))
                    delay((40L - (now() - start)).coerceAtLeast(0L))
                }
                // Static screens can go quiet indefinitely between incremental updates.
                batch.nextRequest?.let {
                    if (image == null) delay(40)
                    if (!write(it)) return
                }
            }
        }
    }

    private fun write(packet: ByteArray): Boolean {
        if (!current()) return false
        val ws = socket
        val sent = try {
            opened && ws != null && ws.queueSize() <= 1_048_576L && ws.send(packet.toByteString())
        } catch (_: Exception) {
            false
        }
        if (!sent) {
            fail("The display connection was interrupted.")
            return false
        }
        return true
    }

    private fun applyStatus(status: ScreenStatus) {
        val hash = binding?.hash
        if (status.lease?.ours(hash) == true) maybeHeld = true
        val gate = state.control.observe(status.lease, hash, !api.readOnly && status.inputNotice == null)
        verifiedAt = now()
        state = state.copy(screen = status, control = gate)
    }

    // HqApi has no display event subscription. Recheck the same profile only while this screen is visible.
    private fun startPolling() {
        poll?.cancel()
        poll = guarded {
            while (current()) {
                delay(if (state.control.phase == Control.Held) 1_500L else 5_000L)
                if (!current()) return@guarded
                val next = inspect()
                if (!current()) return@guarded
                applyStatus(next)
            }
        }
    }

    private suspend fun watchdog() {
        while (current()) {
            delay(500)
            val time = now()
            when {
                waitingForBytes && time - lastProgress > 8_000 -> fail("The computer stopped responding.")
                pictureDue > 0 && time > pictureDue -> fail("No picture arrived. Check that sharing is active.")
                state.control.phase == Control.Held && time - verifiedAt > 6_000 -> fail(CONTROL_LOST)
            }
        }
    }

    override suspend fun requestInput() {
        if (api.readOnly) return
        val calls = binding ?: throw ViewerProblem(CONTROL_LOST)
        poll?.cancel()
        val fresh = inspect()
        if (!current()) return
        val before = fresh.lease ?: throw ViewerProblem(CONTROL_LOST)
        if (before.human || fresh.inputNotice != null || before.epoch < (state.control.epoch ?: 0)) {
            throw ViewerProblem(CONTROL_LOST)
        }
        state = state.copy(screen = fresh, control = ControlGate(Control.Requesting, before.epoch))
        maybeHeld = true
        val result = withTimeout(10_000) {
            calls.acquire().also {
                // A non-cooperative provider can finish acquiring after closeViewer has already handed back.
                if (stopped || transportLost) releaseOnExit(calls)
            }
        }
        if (!current()) return
        val granted = screenLease(result) ?: throw ViewerProblem(CONTROL_LOST)
        applyStatus(fresh.copy(lease = granted))
        startPolling()
    }

    override suspend fun releaseInput() {
        // Cancel during acquisition by retiring this viewer. No late answer can re-enable input.
        if (state.screen?.lease?.ours(binding?.hash) != true) {
            stop("Control request canceled. Viewing stopped.")
            return
        }
        poll?.cancel()
        val calls = binding ?: throw ViewerProblem(RELEASE_UNKNOWN)
        val result = withTimeout(10_000) { calls.release() }
        if (!current()) return
        val released = screenLease(result) ?: throw ViewerProblem(RELEASE_UNKNOWN)
        val status = state.screen ?: throw ViewerProblem(RELEASE_UNKNOWN)
        applyStatus(status.copy(lease = released))
        maybeHeld = false
        startPolling()
    }

    private fun canControl(): Boolean {
        if (api.readOnly || !current()) return false
        val status = state.screen ?: return false
        if (!maybeHeld || status.inputNotice != null || status.lease?.ours(binding?.hash) != true ||
            now() - verifiedAt > 6_000
        ) {
            fail(CONTROL_LOST)
            return false
        }
        return true
    }

    override fun pressKeys(keys: DisplayKeys): Boolean {
        if (!canControl()) return false
        // Queue a complete press and release together so a modifier cannot be stranded
        // by a full WebSocket queue part way through a chord.
        val events = keys.events()
        val packet = java.nio.ByteBuffer.allocate(events.size * 8)
        events.forEach { packet.put(it) }
        return write(packet.array())
    }

    override fun sendInput(action: ManualAction, point: Fraction, stamp: InputTarget) {
        if (!canControl()) return
        val pair = state.control.screenInput(stamp.epoch, action, point, stamp.width, stamp.height)
        for (event in pair) if (!write(event)) return
    }

    private fun releaseOnExit(calls: LeaseCalls) {
        // Only a bounded, owner-specific handoff may finish after disposal. A normal socket close also
        // hands the display back. Neither path can acquire, watch again or revoke another viewer's lease.
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            withContext(NonCancellable) {
                try {
                    withTimeout(6_000) { calls.release() }
                } catch (_: Exception) {
                    // The original gateway may already be unreachable. Do not retry on a new account.
                }
            }
        }
    }

    override fun closeViewer() {
        chunks.cancel()
        val (calls, ws) = synchronized(this) {
            val pair = binding to socket
            binding = null
            socket = null
            pair
        }
        if (maybeHeld && calls != null) releaseOnExit(calls)
        runCatching { ws?.close(1000, null) }
    }
}
