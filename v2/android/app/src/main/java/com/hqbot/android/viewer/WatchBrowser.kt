package com.hqbot.android.viewer

import android.os.SystemClock
import com.hqbot.android.HqApi
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject

internal fun isViewerMessage(value: JSONObject) =
    value.opt("type") in setOf("hello", "view", "follow", "tab", "ack", "pong")

internal class WatchBrowser(
    api: HqApi,
    target: ViewerTarget,
    private val stream: ViewerStream,
) : ViewerSession(api, target) {
    private lateinit var plugin: BrowserPlugin
    @Volatile private var activity: WebSocket? = null
    @Volatile private var watch: WebSocket? = null
    private var selected: String? = null
    private var hello = false
    private var oweGive = false
    private var view: ViewSize? = null
    private var sentView: ViewSize? = null
    private var switchingTo: String? = null
    private var lastActivity = 0L
    private var listDue = 0L
    private var lastWatch = 0L
    private var pictureDue = 0L
    private var controlDue = 0L
    private var lastSeq = 0L
    private var revision = 0L
    private var decoding = false
    private var waiting: WatchFrame? = null
    private var resizeJob: Job? = null
    private var noticeJob: Job? = null
    private val packets = Channel<Packet>(32)
    private val queuedSize = AtomicInteger()
    private val processing = AtomicInteger()

    private class Packet(val list: Boolean, val text: String)
    private fun now() = SystemClock.elapsedRealtime()

    override suspend fun checkSetup() {
        var health: JSONObject? = null
        for (candidate in BrowserPlugin.entries) {
            if (!current()) return
            health = api.pluginHealth(candidate.health) ?: continue
            plugin = candidate
            break
        }
        if (!current()) return
        when (health?.let(::browserSetup) ?: BrowserSetup.Missing) {
            BrowserSetup.Missing -> throw ViewerProblem("Hermes HQ Browser isn’t installed on this gateway.")
            BrowserSetup.Update -> throw ViewerProblem("Update Hermes HQ Browser on this gateway to watch a browser.")
            BrowserSetup.Incompatible -> throw ViewerProblem("The browser plugin is disabled. Check its compatibility with Hermes.")
            BrowserSetup.Ready -> Unit
        }
        lastActivity = now()
        listDue = lastActivity + 20_000
        guarded { receive() }
        guarded { watchTimeouts() }
        withTimeout(15_000) {
            val socket = stream(plugin.activity, emptyMap(), Listener(list = true))
            retain(socket, list = true)
        }
    }

    override suspend fun connect(row: BrowserRow?) {
        val id = row?.id ?: return
        selected = id
        lastWatch = now()
        pictureDue = lastWatch + 22_000
        withTimeout(15_000) {
            val socket = stream(plugin.watch(id), emptyMap(), Listener(list = false))
            retain(socket, list = false)
        }
    }

    // onOpen may precede the suspend function's return. Either order must also work during disposal.
    private fun retain(socket: WebSocket, list: Boolean): Boolean {
        synchronized(this) {
            if (!stopped && !transportLost) {
                if (list) activity = socket else watch = socket
                return true
            }
        }
        socket.close(1000, null)
        return false
    }

    private inner class Listener(private val list: Boolean) : WebSocketListener() {
        private val limit = if (list) ACTIVITY_LIMIT else WATCH_LIMIT

        override fun onOpen(webSocket: WebSocket, response: Response) {
            if (!retain(webSocket, list) || list) return
            guarded {
                // Deliberately new per connection. No implicit recovery of a previous hold.
                val viewer = UUID.randomUUID().toString().replace("-", "")
                hello = send(type("hello").put("viewer", viewer))
                sendSize()
            }
        }

        override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
            if (stopped || transportLost) return
            if (bytes.size > limit) disconnected("The browser sent too much data.")
            else onMessage(webSocket, bytes.utf8())
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            if (stopped || transportLost) return
            if (!list) processing.incrementAndGet()
            if (text.length > limit || queuedSize.addAndGet(text.length) > 2 * WATCH_LIMIT ||
                !packets.trySend(Packet(list, text)).isSuccess
            ) disconnected("The browser sent more data than this device can display.")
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
            404, 4404, 4000 -> "This browser session ended. Check for open browsers again."
            401, 403, 4401, 4403 -> "This gateway didn’t allow browser viewing."
            else -> "The browser disconnected. Check the gateway and try again."
        }
    }

    private suspend fun receive() {
        for (packet in packets) {
            val json = withContext(Dispatchers.Default) {
                val limit = if (packet.list) ACTIVITY_LIMIT else WATCH_LIMIT
                if (packet.text.toByteArray().size > limit) invalidFrame()
                JSONObject(packet.text)
            }
            queuedSize.addAndGet(-packet.text.length)
            if (!current()) return
            if (packet.list) lastActivity = now() else {
                processing.decrementAndGet()
                lastWatch = now()
            }
            when {
                json.opt("type") == "ping" -> send(type("pong"), packet.list)
                packet.list -> listChanged(json)
                json.opt("type") == "state" -> stateChanged(watchState(json))
                json.opt("type") == "frame" -> frame(WatchFrame.parse(json))
                json.opt("type") == "ended" -> fail(
                    if (json.opt("reason") == "unresponsive") "The browser stopped responding. Try again when it’s ready."
                    else "This browser session ended. Check for open browsers again."
                )
                json.opt("type") == "error" -> fail("The browser couldn’t complete the request. Open it again to watch.")
                // No clipboard or extension messages are consumed by this viewer.
            }
        }
    }

    private fun listChanged(json: JSONObject) {
        val rows = browserRows(json, target.profile, if (target.sameChat) target.sessionId else "")
        listDue = 0L
        if (selected != null && rows.none { it.id == selected }) {
            fail("This browser is no longer available for the selected Bot.")
            return
        }
        state = state.copy(rows = rows, step = if (selected == null) ViewerStep.Ready else state.step)
    }

    private fun stateChanged(next: WatchState) {
        val previous = state.watch
        if (next.mine && next.holder != Holder.Bot) oweGive = true
        val gate = if (api.readOnly) ControlGate() else state.control.observe(next)
        if (previous != null && previous.tab != next.tab &&
            (state.control.phase == Control.Held || state.control.phase == Control.Requesting)
        ) throw ViewerProblem(CONTROL_LOST)
        if (!gate.phase.needsRelease) oweGive = false
        if (gate.phase != Control.Requesting && gate.phase != Control.Releasing) controlDue = 0
        val switching = state.switching && (switchingTo?.let { next.tab != it } ?: !next.follow)
        if (previous?.tab != next.tab || previous?.epoch != next.epoch ||
            previous?.held != next.held || state.switching && !switching
        ) resetPicture()
        if (current()) state = state.copy(watch = next, control = gate, switching = switching)
    }

    private fun resetPicture() {
        revision++
        val stale = waiting
        waiting = null
        clearPicture()
        pictureDue = now() + 22_000
        stale?.let { ack(it.seq) }
    }

    private fun frame(frame: WatchFrame) {
        if (frame.seq <= lastSeq) return
        lastSeq = frame.seq
        val status = state.watch
        if (state.switching || status == null || !frame.matches(status)) {
            ack(frame.seq)
            return
        }
        if (decoding) {
            waiting?.let { ack(it.seq) }
            waiting = frame
            return
        }
        decoding = true
        guarded {
            var item = frame
            while (current()) {
                val version = revision
                val bitmap = withContext(Dispatchers.Default) { decodeJpeg(item.jpeg()) }
                if (!current()) return@guarded
                if (version == revision && state.watch?.let(item::matches) == true && !state.switching) {
                    pictureDue = 0
                    val began = now()
                    present(ViewerPicture(item.seq, bitmap, item.width, item.height))
                    delay((33L - (now() - began)).coerceAtLeast(0L))
                } else bitmap.recycle()
                ack(item.seq)
                item = waiting ?: break
                waiting = null
            }
            decoding = false
        }
    }

    private fun ack(seq: Long) {
        send(type("ack").put("seq", seq))
    }

    private fun send(value: JSONObject, list: Boolean = false): Boolean {
        if (!current() || api.readOnly && !isViewerMessage(value)) return false
        val socket = if (list) activity else watch
        val sent = try {
            socket != null && socket.queueSize() <= 1_048_576L && socket.send(value.toString())
        } catch (_: Exception) {
            false
        }
        if (!sent) {
            fail("The browser connection was interrupted.")
            return false
        }
        return true
    }

    override fun resize(size: ViewSize) {
        if (!current() || view == size) return
        view = size
        resizeJob?.cancel()
        resizeJob = guarded {
            delay(120)
            sendSize()
        }
    }

    private fun sendSize() {
        val size = view ?: return
        if (hello && size != sentView && send(size.json())) sentView = size
    }

    override fun selectTab(id: String?) {
        switchingTo = id
        state = state.copy(switching = true)
        resetPicture()
        send(if (id == null) type("follow") else type("tab").put("id", id))
    }

    override suspend fun requestInput() {
        if (api.readOnly) return
        if (state.watch?.canRequest != true || !hello || processing.get() > 0) {
            state = state.copy(control = state.control.copy(phase = Control.Available))
            actionSkipped()
            return
        }
        controlDue = now() + 20_000
        oweGive = true
        send(type("take"))
    }

    override suspend fun releaseInput() {
        controlDue = now() + 8_000
        send(type("give"))
    }

    override fun browserPacket(data: JSONObject): Boolean {
        if (processing.get() != 0 || !hello || !oweGive || api.readOnly) return false
        return send(data)
    }

    override fun sendInput(action: ManualAction, point: Fraction, stamp: InputTarget) {
        if (api.readOnly) return
        val status = state.watch ?: return
        if (processing.get() != 0 || !hello || !oweGive) {
            actionSkipped()
            return
        }
        val input = state.control.browserInput(status, stamp.tab, action, point)
        if (input == null) actionSkipped() else send(input)
    }

    private fun actionSkipped() {
        noticeJob?.cancel()
        state = state.copy(message = "The browser is updating. Nothing was sent. Try again.")
        noticeJob = guarded {
            delay(3_000)
            if (current()) state = state.copy(message = null)
        }
    }

    private suspend fun watchTimeouts() {
        while (current()) {
            delay(1_000)
            val time = now()
            when {
                listDue > 0 && time >= listDue -> fail("No browser list arrived from this gateway.")
                controlDue > 0 && time >= controlDue -> fail(
                    if (state.control.phase == Control.Releasing) RELEASE_UNKNOWN else "The browser didn’t confirm control."
                )
                pictureDue > 0 && time >= pictureDue -> fail("No current picture arrived from the browser.")
                time - lastActivity > 45_000 || selected != null && time - lastWatch > 25_000 ->
                    fail("The browser stopped responding. Check the gateway connection.")
            }
        }
    }

    override fun closeViewer() {
        packets.cancel()
        waiting = null
        val (socket, list) = synchronized(this) {
            val pair = watch to activity
            watch = null
            activity = null
            pair
        }
        // OkHttp drains queued sends before a normal close. This covers a take still in flight, too.
        if (oweGive && !api.readOnly) runCatching { socket?.send(type("give").toString()) }
        runCatching { socket?.close(1000, null) }
        runCatching { list?.close(1000, null) }
    }
}
