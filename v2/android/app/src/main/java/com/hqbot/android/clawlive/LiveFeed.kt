package com.hqbot.android.clawlive

import com.hqbot.android.viewer.IMAGE_LIMIT
import com.hqbot.android.viewer.ViewerProblem
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.withTimeout
import okhttp3.Authenticator
import okhttp3.CookieJar
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.io.Closeable
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/** Only a single, relative, gateway-issued observer route. It never goes to a browser or local storage. */
internal fun streamPath(result: JSONObject, browser: Boolean): String {
    val route = if (browser) "/browser/screencast" else "/desktop/observe"
    val path = (result.opt("wsPath") as? String) ?: run {
        val token = result.opt("token") as? String
        check(browser && !token.isNullOrBlank() && token.length <= 8192)
        route + "?token=" + URLEncoder.encode(token, "UTF-8")
    }
    val prefix = "$route?token="
    check(path.length <= 16384 && path.startsWith(prefix))
    val parameter = path.removePrefix(prefix)
    check(parameter.isNotEmpty() && parameter.all { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' || it in "-~_.%+=" })
    check(!Regex("%(?![0-9a-fA-F]{2})").containsMatchIn(parameter))
    return path
}

internal fun browserPixels(frame: ByteArray): ByteArray {
    check(frame.size in 7..8 * 1024 * 1024)
    val size = ByteBuffer.wrap(frame).int
    check(size in 2..65_536 && 4 + size < frame.size)
    // Presentation does not need the address, cookies, or diagnostic metadata in the preceding object.
    check(frame[4] == '{'.code.toByte() && frame[3 + size] == '}'.code.toByte())
    return frame.copyOfRange(4 + size, frame.size)
}

internal class LiveFeed(
    network: OkHttpClient,
    endpoint: String,
    pin: String?,
    path: String,
    private val browser: Boolean,
    private val current: () -> Boolean,
) : Closeable {
    private val closed = AtomicBoolean(false)
    private val pending = AtomicLong()
    private val queue = Channel<ByteString>(if (browser) Channel.CONFLATED else 80)
    private val socket: WebSocket

    init {
        check(current() && endpoint.startsWith("wss://"))
        val builder = network.newBuilder().retryOnConnectionFailure(false).followRedirects(false).followSslRedirects(false)
            .cookieJar(CookieJar.NO_COOKIES).authenticator(Authenticator.NONE).proxyAuthenticator(Authenticator.NONE)
            .connectTimeout(15, TimeUnit.SECONDS).pingInterval(20, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS)
        if (pin != null) {
            // Confirm the live leaf before transmitting the WebSocket upgrade, including its handle.
            builder.hostnameVerifier { host, session ->
                network.hostnameVerifier.verify(host, session) && runCatching {
                    session.peerCertificates.first().encoded.toByteString().sha256().hex().uppercase()
                        .chunked(2).joinToString(":") == pin
                }.getOrDefault(false)
            }
        }
        val request = Request.Builder().url(endpoint.trimEnd('/') + path).build()
        socket = builder.build().newWebSocket(request, object : WebSocketListener() {
            private fun lost(ws: WebSocket) {
                if (closed.compareAndSet(false, true)) {
                    queue.cancel()
                    ws.cancel()
                }
            }
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (!current() || closed.get()) webSocket.cancel()
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                if (!current() || !browser || text.length > 65_536) lost(webSocket)
            }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                if (closed.get() || !current() || bytes.size !in 1..(if (browser) 8 * 1024 * 1024 else IMAGE_LIMIT) ||
                    !browser && pending.addAndGet(bytes.size.toLong()) > 12 * 1024 * 1024 ||
                    queue.trySend(bytes).isFailure) lost(webSocket)
            }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = lost(webSocket)
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = lost(webSocket)
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = lost(webSocket)
        })
    }

    suspend fun next(timeout: Boolean): ByteString {
        val result = if (timeout) withTimeout(20_000L) { queue.receiveCatching() } else queue.receiveCatching()
        val packet = result.getOrNull() ?: throw ViewerProblem("The live view ended. Choose a session to reconnect.")
        if (!browser) pending.addAndGet(-packet.size.toLong())
        check(current() && !closed.get())
        return packet
    }

    /** Only server negotiation, viewer settings and incremental frame requests from DisplayFrames. */
    fun reply(bytes: ByteArray) {
        check(!browser && !closed.get() && current() && bytes.size in 1..1024 &&
            ((bytes.first().toInt() and 255) in 0..3 || bytes.toString(Charsets.US_ASCII).startsWith("RFB 003.")))
        check(socket.queueSize() <= 1_048_576 && socket.send(bytes.toByteString()))
    }

    override fun close() {
        closed.set(true)
        queue.cancel()
        socket.cancel()
    }
}
