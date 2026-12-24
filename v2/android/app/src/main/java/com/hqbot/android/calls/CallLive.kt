package com.hqbot.android.calls

import java.util.Base64
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

// A separate client has no gateway credentials, interceptors, cookie jar or reconnect policy.
private val liveHttp by lazy {
    OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(15, TimeUnit.SECONDS).pingInterval(20, TimeUnit.SECONDS).build()
}

internal class GrokCall(private val gateway: CallGateway, private val disconnected: () -> Unit) {
    private val messages = Channel<GrokEvent>(192, onUndeliveredElement = {
        if (it is GrokEvent.Audio) it.pcm.fill(0)
    })
    private val backlog = AtomicLong()
    private val closed = AtomicBoolean()
    private val exchange = GrokExchange()
    private var socket: WebSocket? = null
    private var rate = 0
    private var pending: String? = null
    private val problem get() = CallProblem("Grok Live disconnected. Start again when ready.")

    fun close() {
        if (closed.compareAndSet(false, true)) {
            messages.cancel()
            exchange.clear()
            socket?.cancel()
            socket = null
        }
    }

    private fun failed() {
        if (closed.get()) return
        if (messages.close(problem)) disconnected()
    }

    private class Listener(private val call: GrokCall, private val update: String) : WebSocketListener() {
        private val frames = GrokFrames()

        override fun onOpen(webSocket: WebSocket, response: Response) {
            if (call.closed.get() || !webSocket.send(update)) {
                webSocket.cancel()
                call.failed()
            }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            if (call.closed.get()) return
            val event = frames.read(text) ?: return
            if (event == GrokEvent.Failed ||
                (event is GrokEvent.Audio && call.backlog.addAndGet(event.pcm.size.toLong()) > 6_000_000) ||
                call.messages.trySend(event).isFailure) {
                webSocket.cancel()
                call.failed()
            }
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = call.failed()
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = call.failed()
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = call.failed()
    }

    suspend fun connect(active: () -> Boolean) {
        check(socket == null && !closed.get())
        val setup = gateway.openGrok()
        currentCoroutineContext().ensureActive()
        if (!active() || closed.get()) throw problem
        rate = setup.rate
        val request = Request.Builder().url(setup.url).header("Sec-WebSocket-Protocol", setup.protocol).build()
        socket = liveHttp.newWebSocket(request, Listener(this, setup.update))
        withTimeout(20_000) {
            if (messages.receive() != GrokEvent.Ready) throw problem
        }
    }

    private fun send(frame: String) {
        val live = socket ?: throw problem
        if (closed.get() || live.queueSize() > 512_000 || !live.send(frame)) throw problem
    }

    private suspend fun response(answer: Boolean, heard: (String) -> Unit): GrokResult {
        while (true) {
            val event = messages.receive()
            if (event is GrokEvent.Audio) backlog.addAndGet(-event.pcm.size.toLong())
            val result = exchange.receive(event, answer, heard)
            if (result != null) {
                pending = result.request?.id
                return result
            }
        }
    }

    suspend fun listen(
        input: CallInput, active: () -> Boolean, ready: () -> Unit, heard: (String) -> Unit
    ): GrokResult = coroutineScope {
        if (pending != null) throw problem
        val mic = launch {
            input.stream(rate, ready) { bytes ->
                if (!active()) throw problem
                send(JSONObject().put("type", "input_audio_buffer.append")
                    .put("audio", Base64.getEncoder().encodeToString(bytes)).toString())
            }
        }
        try {
            withTimeout(120_000) {
                response(false) { words ->
                    mic.cancel()
                    input.close()
                    heard(words)
                }
            }
        } finally {
            mic.cancel()
            input.close()
        }
    }

    fun decline() {
        val id = pending ?: return
        pending = null
        grokAnswer(id, "The user declined. Do not act on this request.", false).forEach(::send)
    }

    fun acknowledge() {
        val id = pending ?: return
        pending = null
        grokAnswer(id, "The reply is available in Chat.", false).forEach(::send)
    }

    suspend fun speakAnswer(text: String): ByteArray {
        val id = pending ?: throw problem
        pending = null
        grokAnswer(id, text, true).forEach(::send)
        return withTimeout(60_000) { response(true) {}.pcm ?: throw problem }
    }
}
