package com.hqbot.android

import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import okio.ByteString
import okio.ByteString.Companion.encodeUtf8
import java.util.concurrent.CopyOnWriteArrayList

/** An inert recorder. There is no process, interpreter, clipboard or forwarding destination. */
internal class TerminalLoopback {
    val openings = CopyOnWriteArrayList<String>()
    val endings = CopyOnWriteArrayList<String>()
    val inputs = CopyOnWriteArrayList<Pair<String, String>>()
    val failures = CopyOnWriteArrayList<String>()
    private val alive = mutableSetOf<String>()

    fun response(request: RecordedRequest, signedIn: Boolean): MockResponse {
        val url = checkNotNull(request.requestUrl)
        // The authenticated ticket request carries the session. Its socket must not.
        if (signedIn || request.getHeader("Cookie") != null || request.getHeader("Authorization") != null ||
            request.getHeader("Upgrade")?.lowercase() != "websocket" || url.querySize != 5 || request.handshake == null || url.host !in setOf("127.0.0.1", "localhost") ||
            url.queryParameter("ticket") != "single-use" || url.encodedPath != TERMINAL_PATH ||
            url.queryParameterNames != setOf("ticket", "session", "cols", "rows", "since")) {
            failures += "Expected the isolated gateway"
            return MockResponse().setResponseCode(403)
        }
        val key = checkNotNull(url.queryParameter("session"))
        check(key.matches(Regex("[a-f0-9]{32}")))
        return MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                val resumed = synchronized(alive) { !alive.add(key) }
                openings += key
                webSocket.send(obj("type" to "ready", "resumed" to resumed, "offset" to 0).toString())
                webSocket.send("Paper studio fixture".encodeUtf8())
            }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                inputs += key to bytes.utf8()
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                when (parseObject(text).text("type")) {
                    "resize" -> Unit
                    "end" -> {
                        if (!synchronized(alive) { alive.remove(key) }) failures += "Duplicate close"
                        endings += key
                    }
                    else -> failures += "Unexpected control"
                }
            }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, "Left fixture")
            }
        })
    }
}
